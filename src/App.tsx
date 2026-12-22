import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  Bell,
  Grid,
  Layers,
  LogOut,
  Moon,
  Search,
  Sun,
  X,
} from 'lucide-react';
import type {
  AppId,
  BizOrder,
  BizProduct,
  BizStockLog,
  BrowserBookmark,
  BrowserHistoryEntry,
  BusinessDataset,
  DownloadItem,
  FailedUploadEntry,
  LisaActionCommand,
  LisaLanguageMode,
  LisaMessage,
  LisaModelMode,
  NotificationItem,
  OSFileNode,
  OSSettings,
  OSUser,
  StorageHealthInfo,
  SyncStatus,
  TaskbarPrefs,
  WindowSnapEdge,
  WindowState,
  WorkspaceSnapshot,
} from './types/os.ts';
import {
  APP_CATALOG,
  DEFAULT_SETTINGS,
  INITIAL_FILES,
  LISA_AVATAR_SRC,
  WALLPAPERS,
} from './lib/osData.ts';
import {
  idbDeleteDownload,
  idbLoadBookmarks,
  idbLoadBrowserHistory,
  idbLoadBusinessData,
  idbLoadDownloads,
  idbLoadFiles,
  idbLoadMessages,
  idbLoadMeta,
  idbLoadSettings,
  idbLoadWallpaperBlob,
  idbLoadWorkspaceSnapshot,
  idbSaveBookmarks,
  idbSaveBrowserHistory,
  idbSaveBusinessData,
  idbSaveDownload,
  idbSaveFiles,
  idbSaveMessages,
  idbSaveMeta,
  idbSaveSettings,
  idbSaveWorkspaceSnapshot,
  idbUpsertFile,
  idbVerifySchema,
} from './lib/idb.ts';
import {
  classifyFileNodeType,
  computeBlobSha256,
  copyFileRecordWithBlob,
  detectDuplicateFile,
  DOWNLOADS_FOLDER_ID,
  downloadFileFromEncryptedCloud,
  getFileBlob,
  getStorageHealthReport,
  idbDeleteFilesBatch,
  idbLoadSyncQueue,
  idbRemoveSyncQueueEntry,
  isFileProtectedAsWallpaper,
  isTemporaryObjectUrl,
  mergeCloudAndLocalFiles,
  migrateLegacyStorage,
  requestPersistentStorage,
  saveImportedBlob,
  StorageError,
  uploadFileToEncryptedCloud,
} from './lib/fileStorage.ts';
import {
  detectDuplicateDownload,
  isSafeHttpUrl,
  sanitizeDownloadFilename,
} from './lib/browserHelpers.ts';
import {
  didBackupVerifySucceed,
  runWithConcurrency,
} from './lib/syncHelpers.ts';
import {
  clampBoundsToViewport,
  DEFAULT_TASKBAR_PREFS,
  sanitizeWorkspaceSnapshot,
  WORKSPACE_SCHEMA_VERSION,
} from './lib/windowGeometry.ts';
import { exportNodeToDevice, saveBlobToDevice } from './lib/deviceDownload.ts';
import { auth, authFetch, logOut, signInWithGoogle } from './lib/firebase.ts';
import { useDeviceMode } from './lib/useDeviceMode.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AppIcon } from './components/AppIcon.tsx';
import { WindowFrame } from './components/WindowFrame.tsx';
import { FileManagerApp } from './components/apps/FileManagerApp.tsx';
import { TextEditorApp } from './components/apps/TextEditorApp.tsx';
import { CalculatorApp } from './components/apps/CalculatorApp.tsx';
import { BrowserApp } from './components/apps/BrowserApp.tsx';
import { DownloadsApp } from './components/apps/DownloadsApp.tsx';
import { ImageViewerApp } from './components/apps/ImageViewerApp.tsx';
import { MediaPlayerApp } from './components/apps/MediaPlayerApp.tsx';
import { SettingsApp } from './components/apps/SettingsApp.tsx';
import { TerminalApp } from './components/apps/TerminalApp.tsx';
import { AppStoreApp } from './components/apps/AppStoreApp.tsx';
import { LisaApp } from './components/apps/LisaApp.tsx';
import { SmartSearchApp } from './components/apps/SmartSearchApp.tsx';
import {
  BusinessCenterApp,
  type BizCollectionKey,
} from './components/apps/BusinessCenterApp.tsx';
import type { BizModuleId } from './types/enterprise.ts';
import {
  ClockApp,
  ColorStudioApp,
  QuickNotesApp,
} from './components/apps/UtilityApps.tsx';

function makeFileId(prefix = 'file'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

const EMPTY_BUSINESS: BusinessDataset = {
  customers: [],
  products: [],
  stockLogs: [],
  orders: [],
  expenses: [],
  employees: [],
  tasks: [],
};

function createSampleBusinessDataset(): BusinessDataset {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  return {
    customers: [
      {
        id: 'sample-cust-1',
        name: 'Aarav Mehta',
        email: 'aarav@example.com',
        phone: '+91 98000 00001',
        company: 'Northstar Studio',
        notes: 'Sample customer record for preview',
        isSample: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'sample-cust-2',
        name: 'Priya Sharma',
        email: 'priya@example.com',
        phone: '+91 98000 00002',
        company: 'Civic Craft',
        notes: 'Sample repeat buyer',
        isSample: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    products: [
      {
        id: 'sample-prod-1',
        sku: 'DEMO-101',
        name: 'Wireless Keyboard (Sample)',
        category: 'Hardware',
        priceCents: 6500,
        costCents: 3800,
        stockQty: 14,
        lowStockThreshold: 5,
        isSample: true,
        updatedAt: now,
      },
      {
        id: 'sample-prod-2',
        sku: 'DEMO-102',
        name: 'USB-C Dock (Sample)',
        category: 'Accessories',
        priceCents: 8900,
        costCents: 5200,
        stockQty: 3,
        lowStockThreshold: 5,
        isSample: true,
        updatedAt: now,
      },
    ],
    stockLogs: [
      {
        id: 'sample-log-1',
        productId: 'sample-prod-2',
        productName: 'USB-C Dock (Sample)',
        delta: -2,
        reason: 'Sample sale adjustment',
        createdAt: now,
      },
    ],
    orders: [
      {
        id: 'sample-ord-1',
        orderNumber: 'INV-DEMO-1',
        customerId: 'sample-cust-1',
        customerName: 'Aarav Mehta',
        items: [
          {
            productId: 'sample-prod-1',
            productName: 'Wireless Keyboard (Sample)',
            qty: 2,
            unitPriceCents: 6500,
          },
        ],
        subtotalCents: 13000,
        taxCents: 1300,
        totalCents: 14300,
        status: 'paid',
        isSample: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    expenses: [
      {
        id: 'sample-exp-1',
        title: 'Cloud Hosting (Sample)',
        category: 'Infrastructure',
        amountCents: 2900,
        expenseDate: today,
        notes: 'Demo monthly hosting record',
        isSample: true,
        createdAt: now,
      },
    ],
    employees: [
      {
        id: 'sample-emp-1',
        name: 'Rohan Kapoor',
        role: 'Operations Lead',
        email: 'rohan@example.com',
        department: 'Operations',
        status: 'active',
        isSample: true,
        createdAt: now,
      },
    ],
    tasks: [
      {
        id: 'sample-tsk-1',
        title: 'Restock USB-C Dock inventory (Sample)',
        assigneeName: 'Rohan Kapoor',
        priority: 'high',
        status: 'todo',
        dueDate: today,
        notes: '',
        isSample: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
}

function downloadNode(node: OSFileNode) {
  void exportNodeToDevice(node, true);
}

function guessFilename(url: string, mimeType: string): string {
  try {
    const parsed = new URL(url);
    const tail = parsed.pathname.split('/').filter(Boolean).pop();
    if (tail && tail.includes('.')) return decodeURIComponent(tail).slice(0, 120);
  } catch {
    // fallback below
  }
  const ext = mimeType.includes('json')
    ? 'json'
    : mimeType.includes('html')
      ? 'html'
      : mimeType.includes('png')
        ? 'png'
        : mimeType.includes('jpeg')
          ? 'jpg'
          : mimeType.includes('pdf')
            ? 'pdf'
            : mimeType.includes('csv')
              ? 'csv'
              : 'txt';
  return `download-${Date.now()}.${ext}`;
}

const PINNED_DOCK: AppId[] = [
  'files',
  'editor',
  'browser',
  'business',
  'calculator',
  'terminal',
  'settings',
];

function ShadowLegionOS() {
  const { mode: deviceMode } = useDeviceMode();
  const [settings, setSettings] = useState<OSSettings>(DEFAULT_SETTINGS);
  const [files, setFiles] = useState<OSFileNode[]>(INITIAL_FILES);
  const [messages, setMessages] = useState<LisaMessage[]>([]);
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [bookmarks, setBookmarks] = useState<BrowserBookmark[]>([]);
  const [browserHistory, setBrowserHistory] = useState<BrowserHistoryEntry[]>([]);
  const [businessData, setBusinessData] = useState<BusinessDataset>(EMPTY_BUSINESS);
  const [windows, setWindows] = useState<WindowState[]>([]);
  const [activeWindowId, setActiveWindowId] = useState<string | null>(null);
  const [startMenuOpen, setStartMenuOpen] = useState(false);
  const [launcherSearch, setLauncherSearch] = useState('');
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [lisaSideOpen, setLisaSideOpen] = useState(false);
  const [lisaSideWidth, setLisaSideWidth] = useState(380);
  const [lisaBusy, setLisaBusy] = useState(false);
  const [lisaError, setLisaError] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [now, setNow] = useState(new Date());
  const [user, setUser] = useState<OSUser | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'local',
  );
  const [localReady, setLocalReady] = useState(false);
  const [workspaceVersion, setWorkspaceVersion] = useState(0);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [storageHealth, setStorageHealth] = useState<StorageHealthInfo | null>(null);
  const [failedUploads, setFailedUploads] = useState<FailedUploadEntry[]>([]);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [importProgress, setImportProgress] = useState<{ label: string; pct: number } | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [conflictSnapshot, setConflictSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [desktopIconPositions, setDesktopIconPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [taskbarPrefs, setTaskbarPrefs] = useState<TaskbarPrefs>(DEFAULT_TASKBAR_PREFS);
  const [notifications, setNotifications] = useState<NotificationItem[]>([
    {
      id: 'welcome',
      title: 'Welcome to SHADOW LEGION OS',
      body: 'Tap or double-click any app to start. Sign in inside Settings to sync across devices.',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      read: false,
    },
  ]);

  const zCounter = useRef(10);
  const sideResizeRef = useRef<{ startX: number; origW: number } | null>(null);
  const downloadControllersRef = useRef<Map<string, AbortController>>(new Map());
  const downloadPartialRef = useRef<
    Map<
      string,
      {
        chunks: Uint8Array[];
        received: number;
        filename: string;
        mimeType: string;
        sizeBytes: number;
        url: string;
        paused: boolean;
      }
    >
  >(new Map());
  const skipNextSnapshotSaveRef = useRef(true);
  const cloudHydratedRef = useRef(false);

  const pushNotification = useCallback((title: string, body: string) => {
    setNotifications((prev) =>
      [
        {
          id: `${Date.now()}-${Math.random()}`,
          title,
          body,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          read: false,
        },
        ...prev,
      ].slice(0, 20),
    );
  }, []);

  // Deterministic step 1: Verify IndexedDB, migrate legacy records non-destructively, restore state, and check storage health
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const schema = await idbVerifySchema();
        if (!schema.ok && active) {
          setStorageError(
            schema.error ||
              'Persistent browser storage (IndexedDB) is unavailable. Imported files cannot be saved across reloads.',
          );
        }

        const s = await idbLoadSettings();
        const migration = await migrateLegacyStorage(s.customWallpaper);
        const [m, d, bm, bh, biz, snap, queue, backupAt, syncAt] = await Promise.all([
          idbLoadMessages(),
          idbLoadDownloads(),
          idbLoadBookmarks(),
          idbLoadBrowserHistory(),
          idbLoadBusinessData(),
          idbLoadWorkspaceSnapshot(window.innerWidth, window.innerHeight),
          idbLoadSyncQueue().catch(() => [] as FailedUploadEntry[]),
          idbLoadMeta<string | null>('last_backup_at', null),
          idbLoadMeta<string | null>('last_sync_at', null),
        ]);
        if (!active) return;

        let nextSettings = s;
        if (
          migration.migratedWallpaperConfig &&
          migration.migratedWallpaperConfig.fileId &&
          migration.migratedWallpaperConfig.fileId !== s.customWallpaper?.fileId
        ) {
          nextSettings = { ...s, customWallpaper: migration.migratedWallpaperConfig };
          await idbSaveSettings(nextSettings).catch(() => {});
        }

        setSettings(nextSettings);
        setFiles(migration.files);
        setMessages(m);
        setDownloads(d);
        setBookmarks(bm);
        setBrowserHistory(bh);
        setBusinessData(biz);
        setFailedUploads(queue);
        setLastBackupAt(backupAt);
        setLastSyncAt(syncAt);

        if (snap) {
          const maxZ = snap.windows.reduce((mx, w) => Math.max(mx, w.zIndex), 10);
          zCounter.current = maxZ;
          setWindows(snap.windows);
          setActiveWindowId(snap.activeWindowId);
          setDesktopIconPositions(snap.desktopIconPositions);
          setTaskbarPrefs(snap.taskbarPrefs);
          setWorkspaceVersion(snap.version);
          setLastSavedAt(snap.updatedAt);
          if (typeof snap.lisaSideOpen === 'boolean') {
            setLisaSideOpen(snap.lisaSideOpen);
          }
        }

        if (migration.brokenCount > 0) {
          pushNotification(
            'Legacy file notice',
            `${migration.brokenCount} older file(s) lost temporary preview URLs before this upgrade. Re-import or restore from cloud backup.`,
          );
        }

        void requestPersistentStorage()
          .then(() => getStorageHealthReport(migration.files))
          .then((report) => {
            if (active) setStorageHealth(report);
          })
          .catch(() => {});
      } catch (err) {
        if (active) {
          setStorageError(
            err instanceof Error
              ? err.message
              : 'Failed to initialize permanent local storage.',
          );
        }
      } finally {
        if (active) {
          skipNextSnapshotSaveRef.current = true;
          setLocalReady(true);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [pushNotification]);

  // Keep windows safely inside viewport when browser window resizes or device rotates
  useEffect(() => {
    const onResize = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setWindows((prev) =>
        prev.map((w) => {
          if (w.isMaximized || w.snapEdge) return w;
          const clamped = clampBoundsToViewport(
            { x: w.x, y: w.y, width: w.width, height: w.height },
            vw,
            vh,
          );
          if (
            clamped.x === w.x &&
            clamped.y === w.y &&
            clamped.width === w.width &&
            clamped.height === w.height
          ) {
            return w;
          }
          return { ...w, ...clamped };
        }),
      );
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Monitor online/offline state for honest sync indicator
  useEffect(() => {
    const goOffline = () => setSyncStatus('offline');
    const goOnline = () => setSyncStatus((prev) => (prev === 'offline' ? (user ? 'synced' : 'local') : prev));
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, [user]);

  // Helper to apply a sanitized workspace snapshot consistently
  const applyWorkspaceSnapshot = useCallback((snap: WorkspaceSnapshot) => {
    skipNextSnapshotSaveRef.current = true;
    const maxZ = snap.windows.reduce((mx, w) => Math.max(mx, w.zIndex), 10);
    zCounter.current = maxZ;
    setWindows(snap.windows);
    setActiveWindowId(snap.activeWindowId);
    setDesktopIconPositions(snap.desktopIconPositions);
    setTaskbarPrefs(snap.taskbarPrefs);
    setWorkspaceVersion(snap.version);
    setLastSavedAt(snap.updatedAt);
    if (typeof snap.lisaSideOpen === 'boolean') {
      setLisaSideOpen(snap.lisaSideOpen);
    }
    void idbSaveWorkspaceSnapshot(snap);
  }, []);

  // Clock tick
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(id);
  }, []);

  // Apply theme, font scale, accent, and reduced motion attributes on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.setAttribute('data-accent', settings.accentColor);
    root.setAttribute('data-font-scale', settings.fontScale);
    root.setAttribute('data-reduced-motion', String(settings.reducedMotion));
  }, [settings.theme, settings.accentColor, settings.fontScale, settings.reducedMotion]);

  const performCloudBootstrap = useCallback(async () => {
    if (!navigator.onLine) {
      setSyncStatus('offline');
      return;
    }
    setSyncStatus('syncing');
    try {
      const res = await authFetch('/api/sync/bootstrap');
      if (!res.ok) throw new Error('Sync failed');
      const data = await res.json();

      if (data.settings) {
        const localSettings = await idbLoadSettings();
        const merged: OSSettings = {
          ...DEFAULT_SETTINGS,
          ...localSettings,
          ...data.settings,
          // Never wipe an existing local customWallpaper when cloud returns null
          customWallpaper: data.settings.customWallpaper ?? localSettings.customWallpaper ?? null,
        };
        setSettings(merged);
        await idbSaveSettings(merged);
      }

      // Fetch encrypted cloud binary file inventory as well
      let encryptedCloudFiles: OSFileNode[] = [];
      try {
        const stRes = await authFetch('/api/storage/files');
        if (stRes.ok) {
          const stJson = (await stRes.json()) as {
            files?: Array<{
              fileKey: string;
              filename: string;
              mimeType?: string;
              nodeType?: OSFileNode['type'];
              parentKey?: string | null;
              sizeBytes?: number;
              sha256Hash?: string;
              keyVersion?: string;
              status?: string;
              orgId?: number | null;
              updatedAt?: string;
              verifiedAt?: string | null;
            }>;
          };
          encryptedCloudFiles = (stJson.files ?? [])
            .filter((cf) => cf.status === 'ready')
            .map((cf) => ({
              id: cf.fileKey,
              parentId: cf.parentKey ?? null,
              name: cf.filename,
              type: classifyFileNodeType(cf.filename, cf.mimeType || ''),
              mimeType: cf.mimeType,
              sizeBytes: Number(cf.sizeBytes ?? 0),
              createdAt: cf.updatedAt || new Date().toISOString(),
              updatedAt: cf.updatedAt || new Date().toISOString(),
              storageLocation: 'cloud_encrypted' as const,
              orgId: cf.orgId ?? null,
              checksumSha256: cf.sha256Hash,
              cloudFileKey: cf.fileKey,
              cloudKeyVersion: cf.keyVersion,
              cloudVerifiedAt: cf.verifiedAt ?? undefined,
              cloudStatus: 'synced' as const,
              hasBlob: false,
              blobStatus: 'url_only' as const,
            }));
        } else {
          const errJson = await stRes.json().catch(() => ({}));
          setStorageError(
            errJson.error || `Could not refresh cloud file inventory (HTTP ${stRes.status}). Local files remain safe.`,
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Cloud file inventory unavailable.';
        setStorageError(`Cloud sync paused: ${msg} Local files remain safe on this device.`);
      }

      const localFiles = await idbLoadFiles();
      const cloudMetaFiles: OSFileNode[] = Array.isArray(data.files) ? data.files : [];
      const mergedFiles = mergeCloudAndLocalFiles(
        localFiles,
        mergeCloudAndLocalFiles(cloudMetaFiles, encryptedCloudFiles),
      );
      setFiles(mergedFiles);
      await idbSaveFiles(mergedFiles);
      void getStorageHealthReport(mergedFiles).then(setStorageHealth).catch(() => {});

      if (cloudMetaFiles.length === 0) {
        const syncable = localFiles
          .filter((f) => !f.hasBlob && (!f.content || (f.content.length < 250000 && !f.content.startsWith('data:') && !isTemporaryObjectUrl(f.content))))
          .slice(0, 40)
          .map((f) => ({
            clientKey: f.id,
            parentKey: f.parentId,
            name: f.name,
            nodeType: f.type,
            mimeType: f.mimeType ?? null,
            content: f.content ?? null,
            sizeBytes: f.sizeBytes,
            isPinned: Boolean(f.isPinned),
          }));
        if (syncable.length > 0) {
          await authFetch('/api/files/bulk', {
            method: 'POST',
            body: JSON.stringify({ files: syncable }),
          }).catch(() => {});
        }
      }

      if (Array.isArray(data.messages) && data.messages.length > 0) {
        setMessages(data.messages);
        await idbSaveMessages(data.messages);
      }
      // Restore cloud workspace snapshot safely — never overwrite newer cloud state with empty initial state
      if (data.workspaceSnapshot) {
        const cloudSnap = sanitizeWorkspaceSnapshot(
          data.workspaceSnapshot,
          window.innerWidth,
          window.innerHeight,
        );
        const localSnap = await idbLoadWorkspaceSnapshot(window.innerWidth, window.innerHeight);
        if (!localSnap || localSnap.windows.length === 0 || cloudSnap.version >= localSnap.version) {
          applyWorkspaceSnapshot(cloudSnap);
        } else if (cloudSnap.version > 0 && localSnap.version > 0 && cloudSnap.version !== localSnap.version) {
          setConflictSnapshot(cloudSnap);
          setSyncStatus('conflict');
          cloudHydratedRef.current = true;
          return;
        }
      }
      // Pull Business Center records if available
      try {
        const bizRes = await authFetch('/api/business/all');
        if (bizRes.ok) {
          const bizJson = (await bizRes.json()) as Partial<BusinessDataset>;
          const hasCloudBiz =
            (bizJson.customers?.length ?? 0) > 0 ||
            (bizJson.products?.length ?? 0) > 0 ||
            (bizJson.orders?.length ?? 0) > 0 ||
            (bizJson.expenses?.length ?? 0) > 0 ||
            (bizJson.employees?.length ?? 0) > 0 ||
            (bizJson.tasks?.length ?? 0) > 0;
          if (hasCloudBiz) {
            const mergedBiz: BusinessDataset = {
              customers: bizJson.customers ?? [],
              products: bizJson.products ?? [],
              stockLogs: bizJson.stockLogs ?? [],
              orders: bizJson.orders ?? [],
              expenses: bizJson.expenses ?? [],
              employees: bizJson.employees ?? [],
              tasks: bizJson.tasks ?? [],
            };
            setBusinessData(mergedBiz);
            await idbSaveBusinessData(mergedBiz);
          }
        }
      } catch {
        // keep local business data if cloud fetch fails
      }
      const syncedNow = new Date().toISOString();
      setLastSyncAt(syncedNow);
      await idbSaveMeta('last_sync_at', syncedNow).catch(() => {});
      cloudHydratedRef.current = true;
      setSyncStatus('synced');
    } catch {
      setSyncStatus(navigator.onLine ? 'error' : 'offline');
    }
  }, [applyWorkspaceSnapshot]);

  // Deterministic step 2: Firebase Auth listener waits until local IndexedDB init finishes
  useEffect(() => {
    if (!localReady) return;
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        cloudHydratedRef.current = false;
        setUser(null);
        setSyncStatus(navigator.onLine ? 'local' : 'offline');
        return;
      }
      setUser({
        uid: fbUser.uid,
        email: fbUser.email ?? '',
        displayName: fbUser.displayName,
        photoURL: fbUser.photoURL,
        emailVerified: fbUser.emailVerified,
        providerIds: fbUser.providerData.map((p) => p.providerId),
        lastSignInTime: fbUser.metadata.lastSignInTime ?? null,
      });
      await performCloudBootstrap();
    });
    return unsub;
  }, [localReady, performCloudBootstrap]);

  // Save workspace layout snapshot locally (always) and to cloud (when authenticated & hydrated)
  const saveWorkspaceNow = useCallback(
    async (opts?: { forceOverwrite?: boolean; notify?: boolean }) => {
      const nowIso = new Date().toISOString();
      const snapshot: WorkspaceSnapshot = {
        schemaVersion: WORKSPACE_SCHEMA_VERSION,
        version: workspaceVersion,
        updatedAt: nowIso,
        windows: windows.map(({ launchPayload: _lp, ...rest }) => rest),
        activeWindowId,
        desktopIconPositions,
        taskbarPrefs,
        lisaSideOpen,
      };
      const localRes = await idbSaveWorkspaceSnapshot(snapshot);
      if (localRes.ok) {
        setLastSavedAt(nowIso);
      } else if (opts?.notify) {
        pushNotification('Local Save Warning', localRes.error || 'Could not save workspace locally.');
      }

      if (!user || !cloudHydratedRef.current) {
        if (opts?.notify) {
          pushNotification('Workspace Saved', 'Desktop layout saved to this device.');
        }
        return;
      }
      if (!navigator.onLine) {
        setSyncStatus('offline');
        return;
      }
      try {
        const res = await authFetch('/api/workspace/snapshot', {
          method: 'PUT',
          body: JSON.stringify({
            schemaVersion: WORKSPACE_SCHEMA_VERSION,
            expectedVersion: workspaceVersion,
            forceOverwrite: Boolean(opts?.forceOverwrite),
            windows: snapshot.windows,
            activeWindowId: snapshot.activeWindowId,
            desktopIconPositions: snapshot.desktopIconPositions,
            taskbarPrefs: snapshot.taskbarPrefs,
            lisaSideOpen: snapshot.lisaSideOpen,
          }),
        });
        if (res.status === 409) {
          const body = await res.json();
          if (body.serverSnapshot) {
            setConflictSnapshot(
              sanitizeWorkspaceSnapshot(body.serverSnapshot, window.innerWidth, window.innerHeight),
            );
          }
          setSyncStatus('conflict');
          return;
        }
        if (!res.ok) throw new Error('Snapshot upload failed');
        const json = await res.json();
        setWorkspaceVersion(Number(json.version ?? workspaceVersion + 1));
        setLastSavedAt(String(json.updatedAt ?? nowIso));
        setConflictSnapshot(null);
        setSyncStatus('synced');
        if (opts?.notify) {
          pushNotification('Workspace Saved', `Desktop layout synced (v${json.version}).`);
        }
      } catch {
        setSyncStatus(navigator.onLine ? 'error' : 'offline');
      }
    },
    [
      activeWindowId,
      desktopIconPositions,
      lisaSideOpen,
      pushNotification,
      taskbarPrefs,
      user,
      windows,
      workspaceVersion,
    ],
  );

  // Debounced auto-save whenever open windows, layout, snap state, or desktop preferences change
  useEffect(() => {
    if (!localReady) return;
    if (skipNextSnapshotSaveRef.current) {
      skipNextSnapshotSaveRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void saveWorkspaceNow();
    }, 650);
    return () => window.clearTimeout(timer);
  }, [localReady, windows, activeWindowId, desktopIconPositions, taskbarPrefs, lisaSideOpen, saveWorkspaceNow]);

  const handleRestorePreviousSession = useCallback(async () => {
    if (user && navigator.onLine) {
      try {
        const res = await authFetch('/api/workspace/snapshot');
        if (res.ok) {
          const json = await res.json();
          if (json.snapshot) {
            applyWorkspaceSnapshot(
              sanitizeWorkspaceSnapshot(json.snapshot, window.innerWidth, window.innerHeight),
            );
            pushNotification('Session Restored', 'Loaded your saved cloud desktop layout.');
            return;
          }
        }
      } catch {
        // fall through to local snapshot
      }
    }
    const localSnap = await idbLoadWorkspaceSnapshot(window.innerWidth, window.innerHeight);
    if (localSnap && localSnap.windows.length > 0) {
      applyWorkspaceSnapshot(localSnap);
      pushNotification('Session Restored', 'Loaded your saved local desktop layout.');
    } else {
      pushNotification('No Saved Session', 'Open apps and save your workspace first.');
    }
  }, [applyWorkspaceSnapshot, pushNotification, user]);

  const handleResolveConflict = useCallback(
    (choice: 'server' | 'local') => {
      if (choice === 'server' && conflictSnapshot) {
        applyWorkspaceSnapshot(conflictSnapshot);
        setConflictSnapshot(null);
        setSyncStatus('synced');
        pushNotification('Conflict Resolved', 'Kept the newer server desktop layout.');
      } else {
        setConflictSnapshot(null);
        void saveWorkspaceNow({ forceOverwrite: true, notify: true });
      }
    },
    [applyWorkspaceSnapshot, conflictSnapshot, pushNotification, saveWorkspaceNow],
  );

  const updateSettings = useCallback(
    (patch: Partial<OSSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        void idbSaveSettings(next);
        if (user) {
          void authFetch('/api/settings', {
            method: 'PUT',
            body: JSON.stringify(patch),
          }).catch(() => setSyncStatus('error'));
        }
        return next;
      });
    },
    [user],
  );

  const openApp = useCallback(
    (appId: AppId, launchPayload?: Record<string, unknown>) => {
      setStartMenuOpen(false);
      setContextMenu(null);
      setSwitcherOpen(false);
      setNotificationsOpen(false);

      // On desktop, LISA can open inside its resizable side panel
      if (appId === 'lisa' && deviceMode === 'desktop') {
        setLisaSideOpen(true);
        return;
      }

      const def = APP_CATALOG.find((a) => a.id === appId);
      if (!def) return;

      setWindows((prev) => {
        const existing = prev.find((w) => w.appId === appId);
        const nextZ = ++zCounter.current;
        if (existing) {
          setActiveWindowId(existing.id);
          return prev.map((w) =>
            w.id === existing.id
              ? {
                  ...w,
                  isMinimized: false,
                  zIndex: nextZ,
                  launchPayload: launchPayload ?? w.launchPayload,
                }
              : w,
          );
        }
        const offset = (prev.length % 5) * 28;
        const wWidth = Math.min(def.defaultWidth, Math.max(320, window.innerWidth - 48));
        const wHeight = Math.min(def.defaultHeight, Math.max(280, window.innerHeight - 108));
        const newWin: WindowState = {
          id: `win-${appId}-${Date.now()}`,
          appId,
          title: def.name,
          x: Math.max(12, Math.round((window.innerWidth - wWidth) / 2) + offset - 30),
          y: Math.max(12, Math.round((window.innerHeight - 52 - wHeight) / 2) + offset - 20),
          width: wWidth,
          height: wHeight,
          zIndex: nextZ,
          isMinimized: false,
          isMaximized: false,
          snapEdge: null,
          launchPayload,
        };
        setActiveWindowId(newWin.id);
        return [...prev, newWin];
      });
    },
    [deviceMode],
  );

  const closeAppById = useCallback((appId: AppId) => {
    if (appId === 'lisa') setLisaSideOpen(false);
    setWindows((prev) => prev.filter((w) => w.appId !== appId));
  }, []);

  const focusWindow = useCallback((id: string) => {
    const nextZ = ++zCounter.current;
    setActiveWindowId(id);
    setWindows((prev) =>
      prev.map((w) => (w.id === id ? { ...w, zIndex: nextZ, isMinimized: false } : w)),
    );
  }, []);

  const persistFileCloud = useCallback(
    (node: OSFileNode) => {
      if (!user) return;
      if (node.hasBlob) return; // Binary blobs sync via encrypted /api/storage
      if (
        node.content &&
        (node.content.length > 380000 ||
          node.content.startsWith('data:') ||
          isTemporaryObjectUrl(node.content))
      ) {
        return;
      }
      void authFetch('/api/files', {
        method: 'PUT',
        body: JSON.stringify({
          clientKey: node.id,
          parentKey: node.parentId,
          name: node.name,
          nodeType: node.type,
          mimeType: node.mimeType ?? null,
          content: node.content ?? null,
          sizeBytes: node.sizeBytes,
          isPinned: Boolean(node.isPinned),
        }),
      }).catch(() => {});
    },
    [user],
  );

  const registerFileNode = useCallback(
    (node: OSFileNode) => {
      setFiles((prev) => {
        const idx = prev.findIndex((f) => f.id === node.id);
        const next =
          idx >= 0 ? prev.map((f) => (f.id === node.id ? node : f)) : [node, ...prev];
        void getStorageHealthReport(next).then(setStorageHealth).catch(() => {});
        return next;
      });
    },
    [],
  );

  const createFolder = useCallback(
    (name: string, parentId: string | null) => {
      const nowIso = new Date().toISOString();
      const node: OSFileNode = {
        id: makeFileId('folder'),
        parentId,
        name,
        type: 'folder',
        sizeBytes: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
        storageLocation: 'local_idb',
        ownerId: user?.uid ?? null,
      };
      void idbUpsertFile(node)
        .then(() => {
          setFiles((prev) => [node, ...prev]);
          persistFileCloud(node);
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : 'Failed to create folder.';
          setStorageError(msg);
          pushNotification('Storage Error', msg);
        });
    },
    [persistFileCloud, pushNotification, user?.uid],
  );

  const createFile = useCallback(
    (name: string, parentId: string | null, content = ''): OSFileNode => {
      const nowIso = new Date().toISOString();
      const node: OSFileNode = {
        id: makeFileId('doc'),
        parentId,
        name,
        type: 'text',
        mimeType: name.endsWith('.md') ? 'text/markdown' : 'text/plain',
        content,
        sizeBytes: new Blob([content]).size,
        createdAt: nowIso,
        updatedAt: nowIso,
        storageLocation: 'local_idb',
        ownerId: user?.uid ?? null,
      };
      setFiles((prev) => [node, ...prev]);
      void idbUpsertFile(node)
        .then(() => persistFileCloud(node))
        .catch((err) => {
          setFiles((prev) => prev.filter((f) => f.id !== node.id));
          const msg = err instanceof Error ? err.message : 'Failed to save file.';
          setStorageError(msg);
          pushNotification('Storage Error', msg);
        });
      return node;
    },
    [persistFileCloud, pushNotification, user?.uid],
  );

  const saveFile = useCallback(
    (updated: OSFileNode) => {
      void idbUpsertFile(updated)
        .then(() => {
          setFiles((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
          persistFileCloud(updated);
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : 'Failed to update file.';
          setStorageError(msg);
          pushNotification('Storage Error', msg);
        });
    },
    [persistFileCloud, pushNotification],
  );

  const deleteFile = useCallback(
    (id: string, force = false) => {
      const target = files.find((f) => f.id === id);
      if (!target) return;
      if (isFileProtectedAsWallpaper(id, settings.customWallpaper) && !force) {
        pushNotification(
          'Protected wallpaper file',
          `"${target.name}" is currently used as your active wallpaper. Confirm deletion inside Files or unselect it first.`,
        );
        return;
      }

      // Collect recursive descendant IDs if deleting a folder
      const idsToDelete = new Set<string>([id]);
      const queue = [id];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const f of files) {
          if (f.parentId === cur && !idsToDelete.has(f.id)) {
            idsToDelete.add(f.id);
            if (f.type === 'folder') queue.push(f.id);
          }
        }
      }

      const nodesToDelete = files.filter((f) => idsToDelete.has(f.id));
      void idbDeleteFilesBatch(Array.from(idsToDelete))
        .then(() => {
          setFiles((prev) => {
            const next = prev.filter((f) => !idsToDelete.has(f.id));
            void getStorageHealthReport(next).then(setStorageHealth).catch(() => {});
            return next;
          });
          if (force && isFileProtectedAsWallpaper(id, settings.customWallpaper)) {
            updateSettings({ customWallpaper: null });
          }
          if (user) {
            for (const item of nodesToDelete) {
              void authFetch(`/api/files/${encodeURIComponent(item.id)}`, {
                method: 'DELETE',
              }).catch(() => {});
              if (item.cloudFileKey) {
                void authFetch(
                  `/api/storage/files/${encodeURIComponent(item.cloudFileKey)}?force=${force ? 'true' : 'false'}`,
                  { method: 'DELETE' },
                ).catch(() => {});
              }
            }
          }
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : 'Failed to delete file.';
          setStorageError(msg);
          pushNotification('Storage Error', msg);
        });
    },
    [files, pushNotification, settings.customWallpaper, updateSettings, user],
  );

  const copyFile = useCallback(
    async (source: OSFileNode, targetParentId: string | null) => {
      try {
        const copied = await copyFileRecordWithBlob(source, targetParentId, user?.uid ?? null);
        registerFileNode(copied);
        pushNotification('File copied', `Created "${copied.name}".`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not copy file.';
        setStorageError(msg);
        pushNotification('Copy Failed', msg);
      }
    },
    [pushNotification, registerFileNode, user?.uid],
  );

  const togglePinFile = useCallback(
    (id: string) => {
      const existing = files.find((f) => f.id === id);
      if (!existing) return;
      const next = { ...existing, isPinned: !existing.isPinned };
      void idbUpsertFile(next)
        .then(() => {
          setFiles((prev) => prev.map((f) => (f.id === id ? next : f)));
          persistFileCloud(next);
        })
        .catch((err) => {
          setStorageError(err instanceof Error ? err.message : 'Could not update pin state.');
        });
    },
    [files, persistFileCloud],
  );

  const importFiles = useCallback(
    async (list: FileList, parentId: string | null) => {
      const incoming = Array.from(list);
      if (incoming.length === 0) return;
      setStorageError(null);
      const savedNodes: OSFileNode[] = [];
      let duplicateCount = 0;

      try {
        for (let i = 0; i < incoming.length; i++) {
          const file = incoming[i];
          setImportProgress({
            label: `Saving ${file.name} (${i + 1}/${incoming.length})`,
            pct: 10,
          });
          const saved = await saveImportedBlob({
            blob: file,
            filename: file.name,
            mimeType: file.type,
            parentId,
            ownerId: user?.uid ?? null,
            onProgress: (pct) => {
              setImportProgress({
                label: `Saving ${file.name} (${i + 1}/${incoming.length})`,
                pct,
              });
            },
          });

          const dup = detectDuplicateFile(files, {
            name: saved.node.name,
            sizeBytes: saved.node.sizeBytes,
            checksumSha256: saved.node.checksumSha256,
          });
          if (dup) duplicateCount++;

          savedNodes.push(saved.node);
          // Only commit to visible state AFTER atomic IndexedDB transaction succeeded
          setFiles((prev) => [saved.node, ...prev]);
        }

        const nextSnapshot = [...savedNodes, ...files];
        void getStorageHealthReport(nextSnapshot).then(setStorageHealth).catch(() => {});
        pushNotification(
          'Files saved permanently',
          duplicateCount > 0
            ? `Saved ${savedNodes.length} file(s) to IndexedDB (${duplicateCount} matched an existing file checksum/name).`
            : `Saved ${savedNodes.length} file(s) with integrity checksums to permanent local storage.`,
        );
      } catch (err) {
        const storageErr =
          err instanceof StorageError
            ? err
            : new Error(err instanceof Error ? err.message : 'File import failed.');
        setStorageError(storageErr.message);
        pushNotification('Import failed', storageErr.message);
      } finally {
        setImportProgress(null);
      }
    },
    [files, pushNotification, user?.uid],
  );

  const openFileNode = useCallback(
    (node: OSFileNode) => {
      const touched: OSFileNode = {
        ...node,
        lastOpenedAt: new Date().toISOString(),
      };
      saveFile(touched);
      if (node.type === 'image') {
        openApp('images', { fileId: node.id });
      } else if (node.type === 'audio' || node.type === 'video') {
        openApp('media', { fileId: node.id });
      } else if (node.type === 'pdf' || node.type === 'document' || node.type === 'binary') {
        openApp('files');
      } else {
        openApp('editor', { fileId: node.id });
      }
    },
    [openApp, saveFile],
  );

  // Storage health, encrypted backup, restore & export handlers
  const handleRequestPersist = useCallback(async () => {
    const res = await requestPersistentStorage();
    const report = await getStorageHealthReport(files);
    setStorageHealth(report);
    pushNotification(
      'Persistent Storage',
      res.persisted
        ? 'Browser granted persistent storage protection for local files.'
        : 'Persistent storage request was not granted by the browser. Use Backup or Export All for extra safety.',
    );
  }, [files, pushNotification]);

  const handleBackupNow = useCallback(async () => {
    if (!user) {
      pushNotification('Sign in required', 'Sign in inside Settings to run encrypted cloud backups.');
      return;
    }
    setStorageError(null);
    const candidates = files.filter((f) => f.type !== 'folder' && f.type !== 'link' && (f.hasBlob || f.type === 'text'));
    if (candidates.length === 0) {
      pushNotification('Backup skipped', 'No local files found to back up.');
      return;
    }

    setStorageError(null);
    setSyncStatus('syncing');
    let okCount = 0;
    let failCount = 0;
    let completed = 0;
    const errorDetails: string[] = [];
    try {
      await runWithConcurrency(candidates, 2, async (node) => {
        registerFileNode({
          ...node,
          cloudStatus: node.cloudStatus === 'failed' ? 'retrying' : 'pending',
          lastSyncError: undefined,
        });
        setImportProgress({
          label: `Encrypting & backing up ${node.name} (${completed + 1}/${candidates.length})`,
          pct: Math.round((completed / candidates.length) * 90) + 5,
        });
        const res = await uploadFileToEncryptedCloud(node, {
          isRetry: node.cloudStatus === 'failed',
          isWallpaper: isFileProtectedAsWallpaper(node.id, settings.customWallpaper),
          onStatusChange: (status, detail) => {
            registerFileNode({
              ...node,
              cloudStatus: status,
              lastSyncError: detail,
            });
          },
          onProgress: (pct) => {
            setImportProgress({
              label: `Backing up ${node.name} (${Math.min(candidates.length, completed + 1)}/${candidates.length})`,
              pct: Math.min(95, Math.round(((completed + pct / 100) / candidates.length) * 95)),
            });
          },
        });
        completed++;
        if (res.ok) {
          okCount++;
          registerFileNode({
            ...node,
            cloudFileKey: res.fileKey,
            cloudKeyVersion: res.keyVersion,
            cloudVerifiedAt: res.verifiedAt,
            cloudStatus: 'synced',
            storageLocation: node.hasBlob ? 'hybrid' : 'cloud_encrypted',
            lastSyncError: undefined,
          });
        } else {
          failCount++;
          errorDetails.push(`${node.name}: ${res.error || 'Upload failed'}`);
          registerFileNode({
            ...node,
            cloudStatus: 'failed',
            lastSyncError: res.error || 'Upload failed',
          });
        }
      });

      const verifyRes = await authFetch('/api/storage/backup/verify', { method: 'POST' });
      const verifyJson = (await verifyRes.json().catch(() => null)) as {
        ok?: boolean;
        verifiedCount?: number;
        failedCount?: number;
        error?: string;
      } | null;
      const queue = await idbLoadSyncQueue().catch(() => []);
      setFailedUploads(queue);

      const verifiedOk = didBackupVerifySucceed(failCount, verifyRes.ok, verifyJson);
      if (verifiedOk) {
        const ts = new Date().toISOString();
        setLastBackupAt(ts);
        setLastSyncAt(ts);
        setSyncStatus('synced');
        await idbSaveMeta('last_backup_at', ts).catch(() => {});
        await idbSaveMeta('last_sync_at', ts).catch(() => {});
        pushNotification(
          'Backup verified',
          `Encrypted and verified ${okCount} file(s) in cloud storage.`,
        );
      } else {
        setSyncStatus('error');
        const verifyErr =
          !verifyRes.ok
            ? verifyJson?.error || `Verification request failed (HTTP ${verifyRes.status}).`
            : verifyJson && typeof verifyJson.failedCount === 'number' && verifyJson.failedCount > 0
              ? `${verifyJson.failedCount} cloud file(s) failed integrity verification.`
              : null;
        const summaryParts = [...errorDetails];
        if (verifyErr) summaryParts.push(verifyErr);
        const summary =
          summaryParts.length > 0
            ? summaryParts.slice(0, 3).join(' · ')
            : `${okCount} succeeded, ${failCount} failed. Check retry queue in Storage Health.`;
        setStorageError(`Backup finished with errors: ${summary}`);
        pushNotification(
          'Backup finished with warnings',
          `${okCount} succeeded, ${failCount} failed${verifyErr ? ` · ${verifyErr}` : ''}`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Backup failed.';
      setSyncStatus(navigator.onLine ? 'error' : 'offline');
      setStorageError(msg);
      pushNotification('Backup failed', msg);
    } finally {
      setImportProgress(null);
    }
  }, [files, pushNotification, registerFileNode, settings.customWallpaper, user]);

  const handleRestoreFromCloud = useCallback(async () => {
    if (!user) {
      pushNotification('Sign in required', 'Sign in inside Settings to restore from encrypted cloud backup.');
      return;
    }
    setStorageError(null);
    try {
      setImportProgress({ label: 'Checking cloud backup inventory…', pct: 10 });
      const res = await authFetch('/api/storage/files');
      if (!res.ok) throw new Error('Could not load cloud backup list.');
      const json = (await res.json()) as {
        files?: Array<{
          fileKey: string;
          filename: string;
          mimeType?: string;
          parentKey?: string | null;
          sha256Hash?: string;
          orgId?: number | null;
          status?: string;
        }>;
      };
      const ready = (json.files ?? []).filter((f) => f.status === 'ready');
      let restored = 0;
      let failed = 0;
      const restoreErrors: string[] = [];

      for (let i = 0; i < ready.length; i++) {
        const cf = ready[i];
        const existingLocal = await getFileBlob(cf.fileKey);
        if (existingLocal) continue;

        setImportProgress({
          label: `Restoring ${cf.filename} (${i + 1}/${ready.length})`,
          pct: 20,
        });
        const dl = await downloadFileFromEncryptedCloud(
          cf.fileKey,
          {
            id: cf.fileKey,
            filename: cf.filename,
            mimeType: cf.mimeType,
            parentId: cf.parentKey ?? null,
            sha256Hash: cf.sha256Hash,
            orgId: cf.orgId ?? null,
            ownerId: user.uid,
          },
          (pct) => {
            setImportProgress({
              label: `Restoring ${cf.filename} (${i + 1}/${ready.length})`,
              pct,
            });
          },
        );
        if (dl.ok && dl.node) {
          restored++;
          registerFileNode(dl.node);
        } else {
          failed++;
          restoreErrors.push(`${cf.filename}: ${dl.error || 'Download failed'}`);
        }
      }

      const report = await getStorageHealthReport(files);
      setStorageHealth(report);
      if (failed > 0) {
        setSyncStatus('error');
        setStorageError(`Restore completed with errors: ${restoreErrors.slice(0, 3).join(' · ')}`);
      }
      pushNotification(
        failed > 0 ? 'Cloud restore finished with errors' : 'Cloud restore complete',
        restored > 0 || failed > 0
          ? `Restored ${restored} file(s) with checksum verification (${failed} failed).`
          : 'All backed-up cloud files are already present on this device.',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cloud restore failed.';
      setStorageError(msg);
      pushNotification('Restore failed', msg);
    } finally {
      setImportProgress(null);
    }
  }, [files, pushNotification, registerFileNode, user]);

  const handleExportAll = useCallback(async () => {
    const exportable = files.filter((f) => f.type !== 'folder' && f.type !== 'link');
    if (exportable.length === 0) {
      pushNotification('Export skipped', 'No files available to export.');
      return;
    }
    let exported = 0;
    for (const node of exportable) {
      const res = await exportNodeToDevice(node, true);
      if (res.saved) exported++;
    }
    pushNotification('Export complete', `Triggered download for ${exported} file(s).`);
  }, [files, pushNotification]);

  const handleRetryFailedUpload = useCallback(
    async (entry: FailedUploadEntry) => {
      if (!user) {
        pushNotification('Sign in required', 'Sign in to retry cloud uploads.');
        return;
      }
      const node = files.find((f) => f.id === entry.fileId);
      if (!node) {
        await idbRemoveSyncQueueEntry(entry.id).catch(() => {});
        setFailedUploads((prev) => prev.filter((q) => q.id !== entry.id));
        return;
      }
      registerFileNode({
        ...node,
        cloudStatus: 'retrying',
        lastSyncError: undefined,
      });
      setSyncStatus('syncing');
      setImportProgress({ label: `Retrying ${node.name}…`, pct: 10 });
      const res = await uploadFileToEncryptedCloud(node, {
        isRetry: true,
        orgId: entry.orgId ?? null,
        isWallpaper: isFileProtectedAsWallpaper(node.id, settings.customWallpaper),
        onProgress: (pct) => setImportProgress({ label: `Retrying ${node.name}…`, pct }),
      });
      setImportProgress(null);
      const queue = await idbLoadSyncQueue().catch(() => []);
      setFailedUploads(queue);
      if (res.ok) {
        const ts = new Date().toISOString();
        setLastSyncAt(ts);
        await idbSaveMeta('last_sync_at', ts).catch(() => {});
        if (queue.length === 0) {
          setStorageError(null);
          setSyncStatus('synced');
        }
        registerFileNode({
          ...node,
          cloudFileKey: res.fileKey,
          cloudKeyVersion: res.keyVersion,
          cloudVerifiedAt: res.verifiedAt,
          cloudStatus: 'synced',
          storageLocation: node.hasBlob ? 'hybrid' : 'cloud_encrypted',
          lastSyncError: undefined,
        });
        pushNotification('Upload succeeded', `"${node.name}" is now backed up and verified.`);
      } else {
        const errMsg = res.error || 'Still unable to upload file.';
        setSyncStatus('error');
        setStorageError(`Retry failed for "${node.name}": ${errMsg}`);
        registerFileNode({
          ...node,
          cloudStatus: 'failed',
          lastSyncError: errMsg,
        });
        pushNotification('Retry failed', errMsg);
      }
    },
    [files, pushNotification, registerFileNode, settings.customWallpaper, user],
  );

  // Browser bookmarks & history handlers
  const addBookmark = useCallback((title: string, url: string) => {
    setBookmarks((prev) => {
      if (prev.some((b) => b.url === url)) return prev;
      const next: BrowserBookmark[] = [
        {
          id: makeFileId('bm'),
          title: title || url,
          url,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ];
      void idbSaveBookmarks(next);
      return next;
    });
  }, []);

  const removeBookmark = useCallback((id: string) => {
    setBookmarks((prev) => {
      const next = prev.filter((b) => b.id !== id);
      void idbSaveBookmarks(next);
      return next;
    });
  }, []);

  const recordHistory = useCallback((title: string, url: string) => {
    setBrowserHistory((prev) => {
      const entry: BrowserHistoryEntry = {
        id: makeFileId('bh'),
        title: title || url,
        url,
        visitedAt: new Date().toISOString(),
      };
      const next = [entry, ...prev.filter((h) => h.url !== url)].slice(0, 120);
      void idbSaveBrowserHistory(next);
      return next;
    });
  }, []);

  const clearBrowserHistory = useCallback(() => {
    setBrowserHistory([]);
    void idbSaveBrowserHistory([]);
  }, []);

  // Download Manager handlers (OS Internal Files + Real Device export)
  const upsertDownloadState = useCallback((item: DownloadItem) => {
    setDownloads((prev) => {
      const idx = prev.findIndex((d) => d.id === item.id);
      const next =
        idx >= 0 ? prev.map((d) => (d.id === item.id ? item : d)) : [item, ...prev];
      return next;
    });
    void idbSaveDownload(item);
  }, []);

  const runDownloadStream = useCallback(
    async (
      item: DownloadItem,
      opts: { resumeFrom?: number; suggestedName?: string } = {},
    ) => {
      const id = item.id;
      const cleanUrl = item.url;
      const resumeOffset = opts.resumeFrom ?? 0;
      const existingPartial =
        resumeOffset > 0 ? downloadPartialRef.current.get(id) : undefined;
      const chunks: Uint8Array[] = existingPartial ? [...existingPartial.chunks] : [];
      let received = existingPartial ? existingPartial.received : 0;

      const controller = new AbortController();
      downloadControllersRef.current.set(id, controller);

      downloadPartialRef.current.set(id, {
        chunks,
        received,
        filename: item.filename,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        url: cleanUrl,
        paused: false,
      });

      upsertDownloadState({
        ...item,
        status: 'in_progress',
        error: undefined,
      });

      try {
        const headers: Record<string, string> = {};
        if (resumeOffset > 0) {
          headers['Range'] = `bytes=${resumeOffset}-`;
        }
        const res = await fetch(
          `/api/browser/fetch-download?url=${encodeURIComponent(cleanUrl)}`,
          { signal: controller.signal, headers },
        );
        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(
            errJson.error || `Server responded with status ${res.status}`,
          );
        }

        const mimeType =
          res.headers.get('content-type') || item.mimeType || 'application/octet-stream';
        const headerFilenameRaw = res.headers.get('x-download-filename');
        let decodedHeaderName = '';
        if (headerFilenameRaw) {
          try {
            decodedHeaderName = decodeURIComponent(headerFilenameRaw);
          } catch {
            decodedHeaderName = headerFilenameRaw;
          }
        }
        const disp = res.headers.get('content-disposition') || '';
        const matchName = /filename="?([^";]+)"?/i.exec(disp);
        const filename = sanitizeDownloadFilename(
          opts.suggestedName?.trim() ||
            decodedHeaderName ||
            matchName?.[1] ||
            item.filename ||
            guessFilename(cleanUrl, mimeType),
        );
        const supportsRange =
          (res.headers.get('accept-ranges') || '').toLowerCase() === 'bytes' ||
          res.status === 206;

        // If server ignored Range (200 instead of 206), reset partial buffer honestly
        if (resumeOffset > 0 && res.status === 200) {
          chunks.length = 0;
          received = 0;
        }

        const contentLen = Number(res.headers.get('content-length') || 0);
        const totalSize =
          res.status === 206 && contentLen > 0
            ? received + contentLen
            : contentLen > 0
              ? contentLen
              : item.sizeBytes;

        if (res.body) {
          const reader = res.body.getReader();
          let lastEmit = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              received += value.byteLength;
              const pRec = downloadPartialRef.current.get(id);
              if (pRec) {
                pRec.chunks = chunks;
                pRec.received = received;
                pRec.filename = filename;
                pRec.mimeType = mimeType;
                pRec.sizeBytes = totalSize || received;
              }
              const now = Date.now();
              if (now - lastEmit > 140) {
                lastEmit = now;
                upsertDownloadState({
                  ...item,
                  filename,
                  mimeType,
                  sizeBytes: totalSize || received,
                  receivedBytes: received,
                  supportsRange,
                  status: 'in_progress',
                });
              }
            }
          }
        } else {
          const buf = new Uint8Array(await res.arrayBuffer());
          chunks.push(buf);
          received += buf.byteLength;
        }

        const blob = new Blob(chunks as BlobPart[], { type: mimeType });
        const sha256 = await computeBlobSha256(blob).catch(() => undefined);
        const saved = await saveImportedBlob({
          blob,
          filename,
          mimeType,
          parentId: DOWNLOADS_FOLDER_ID,
          sourceUrl: cleanUrl,
          ownerId: user?.uid ?? null,
        });
        registerFileNode(saved.node);
        downloadPartialRef.current.delete(id);

        upsertDownloadState({
          ...item,
          filename,
          mimeType,
          sizeBytes: blob.size,
          receivedBytes: blob.size,
          supportsRange,
          sha256,
          status: 'completed',
          fileNodeId: saved.node.id,
          storageLocationLabel: `Files / Downloads / ${saved.node.name}`,
          error: undefined,
        });
        pushNotification(
          'Download completed',
          `Saved "${saved.node.name}" permanently to OS Files → Downloads.`,
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          const pRec = downloadPartialRef.current.get(id);
          if (pRec?.paused) {
            upsertDownloadState({
              ...item,
              filename: pRec.filename,
              mimeType: pRec.mimeType,
              sizeBytes: pRec.sizeBytes || pRec.received,
              receivedBytes: pRec.received,
              supportsRange: true,
              status: 'paused',
            });
          } else {
            downloadPartialRef.current.delete(id);
            upsertDownloadState({
              ...item,
              status: 'cancelled',
              error: 'Cancelled by user.',
            });
          }
        } else {
          downloadPartialRef.current.delete(id);
          const isQuota =
            (err instanceof DOMException && err.name === 'QuotaExceededError') ||
            (err instanceof Error && /quota|storage full/i.test(err.message));
          const msg = isQuota
            ? 'Not enough browser storage space to save this file. Delete unused files in Files app and retry.'
            : err instanceof Error
              ? err.message
              : 'Download failed.';
          upsertDownloadState({
            ...item,
            status: 'failed',
            error: msg,
          });
          pushNotification('Download failed', msg);
        }
      } finally {
        downloadControllersRef.current.delete(id);
      }
    },
    [pushNotification, registerFileNode, upsertDownloadState, user?.uid],
  );

  const startDownload = useCallback(
    (rawUrl: string, suggestedName?: string) => {
      let cleanUrl = rawUrl.trim();
      if (!/^https?:\/\//i.test(cleanUrl)) {
        cleanUrl = `https://${cleanUrl}`;
      }
      if (!isSafeHttpUrl(cleanUrl)) {
        pushNotification('Download blocked', `Only valid HTTP/HTTPS URLs are supported.`);
        return;
      }

      const dupCheck = detectDuplicateDownload(downloads, cleanUrl);
      if (dupCheck.duplicate && dupCheck.inProgress) {
        pushNotification(
          'Already downloading',
          `"${dupCheck.existingFilename}" is already downloading.`,
        );
        return;
      }
      if (dupCheck.duplicate && !dupCheck.inProgress) {
        pushNotification(
          'Duplicate notice',
          `"${dupCheck.existingFilename}" is already in Downloads — saving a fresh copy if requested.`,
        );
      }

      const id = makeFileId('dl');
      const initialName = sanitizeDownloadFilename(
        suggestedName?.trim() || guessFilename(cleanUrl, ''),
      );
      const initialItem: DownloadItem = {
        id,
        filename: initialName,
        url: cleanUrl,
        mimeType: 'application/octet-stream',
        sizeBytes: 0,
        receivedBytes: 0,
        status: 'in_progress',
        storageLocationLabel: `Files / Downloads / ${initialName}`,
        createdAt: new Date().toISOString(),
      };
      upsertDownloadState(initialItem);
      void runDownloadStream(initialItem, { suggestedName });
    },
    [downloads, pushNotification, runDownloadStream, upsertDownloadState],
  );

  const pauseDownload = useCallback((id: string) => {
    const pRec = downloadPartialRef.current.get(id);
    if (pRec) {
      pRec.paused = true;
    }
    downloadControllersRef.current.get(id)?.abort();
  }, []);

  const resumeDownload = useCallback(
    (id: string) => {
      const target = downloads.find((d) => d.id === id);
      const pRec = downloadPartialRef.current.get(id);
      if (!target || !pRec) return;
      pRec.paused = false;
      void runDownloadStream(target, { resumeFrom: pRec.received });
    },
    [downloads, runDownloadStream],
  );

  const retryDownload = useCallback(
    (id: string) => {
      const target = downloads.find((d) => d.id === id);
      if (!target) return;
      downloadPartialRef.current.delete(id);
      void runDownloadStream(
        { ...target, receivedBytes: 0, status: 'in_progress', error: undefined },
        { resumeFrom: 0 },
      );
    },
    [downloads, runDownloadStream],
  );

  const cancelDownload = useCallback((id: string) => {
    const pRec = downloadPartialRef.current.get(id);
    if (pRec) pRec.paused = false;
    downloadControllersRef.current.get(id)?.abort();
  }, []);

  const removeDownload = useCallback((id: string) => {
    const pRec = downloadPartialRef.current.get(id);
    if (pRec) pRec.paused = false;
    downloadControllersRef.current.get(id)?.abort();
    downloadPartialRef.current.delete(id);
    setDownloads((prev) => prev.filter((d) => d.id !== id));
    void idbDeleteDownload(id);
  }, []);

  const saveDownloadToDevice = useCallback(
    async (item: DownloadItem) => {
      const node = item.fileNodeId
        ? files.find((f) => f.id === item.fileNodeId)
        : undefined;
      const result = node
        ? await exportNodeToDevice(node, true)
        : await saveBlobToDevice(new Blob([]), item.filename, true);
      if (result.saved) {
        upsertDownloadState({ ...item, savedToDevice: true });
      }
      pushNotification('Device Save', result.message);
    },
    [files, pushNotification, upsertDownloadState],
  );

  // Business Center persistence handlers (IndexedDB + Cloud SQL when signed in)
  const saveBusinessRecord = useCallback(
    <K extends BizCollectionKey>(
      collection: K,
      record: BusinessDataset[K][number],
    ) => {
      setBusinessData((prev) => {
        const list = prev[collection] as Array<{ id: string }>;
        const exists = list.some((r) => r.id === record.id);
        const updatedList = exists
          ? list.map((r) => (r.id === record.id ? record : r))
          : [record, ...list];
        const next: BusinessDataset = {
          ...prev,
          [collection]: updatedList,
        };
        void idbSaveBusinessData(next);
        return next;
      });
      if (user) {
        let payload: unknown = record;
        if (collection === 'orders') {
          const ord = record as BizOrder;
          const taxRate =
            ord.subtotalCents > 0
              ? Math.min(0.5, Math.max(0, ord.taxCents / ord.subtotalCents))
              : 0;
          payload = { ...ord, taxRate };
        }
        void authFetch(`/api/business/${collection}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        }).catch(() => {});
      }
    },
    [user],
  );

  const deleteBusinessRecord = useCallback(
    (collection: BizCollectionKey, id: string) => {
      setBusinessData((prev) => {
        const list = prev[collection] as Array<{ id: string }>;
        const next: BusinessDataset = {
          ...prev,
          [collection]: list.filter((r) => r.id !== id),
        };
        void idbSaveBusinessData(next);
        return next;
      });
      if (user) {
        void authFetch(
          `/api/business/${collection}/${encodeURIComponent(id)}`,
          { method: 'DELETE' },
        ).catch(() => {});
      }
    },
    [user],
  );

  const addStockLog = useCallback(
    (log: BizStockLog, updatedProduct: BizProduct) => {
      setBusinessData((prev) => {
        const next: BusinessDataset = {
          ...prev,
          products: prev.products.map((p) =>
            p.id === updatedProduct.id ? updatedProduct : p,
          ),
          stockLogs: [log, ...prev.stockLogs].slice(0, 100),
        };
        void idbSaveBusinessData(next);
        return next;
      });
      if (user) {
        void authFetch('/api/business/products', {
          method: 'PUT',
          body: JSON.stringify(updatedProduct),
        }).catch(() => {});
        void authFetch('/api/business/stock-log', {
          method: 'POST',
          body: JSON.stringify({
            productId: log.productId,
            productName: log.productName,
            delta: log.delta,
            reason: log.reason,
          }),
        }).catch(() => {});
      }
    },
    [user],
  );

  const loadSampleBusinessData = useCallback(() => {
    const sample = createSampleBusinessDataset();
    setBusinessData(sample);
    void idbSaveBusinessData(sample);
    pushNotification(
      'Sample data loaded',
      'Demo Business Center records are clearly marked as Sample.',
    );
  }, [pushNotification]);

  const saveBusinessReportToFiles = useCallback(
    (title: string, content: string) => {
      const node = createFile(title, 'folder-notes', content);
      openApp('editor', { fileId: node.id });
    },
    [createFile, openApp],
  );

  // Execute allowlisted LISA workspace actions safely
  const applyLisaAction = useCallback(
    (action: LisaActionCommand) => {
      switch (action.type) {
        case 'open_app':
          if (action.appId) openApp(action.appId);
          break;
        case 'close_app':
          if (action.appId) closeAppById(action.appId);
          break;
        case 'set_theme':
          if (action.theme) updateSettings({ theme: action.theme });
          break;
        case 'set_wallpaper':
          if (action.wallpaperId) {
            const wp = WALLPAPERS.find((w) => w.id === action.wallpaperId);
            updateSettings({
              wallpaperId: action.wallpaperId,
              ...(wp ? { theme: wp.themeHint } : {}),
            });
          }
          break;
        case 'create_note':
          if (action.title) {
            const created = createFile(
              action.title,
              'folder-notes',
              action.content ?? '',
            );
            openApp('editor', { fileId: created.id });
          }
          break;
        case 'create_folder':
          if (action.folderName) createFolder(action.folderName, null);
          break;
        case 'search_workspace':
          if (action.query) openApp('search', { query: action.query });
          break;
        case 'delete_file':
          if (action.fileName) {
            const target = files.find(
              (f) => f.name.toLowerCase() === action.fileName!.toLowerCase(),
            );
            if (target) {
              deleteFile(target.id);
              pushNotification('File deleted', `Removed "${target.name}" (approved).`);
            } else {
              pushNotification(
                'Delete skipped',
                `Could not find "${action.fileName}" in workspace.`,
              );
            }
          }
          break;
        case 'create_business_report': {
          const title = (action.title || `Business-Report-${Date.now()}`).endsWith('.md')
            ? action.title || `Business-Report-${Date.now()}.md`
            : `${action.title || `Business-Report-${Date.now()}`}.md`;
          const body =
            action.content ||
            `# ${action.title || 'Business Report'}\n\nGenerated via LISA AI.\nCustomers: ${businessData.customers.length}\nOrders: ${businessData.orders.length}\nProducts: ${businessData.products.length}\nExpenses: ${businessData.expenses.length}\n`;
          const created = createFile(title, 'folder-notes', body);
          openApp('editor', { fileId: created.id });
          pushNotification('Report created', `Saved "${title}" to OS Files.`);
          break;
        }
        default:
          break;
      }
    },
    [
      openApp,
      closeAppById,
      updateSettings,
      createFile,
      createFolder,
      files,
      deleteFile,
      pushNotification,
      businessData,
    ],
  );

  const approveLisaAction = useCallback(
    (messageId: string, actionIndex: number, action: LisaActionCommand) => {
      setMessages((prev) => {
        const next = prev.map((m) => {
          if (m.id !== messageId || !m.actions) return m;
          const updatedActions = m.actions.map((a, idx) =>
            idx === actionIndex ? { ...a, approvalStatus: 'approved' as const } : a,
          );
          return { ...m, actions: updatedActions };
        });
        void idbSaveMessages(next);
        return next;
      });
      applyLisaAction(action);
    },
    [applyLisaAction],
  );

  const rejectLisaAction = useCallback((messageId: string, actionIndex: number) => {
    setMessages((prev) => {
      const next = prev.map((m) => {
        if (m.id !== messageId || !m.actions) return m;
        const updatedActions = m.actions.map((a, idx) =>
          idx === actionIndex ? { ...a, approvalStatus: 'rejected' as const } : a,
        );
        return { ...m, actions: updatedActions };
      });
      void idbSaveMessages(next);
      return next;
    });
  }, []);

  const sendLisaMessage = useCallback(
    async (prompt: string, attachedFile?: OSFileNode | null) => {
      const userContent = attachedFile
        ? `[Attached: ${attachedFile.name}]\n${prompt}`
        : prompt;
      const userMsg: LisaMessage = {
        id: `m-u-${Date.now()}`,
        role: 'user',
        content: userContent,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => {
        const next = [...prev, userMsg];
        void idbSaveMessages(next);
        return next;
      });
      setLisaBusy(true);
      setLisaError(null);

      try {
        await auth.authStateReady();
        if (!auth.currentUser) {
          throw new Error(
            'Please sign in with Google in Settings before using LISA AI. This keeps your AI quota and chat history private.',
          );
        }
        const contextSummary = `Current theme: ${settings.theme}. Wallpaper: ${settings.wallpaperId}. Device layout: ${deviceMode}. Recent files: ${files
          .slice(0, 8)
          .map((f) => f.name)
          .join(', ')}. Business records: ${businessData.customers.length} customers, ${businessData.orders.length} orders, ${businessData.products.length} products.`;

        const res = await authFetch('/api/lisa/chat', {
          method: 'POST',
          body: JSON.stringify({
            prompt,
            modelMode: settings.lisaModel,
            language: settings.lisaLanguage,
            history: messages.slice(-12).map((m) => ({
              role: m.role,
              content: m.content,
            })),
            contextSummary,
            attachedDocument: attachedFile
              ? {
                  name: attachedFile.name,
                  content: (attachedFile.content ?? '').slice(0, 14000),
                }
              : null,
            persist: Boolean(user),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 401) {
            throw new Error('Your session expired. Please sign in again in Settings.');
          }
          if (res.status === 429) {
            throw new Error(
              data.error || 'AI daily quota or rate limit reached. Please try again later.',
            );
          }
          throw new Error(data.error || 'LISA could not complete that request.');
        }

        const actions: LisaActionCommand[] = Array.isArray(data.actions)
          ? data.actions.map((a: LisaActionCommand) => ({
              ...a,
              approvalStatus: a.requiresApproval ? 'pending' : undefined,
            }))
          : [];

        const assistantMsg: LisaMessage = {
          id: `m-a-${Date.now()}`,
          role: 'assistant',
          content: data.reply,
          thoughtSummary: data.thoughtSummary ?? null,
          modelUsed: data.modelUsed,
          actions,
          createdAt: new Date().toISOString(),
        };

        setMessages((prev) => {
          const next = [...prev, assistantMsg];
          void idbSaveMessages(next);
          return next;
        });

        for (const action of actions) {
          if (!action.requiresApproval) {
            applyLisaAction(action);
          }
        }
      } catch (err) {
        setLisaError(
          err instanceof Error ? err.message : 'Unable to connect to LISA.',
        );
      } finally {
        setLisaBusy(false);
      }
    },
    [
      settings.lisaModel,
      settings.lisaLanguage,
      settings.theme,
      settings.wallpaperId,
      deviceMode,
      files,
      businessData,
      messages,
      user,
      applyLisaAction,
    ],
  );

  const clearLisaHistory = useCallback(() => {
    setMessages([]);
    void idbSaveMessages([]);
    if (user) {
      void authFetch('/api/lisa/history', { method: 'DELETE' }).catch(() => {});
    }
  }, [user]);

  const handleSignIn = useCallback(async () => {
    try {
      await signInWithGoogle();
      pushNotification('Signed in', 'Cloud sync is now active for your account.');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Google Sign-In was cancelled.';
      pushNotification('Sign-in notice', msg);
    }
  }, [pushNotification]);

  const handleSignOut = useCallback(async () => {
    await logOut();
    pushNotification('Signed out', 'Workspace remains available offline on this device.');
  }, [pushNotification]);

  const handleResetWorkspace = useCallback(() => {
    setFiles((prev) => {
      const preserved = prev.filter((f) => f.isImported || f.hasBlob);
      const next = mergeCloudAndLocalFiles(preserved, INITIAL_FILES);
      void idbSaveFiles(next).catch(() => {});
      return next;
    });
    pushNotification(
      'Sample files restored',
      'Built-in sample files restored. Your imported files and media were preserved.',
    );
  }, [pushNotification]);

  const toggleInstallApp = useCallback(
    (appId: AppId) => {
      const exists = settings.installedApps.includes(appId);
      const next = exists
        ? settings.installedApps.filter((id) => id !== appId)
        : [...settings.installedApps, appId];
      updateSettings({ installedApps: next });
      pushNotification(
        exists ? 'App removed' : 'App installed',
        `${APP_CATALOG.find((a) => a.id === appId)?.name ?? appId}`,
      );
    },
    [settings.installedApps, updateSettings, pushNotification],
  );

  const applySnapToWindow = useCallback((id: string, edge: WindowSnapEdge) => {
    setWindows((prev) =>
      prev.map((w) => {
        if (w.id !== id) return w;
        if (!edge) {
          const rb = w.restoreBounds;
          return {
            ...w,
            ...(rb ? { x: rb.x, y: rb.y, width: rb.width, height: rb.height } : {}),
            snapEdge: null,
            isMaximized: false,
            restoreBounds: null,
          };
        }
        const savedRestore =
          !w.isMaximized && !w.snapEdge
            ? { x: w.x, y: w.y, width: w.width, height: w.height }
            : w.restoreBounds ?? { x: w.x, y: w.y, width: w.width, height: w.height };
        return {
          ...w,
          snapEdge: edge,
          isMaximized: edge === 'maximize',
          isMinimized: false,
          restoreBounds: savedRestore,
        };
      }),
    );
  }, []);

  // Global keyboard shortcuts (including Windows-style window management)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setStartMenuOpen(false);
        setContextMenu(null);
        setNotificationsOpen(false);
        setSwitcherOpen(false);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openApp('search');
      } else if (e.altKey && e.code === 'Space') {
        e.preventDefault();
        openApp('search');
      } else if (e.altKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        if (deviceMode === 'desktop') {
          setLisaSideOpen((v) => !v);
        } else {
          openApp('lisa');
        }
      } else if (e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        openApp('files');
      } else if (e.altKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        openApp('editor');
      } else if (e.altKey && e.key === 'F4' && activeWindowId) {
        e.preventDefault();
        const active = windows.find((w) => w.id === activeWindowId);
        if (active) closeAppById(active.appId);
      } else if (e.altKey && e.key.toLowerCase() === 'm' && activeWindowId) {
        e.preventDefault();
        setWindows((prev) =>
          prev.map((w) => (w.id === activeWindowId ? { ...w, isMinimized: true } : w)),
        );
        setActiveWindowId(null);
      } else if (e.altKey && e.key === 'ArrowLeft' && activeWindowId && deviceMode === 'desktop') {
        e.preventDefault();
        applySnapToWindow(activeWindowId, 'left');
      } else if (e.altKey && e.key === 'ArrowRight' && activeWindowId && deviceMode === 'desktop') {
        e.preventDefault();
        applySnapToWindow(activeWindowId, 'right');
      } else if (e.altKey && e.key === 'ArrowUp' && activeWindowId && deviceMode === 'desktop') {
        e.preventDefault();
        applySnapToWindow(activeWindowId, 'maximize');
      } else if (e.altKey && e.key === 'ArrowDown' && activeWindowId && deviceMode === 'desktop') {
        e.preventDefault();
        applySnapToWindow(activeWindowId, null);
      } else if (e.altKey && e.key === 'Tab' && windows.length > 1) {
        e.preventDefault();
        const idx = windows.findIndex((w) => w.id === activeWindowId);
        const nextWin = windows[(idx + 1) % windows.length];
        if (nextWin) focusWindow(nextWin.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openApp, deviceMode, activeWindowId, windows, closeAppById, focusWindow, applySnapToWindow]);

  const visibleApps = useMemo(
    () =>
      APP_CATALOG.filter(
        (a) => a.isCore || settings.installedApps.includes(a.id),
      ),
    [settings.installedApps],
  );

  const filteredLauncherApps = useMemo(() => {
    const q = launcherSearch.trim().toLowerCase();
    if (!q) return visibleApps;
    return visibleApps.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q),
    );
  }, [visibleApps, launcherSearch]);

  const activeWallpaper = useMemo(
    () =>
      WALLPAPERS.find((w) => w.id === settings.wallpaperId) ?? WALLPAPERS[0],
    [settings.wallpaperId],
  );

  // Load persisted custom image/video wallpaper Blob from IndexedDB
  const [customWpUrl, setCustomWpUrl] = useState<string | null>(null);
  const bgVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    const cfg = settings.customWallpaper;
    if (!cfg?.id && !cfg?.fileId) {
      setCustomWpUrl(null);
      return;
    }
    const targetId = cfg.fileId || cfg.id;
    void (async () => {
      let blob = await getFileBlob(targetId);
      if (!blob && cfg.id && cfg.id !== targetId) {
        blob = await getFileBlob(cfg.id);
      }
      if (!blob && cfg.id) {
        const legacy = await idbLoadWallpaperBlob(cfg.id).catch(() => null);
        blob = legacy?.blob ?? null;
      }
      if (!active) return;
      if (blob) {
        createdUrl = URL.createObjectURL(blob);
        setCustomWpUrl(createdUrl);
      } else {
        setCustomWpUrl(null);
      }
    })();
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [settings.customWallpaper?.id, settings.customWallpaper?.fileId]);

  // Pause video wallpaper when tab is hidden & enforce trim window loop
  useEffect(() => {
    const vid = bgVideoRef.current;
    const cfg = settings.customWallpaper;
    if (!vid || !cfg || cfg.kind !== 'video') return;

    const handleVisibility = () => {
      if (document.hidden) vid.pause();
      else void vid.play().catch(() => {});
    };

    const handleTimeUpdate = () => {
      const start = Math.max(0, cfg.trimStartSec || 0);
      const end = Math.max(start + 1, cfg.trimEndSec || cfg.durationSec || 180);
      if (vid.currentTime >= end) {
        if (cfg.loop) {
          vid.currentTime = start;
          void vid.play().catch(() => {});
        } else {
          vid.pause();
        }
      }
    };

    const handleLoaded = () => {
      if (cfg.trimStartSec > 0) {
        vid.currentTime = cfg.trimStartSec;
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    vid.addEventListener('timeupdate', handleTimeUpdate);
    vid.addEventListener('loadedmetadata', handleLoaded);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      vid.removeEventListener('timeupdate', handleTimeUpdate);
      vid.removeEventListener('loadedmetadata', handleLoaded);
    };
  }, [
    customWpUrl,
    settings.customWallpaper?.kind,
    settings.customWallpaper?.trimStartSec,
    settings.customWallpaper?.trimEndSec,
    settings.customWallpaper?.durationSec,
    settings.customWallpaper?.loop,
  ]);

  const renderAppContent = (win: WindowState) => {
    switch (win.appId) {
      case 'files':
        return (
          <FileManagerApp
            files={files}
            localReady={localReady}
            isSignedIn={Boolean(user)}
            deviceMode={deviceMode}
            customWallpaper={settings.customWallpaper}
            storageHealth={storageHealth}
            failedUploads={failedUploads}
            lastBackupAt={lastBackupAt}
            lastSyncAt={lastSyncAt}
            importProgress={importProgress}
            storageError={storageError}
            onDismissStorageError={() => setStorageError(null)}
            onCreateFolder={createFolder}
            onCreateFile={createFile}
            onImportFiles={importFiles}
            onCopyFile={copyFile}
            onSaveFile={saveFile}
            onOpenFile={openFileNode}
            onDeleteFile={deleteFile}
            onTogglePin={togglePinFile}
            onDownloadFile={downloadNode}
            onRequestPersist={handleRequestPersist}
            onBackupNow={handleBackupNow}
            onRestoreFromCloud={handleRestoreFromCloud}
            onExportAll={handleExportAll}
            onRetryFailedUpload={handleRetryFailedUpload}
          />
        );
      case 'editor':
        return (
          <TextEditorApp
            files={files}
            initialFileId={win.launchPayload?.['fileId'] as string | undefined}
            onSaveFile={saveFile}
            onCreateFile={createFile}
            onDownloadFile={downloadNode}
          />
        );
      case 'calculator':
        return <CalculatorApp />;
      case 'browser':
        return (
          <BrowserApp
            bookmarks={bookmarks}
            history={browserHistory}
            initialUrl={win.launchPayload?.['url'] as string | undefined}
            onAddBookmark={addBookmark}
            onRemoveBookmark={removeBookmark}
            onRecordHistory={recordHistory}
            onClearHistory={clearBrowserHistory}
            onStartDownload={startDownload}
            onOpenDownloads={() => openApp('downloads')}
          />
        );
      case 'downloads':
        return (
          <DownloadsApp
            downloads={downloads}
            files={files}
            onStartDownload={(url) => startDownload(url)}
            onPauseDownload={pauseDownload}
            onResumeDownload={resumeDownload}
            onRetryDownload={retryDownload}
            onCancelDownload={cancelDownload}
            onRemoveDownload={removeDownload}
            onOpenFileNode={openFileNode}
            onSaveToDevice={(item) => void saveDownloadToDevice(item)}
            onOpenFilesApp={() => openApp('files')}
          />
        );
      case 'business':
        return (
          <BusinessCenterApp
            data={businessData}
            deviceMode={deviceMode}
            isSignedIn={Boolean(user)}
            actorEmail={user?.email ?? undefined}
            initialSection={win.launchPayload?.['section'] as BizModuleId | undefined}
            onSaveRecord={saveBusinessRecord}
            onDeleteRecord={deleteBusinessRecord}
            onAddStockLog={addStockLog}
            onLoadSampleData={loadSampleBusinessData}
            onSaveReportToFiles={saveBusinessReportToFiles}
          />
        );
      case 'images':
        return (
          <ImageViewerApp
            files={files}
            initialFileId={win.launchPayload?.['fileId'] as string | undefined}
            onImportFiles={importFiles}
          />
        );
      case 'media':
        return (
          <MediaPlayerApp
            files={files}
            initialFileId={win.launchPayload?.['fileId'] as string | undefined}
          />
        );
      case 'settings':
        return (
          <SettingsApp
            settings={settings}
            files={files}
            user={user}
            deviceMode={deviceMode}
            syncStatus={syncStatus}
            lastSavedAt={lastSavedAt}
            workspaceVersion={workspaceVersion}
            hasConflict={Boolean(conflictSnapshot)}
            onUpdateSettings={updateSettings}
            onFileRegistered={registerFileNode}
            onSignIn={() => void handleSignIn()}
            onSignOut={() => void handleSignOut()}
            onSyncNow={() => void performCloudBootstrap()}
            onSaveWorkspace={() => void saveWorkspaceNow({ notify: true })}
            onRestoreWorkspace={() => void handleRestorePreviousSession()}
            onResolveConflict={handleResolveConflict}
            onResetWorkspace={handleResetWorkspace}
          />
        );
      case 'terminal':
        return (
          <TerminalApp
            files={files}
            downloads={downloads}
            theme={settings.theme}
            onOpenApp={(id) => openApp(id)}
            onCreateFolder={createFolder}
            onCreateFile={createFile}
            onSetTheme={(theme) => updateSettings({ theme })}
            onStartDownload={(url) => startDownload(url)}
          />
        );
      case 'store':
        return (
          <AppStoreApp
            installedApps={settings.installedApps}
            onToggleInstall={toggleInstallApp}
            onOpenApp={(id) => openApp(id)}
          />
        );
      case 'search':
        return (
          <SmartSearchApp
            files={files}
            initialQuery={win.launchPayload?.['query'] as string | undefined}
            onOpenApp={(id, payload) => openApp(id, payload)}
            onOpenFile={openFileNode}
            onStartDownload={startDownload}
          />
        );
      case 'lisa':
        return (
          <LisaApp
            messages={messages}
            modelMode={settings.lisaModel}
            language={settings.lisaLanguage}
            files={files}
            onChangeModel={(m: LisaModelMode) => updateSettings({ lisaModel: m })}
            onChangeLanguage={(l: LisaLanguageMode) => updateSettings({ lisaLanguage: l })}
            onSendMessage={sendLisaMessage}
            onApproveAction={approveLisaAction}
            onRejectAction={rejectLisaAction}
            onClearHistory={clearLisaHistory}
            busy={lisaBusy}
            error={lisaError}
          />
        );
      case 'notes':
        return <QuickNotesApp />;
      case 'clock':
        return <ClockApp />;
      case 'palette':
        return <ColorStudioApp />;
      default:
        return null;
    }
  };

  const unreadCount = notifications.filter((n) => !n.read).length;
  const timeStr = now.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  const dateStr = now.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
  });

  const isDark = settings.theme === 'dark';

  return (
    <div
      onClick={() => setContextMenu(null)}
      onContextMenu={(e) => {
        if (deviceMode === 'mobile') return;
        const target = e.target as HTMLElement;
        if (target.closest('section[aria-label]')) return;
        e.preventDefault();
        setContextMenu({
          x: Math.min(e.clientX, window.innerWidth - 200),
          y: Math.min(e.clientY, window.innerHeight - 220),
        });
      }}
      className="relative h-full w-full overflow-hidden select-none"
      style={{ backgroundImage: activeWallpaper.fallbackGradient }}
    >
      {/* Wallpaper layer (custom image/video from IndexedDB or built-in photo) */}
      {settings.customWallpaper && customWpUrl ? (
        (() => {
          const cw = settings.customWallpaper;
          const fitClass =
            cw.fit === 'contain'
              ? 'object-contain'
              : cw.fit === 'center'
                ? 'object-none'
                : 'object-cover';
          const useStaticMobileFallback =
            cw.kind === 'video' &&
            (settings.reducedMotion ||
              (cw.performanceMode === 'static_mobile' && deviceMode === 'mobile'));
          if (cw.kind === 'video' && !useStaticMobileFallback) {
            return (
              <video
                ref={bgVideoRef}
                src={customWpUrl}
                poster={cw.posterDataUrl}
                autoPlay
                loop={cw.loop && cw.trimStartSec <= 0}
                muted={cw.muted}
                playsInline
                className={`absolute inset-0 w-full h-full ${fitClass} pointer-events-none z-0`}
              />
            );
          }
          return (
            <img
              src={cw.kind === 'video' && cw.posterDataUrl ? cw.posterDataUrl : customWpUrl}
              alt={cw.name}
              className={`absolute inset-0 w-full h-full ${fitClass} pointer-events-none z-0`}
            />
          );
        })()
      ) : (
        <img
          src={activeWallpaper.src}
          alt={activeWallpaper.name}
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover pointer-events-none z-0"
        />
      )}
      {/* Gentle contrast scrim for crisp icon legibility */}
      <div
        className={`absolute inset-0 pointer-events-none ${
          isDark
            ? 'bg-gradient-to-b from-slate-950/35 via-slate-950/15 to-slate-950/60'
            : 'bg-gradient-to-b from-white/25 via-transparent to-slate-900/20'
        }`}
      />

      {/* MOBILE TOP STATUS BAR (compact, keeps total sticky chrome < 15% viewport height) */}
      {deviceMode === 'mobile' && (
        <header className="fixed top-0 left-0 right-0 z-20 pt-safe">
          <div className="h-11 px-4 flex items-center justify-between text-xs font-medium text-white drop-shadow">
            <span className="font-display font-semibold tracking-tight">
              SHADOW LEGION OS
            </span>
            <div className="flex items-center gap-2">
              <span className="tabular-nums">{timeStr}</span>
              <button
                type="button"
                onClick={() => {
                  setNotificationsOpen((v) => !v);
                  setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
                }}
                aria-label="Notifications"
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full bg-black/25 backdrop-blur-md"
              >
                <Bell size={14} />
              </button>
            </div>
          </div>
        </header>
      )}

      {/* MAIN DESKTOP / HOME ICON SURFACE */}
      <main
        className={`absolute inset-0 overflow-y-auto os-scroll ${
          deviceMode === 'mobile'
            ? 'pt-16 pb-28 px-4'
            : 'pt-6 pb-20 px-6'
        }`}
      >
        {deviceMode === 'mobile' ? (
          <div className="max-w-md mx-auto">
            <div className="text-center mb-6 text-white drop-shadow">
              <div className="font-display text-4xl font-semibold tabular-nums">
                {timeStr}
              </div>
              <div className="text-xs opacity-90 mt-1">
                {now.toLocaleDateString([], {
                  weekday: 'long',
                  month: 'long',
                  day: 'numeric',
                })}
              </div>
            </div>

            <div className="grid grid-cols-4 gap-y-5 gap-x-2">
              {visibleApps.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => openApp(app.id)}
                  className="flex flex-col items-center gap-1.5 min-h-[68px] active:scale-95 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-xl"
                >
                  <AppIcon appId={app.id} size="lg" />
                  <span className="text-[11px] font-medium text-white drop-shadow text-center leading-tight line-clamp-1 max-w-full">
                    {app.shortName}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div
            className="grid grid-flow-col gap-3 w-fit content-start"
            style={{
              gridTemplateRows: 'repeat(auto-fill, 92px)',
            }}
          >
            {visibleApps.map((app) => (
              <button
                key={app.id}
                type="button"
                onClick={() => openApp(app.id)}
                className="w-[88px] h-[88px] p-2 rounded-xl flex flex-col items-center justify-center gap-1.5 hover:bg-white/15 active:bg-white/25 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                <AppIcon appId={app.id} size="md" />
                <span
                  className={`text-[11px] font-medium text-center leading-tight line-clamp-2 ${
                    isDark ? 'text-slate-100 drop-shadow' : 'text-slate-900'
                  }`}
                >
                  {app.shortName}
                </span>
              </button>
            ))}
          </div>
        )}
      </main>

      {/* FLOATING / FULL-SCREEN WINDOWS */}
      {windows.map((win) => (
        <WindowFrame
          key={win.id}
          win={win}
          deviceMode={deviceMode}
          isFocused={activeWindowId === win.id}
          openCount={windows.length}
          onFocus={() => focusWindow(win.id)}
          onClose={() => closeAppById(win.appId)}
          onMinimize={() => {
            setWindows((prev) =>
              prev.map((w) => (w.id === win.id ? { ...w, isMinimized: true } : w)),
            );
            setActiveWindowId(null);
          }}
          onToggleMaximize={() => {
            const cur = win.isMaximized || win.snapEdge === 'maximize';
            applySnapToWindow(win.id, cur ? null : 'maximize');
          }}
          onSnap={(edge) => applySnapToWindow(win.id, edge)}
          onMoveResize={(patch) =>
            setWindows((prev) =>
              prev.map((w) => (w.id === win.id ? { ...w, ...patch } : w)),
            )
          }
          onOpenSwitcher={() => setSwitcherOpen(true)}
        >
          {renderAppContent(win)}
        </WindowFrame>
      ))}

      {/* DESKTOP RESIZABLE LISA SIDE PANEL */}
      {deviceMode === 'desktop' && lisaSideOpen && (
        <aside
          aria-label="LISA AI Side Panel"
          style={{ width: lisaSideWidth }}
          className="fixed top-0 right-0 bottom-[52px] z-40 flex flex-col border-l border-slate-300/70 dark:border-slate-700/80 shadow-2xl bg-white dark:bg-slate-950 animate-window-in"
        >
          <div
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              sideResizeRef.current = { startX: e.clientX, origW: lisaSideWidth };
            }}
            onPointerMove={(e) => {
              if (!sideResizeRef.current) return;
              const dx = sideResizeRef.current.startX - e.clientX;
              setLisaSideWidth(Math.max(320, Math.min(580, sideResizeRef.current.origW + dx)));
            }}
            onPointerUp={(e) => {
              if (!sideResizeRef.current) return;
              try {
                e.currentTarget.releasePointerCapture(e.pointerId);
              } catch {
                // ignore
              }
              sideResizeRef.current = null;
            }}
            aria-hidden="true"
            className="absolute top-0 bottom-0 left-0 w-1.5 cursor-ew-resize hover:bg-sky-500/40 transition-colors z-10"
          />
          <header className="h-11 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 shrink-0">
            <span className="text-xs font-semibold">LISA Assistant</span>
            <button
              type="button"
              onClick={() => setLisaSideOpen(false)}
              aria-label="Close LISA panel"
              className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-800"
            >
              <X size={15} />
            </button>
          </header>
          <div className="flex-1 min-h-0">
            <LisaApp
              messages={messages}
              modelMode={settings.lisaModel}
              language={settings.lisaLanguage}
              files={files}
              onChangeModel={(m) => updateSettings({ lisaModel: m })}
              onChangeLanguage={(l) => updateSettings({ lisaLanguage: l })}
              onSendMessage={sendLisaMessage}
              onApproveAction={approveLisaAction}
              onRejectAction={rejectLisaAction}
              onClearHistory={clearLisaHistory}
              busy={lisaBusy}
              error={lisaError}
            />
          </div>
        </aside>
      )}

      {/* MOBILE FLOATING LISA BUTTON (thumb zone above dock) */}
      {deviceMode === 'mobile' && !windows.some((w) => !w.isMinimized) && (
        <button
          type="button"
          onClick={() => openApp('lisa')}
          aria-label="Open LISA assistant"
          className="fixed right-4 bottom-20 z-30 w-14 h-14 rounded-full overflow-hidden border-2 border-white/60 shadow-xl shadow-black/40 active:scale-95 transition-transform"
        >
          <img
            src={LISA_AVATAR_SRC}
            alt="LISA"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        </button>
      )}

      {/* START MENU / MOBILE LAUNCHER */}
      {startMenuOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`fixed z-50 border border-slate-300/60 dark:border-slate-700/80 shadow-2xl overflow-hidden flex flex-col animate-sheet-up ${
            isDark ? 'os-glass-dark text-slate-100' : 'os-glass-light text-slate-900'
          } ${
            deviceMode === 'mobile'
              ? 'inset-x-3 bottom-[72px] max-h-[72vh] rounded-3xl'
              : 'left-3 bottom-[60px] w-[420px] max-w-[calc(100vw-24px)] max-h-[540px] rounded-2xl'
          }`}
        >
          <div className="p-4 border-b border-slate-200/60 dark:border-slate-800/80 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-display text-sm font-semibold">
                SHADOW LEGION OS
              </span>
              <button
                type="button"
                onClick={() => setStartMenuOpen(false)}
                aria-label="Close launcher"
                className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-slate-200/60 dark:hover:bg-slate-800"
              >
                <X size={16} />
              </button>
            </div>
            <div className="relative">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                autoFocus={deviceMode !== 'mobile'}
                type="search"
                value={launcherSearch}
                onChange={(e) => setLauncherSearch(e.target.value)}
                placeholder="Search apps..."
                className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-white/80 dark:bg-slate-950/70 border border-slate-300/70 dark:border-slate-700 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto os-scroll p-4 grid grid-cols-3 sm:grid-cols-4 gap-2">
            {filteredLauncherApps.map((app) => (
              <button
                key={app.id}
                type="button"
                onClick={() => {
                  setLauncherSearch('');
                  openApp(app.id);
                }}
                className="flex flex-col items-center gap-1.5 p-2.5 rounded-xl hover:bg-slate-200/60 dark:hover:bg-slate-800/80 transition-colors"
              >
                <AppIcon appId={app.id} size="md" />
                <span className="text-[11px] font-medium truncate max-w-full">
                  {app.shortName}
                </span>
              </button>
            ))}
          </div>

          <footer className="px-4 py-3 border-t border-slate-200/60 dark:border-slate-800/80 flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => (user ? void handleSignOut() : void handleSignIn())}
              className="inline-flex items-center gap-2 hover:opacity-80 truncate"
            >
              <span className="w-7 h-7 rounded-full bg-slate-300 dark:bg-slate-700 overflow-hidden flex items-center justify-center shrink-0">
                {user?.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName ?? user.email}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-[10px] font-bold">SL</span>
                )}
              </span>
              <span className="truncate font-medium">
                {user ? user.displayName || user.email : 'Sign in with Google'}
              </span>
              {user && <LogOut size={13} className="text-slate-400 shrink-0" />}
            </button>
            <button
              type="button"
              onClick={() =>
                updateSettings({ theme: isDark ? 'light' : 'dark' })
              }
              aria-label="Toggle theme"
              className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-slate-200/60 dark:hover:bg-slate-800 shrink-0"
            >
              {isDark ? <Sun size={15} /> : <Moon size={15} />}
            </button>
          </footer>
        </div>
      )}

      {/* NOTIFICATIONS PANEL */}
      {notificationsOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`fixed z-50 border border-slate-300/60 dark:border-slate-700/80 shadow-2xl overflow-hidden flex flex-col animate-sheet-up ${
            isDark ? 'os-glass-dark text-slate-100' : 'os-glass-light text-slate-900'
          } ${
            deviceMode === 'mobile'
              ? 'inset-x-3 top-14 max-h-[60vh] rounded-2xl'
              : 'right-3 bottom-[60px] w-[340px] max-h-[440px] rounded-2xl'
          }`}
        >
          <div className="px-4 py-3 flex items-center justify-between border-b border-slate-200/60 dark:border-slate-800/80">
            <span className="text-xs font-semibold">Notifications</span>
            <button
              type="button"
              onClick={() => setNotifications([])}
              className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white"
            >
              Clear all
            </button>
          </div>
          <div className="flex-1 overflow-y-auto os-scroll divide-y divide-slate-200/60 dark:divide-slate-800/70">
            {notifications.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-8">
                No notifications
              </p>
            ) : (
              notifications.map((n) => (
                <div key={n.id} className="px-4 py-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs font-semibold">{n.title}</span>
                    <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                      {n.timestamp}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    {n.body}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* MOBILE / TABLET APP SWITCHER */}
      {switcherOpen && (
        <div
          onClick={() => setSwitcherOpen(false)}
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-md flex flex-col p-5 pt-safe pb-safe"
        >
          <div className="flex items-center justify-between text-white mb-4">
            <span className="font-display text-base font-semibold">
              Open apps ({windows.length})
            </span>
            <button
              type="button"
              onClick={() => setSwitcherOpen(false)}
              aria-label="Close app switcher"
              className="min-w-[44px] min-h-[44px] rounded-full bg-white/10 flex items-center justify-center"
            >
              <X size={20} />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto os-scroll grid grid-cols-1 sm:grid-cols-2 gap-3 content-start">
            {windows.length === 0 ? (
              <p className="text-sm text-slate-300 text-center py-12 col-span-full">
                No open apps right now.
              </p>
            ) : (
              windows.map((w) => (
                <div
                  key={w.id}
                  onClick={(e) => e.stopPropagation()}
                  className="p-4 rounded-2xl bg-slate-900/90 border border-slate-700 text-white flex items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => {
                      focusWindow(w.id);
                      setSwitcherOpen(false);
                    }}
                    className="flex items-center gap-3 flex-1 min-w-0 text-left"
                  >
                    <AppIcon appId={w.appId} size="md" />
                    <span className="text-sm font-medium truncate">{w.title}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => closeAppById(w.appId)}
                    aria-label={`Close ${w.title}`}
                    className="min-w-[40px] min-h-[40px] rounded-xl bg-white/10 hover:bg-rose-600 flex items-center justify-center"
                  >
                    <X size={16} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* DESKTOP CONTEXT MENU */}
      {contextMenu && (
        <div
          style={{ top: contextMenu.y, left: contextMenu.x }}
          onClick={(e) => e.stopPropagation()}
          className={`fixed z-50 w-48 py-1.5 rounded-xl border border-slate-300/70 dark:border-slate-700/80 shadow-xl text-xs ${
            isDark ? 'os-glass-dark text-slate-100' : 'os-glass-light text-slate-900'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              createFolder(`Folder ${files.length + 1}`, null);
              setContextMenu(null);
            }}
            className="w-full px-3.5 py-2 text-left hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            New folder
          </button>
          <button
            type="button"
            onClick={() => {
              const doc = createFile(`Note ${files.length + 1}.md`, null, '');
              openApp('editor', { fileId: doc.id });
            }}
            className="w-full px-3.5 py-2 text-left hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            New document
          </button>
          <button
            type="button"
            onClick={() => openApp('search')}
            className="w-full px-3.5 py-2 text-left hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            Smart Search
          </button>
          <button
            type="button"
            onClick={() => {
              updateSettings({ theme: isDark ? 'light' : 'dark' });
              setContextMenu(null);
            }}
            className="w-full px-3.5 py-2 text-left hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            Switch to {isDark ? 'Light' : 'Dark'} mode
          </button>
          <button
            type="button"
            onClick={() => openApp('settings')}
            className="w-full px-3.5 py-2 text-left hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            Display settings
          </button>
        </div>
      )}

      {/* BOTTOM TASKBAR (DESKTOP / TABLET) OR COMPACT DOCK (MOBILE) */}
      {deviceMode === 'mobile' ? (
        <nav
          aria-label="Mobile dock"
          className={`fixed bottom-0 left-0 right-0 z-30 pb-safe border-t border-slate-300/40 dark:border-slate-800/80 ${
            isDark ? 'os-glass-dark' : 'os-glass-light'
          }`}
        >
          <div className="h-[60px] px-3 flex items-center justify-around">
            <button
              type="button"
              onClick={() => {
                setWindows((prev) => prev.map((w) => ({ ...w, isMinimized: true })));
                setStartMenuOpen((v) => !v);
              }}
              aria-label="App launcher"
              className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-700 dark:text-slate-200"
            >
              <Grid size={22} />
            </button>
            <button
              type="button"
              onClick={() => openApp('files')}
              aria-label="File Manager"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center"
            >
              <AppIcon appId="files" size="sm" />
            </button>
            <button
              type="button"
              onClick={() => openApp('search')}
              aria-label="Smart Search"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center"
            >
              <AppIcon appId="search" size="sm" />
            </button>
            <button
              type="button"
              onClick={() => openApp('browser')}
              aria-label="Browser"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center"
            >
              <AppIcon appId="browser" size="sm" />
            </button>
            <button
              type="button"
              onClick={() => setSwitcherOpen(true)}
              aria-label="Open apps"
              className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-700 dark:text-slate-200 relative"
            >
              <Layers size={20} />
              {windows.length > 0 && (
                <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-sky-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {windows.length}
                </span>
              )}
            </button>
          </div>
        </nav>
      ) : (
        <nav
          aria-label="Taskbar"
          className={`fixed bottom-0 left-0 right-0 z-30 h-[52px] px-3 flex items-center justify-between gap-3 border-t border-slate-300/40 dark:border-slate-800/80 ${
            isDark ? 'os-glass-dark text-slate-100' : 'os-glass-light text-slate-900'
          }`}
        >
          {/* Left: Start + Search */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setNotificationsOpen(false);
                setStartMenuOpen((v) => !v);
              }}
              aria-label="Start Menu"
              className={`h-9 px-3 rounded-xl inline-flex items-center gap-2 text-xs font-display font-semibold transition-colors whitespace-nowrap shrink-0 ${
                startMenuOpen
                  ? 'bg-sky-600 text-white'
                  : 'hover:bg-slate-200/70 dark:hover:bg-slate-800'
              }`}
            >
              <Grid size={15} />
              <span>Start</span>
            </button>
            <button
              type="button"
              onClick={() => openApp('search')}
              aria-label="Smart Search"
              className="h-9 px-3 rounded-xl inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Search size={14} />
              <span className="hidden lg:inline">Search</span>
            </button>
          </div>

          {/* Center: Pinned & open apps */}
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {Array.from(
              new Set<AppId>([
                ...PINNED_DOCK,
                ...windows.map((w) => w.appId),
              ]),
            ).map((appId) => {
              const win = windows.find((w) => w.appId === appId);
              const isActive = win && activeWindowId === win.id && !win.isMinimized;
              return (
                <button
                  key={appId}
                  type="button"
                  onClick={() => {
                    if (win) {
                      if (isActive) {
                        setWindows((prev) =>
                          prev.map((w) =>
                            w.id === win.id ? { ...w, isMinimized: true } : w,
                          ),
                        );
                        setActiveWindowId(null);
                      } else {
                        focusWindow(win.id);
                      }
                    } else {
                      openApp(appId);
                    }
                  }}
                  title={APP_CATALOG.find((a) => a.id === appId)?.name}
                  className={`relative h-10 w-10 rounded-xl flex items-center justify-center transition-colors shrink-0 ${
                    isActive
                      ? 'bg-slate-300/60 dark:bg-slate-700/70'
                      : 'hover:bg-slate-200/60 dark:hover:bg-slate-800/80'
                  }`}
                >
                  <AppIcon appId={appId} size="sm" />
                  {win && (
                    <span
                      className={`absolute bottom-1 h-0.5 rounded-full transition-all ${
                        isActive ? 'w-4 bg-sky-500' : 'w-1.5 bg-slate-400'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Right: LISA + Theme + Notifications + Clock */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (deviceMode === 'desktop') {
                  setLisaSideOpen((v) => !v);
                } else {
                  openApp('lisa');
                }
              }}
              className={`h-9 px-2.5 rounded-xl inline-flex items-center gap-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                lisaSideOpen
                  ? 'bg-sky-600 text-white'
                  : 'hover:bg-slate-200/70 dark:hover:bg-slate-800'
              }`}
            >
              <img
                src={LISA_AVATAR_SRC}
                alt="LISA"
                referrerPolicy="no-referrer"
                className="w-5 h-5 rounded-md object-cover"
              />
              <span>LISA</span>
            </button>
            <button
              type="button"
              onClick={() =>
                updateSettings({ theme: isDark ? 'light' : 'dark' })
              }
              aria-label="Toggle theme"
              className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-slate-200/70 dark:hover:bg-slate-800"
            >
              {isDark ? <Sun size={15} /> : <Moon size={15} />}
            </button>
            <button
              type="button"
              onClick={() => {
                setStartMenuOpen(false);
                setNotificationsOpen((v) => !v);
                setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
              }}
              aria-label="Notifications"
              className="relative w-9 h-9 rounded-xl flex items-center justify-center hover:bg-slate-200/70 dark:hover:bg-slate-800"
            >
              <Bell size={15} />
              {unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-sky-500" />
              )}
            </button>
            <div className="hidden sm:flex flex-col items-end leading-tight pl-2 pr-1 text-[11px] tabular-nums">
              <span className="font-semibold">{timeStr}</span>
              <span className="text-slate-500 dark:text-slate-400 text-[10px]">
                {dateStr}
              </span>
            </div>
          </div>
        </nav>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ShadowLegionOS />
    </ErrorBoundary>
  );
}
