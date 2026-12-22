import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Cloud,
  Copy,
  Download,
  Edit3,
  FilePlus,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderPlus,
  Grid,
  HardDrive,
  Heart,
  Image as ImageIcon,
  Info,
  List,
  Loader2,
  Music,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  CustomWallpaperConfig,
  DeviceMode,
  FailedUploadEntry,
  OSFileNode,
  StorageHealthInfo,
} from '../../types/os.ts';
import { formatFileSize } from '../../lib/deviceDownload.ts';
import {
  isFileProtectedAsWallpaper,
  resolveFileObjectUrl,
} from '../../lib/fileStorage.ts';

interface FileManagerAppProps {
  files: OSFileNode[];
  localReady?: boolean;
  isSignedIn?: boolean;
  deviceMode: DeviceMode;
  customWallpaper?: CustomWallpaperConfig | null;
  storageHealth?: StorageHealthInfo | null;
  failedUploads?: FailedUploadEntry[];
  lastBackupAt?: string | null;
  lastSyncAt?: string | null;
  importProgress?: { label: string; pct: number } | null;
  storageError?: string | null;
  onDismissStorageError?: () => void;
  onCreateFolder: (name: string, parentId: string | null) => void;
  onCreateFile: (name: string, parentId: string | null, content?: string) => OSFileNode;
  onImportFiles: (fileList: FileList, parentId: string | null) => Promise<void>;
  onCopyFile?: (source: OSFileNode, targetParentId: string | null) => Promise<void>;
  onSaveFile: (node: OSFileNode) => void;
  onOpenFile: (node: OSFileNode) => void;
  onDeleteFile: (id: string, force?: boolean) => void;
  onTogglePin: (id: string) => void;
  onDownloadFile: (node: OSFileNode) => void;
  onRequestPersist?: () => Promise<void>;
  onBackupNow?: () => Promise<void>;
  onRestoreFromCloud?: () => Promise<void>;
  onExportAll?: () => Promise<void>;
  onRetryFailedUpload?: (entry: FailedUploadEntry) => Promise<void>;
}

type SectionFilter = 'workspace' | 'recent' | 'favorites' | 'downloads';
type TypeFilter = 'all' | 'image' | 'pdf' | 'document' | 'video' | 'audio' | 'text';

const FileImageThumb: React.FC<{ node: OSFileNode; className?: string }> = ({
  node,
  className = 'w-full h-full object-cover',
}) => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let revoke: string | null = null;
    void resolveFileObjectUrl(node).then((res) => {
      if (!alive) {
        if (res.isObjectUrl && res.url) URL.revokeObjectURL(res.url);
        return;
      }
      if (res.isObjectUrl && res.url) revoke = res.url;
      setUrl(res.url);
    });
    return () => {
      alive = false;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [node.id, node.hasBlob, node.content, node.updatedAt]);

  if (!url) {
    return (
      <div className="w-full h-full flex items-center justify-center text-rose-400">
        <ImageIcon size={20} />
      </div>
    );
  }
  return <img src={url} alt={node.name} referrerPolicy="no-referrer" className={className} />;
};

const FileInlinePreviewModal: React.FC<{
  node: OSFileNode;
  onClose: () => void;
  onDownload: (node: OSFileNode) => void;
}> = ({ node, onClose, onDownload }) => {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let revoke: string | null = null;
    setErr(null);
    void resolveFileObjectUrl(node).then((res) => {
      if (!alive) {
        if (res.isObjectUrl && res.url) URL.revokeObjectURL(res.url);
        return;
      }
      if (res.isObjectUrl && res.url) revoke = res.url;
      setUrl(res.url);
      if (res.error) setErr(res.error);
    });
    return () => {
      alive = false;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [node.id, node.hasBlob, node.content]);

  return (
    <div className="absolute inset-0 z-40 bg-slate-950/80 backdrop-blur-sm flex flex-col p-4">
      <div className="flex items-center justify-between gap-3 pb-3 text-white">
        <div className="min-w-0">
          <div className="text-sm font-semibold truncate">{node.name}</div>
          <div className="text-[11px] text-slate-400 tabular-nums">
            {node.mimeType || node.type} · {formatFileSize(node.sizeBytes)}
            {node.checksumSha256 ? ` · SHA-256: ${node.checksumSha256.slice(0, 12)}…` : ''}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onDownload(node)}
            className="min-h-[34px] px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium inline-flex items-center gap-1.5"
          >
            <Download size={13} />
            Export
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="min-h-[34px] min-w-[34px] rounded-lg bg-slate-800 hover:bg-slate-700 flex items-center justify-center"
          >
            <X size={16} />
          </button>
        </div>
      </div>
      <div className="flex-1 min-h-0 rounded-xl bg-slate-900 border border-slate-800 overflow-hidden flex items-center justify-center">
        {err ? (
          <div className="text-center p-6 text-rose-400 text-xs max-w-md space-y-2">
            <AlertTriangle size={28} className="mx-auto" />
            <p>{err}</p>
          </div>
        ) : !url ? (
          <Loader2 size={24} className="animate-spin text-sky-400" />
        ) : node.type === 'pdf' ? (
          <iframe src={url} title={node.name} className="w-full h-full bg-white" />
        ) : node.type === 'image' ? (
          <img src={url} alt={node.name} className="max-h-full max-w-full object-contain" />
        ) : node.type === 'video' ? (
          <video src={url} controls className="max-h-full max-w-full" />
        ) : node.type === 'audio' ? (
          <div className="p-6 w-full max-w-md">
            <audio src={url} controls className="w-full" />
          </div>
        ) : (
          <div className="text-center p-6 text-slate-300 text-xs space-y-3">
            <FileText size={32} className="mx-auto text-sky-400" />
            <p>Binary document stored safely in IndexedDB.</p>
            <button
              type="button"
              onClick={() => onDownload(node)}
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium"
            >
              Download to open on your device
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export const FileManagerApp: React.FC<FileManagerAppProps> = ({
  files,
  localReady = true,
  isSignedIn = false,
  deviceMode,
  customWallpaper,
  storageHealth,
  failedUploads = [],
  lastBackupAt,
  lastSyncAt,
  importProgress,
  storageError,
  onDismissStorageError,
  onCreateFolder,
  onCreateFile,
  onImportFiles,
  onCopyFile,
  onSaveFile,
  onOpenFile,
  onDeleteFile,
  onTogglePin,
  onDownloadFile,
  onRequestPersist,
  onBackupNow,
  onRestoreFromCloud,
  onExportAll,
  onRetryFailedUpload,
}) => {
  const [section, setSection] = useState<SectionFilter>('workspace');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'name' | 'date' | 'size' | 'type'>('name');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>(
    deviceMode === 'mobile' ? 'list' : 'grid',
  );
  const [creating, setCreating] = useState<'folder' | 'file' | null>(null);
  const [newName, setNewName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [clipboardNode, setClipboardNode] = useState<OSFileNode | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [previewNode, setPreviewNode] = useState<OSFileNode | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [showPermissionInfo, setShowPermissionInfo] = useState(false);
  const [showHealthPanel, setShowHealthPanel] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const showToast = (msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => setStatusMessage(null), 3200);
  };

  const folders = useMemo(
    () => files.filter((f) => f.type === 'folder'),
    [files],
  );

  const breadcrumbs = useMemo(() => {
    const chain: Array<{ id: string | null; name: string }> = [
      { id: null, name: 'Workspace' },
    ];
    let cursor = currentFolderId;
    const seen = new Set<string>();
    const stack: Array<{ id: string; name: string }> = [];
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const found = files.find((f) => f.id === cursor);
      if (!found) break;
      stack.push({ id: found.id, name: found.name });
      cursor = found.parentId;
    }
    return [...chain, ...stack.reverse()];
  }, [currentFolderId, files]);

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = files.filter((item) => {
      if (typeFilter !== 'all' && item.type !== 'folder') {
        if (typeFilter === 'document') {
          if (item.type !== 'document' && item.type !== 'pdf' && item.type !== 'binary') return false;
        } else if (item.type !== typeFilter) {
          return false;
        }
      }
      if (q) {
        return (
          item.name.toLowerCase().includes(q) ||
          (item.type === 'text' && (item.content ?? '').toLowerCase().includes(q))
        );
      }
      if (typeFilter !== 'all' && item.type === 'folder') return false;
      if (typeFilter !== 'all') return true;
      if (section === 'recent') return item.type !== 'folder';
      if (section === 'favorites') return Boolean(item.isFavorite || item.isPinned);
      if (section === 'downloads') return item.parentId === 'folder-downloads';
      return item.parentId === currentFolderId;
    });

    return [...filtered].sort((a, b) => {
      if (section === 'recent') {
        return (b.lastOpenedAt || b.updatedAt).localeCompare(a.lastOpenedAt || a.updatedAt);
      }
      if (a.type === 'folder' && b.type !== 'folder') return -1;
      if (a.type !== 'folder' && b.type === 'folder') return 1;
      if (sortBy === 'date') return b.updatedAt.localeCompare(a.updatedAt);
      if (sortBy === 'size') return b.sizeBytes - a.sizeBytes;
      if (sortBy === 'type') return a.type.localeCompare(b.type);
      return a.name.localeCompare(b.name);
    });
  }, [files, section, typeFilter, currentFolderId, searchQuery, sortBy]);

  const handleOpenNodeSmart = (node: OSFileNode) => {
    if (node.type === 'folder') {
      setSection('workspace');
      setTypeFilter('all');
      setCurrentFolderId(node.id);
    } else if (node.type === 'pdf' || node.type === 'document' || node.type === 'binary') {
      setPreviewNode(node);
    } else {
      onOpenFile(node);
    }
  };

  const handleSubmitCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    const targetParent = section === 'downloads' ? 'folder-downloads' : currentFolderId;
    if (creating === 'folder') {
      onCreateFolder(trimmed, targetParent);
      showToast(`Created folder "${trimmed}"`);
    } else if (creating === 'file') {
      const nameWithExt = /\.[a-z0-9]+$/i.test(trimmed) ? trimmed : `${trimmed}.md`;
      const created = onCreateFile(nameWithExt, targetParent, '');
      onOpenFile(created);
    }
    setNewName('');
    setCreating(null);
  };

  const handleRenameSubmit = (node: OSFileNode) => {
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenamingId(null);
      return;
    }
    onSaveFile({
      ...node,
      name: trimmed,
      updatedAt: new Date().toISOString(),
    });
    setRenamingId(null);
    showToast(`Renamed to "${trimmed}"`);
  };

  const handlePaste = async () => {
    if (!clipboardNode) return;
    const targetParent = section === 'downloads' ? 'folder-downloads' : currentFolderId;
    if (onCopyFile) {
      await onCopyFile(clipboardNode, targetParent);
      showToast(`Copied "${clipboardNode.name}"`);
    } else {
      const copyName = `Copy of ${clipboardNode.name}`;
      if (clipboardNode.type === 'folder') {
        onCreateFolder(copyName, targetParent);
      } else {
        onCreateFile(copyName, targetParent, clipboardNode.content ?? '');
      }
      showToast(`Pasted "${copyName}"`);
    }
  };

  const handleImportChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    if (!list || list.length === 0) return;
    const targetParent = section === 'downloads' ? 'folder-downloads' : currentFolderId;
    await onImportFiles(list, targetParent);
    e.target.value = '';
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const targetParent = section === 'downloads' ? 'folder-downloads' : currentFolderId;
      await onImportFiles(e.dataTransfer.files, targetParent);
    }
  };

  const renderNodeIcon = (node: OSFileNode) => {
    if (node.type === 'folder') return <Folder size={20} className="text-sky-500 shrink-0" />;
    if (node.type === 'image') return <ImageIcon size={20} className="text-rose-400 shrink-0" />;
    if (node.type === 'audio') return <Music size={20} className="text-teal-400 shrink-0" />;
    if (node.type === 'video') return <Film size={20} className="text-indigo-400 shrink-0" />;
    if (node.type === 'pdf') return <FileText size={20} className="text-rose-500 shrink-0" />;
    return <FileText size={20} className="text-amber-400 shrink-0" />;
  };

  const workspaceBytes = useMemo(
    () => files.reduce((sum, f) => sum + (f.sizeBytes || 0), 0),
    [files],
  );

  const runHealthAction = async (label: string, fn?: () => Promise<void>) => {
    if (!fn) return;
    setBusyAction(label);
    try {
      await fn();
    } finally {
      setBusyAction(null);
    }
  };

  const healthColor =
    storageHealth?.health === 'critical' || storageHealth?.health === 'unavailable'
      ? 'text-rose-500'
      : storageHealth?.health === 'warning'
        ? 'text-amber-500'
        : 'text-emerald-500';

  if (!localReady) {
    return (
      <div className="h-full flex flex-col items-center justify-center bg-white dark:bg-slate-950 text-slate-500 gap-3 p-6">
        <Loader2 size={24} className="animate-spin text-sky-500" />
        <p className="text-xs font-medium">Restoring permanent file storage from IndexedDB...</p>
      </div>
    );
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleDrop}
      className={`flex flex-col h-full bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 relative ${
        isDragOver ? 'ring-2 ring-inset ring-sky-500' : ''
      }`}
    >
      <input ref={fileInputRef} type="file" multiple className="hidden" onChange={handleImportChange} />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        className="hidden"
        onChange={handleImportChange}
      />

      {/* Top toolbar */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="min-h-[38px] px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Upload size={14} />
          Import Files
        </button>
        {deviceMode !== 'mobile' && (
          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <FolderInput size={14} />
            Folder
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setCreating('folder');
            setNewName('');
          }}
          className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <FolderPlus size={14} />
          New Folder
        </button>
        <button
          type="button"
          onClick={() => {
            setCreating('file');
            setNewName('');
          }}
          className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <FilePlus size={14} />
          Doc
        </button>
        {clipboardNode && (
          <button
            type="button"
            onClick={() => void handlePaste()}
            className="min-h-[38px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <ClipboardPaste size={14} />
            Paste
          </button>
        )}

        <div className="relative flex-1 min-w-[130px]">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search files..."
            className="w-full min-h-[38px] pl-8 pr-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
        </div>

        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'name' | 'date' | 'size' | 'type')}
          aria-label="Sort files"
          className="min-h-[38px] px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs"
        >
          <option value="name">Name</option>
          <option value="date">Date</option>
          <option value="size">Size</option>
          <option value="type">Type</option>
        </select>

        <div className="flex items-center rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden shrink-0">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            aria-label="List view"
            className={`min-h-[36px] min-w-[36px] flex items-center justify-center ${
              viewMode === 'list' ? 'bg-slate-200 dark:bg-slate-800' : 'text-slate-500'
            }`}
          >
            <List size={15} />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('grid')}
            aria-label="Grid view"
            className={`min-h-[36px] min-w-[36px] flex items-center justify-center ${
              viewMode === 'grid' ? 'bg-slate-200 dark:bg-slate-800' : 'text-slate-500'
            }`}
          >
            <Grid size={15} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => setShowHealthPanel((v) => !v)}
          aria-label="Storage backup & health"
          title="Storage health, backup & recovery"
          className={`min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1.5 text-xs font-medium ${healthColor}`}
        >
          <HardDrive size={14} />
          <span className="hidden sm:inline">Backup</span>
        </button>

        <button
          type="button"
          onClick={() => setShowPermissionInfo((p) => !p)}
          aria-label="Storage info"
          className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-300 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white"
        >
          <Info size={15} />
        </button>
      </div>

      {/* Explicit storage errors (NEVER silently swallowed) */}
      {storageError && (
        <div className="px-4 py-2.5 bg-rose-50 dark:bg-rose-950/60 border-b border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle size={14} className="shrink-0" />
            <span>{storageError}</span>
          </div>
          {onDismissStorageError && (
            <button type="button" onClick={onDismissStorageError} className="shrink-0 underline">
              Dismiss
            </button>
          )}
        </div>
      )}

      {/* Save / import progress bar */}
      {importProgress && (
        <div className="px-4 py-2 bg-sky-50 dark:bg-sky-950/40 border-b border-sky-200 dark:border-sky-900 text-xs space-y-1">
          <div className="flex justify-between text-sky-700 dark:text-sky-300 font-medium">
            <span>{importProgress.label}</span>
            <span className="tabular-nums">{importProgress.pct}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-sky-200 dark:bg-sky-900 overflow-hidden">
            <div className="h-full bg-sky-600 transition-all" style={{ width: `${importProgress.pct}%` }} />
          </div>
        </div>
      )}

      {/* Backup, Cloud Recovery & Storage Health Panel */}
      {showHealthPanel && (
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldCheck size={15} className={healthColor} />
              <span>Storage Health: {storageHealth?.health?.toUpperCase() ?? 'CHECKING'}</span>
              {storageHealth?.persisted && (
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-normal">
                  · Persistent storage granted
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-500 tabular-nums">
              {storageHealth?.blobCount ?? 0} binary blobs stored · {storageHealth?.corruptedCount ?? 0} corrupted · {storageHealth?.missingBlobCount ?? 0} missing
            </div>
          </div>

          {storageHealth?.message && (
            <p className="text-[11px] text-slate-600 dark:text-slate-400">{storageHealth.message}</p>
          )}

          {storageHealth?.estimateSupported && storageHealth.quotaBytes > 0 && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-slate-500 tabular-nums">
                <span>Used: {formatFileSize(storageHealth.usageBytes)}</span>
                <span>Quota: {formatFileSize(storageHealth.quotaBytes)} ({storageHealth.usagePercent}%)</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    storageHealth.usagePercent >= 90 ? 'bg-rose-500' : storageHealth.usagePercent >= 75 ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                  style={{ width: `${storageHealth.usagePercent}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {onRequestPersist && !storageHealth?.persisted && (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => void runHealthAction('persist', onRequestPersist)}
                className="min-h-[32px] px-3 rounded-lg border border-emerald-500/50 text-emerald-700 dark:text-emerald-300 font-medium inline-flex items-center gap-1.5 hover:bg-emerald-500/10"
              >
                <ShieldCheck size={12} />
                Request Persistent Storage
              </button>
            )}
            {onBackupNow && (
              <button
                type="button"
                disabled={Boolean(busyAction) || !isSignedIn}
                onClick={() => void runHealthAction('backup', onBackupNow)}
                title={isSignedIn ? 'Upload & SHA-256 verify encrypted cloud backup' : 'Sign in inside Settings to back up to cloud'}
                className="min-h-[32px] px-3 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-medium inline-flex items-center gap-1.5"
              >
                {busyAction === 'backup' ? <Loader2 size={12} className="animate-spin" /> : <Cloud size={12} />}
                Backup Now
              </button>
            )}
            {onRestoreFromCloud && (
              <button
                type="button"
                disabled={Boolean(busyAction) || !isSignedIn}
                onClick={() => void runHealthAction('restore', onRestoreFromCloud)}
                className="min-h-[32px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-50 font-medium inline-flex items-center gap-1.5 hover:bg-slate-200 dark:hover:bg-slate-800"
              >
                {busyAction === 'restore' ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                Restore from Cloud
              </button>
            )}
            {onExportAll && (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => void runHealthAction('export', onExportAll)}
                className="min-h-[32px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 font-medium inline-flex items-center gap-1.5 hover:bg-slate-200 dark:hover:bg-slate-800"
              >
                <Download size={12} />
                Export All Files
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-4 text-[11px] text-slate-500">
            <span>Last verified backup: {lastBackupAt ? new Date(lastBackupAt).toLocaleString() : 'Never'}</span>
            <span>Last sync: {lastSyncAt ? new Date(lastSyncAt).toLocaleString() : 'Local only'}</span>
          </div>

          {failedUploads.length > 0 && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 space-y-1.5">
              <div className="font-semibold text-amber-700 dark:text-amber-300">
                Failed Cloud Uploads ({failedUploads.length})
              </div>
              {failedUploads.map((entry) => (
                <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="truncate max-w-[320px]" title={entry.lastError}>
                    {entry.filename} (attempt {entry.attempts}) — {entry.lastError}
                  </span>
                  {onRetryFailedUpload && (
                    <button
                      type="button"
                      onClick={() => void onRetryFailedUpload(entry)}
                      className="px-2 py-0.5 rounded bg-amber-600 text-white font-medium shrink-0"
                    >
                      Retry
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Section tabs + file type filters */}
      <div className="flex flex-wrap items-center gap-1 px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 overflow-x-auto no-scrollbar text-xs">
        {(
          [
            { id: 'workspace', label: 'Workspace', Icon: Folder },
            { id: 'recent', label: 'Recent', Icon: Clock },
            { id: 'favorites', label: 'Favorites', Icon: Heart },
            { id: 'downloads', label: 'Downloads', Icon: Download },
          ] as const
        ).map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setSection(id);
              setTypeFilter('all');
              setSearchQuery('');
              if (id === 'workspace') setCurrentFolderId(null);
            }}
            className={`px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 font-medium ${
              section === id
                ? 'bg-sky-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900'
            }`}
          >
            <Icon size={13} />
            {label}
          </button>
        ))}

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as TypeFilter)}
          aria-label="Filter by file type"
          className="ml-1 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-[11px]"
        >
          <option value="all">All types</option>
          <option value="image">Images</option>
          <option value="pdf">PDFs</option>
          <option value="document">Documents</option>
          <option value="video">Videos</option>
          <option value="audio">Audio</option>
          <option value="text">Text / Notes</option>
        </select>

        {section === 'workspace' && typeFilter === 'all' && (
          <div className="flex items-center gap-1 ml-2 pl-2 border-l border-slate-200 dark:border-slate-800">
            {breadcrumbs.map((crumb, index) => (
              <React.Fragment key={crumb.id ?? 'root'}>
                {index > 0 && <ChevronRight size={12} className="text-slate-400 shrink-0" />}
                <button
                  type="button"
                  onClick={() => setCurrentFolderId(crumb.id)}
                  className={`px-1.5 py-0.5 rounded whitespace-nowrap shrink-0 ${
                    index === breadcrumbs.length - 1 ? 'font-semibold' : 'text-slate-500 hover:underline'
                  }`}
                >
                  {crumb.name}
                </button>
              </React.Fragment>
            ))}
          </div>
        )}
        <span className="ml-auto text-[11px] text-slate-500 tabular-nums shrink-0 pl-2">
          {statusMessage ?? `${visibleItems.length} item${visibleItems.length === 1 ? '' : 's'}`}
        </span>
      </div>

      {showPermissionInfo && (
        <div className="px-4 py-3 text-xs bg-sky-50 dark:bg-sky-950/40 border-b border-sky-200 dark:border-sky-900/60 text-slate-700 dark:text-slate-300 leading-relaxed">
          Imported images, PDFs, documents, audio, video, and wallpapers store their actual binary bytes permanently inside browser IndexedDB (with SHA-256 integrity hashes). Object URLs are recreated on every reload and never stored as file paths. Sign in and use Backup Now for AES-256-GCM encrypted cloud recovery across devices.
        </div>
      )}

      {creating && (
        <form
          onSubmit={handleSubmitCreate}
          className="flex flex-wrap items-center gap-2 px-4 py-2.5 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800"
        >
          <input
            autoFocus
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={creating === 'folder' ? 'Folder name' : 'Document name (e.g. report.md)'}
            className="flex-1 min-w-[160px] min-h-[38px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs"
          />
          <button type="submit" className="min-h-[38px] px-4 rounded-lg bg-sky-600 text-white text-xs font-medium">
            Create
          </button>
          <button
            type="button"
            onClick={() => setCreating(null)}
            className="min-h-[38px] px-3 rounded-lg text-xs text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
        </form>
      )}

      {isDragOver && (
        <div className="pointer-events-none absolute inset-0 z-30 bg-sky-500/15 backdrop-blur-[1px] flex items-center justify-center">
          <div className="px-6 py-4 rounded-2xl bg-slate-950/90 text-white text-sm font-semibold">
            Drop files to save permanently in IndexedDB
          </div>
        </div>
      )}

      {/* File listing */}
      <div className="flex-1 overflow-y-auto os-scroll p-3 sm:p-4">
        {visibleItems.length === 0 ? (
          <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center px-6">
            <Folder size={36} className="text-slate-400 mb-3" />
            <p className="text-sm font-medium">{searchQuery ? 'No matching files' : 'No items here yet'}</p>
            <p className="text-xs text-slate-500 mt-1 max-w-xs">
              Import images, PDFs, documents, audio, or video from your device, drag & drop on desktop, or create a folder.
            </p>
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {visibleItems.map((node) => {
              const isWp = isFileProtectedAsWallpaper(node.id, customWallpaper);
              const isBroken = node.blobStatus === 'missing_blob' || node.blobStatus === 'corrupted';
              return (
                <div
                  key={node.id}
                  className={`flex flex-col rounded-xl border bg-slate-50/70 dark:bg-slate-900/60 hover:border-sky-500/60 transition-colors p-3 ${
                    isBroken ? 'border-rose-500/50' : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleOpenNodeSmart(node)}
                    className="flex flex-col items-start text-left flex-1 min-w-0"
                  >
                    {node.type === 'image' && (node.hasBlob || node.content) ? (
                      <div className="w-full h-24 rounded-lg overflow-hidden mb-2 bg-slate-200 dark:bg-slate-800">
                        <FileImageThumb node={node} />
                      </div>
                    ) : (
                      <div className="w-10 h-10 rounded-lg bg-slate-200/70 dark:bg-slate-800 flex items-center justify-center mb-2">
                        {renderNodeIcon(node)}
                      </div>
                    )}
                    <span className="text-xs font-medium leading-snug line-clamp-2 w-full">
                      {node.name}
                    </span>
                    <span className="text-[11px] text-slate-500 mt-1 tabular-nums flex flex-wrap items-center gap-1">
                      <span>{node.type === 'folder' ? 'Folder' : formatFileSize(node.sizeBytes)}</span>
                      {node.cloudStatus === 'synced' && (
                        <span title={node.cloudVerifiedAt ? `Verified ${new Date(node.cloudVerifiedAt).toLocaleString()}` : 'Synced'}>
                          <CheckCircle2 size={10} className="text-emerald-500" />
                        </span>
                      )}
                      {(node.cloudStatus === 'pending' || node.cloudStatus === 'uploading') && (
                        <span className="text-sky-500 inline-flex items-center gap-0.5" title="Sync pending">
                          <Loader2 size={10} className="animate-spin" />
                          <span>Pending</span>
                        </span>
                      )}
                      {node.cloudStatus === 'retrying' && (
                        <span className="text-amber-500 inline-flex items-center gap-0.5" title="Retrying cloud sync">
                          <Loader2 size={10} className="animate-spin" />
                          <span>Retrying</span>
                        </span>
                      )}
                      {node.cloudStatus === 'failed' && (
                        <span className="text-amber-600 dark:text-amber-400 inline-flex items-center gap-0.5" title={node.lastSyncError || 'Cloud sync failed'}>
                          <AlertTriangle size={10} />
                          <span>Failed</span>
                        </span>
                      )}
                      {isWp && <span className="text-sky-500 font-medium">· Wallpaper</span>}
                      {isBroken && <span className="text-rose-500 font-medium">· Missing</span>}
                    </span>
                    {node.cloudStatus === 'failed' && node.lastSyncError && (
                      <span className="text-[10px] text-amber-600 dark:text-amber-400 line-clamp-1 mt-0.5 w-full" title={node.lastSyncError}>
                        {node.lastSyncError}
                      </span>
                    )}
                  </button>
                  <div className="flex items-center justify-end gap-0.5 mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-800/80">
                    <button
                      type="button"
                      onClick={() => onTogglePin(node.id)}
                      title="Favorite"
                      aria-label="Toggle favorite"
                      className={`p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800 ${
                        node.isFavorite || node.isPinned ? 'text-rose-500' : 'text-slate-400'
                      }`}
                    >
                      <Heart size={13} fill={node.isFavorite || node.isPinned ? 'currentColor' : 'none'} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setClipboardNode(node);
                        showToast(`Copied "${node.name}"`);
                      }}
                      title="Copy"
                      aria-label="Copy"
                      className="p-1.5 rounded text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-800"
                    >
                      <Copy size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRenamingId(node.id);
                        setRenameValue(node.name);
                      }}
                      title="Rename"
                      aria-label="Rename"
                      className="p-1.5 rounded text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-800"
                    >
                      <Edit3 size={13} />
                    </button>
                    {node.type !== 'folder' && (
                      <button
                        type="button"
                        onClick={() => onDownloadFile(node)}
                        title="Export to device"
                        aria-label={`Export ${node.name}`}
                        className="p-1.5 rounded text-slate-400 hover:text-sky-500 hover:bg-slate-200 dark:hover:bg-slate-800"
                      >
                        <Download size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(node.id)}
                      title="Delete"
                      aria-label={`Delete ${node.name}`}
                      className="p-1.5 rounded text-slate-400 hover:text-rose-500 hover:bg-slate-200 dark:hover:bg-slate-800"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {visibleItems.map((node) => {
              const isWp = isFileProtectedAsWallpaper(node.id, customWallpaper);
              const isBroken = node.blobStatus === 'missing_blob' || node.blobStatus === 'corrupted';
              return (
                <div
                  key={node.id}
                  className="flex flex-wrap items-center gap-2 py-2 px-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-900/80"
                >
                  <button
                    type="button"
                    onClick={() => handleOpenNodeSmart(node)}
                    className="flex items-center gap-3 flex-1 min-w-[160px] text-left min-h-[42px]"
                  >
                    {renderNodeIcon(node)}
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate flex items-center gap-1.5">
                        <span className="truncate">{node.name}</span>
                        {isWp && <span className="text-[10px] text-sky-500 font-semibold shrink-0">Wallpaper</span>}
                        {node.cloudStatus === 'synced' && (
                          <span title={node.cloudVerifiedAt ? `Verified ${new Date(node.cloudVerifiedAt).toLocaleString()}` : 'Synced'}>
                            <CheckCircle2 size={12} className="text-emerald-500 shrink-0" />
                          </span>
                        )}
                        {(node.cloudStatus === 'pending' || node.cloudStatus === 'uploading') && (
                          <span className="text-[10px] text-sky-500 inline-flex items-center gap-0.5 shrink-0">
                            <Loader2 size={11} className="animate-spin" />
                            Pending
                          </span>
                        )}
                        {node.cloudStatus === 'retrying' && (
                          <span className="text-[10px] text-amber-500 inline-flex items-center gap-0.5 shrink-0">
                            <Loader2 size={11} className="animate-spin" />
                            Retrying
                          </span>
                        )}
                        {node.cloudStatus === 'failed' && (
                          <span className="text-[10px] text-amber-600 dark:text-amber-400 inline-flex items-center gap-0.5 shrink-0" title={node.lastSyncError || 'Cloud sync failed'}>
                            <AlertTriangle size={11} />
                            Failed
                          </span>
                        )}
                        {isBroken && <span className="text-[10px] text-rose-500 font-semibold shrink-0">Missing</span>}
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums truncate">
                        {node.type} · {node.type === 'folder' ? '—' : formatFileSize(node.sizeBytes)} ·{' '}
                        {new Date(node.updatedAt).toLocaleDateString()}
                        {node.cloudStatus === 'failed' && node.lastSyncError && (
                          <span className="text-amber-600 dark:text-amber-400"> · {node.lastSyncError}</span>
                        )}
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onTogglePin(node.id)}
                      aria-label="Favorite"
                      className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 ${
                        node.isFavorite || node.isPinned ? 'text-rose-500' : 'text-slate-400'
                      }`}
                    >
                      <Heart size={14} fill={node.isFavorite || node.isPinned ? 'currentColor' : 'none'} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setMovingId(node.id)}
                      aria-label="Move"
                      title="Move to folder"
                      className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800"
                    >
                      <FolderInput size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRenamingId(node.id);
                        setRenameValue(node.name);
                      }}
                      aria-label="Rename"
                      className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800"
                    >
                      <Edit3 size={14} />
                    </button>
                    {node.type !== 'folder' && (
                      <button
                        type="button"
                        onClick={() => onDownloadFile(node)}
                        aria-label={`Export ${node.name}`}
                        className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-sky-500 hover:bg-slate-200 dark:hover:bg-slate-800"
                      >
                        <Download size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(node.id)}
                      aria-label={`Delete ${node.name}`}
                      className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500 hover:bg-slate-200 dark:hover:bg-slate-800"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Inline rename / move / delete confirmation bars */}
      {renamingId && (() => {
        const target = files.find((f) => f.id === renamingId);
        if (!target) return null;
        return (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleRenameSubmit(target);
            }}
            className="px-4 py-2.5 bg-slate-100 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2"
          >
            <input
              autoFocus
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="flex-1 min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs"
            />
            <button type="submit" className="min-h-[36px] px-3 rounded-lg bg-sky-600 text-white text-xs font-medium">
              Rename
            </button>
            <button type="button" onClick={() => setRenamingId(null)} className="text-xs px-2 text-slate-500">
              Cancel
            </button>
          </form>
        );
      })()}

      {movingId && (() => {
        const target = files.find((f) => f.id === movingId);
        if (!target) return null;
        return (
          <div className="px-4 py-2.5 bg-slate-100 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 text-xs">
            <span>Move &quot;{target.name}&quot; to:</span>
            <button
              type="button"
              onClick={() => {
                onSaveFile({ ...target, parentId: null, updatedAt: new Date().toISOString() });
                setMovingId(null);
              }}
              className="px-2.5 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700"
            >
              Workspace Root
            </button>
            {folders
              .filter((f) => f.id !== target.id)
              .map((folder) => (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() => {
                    onSaveFile({ ...target, parentId: folder.id, updatedAt: new Date().toISOString() });
                    setMovingId(null);
                  }}
                  className="px-2.5 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700"
                >
                  {folder.name}
                </button>
              ))}
            <button type="button" onClick={() => setMovingId(null)} className="ml-auto text-slate-500">
              Cancel
            </button>
          </div>
        );
      })()}

      {confirmDeleteId && (() => {
        const target = files.find((f) => f.id === confirmDeleteId);
        if (!target) return null;
        const protectedWp = isFileProtectedAsWallpaper(target.id, customWallpaper);
        return (
          <div className="px-4 py-2.5 bg-rose-50 dark:bg-rose-950/50 border-t border-rose-200 dark:border-rose-900 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-rose-700 dark:text-rose-300 font-medium">
              {protectedWp
                ? `"${target.name}" is currently used as your desktop wallpaper! Delete it anyway?`
                : `Delete "${target.name}" permanently from OS Files?`}
            </span>
            <div className="flex items-center gap-2">
              {target.type !== 'folder' && (
                <button
                  type="button"
                  onClick={() => onDownloadFile(target)}
                  className="min-h-[32px] px-3 rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Export first
                </button>
              )}
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="min-h-[32px] px-3 rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteFile(target.id, protectedWp);
                  setConfirmDeleteId(null);
                  showToast(`Deleted "${target.name}"`);
                }}
                className="min-h-[32px] px-3 rounded-lg bg-rose-600 text-white font-medium"
              >
                {protectedWp ? 'Delete anyway' : 'Delete'}
              </button>
            </div>
          </div>
        );
      })()}

      {/* Storage usage footer */}
      <div className="px-4 py-1.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
        <span>Workspace files: {formatFileSize(workspaceBytes)}</span>
        <button
          type="button"
          onClick={() => setShowHealthPanel((v) => !v)}
          className={`hover:underline ${healthColor}`}
        >
          {storageHealth?.estimateSupported && storageHealth.quotaBytes > 0
            ? `Storage: ${formatFileSize(storageHealth.usageBytes)} / ${formatFileSize(storageHealth.quotaBytes)} (${storageHealth.persisted ? 'Persistent' : 'Standard'})`
            : 'IndexedDB persistent storage'}
        </button>
      </div>

      {previewNode && (
        <FileInlinePreviewModal
          node={previewNode}
          onClose={() => setPreviewNode(null)}
          onDownload={onDownloadFile}
        />
      )}
    </div>
  );
};
