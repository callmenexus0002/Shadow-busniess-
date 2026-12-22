import type {
  BrowserBookmark,
  BrowserHistoryEntry,
  BusinessDataset,
  DownloadItem,
  LisaMessage,
  OSFileNode,
  OSSettings,
  WorkspaceSnapshot,
} from '../types/os.ts';
import { DEFAULT_SETTINGS, INITIAL_FILES } from './osData.ts';
import { sanitizeWorkspaceSnapshot } from './windowGeometry.ts';

const DB_NAME = 'shadow_legion_os_v2';
const DB_VERSION = 5;
const STORE_KV = 'kv';
const STORE_FILES = 'files';
const STORE_FILE_BLOBS = 'file_blobs';
const STORE_SYNC_QUEUE = 'sync_queue';
const STORE_MESSAGES = 'messages';
const STORE_DOWNLOADS = 'downloads';
const STORE_WALLPAPERS = 'wallpapers';

export interface StoredFileBlobRecord {
  id: string;
  blob: Blob;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  ownerId?: string | null;
  orgId?: number | null;
  createdAt: string;
  updatedAt: string;
}

export class StorageError extends Error {
  public readonly code: 'UNAVAILABLE' | 'QUOTA_EXCEEDED' | 'ABORTED' | 'CORRUPTED' | 'TX_ERROR';
  constructor(
    code: 'UNAVAILABLE' | 'QUOTA_EXCEEDED' | 'ABORTED' | 'CORRUPTED' | 'TX_ERROR',
    message: string,
    cause?: unknown,
  ) {
    super(message, cause ? { cause } : undefined);
    this.name = 'StorageError';
    this.code = code;
  }
}

export function classifyStorageError(err: unknown, fallback = 'Storage write failed.'): StorageError {
  if (err instanceof StorageError) return err;
  const domErr = err as { name?: string; message?: string } | null;
  const name = domErr?.name ?? '';
  const msg = domErr?.message ?? '';
  if (name === 'QuotaExceededError' || /quota|storage.*full|disk.*full/i.test(msg)) {
    return new StorageError(
      'QUOTA_EXCEEDED',
      'Browser storage is full. Free space or back up & export files before adding more.',
      err,
    );
  }
  if (name === 'AbortError') {
    return new StorageError('ABORTED', 'Storage transaction was interrupted and rolled back. No data was reported saved.', err);
  }
  if (/unavailable|not supported|securityerror/i.test(name + ' ' + msg)) {
    return new StorageError('UNAVAILABLE', 'Persistent browser storage (IndexedDB) is unavailable in this browsing mode.', err);
  }
  return new StorageError('TX_ERROR', msg || fallback, err);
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

const DEFAULT_BOOKMARKS: BrowserBookmark[] = [
  {
    id: 'bm-google',
    title: 'Google Search',
    url: 'https://www.google.com/search?q=SHADOW+LEGION+OS',
    createdAt: '2026-12-20T09:00:00.000Z',
  },
  {
    id: 'bm-wiki',
    title: 'Wikipedia',
    url: 'https://en.m.wikipedia.org/wiki/Operating_system',
    createdAt: '2026-12-20T09:00:00.000Z',
  },
  {
    id: 'bm-mdn',
    title: 'MDN Web Docs',
    url: 'https://developer.mozilla.org/',
    createdAt: '2026-12-20T09:00:00.000Z',
  },
  {
    id: 'bm-osm',
    title: 'OpenStreetMap',
    url: 'https://www.openstreetmap.org/export/embed.html',
    createdAt: '2026-12-20T09:00:00.000Z',
  },
];

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(
        new StorageError(
          'UNAVAILABLE',
          'Persistent browser storage (IndexedDB) is unavailable.',
        ),
      );
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV);
      }
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_FILE_BLOBS)) {
        db.createObjectStore(STORE_FILE_BLOBS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SYNC_QUEUE)) {
        db.createObjectStore(STORE_SYNC_QUEUE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_MESSAGES)) {
        db.createObjectStore(STORE_MESSAGES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_DOWNLOADS)) {
        db.createObjectStore(STORE_DOWNLOADS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_WALLPAPERS)) {
        db.createObjectStore(STORE_WALLPAPERS, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(classifyStorageError(request.error, 'Failed to open IndexedDB.'));
    request.onblocked = () =>
      reject(
        new StorageError(
          'UNAVAILABLE',
          'Database upgrade is waiting for another tab to close. Please reload other tabs.',
        ),
      );
  });
}

async function kvGet<T>(key: string, fallback: T): Promise<T> {
  try {
    const db = await openDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get(key);
      req.onsuccess = () => resolve(req.result !== undefined ? (req.result as T) : fallback);
      req.onerror = () => resolve(fallback);
    });
  } catch {
    return fallback;
  }
}

async function kvSet<T>(key: string, value: T): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readwrite');
    tx.objectStore(STORE_KV).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(classifyStorageError(tx.error));
    tx.onabort = () => reject(classifyStorageError(tx.error ?? new DOMException('Aborted', 'AbortError')));
  });
}

export async function idbVerifySchema(): Promise<{ ok: boolean; version: number; stores: string[]; error?: string }> {
  try {
    const db = await openDB();
    const stores = Array.from(db.objectStoreNames);
    const required = [STORE_KV, STORE_FILES, STORE_FILE_BLOBS, STORE_SYNC_QUEUE, STORE_WALLPAPERS];
    const missing = required.filter((s) => !stores.includes(s));
    if (missing.length > 0) {
      return {
        ok: false,
        version: db.version,
        stores,
        error: `Missing storage stores: ${missing.join(', ')}`,
      };
    }
    return { ok: true, version: db.version, stores };
  } catch (err) {
    return { ok: false, version: 0, stores: [], error: classifyStorageError(err).message };
  }
}

export async function idbLoadSettings(): Promise<OSSettings> {
  const saved = await kvGet<Partial<OSSettings> | null>('settings', null);
  return saved ? { ...DEFAULT_SETTINGS, ...saved } : DEFAULT_SETTINGS;
}

export async function idbSaveSettings(settings: OSSettings): Promise<void> {
  await kvSet('settings', settings);
}

export async function idbLoadMeta<T>(key: string, fallback: T): Promise<T> {
  return kvGet<T>(key, fallback);
}

export async function idbSaveMeta<T>(key: string, value: T): Promise<void> {
  await kvSet(key, value);
}

export async function idbLoadFiles(): Promise<OSFileNode[]> {
  const db = await openDB();
  const existing = await new Promise<OSFileNode[]>((resolve, reject) => {
    const tx = db.transaction(STORE_FILES, 'readonly');
    const req = tx.objectStore(STORE_FILES).getAll();
    req.onsuccess = () => resolve((req.result as OSFileNode[]) || []);
    req.onerror = () => reject(classifyStorageError(req.error, 'Failed to read files metadata.'));
  });
  if (existing.length > 0) {
    // Ensure system folders always exist after non-destructive upgrades
    for (const folderId of ['folder-downloads', 'folder-wallpapers']) {
      if (!existing.some((f) => f.id === folderId)) {
        const template =
          INITIAL_FILES.find((f) => f.id === folderId) ??
          (folderId === 'folder-wallpapers'
            ? {
                id: 'folder-wallpapers',
                parentId: null,
                name: 'Wallpapers',
                type: 'folder' as const,
                sizeBytes: 0,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                storageLocation: 'builtin' as const,
              }
            : null);
        if (template) {
          existing.unshift(template);
          await idbUpsertFile(template);
        }
      }
    }
    return existing;
  }
  await idbSaveFiles(INITIAL_FILES);
  return INITIAL_FILES;
}

export async function idbSaveFiles(nodes: OSFileNode[]): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_FILES, 'readwrite');
    const store = tx.objectStore(STORE_FILES);
    store.clear();
    for (const node of nodes) {
      store.put(node);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(classifyStorageError(tx.error, 'Failed to save file metadata.'));
    tx.onabort = () => reject(classifyStorageError(tx.error ?? new DOMException('Aborted', 'AbortError')));
  });
}

export async function idbUpsertFile(node: OSFileNode): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_FILES, 'readwrite');
    tx.objectStore(STORE_FILES).put(node);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(classifyStorageError(tx.error, 'Failed to update file metadata.'));
    tx.onabort = () => reject(classifyStorageError(tx.error ?? new DOMException('Aborted', 'AbortError')));
  });
}

/**
 * Atomic single-transaction write of BOTH file metadata and actual binary Blob content.
 * Never resolves until the IndexedDB transaction commits cleanly.
 */
export async function idbSaveFileWithBlob(
  node: OSFileNode,
  blobRecord: StoredFileBlobRecord,
): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_FILES, STORE_FILE_BLOBS], 'readwrite');
    tx.objectStore(STORE_FILE_BLOBS).put(blobRecord);
    tx.objectStore(STORE_FILES).put(node);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(classifyStorageError(tx.error, 'Unable to save file to device storage.'));
    tx.onabort = () => reject(classifyStorageError(tx.error ?? new DOMException('Aborted', 'AbortError')));
  });
}

export async function idbLoadFileBlob(id: string): Promise<StoredFileBlobRecord | null> {
  const db = await openDB();
  return await new Promise<StoredFileBlobRecord | null>((resolve, reject) => {
    const tx = db.transaction(STORE_FILE_BLOBS, 'readonly');
    const req = tx.objectStore(STORE_FILE_BLOBS).get(id);
    req.onsuccess = () => resolve((req.result as StoredFileBlobRecord | undefined) ?? null);
    req.onerror = () => reject(classifyStorageError(req.error, 'Failed to load file content.'));
  });
}

export async function idbListFileBlobKeys(): Promise<Set<string>> {
  const db = await openDB();
  return await new Promise<Set<string>>((resolve, reject) => {
    const tx = db.transaction(STORE_FILE_BLOBS, 'readonly');
    const req = tx.objectStore(STORE_FILE_BLOBS).getAllKeys();
    req.onsuccess = () => resolve(new Set(((req.result as string[]) || []).map(String)));
    req.onerror = () => reject(classifyStorageError(req.error, 'Failed to inspect stored blobs.'));
  });
}

export async function idbListAllWallpaperBlobs(): Promise<StoredWallpaperRecord[]> {
  try {
    const db = await openDB();
    return await new Promise<StoredWallpaperRecord[]>((resolve) => {
      if (!db.objectStoreNames.contains(STORE_WALLPAPERS)) {
        resolve([]);
        return;
      }
      const tx = db.transaction(STORE_WALLPAPERS, 'readonly');
      const req = tx.objectStore(STORE_WALLPAPERS).getAll();
      req.onsuccess = () => resolve((req.result as StoredWallpaperRecord[]) || []);
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function idbDeleteFile(id: string, alsoDeleteBlob = true): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const stores = alsoDeleteBlob ? [STORE_FILES, STORE_FILE_BLOBS] : [STORE_FILES];
    const tx = db.transaction(stores, 'readwrite');
    tx.objectStore(STORE_FILES).delete(id);
    if (alsoDeleteBlob) {
      tx.objectStore(STORE_FILE_BLOBS).delete(id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(classifyStorageError(tx.error, 'Failed to delete file.'));
    tx.onabort = () => reject(classifyStorageError(tx.error ?? new DOMException('Aborted', 'AbortError')));
  });
}

export async function idbDeleteFilesBatch(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_FILES, STORE_FILE_BLOBS], 'readwrite');
    const filesStore = tx.objectStore(STORE_FILES);
    const blobsStore = tx.objectStore(STORE_FILE_BLOBS);
    for (const id of ids) {
      filesStore.delete(id);
      blobsStore.delete(id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(classifyStorageError(tx.error, 'Failed to delete selected files.'));
    tx.onabort = () => reject(classifyStorageError(tx.error ?? new DOMException('Aborted', 'AbortError')));
  });
}

export async function idbLoadSyncQueue(): Promise<import('../types/os.ts').FailedUploadEntry[]> {
  try {
    const db = await openDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_SYNC_QUEUE, 'readonly');
      const req = tx.objectStore(STORE_SYNC_QUEUE).getAll();
      req.onsuccess = () => resolve((req.result as import('../types/os.ts').FailedUploadEntry[]) || []);
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function idbUpsertSyncQueueEntry(
  entry: import('../types/os.ts').FailedUploadEntry,
): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_SYNC_QUEUE, 'readwrite');
    tx.objectStore(STORE_SYNC_QUEUE).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(classifyStorageError(tx.error));
  });
}

export async function idbRemoveSyncQueueEntry(id: string): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_SYNC_QUEUE, 'readwrite');
    tx.objectStore(STORE_SYNC_QUEUE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(classifyStorageError(tx.error));
  });
}

export async function idbLoadMessages(): Promise<LisaMessage[]> {
  try {
    const db = await openDB();
    const list = await new Promise<LisaMessage[]>((resolve) => {
      const tx = db.transaction(STORE_MESSAGES, 'readonly');
      const req = tx.objectStore(STORE_MESSAGES).getAll();
      req.onsuccess = () => resolve((req.result as LisaMessage[]) || []);
      req.onerror = () => resolve([]);
    });
    return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    return [];
  }
}

export async function idbSaveMessages(messages: LisaMessage[]): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_MESSAGES, 'readwrite');
      const store = tx.objectStore(STORE_MESSAGES);
      store.clear();
      for (const m of messages.slice(-80)) {
        store.put(m);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function idbLoadDownloads(): Promise<DownloadItem[]> {
  try {
    const db = await openDB();
    const list = await new Promise<DownloadItem[]>((resolve) => {
      const tx = db.transaction(STORE_DOWNLOADS, 'readonly');
      const req = tx.objectStore(STORE_DOWNLOADS).getAll();
      req.onsuccess = () => resolve((req.result as DownloadItem[]) || []);
      req.onerror = () => resolve([]);
    });
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
}

export async function idbSaveDownload(item: DownloadItem): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DOWNLOADS, 'readwrite');
      tx.objectStore(STORE_DOWNLOADS).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function idbDeleteDownload(id: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DOWNLOADS, 'readwrite');
      tx.objectStore(STORE_DOWNLOADS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function idbLoadBookmarks(): Promise<BrowserBookmark[]> {
  return kvGet<BrowserBookmark[]>('browser_bookmarks', DEFAULT_BOOKMARKS);
}

export async function idbSaveBookmarks(items: BrowserBookmark[]): Promise<void> {
  await kvSet('browser_bookmarks', items);
}

export async function idbLoadBrowserHistory(): Promise<BrowserHistoryEntry[]> {
  return kvGet<BrowserHistoryEntry[]>('browser_history', []);
}

export async function idbSaveBrowserHistory(
  items: BrowserHistoryEntry[],
): Promise<void> {
  await kvSet('browser_history', items.slice(0, 120));
}

export async function idbLoadBusinessData(): Promise<BusinessDataset> {
  return kvGet<BusinessDataset>('business_dataset', EMPTY_BUSINESS);
}

export async function idbSaveBusinessData(data: BusinessDataset): Promise<void> {
  await kvSet('business_dataset', data);
}

export interface StoredWallpaperRecord {
  id: string;
  blob: Blob;
  name: string;
  mimeType: string;
  updatedAt: string;
}

export async function idbSaveWallpaperBlob(
  id: string,
  blob: Blob,
  name: string,
  mimeType: string,
): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_WALLPAPERS, 'readwrite');
    tx.objectStore(STORE_WALLPAPERS).put({
      id,
      blob,
      name,
      mimeType,
      updatedAt: new Date().toISOString(),
    } satisfies StoredWallpaperRecord);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Unable to save wallpaper to device storage.'));
  });
}

export async function idbLoadWallpaperBlob(id: string): Promise<StoredWallpaperRecord | null> {
  try {
    const db = await openDB();
    return await new Promise<StoredWallpaperRecord | null>((resolve) => {
      const tx = db.transaction(STORE_WALLPAPERS, 'readonly');
      const req = tx.objectStore(STORE_WALLPAPERS).get(id);
      req.onsuccess = () => resolve((req.result as StoredWallpaperRecord | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function idbDeleteWallpaperBlob(id: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_WALLPAPERS, 'readwrite');
      tx.objectStore(STORE_WALLPAPERS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore cleanup errors
  }
}

export async function idbLoadWorkspaceSnapshot(
  viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280,
  viewportH = typeof window !== 'undefined' ? window.innerHeight : 800,
): Promise<WorkspaceSnapshot | null> {
  try {
    const raw = await kvGet<unknown>('workspace_snapshot_v2', null);
    if (!raw) return null;
    return sanitizeWorkspaceSnapshot(raw, viewportW, viewportH);
  } catch {
    return null;
  }
}

export async function idbSaveWorkspaceSnapshot(
  snapshot: WorkspaceSnapshot,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put(snapshot, 'workspace_snapshot_v2');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Storage quota exceeded.'));
    });
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to save workspace layout locally.';
    return { ok: false, error: msg };
  }
}

