export type AppId =
  | 'files'
  | 'editor'
  | 'calculator'
  | 'browser'
  | 'images'
  | 'media'
  | 'settings'
  | 'terminal'
  | 'store'
  | 'lisa'
  | 'search'
  | 'notes'
  | 'clock'
  | 'palette'
  | 'downloads'
  | 'business';

export type DeviceMode = 'mobile' | 'tablet' | 'desktop';

export type ThemeMode = 'dark' | 'light';

export type AccentColorId = 'sky' | 'emerald' | 'amber' | 'slate';

export type LisaModelMode = 'flash-lite' | 'helium';

export type LisaLanguageMode = 'auto' | 'en' | 'hinglish';

export type OSFileNodeType =
  | 'folder'
  | 'text'
  | 'pdf'
  | 'document'
  | 'image'
  | 'audio'
  | 'video'
  | 'binary'
  | 'link';

export type StorageLocation = 'local_idb' | 'cloud_encrypted' | 'hybrid' | 'builtin';

export type FileBlobStatus = 'ok' | 'missing_blob' | 'corrupted' | 'url_only';

export type FileCloudSyncStatus =
  | 'local_only'
  | 'uploading'
  | 'retrying'
  | 'synced'
  | 'failed'
  | 'pending';

export interface OSFileNode {
  id: string;
  parentId: string | null;
  name: string;
  type: OSFileNodeType;
  mimeType?: string;
  /** Text content for small text/markdown notes, or built-in asset path. NEVER a blob: object URL! */
  content?: string;
  sizeBytes: number;
  createdAt?: string;
  updatedAt: string;
  lastOpenedAt?: string;
  sourceUrl?: string;
  isPinned?: boolean;
  isFavorite?: boolean;
  isImported?: boolean;
  storageLocation?: StorageLocation;
  ownerId?: string | null;
  orgId?: number | null;
  checksumSha256?: string;
  hasBlob?: boolean;
  blobStatus?: FileBlobStatus;
  cloudStatus?: FileCloudSyncStatus;
  cloudFileKey?: string;
  cloudKeyVersion?: string;
  cloudVerifiedAt?: string;
  lastSyncError?: string;
}

export interface StorageHealthInfo {
  available: boolean;
  persisted: boolean;
  persistSupported: boolean;
  estimateSupported: boolean;
  usageBytes: number;
  quotaBytes: number;
  usagePercent: number;
  totalFiles: number;
  blobCount: number;
  corruptedCount: number;
  missingBlobCount: number;
  lastHealthCheckAt: string;
  health: 'healthy' | 'warning' | 'critical' | 'unavailable';
  message: string;
}

export interface FailedUploadEntry {
  id: string;
  fileId: string;
  filename: string;
  sizeBytes: number;
  orgId?: number | null;
  attempts: number;
  lastError: string;
  failedAt: string;
}

export interface DownloadItem {
  id: string;
  filename: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  receivedBytes: number;
  status: 'in_progress' | 'paused' | 'completed' | 'failed' | 'cancelled';
  error?: string;
  fileNodeId?: string;
  savedToDevice?: boolean;
  supportsRange?: boolean;
  storageLocationLabel?: string;
  sha256?: string;
  createdAt: string;
}

export interface BrowserBookmark {
  id: string;
  title: string;
  url: string;
  createdAt: string;
}

export interface BrowserHistoryEntry {
  id: string;
  title: string;
  url: string;
  visitedAt: string;
}

export type WindowSnapEdge =
  | 'left'
  | 'right'
  | 'top_left'
  | 'top_right'
  | 'bottom_left'
  | 'bottom_right'
  | 'maximize'
  | null;

export interface WindowRestoreBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState {
  id: string;
  appId: AppId;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  isMinimized: boolean;
  isMaximized: boolean;
  snapEdge?: WindowSnapEdge;
  restoreBounds?: WindowRestoreBounds | null;
  launchPayload?: Record<string, unknown>;
}

export interface DesktopIconPosition {
  x: number;
  y: number;
}

export interface TaskbarPrefs {
  autoHide: boolean;
  compact: boolean;
  showClock: boolean;
  pinnedApps: AppId[];
}

export interface WorkspaceSnapshot {
  schemaVersion: number;
  version: number;
  updatedAt: string;
  windows: WindowState[];
  activeWindowId: string | null;
  desktopIconPositions: Record<string, DesktopIconPosition>;
  taskbarPrefs: TaskbarPrefs;
  lisaSideOpen?: boolean;
}

export type SyncStatus =
  | 'local'
  | 'offline'
  | 'syncing'
  | 'synced'
  | 'error'
  | 'conflict';

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  timestamp: string;
  source?: string;
  read: boolean;
}

export interface LisaActionCommand {
  id?: string;
  type:
    | 'open_app'
    | 'close_app'
    | 'set_theme'
    | 'set_wallpaper'
    | 'create_note'
    | 'create_folder'
    | 'delete_file'
    | 'run_terminal_info'
    | 'search_workspace'
    | 'create_business_report'
    | 'set_model';
  requiresApproval?: boolean;
  approvalStatus?: 'pending' | 'approved' | 'rejected';
  description?: string;
  appId?: AppId;
  theme?: ThemeMode;
  wallpaperId?: string;
  title?: string;
  content?: string;
  folderName?: string;
  fileName?: string;
  query?: string;
  model?: LisaModelMode;
}

export interface LisaMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  thoughtSummary?: string | null;
  modelUsed?: string;
  actions?: LisaActionCommand[];
  createdAt: string;
}

export interface CustomWallpaperConfig {
  id: string;
  /** Unified OS Files node ID pointing to the persisted Blob in file_blobs store */
  fileId?: string;
  /** Preserved original video file ID when a trimmed clip is exported */
  originalFileId?: string;
  checksumSha256?: string;
  kind: 'image' | 'video';
  name: string;
  mimeType: string;
  sizeBytes: number;
  fit: 'cover' | 'contain' | 'center';
  muted: boolean;
  loop: boolean;
  trimStartSec: number;
  trimEndSec: number;
  durationSec: number;
  performanceMode: 'auto' | 'always' | 'static_mobile';
  posterDataUrl?: string;
  updatedAt: string;
}

export interface OSSettings {
  theme: ThemeMode;
  wallpaperId: string;
  customWallpaper?: CustomWallpaperConfig | null;
  accentColor: AccentColorId;
  fontScale: 'compact' | 'normal' | 'large';
  reducedMotion: boolean;
  lisaLanguage: LisaLanguageMode;
  lisaModel: LisaModelMode;
  installedApps: AppId[];
}

export interface OSUser {
  uid: string;
  email: string;
  displayName: string | null;
  photoURL: string | null;
  emailVerified?: boolean;
  providerIds?: string[];
  lastSignInTime?: string | null;
}

export interface SemanticSearchResult {
  sourceType: 'file' | 'app' | 'note' | 'command';
  sourceKey: string;
  title: string;
  snippet: string;
  score: number;
  appId?: AppId;
  fileId?: string;
}

export interface AppDefinition {
  id: AppId;
  name: string;
  shortName: string;
  description: string;
  category: 'Core' | 'Productivity' | 'Media' | 'System' | 'AI' | 'Store';
  defaultWidth: number;
  defaultHeight: number;
  isCore: boolean;
  accentBg: string;
  accentText: string;
}

export interface WallpaperDefinition {
  id: string;
  name: string;
  themeHint: 'dark' | 'light';
  src: string;
  fallbackGradient: string;
}

// Business Center models
export interface BizCustomer {
  id: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  notes: string;
  isSample?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BizProduct {
  id: string;
  sku: string;
  name: string;
  category: string;
  priceCents: number;
  costCents: number;
  stockQty: number;
  lowStockThreshold: number;
  isSample?: boolean;
  updatedAt: string;
}

export interface BizStockLog {
  id: string;
  productId: string;
  productName: string;
  delta: number;
  reason: string;
  createdAt: string;
}

export interface BizOrderLine {
  productId: string;
  productName: string;
  qty: number;
  unitPriceCents: number;
}

export interface BizOrder {
  id: string;
  orderNumber: string;
  customerId?: string;
  customerName: string;
  items: BizOrderLine[];
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  status: 'draft' | 'pending' | 'paid' | 'fulfilled' | 'cancelled';
  isSample?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BizExpense {
  id: string;
  title: string;
  category: string;
  amountCents: number;
  expenseDate: string;
  notes: string;
  isSample?: boolean;
  createdAt: string;
}

export interface BizEmployee {
  id: string;
  name: string;
  role: string;
  email: string;
  department: string;
  status: 'active' | 'on_leave' | 'inactive';
  isSample?: boolean;
  createdAt: string;
}

export interface BizTask {
  id: string;
  title: string;
  assigneeName: string;
  priority: 'low' | 'medium' | 'high';
  status: 'todo' | 'in_progress' | 'done';
  dueDate: string;
  notes: string;
  isSample?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessDataset {
  customers: BizCustomer[];
  products: BizProduct[];
  stockLogs: BizStockLog[];
  orders: BizOrder[];
  expenses: BizExpense[];
  employees: BizEmployee[];
  tasks: BizTask[];
}
