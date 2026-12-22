import type {
  CustomWallpaperConfig,
  FailedUploadEntry,
  FileCloudSyncStatus,
  OSFileNode,
  OSFileNodeType,
  StorageHealthInfo,
} from '../types/os.ts';
import {
  classifyStorageError,
  idbDeleteFile,
  idbDeleteFilesBatch,
  idbListAllWallpaperBlobs,
  idbListFileBlobKeys,
  idbLoadFileBlob,
  idbLoadFiles,
  idbLoadSyncQueue,
  idbRemoveSyncQueueEntry,
  idbSaveFileWithBlob,
  idbUpsertFile,
  idbUpsertSyncQueueEntry,
  StorageError,
  type StoredFileBlobRecord,
} from './idb.ts';
import { authFetch } from './firebase.ts';
import { nextSyncAttemptCount } from './syncHelpers.ts';

export const WALLPAPERS_FOLDER_ID = 'folder-wallpapers';
export const DOWNLOADS_FOLDER_ID = 'folder-downloads';
export const CLOUD_CHUNK_BYTES = 512 * 1024; // 512 KB chunks for resumable uploads

export function classifyFileNodeType(filename: string, mimeType = ''): OSFileNodeType {
  const mime = mimeType.toLowerCase();
  const ext = filename.toLowerCase().split('.').pop() || '';

  if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif', 'svg'].includes(ext)) {
    return 'image';
  }
  if (mime.startsWith('video/') || ['mp4', 'webm', 'mov', 'm4v', 'ogv', 'mkv'].includes(ext)) {
    return 'video';
  }
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus'].includes(ext)) {
    return 'audio';
  }
  if (mime === 'application/pdf' || ext === 'pdf') {
    return 'pdf';
  }
  if (
    [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.ms-powerpoint',
      'application/rtf',
      'application/vnd.oasis.opendocument.text',
    ].includes(mime) ||
    ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'rtf'].includes(ext)
  ) {
    return 'document';
  }
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    ['txt', 'md', 'markdown', 'json', 'csv', 'xml', 'yaml', 'yml', 'log', 'html', 'css', 'ts', 'tsx', 'js', 'jsx', 'py', 'sql'].includes(ext)
  ) {
    return 'text';
  }
  return 'binary';
}

export function isTextEditableType(type: OSFileNodeType): boolean {
  return type === 'text';
}

export function isBinaryBlobType(type: OSFileNodeType): boolean {
  return type !== 'folder' && type !== 'link';
}

export function isTemporaryObjectUrl(value?: string | null): boolean {
  return typeof value === 'string' && value.startsWith('blob:');
}

export function makeStorageFileId(prefix = 'file'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function inferMimeFromFilename(filename: string, fallback = 'application/octet-stream'): string {
  const ext = filename.toLowerCase().split('.').pop() || '';
  const map: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    avif: 'image/avif',
    bmp: 'image/bmp',
    svg: 'image/svg+xml',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    mkv: 'video/x-matroska',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
    flac: 'audio/flac',
    aac: 'audio/aac',
    opus: 'audio/opus',
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    odt: 'application/vnd.oasis.opendocument.text',
    ods: 'application/vnd.oasis.opendocument.spreadsheet',
    rtf: 'application/rtf',
    txt: 'text/plain',
    md: 'text/markdown',
    csv: 'text/csv',
    json: 'application/json',
    xml: 'application/xml',
    yaml: 'text/yaml',
    yml: 'text/yaml',
  };
  return map[ext] || fallback;
}

export function bufferToHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export async function computeBlobSha256(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', buf);
    return bufferToHex(digest);
  }
  // Fallback FNV-1a double hash ONLY if WebCrypto subtle is absent in an old test runtime
  const bytes = new Uint8Array(buf);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[bytes.length - 1 - i];
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function dataUrlToBlob(dataUrl: string, fallbackMime = 'application/octet-stream'): Blob {
  const comma = dataUrl.indexOf(',');
  if (comma === -1) return new Blob([], { type: fallbackMime });
  const header = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  const mimeMatch = /data:([^;,]+)/i.exec(header);
  const mime = mimeMatch?.[1] || fallbackMime;
  if (/;base64/i.test(header)) {
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }
  return new Blob([decodeURIComponent(body)], { type: mime });
}

export function detectDuplicateFile(
  existingFiles: OSFileNode[],
  candidate: { name: string; sizeBytes: number; checksumSha256?: string },
): OSFileNode | null {
  if (candidate.checksumSha256) {
    const byHash = existingFiles.find(
      (f) => f.type !== 'folder' && f.checksumSha256 === candidate.checksumSha256 && f.sizeBytes === candidate.sizeBytes,
    );
    if (byHash) return byHash;
  }
  return (
    existingFiles.find(
      (f) =>
        f.type !== 'folder' &&
        f.name.toLowerCase() === candidate.name.toLowerCase() &&
        f.sizeBytes === candidate.sizeBytes &&
        candidate.sizeBytes > 0,
    ) ?? null
  );
}

/**
 * Pure non-destructive merge between local IndexedDB files and cloud file metadata.
 * CRITICAL FIX: Cloud sync NEVER deletes local imported files (audio, video, PDF, images, etc.)
 * just because the cloud returned an empty or smaller list.
 */
export function mergeCloudAndLocalFiles(
  localFiles: OSFileNode[],
  cloudFiles: OSFileNode[],
): OSFileNode[] {
  const merged = new Map<string, OSFileNode>();

  for (const local of localFiles) {
    merged.set(local.id, local);
  }

  for (const cloud of cloudFiles) {
    const existing = merged.get(cloud.id);
    if (!existing) {
      merged.set(cloud.id, {
        ...cloud,
        storageLocation: cloud.hasBlob ? 'cloud_encrypted' : cloud.storageLocation ?? 'cloud_encrypted',
        cloudStatus: 'synced',
      });
      continue;
    }

    const existingTs = Date.parse(existing.updatedAt || '0') || 0;
    const cloudTs = Date.parse(cloud.updatedAt || '0') || 0;
    const keepLocalContent =
      existing.hasBlob ||
      (existing.content && !isTemporaryObjectUrl(existing.content) && (!cloud.content || existing.content.length > cloud.content.length));

    merged.set(cloud.id, {
      ...(cloudTs > existingTs ? { ...existing, ...cloud } : { ...cloud, ...existing }),
      content: keepLocalContent ? existing.content : cloud.content ?? existing.content,
      hasBlob: Boolean(existing.hasBlob || cloud.hasBlob),
      blobStatus: existing.hasBlob ? existing.blobStatus ?? 'ok' : cloud.blobStatus ?? existing.blobStatus,
      checksumSha256: existing.checksumSha256 || cloud.checksumSha256,
      cloudFileKey: cloud.cloudFileKey || existing.cloudFileKey,
      cloudKeyVersion: cloud.cloudKeyVersion || existing.cloudKeyVersion,
      cloudStatus: 'synced',
      storageLocation:
        existing.hasBlob && (cloud.cloudFileKey || cloud.hasBlob)
          ? 'hybrid'
          : existing.hasBlob
            ? 'local_idb'
            : cloud.storageLocation ?? existing.storageLocation,
    });
  }

  return Array.from(merged.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function isFileProtectedAsWallpaper(
  fileId: string,
  customWallpaper?: CustomWallpaperConfig | null,
): boolean {
  if (!customWallpaper) return false;
  return (
    customWallpaper.fileId === fileId ||
    customWallpaper.originalFileId === fileId ||
    customWallpaper.id === fileId
  );
}

/**
 * Atomic import of any File/Blob into permanent IndexedDB storage.
 * Stores binary bytes in `file_blobs` + metadata in `files` in ONE transaction.
 * Computes SHA-256 integrity hash before commit.
 * NEVER stores a temporary URL.createObjectURL() string.
 */
export async function saveImportedBlob(input: {
  blob: Blob;
  filename: string;
  mimeType?: string;
  parentId: string | null;
  ownerId?: string | null;
  orgId?: number | null;
  sourceUrl?: string;
  overrideId?: string;
  onProgress?: (pct: number) => void;
}): Promise<{ node: OSFileNode; blobRecord: StoredFileBlobRecord }> {
  input.onProgress?.(15);
  const now = new Date().toISOString();
  const mimeType = input.mimeType || input.blob.type || inferMimeFromFilename(input.filename);
  const type = classifyFileNodeType(input.filename, mimeType);
  const id = input.overrideId || makeStorageFileId('imp');

  // Compute integrity hash strictly from actual bytes
  const sha256 = await computeBlobSha256(input.blob);
  input.onProgress?.(55);

  // Small plain-text files keep preview text inline for Text Editor & Smart Search
  let inlineText: string | undefined;
  if (type === 'text' && input.blob.size <= 512 * 1024) {
    try {
      inlineText = await input.blob.text();
    } catch {
      inlineText = undefined;
    }
  }

  const node: OSFileNode = {
    id,
    parentId: input.parentId,
    name: input.filename,
    type,
    mimeType,
    content: inlineText,
    sizeBytes: input.blob.size,
    createdAt: now,
    updatedAt: now,
    sourceUrl: input.sourceUrl,
    isImported: true,
    storageLocation: 'local_idb',
    ownerId: input.ownerId ?? null,
    orgId: input.orgId ?? null,
    checksumSha256: sha256,
    hasBlob: true,
    blobStatus: 'ok',
    cloudStatus: 'local_only',
  };

  const blobRecord: StoredFileBlobRecord = {
    id,
    blob: input.blob,
    mimeType,
    sizeBytes: input.blob.size,
    sha256,
    ownerId: input.ownerId ?? null,
    orgId: input.orgId ?? null,
    createdAt: now,
    updatedAt: now,
  };

  input.onProgress?.(80);
  // Throws StorageError loudly on QuotaExceededError / AbortError / Unavailable
  await idbSaveFileWithBlob(node, blobRecord);
  input.onProgress?.(100);
  return { node, blobRecord };
}

export async function copyFileRecordWithBlob(
  source: OSFileNode,
  targetParentId: string | null,
  ownerId?: string | null,
): Promise<OSFileNode> {
  const now = new Date().toISOString();
  const copyName = `Copy of ${source.name}`;
  const newId = makeStorageFileId(source.type === 'folder' ? 'folder' : 'copy');

  if (source.type === 'folder') {
    const folder: OSFileNode = {
      ...source,
      id: newId,
      name: copyName,
      parentId: targetParentId,
      createdAt: now,
      updatedAt: now,
      ownerId: ownerId ?? source.ownerId ?? null,
    };
    await idbUpsertFile(folder);
    return folder;
  }

  const rec = await idbLoadFileBlob(source.id).catch(() => null);
  if (rec?.blob) {
    const saved = await saveImportedBlob({
      blob: rec.blob,
      filename: copyName,
      mimeType: source.mimeType || rec.mimeType,
      parentId: targetParentId,
      ownerId: ownerId ?? source.ownerId ?? null,
      orgId: source.orgId ?? null,
      overrideId: newId,
    });
    return saved.node;
  }

  const copied: OSFileNode = {
    ...source,
    id: newId,
    name: copyName,
    parentId: targetParentId,
    createdAt: now,
    updatedAt: now,
    ownerId: ownerId ?? source.ownerId ?? null,
    cloudFileKey: undefined,
    cloudStatus: 'local_only',
  };
  await idbUpsertFile(copied);
  return copied;
}

export async function verifySingleFileIntegrity(node: OSFileNode): Promise<{
  ok: boolean;
  status: OSFileNode['blobStatus'];
  actualHash?: string;
  reason?: string;
}> {
  if (node.type === 'folder' || node.type === 'link') {
    return { ok: true, status: 'ok' };
  }
  if (isTemporaryObjectUrl(node.content) && !node.hasBlob) {
    return {
      ok: false,
      status: 'missing_blob',
      reason: 'Legacy temporary object URL expired after reload. Re-import or restore from cloud backup.',
    };
  }
  if (!node.hasBlob) {
    return { ok: true, status: node.content ? 'url_only' : 'ok' };
  }
  const rec = await idbLoadFileBlob(node.id).catch(() => null);
  if (!rec || !rec.blob) {
    return {
      ok: false,
      status: 'missing_blob',
      reason: 'Binary content is missing from local storage.',
    };
  }
  if (rec.blob.size !== node.sizeBytes && node.sizeBytes > 0) {
    return {
      ok: false,
      status: 'corrupted',
      reason: `Size mismatch (expected ${node.sizeBytes} bytes, found ${rec.blob.size} bytes).`,
    };
  }
  if (node.checksumSha256) {
    const actualHash = await computeBlobSha256(rec.blob);
    if (actualHash !== node.checksumSha256) {
      return {
        ok: false,
        status: 'corrupted',
        actualHash,
        reason: 'Checksum mismatch — file bytes may have been altered or corrupted.',
      };
    }
    return { ok: true, status: 'ok', actualHash };
  }
  return { ok: true, status: 'ok' };
}

/**
 * Non-destructive startup migration:
 * 1. Converts legacy base64 `data:` image/file contents into real `file_blobs` entries.
 * 2. Detects & flags dead legacy `blob:` object URLs left by older builds.
 * 3. Migrates legacy `wallpapers` store blobs into unified Files (`folder-wallpapers`)
 *    WITHOUT deleting the original `wallpapers` store record until verified.
 */
export async function migrateLegacyStorage(
  customWallpaper?: CustomWallpaperConfig | null,
): Promise<{
  files: OSFileNode[];
  migratedWallpaperConfig?: CustomWallpaperConfig | null;
  migratedCount: number;
  brokenCount: number;
}> {
  let files = await idbLoadFiles();
  const blobKeys = await idbListFileBlobKeys().catch(() => new Set<string>());
  let migratedCount = 0;
  let brokenCount = 0;
  const updatedList: OSFileNode[] = [];

  for (const node of files) {
    if (node.type === 'folder' || node.type === 'link') {
      updatedList.push(node);
      continue;
    }

    // Legacy base64 data URL inside metadata store -> move actual Blob to file_blobs
    if (node.content && node.content.startsWith('data:') && !blobKeys.has(node.id)) {
      try {
        const blob = dataUrlToBlob(node.content, node.mimeType || inferMimeFromFilename(node.name));
        const sha256 = await computeBlobSha256(blob);
        const migrated: OSFileNode = {
          ...node,
          type: classifyFileNodeType(node.name, blob.type || node.mimeType),
          mimeType: blob.type || node.mimeType,
          content: undefined,
          sizeBytes: blob.size,
          hasBlob: true,
          blobStatus: 'ok',
          checksumSha256: sha256,
          storageLocation: 'local_idb',
          createdAt: node.createdAt || node.updatedAt,
        };
        await idbSaveFileWithBlob(migrated, {
          id: node.id,
          blob,
          mimeType: blob.type || node.mimeType || 'application/octet-stream',
          sizeBytes: blob.size,
          sha256,
          ownerId: node.ownerId ?? null,
          orgId: node.orgId ?? null,
          createdAt: migrated.createdAt || node.updatedAt,
          updatedAt: node.updatedAt,
        });
        blobKeys.add(node.id);
        migratedCount++;
        updatedList.push(migrated);
        continue;
      } catch {
        // Leave original record untouched if quota prevents migration
        updatedList.push(node);
        continue;
      }
    }

    // Dead temporary blob: URL from older importFiles bug
    if (isTemporaryObjectUrl(node.content)) {
      const hasRealBlob = blobKeys.has(node.id);
      const cleaned: OSFileNode = {
        ...node,
        content: undefined,
        hasBlob: hasRealBlob,
        blobStatus: hasRealBlob ? 'ok' : 'missing_blob',
      };
      if (!hasRealBlob) brokenCount++;
      await idbUpsertFile(cleaned).catch(() => {});
      updatedList.push(cleaned);
      continue;
    }

    // Verify existing hasBlob pointer still exists in file_blobs
    if (node.hasBlob && !blobKeys.has(node.id)) {
      brokenCount++;
      const flagged: OSFileNode = { ...node, blobStatus: 'missing_blob' };
      await idbUpsertFile(flagged).catch(() => {});
      updatedList.push(flagged);
      continue;
    }

    // Backfill createdAt / storageLocation for older metadata rows
    if (!node.createdAt || !node.storageLocation) {
      const enriched: OSFileNode = {
        ...node,
        createdAt: node.createdAt || node.updatedAt,
        storageLocation: node.hasBlob
          ? 'local_idb'
          : node.content?.startsWith('/src/assets/')
            ? 'builtin'
            : 'local_idb',
      };
      updatedList.push(enriched);
      continue;
    }

    updatedList.push(node);
  }

  // Migrate legacy `wallpapers` store records into unified Files (`folder-wallpapers`)
  const legacyWallpapers = await idbListAllWallpaperBlobs();
  let migratedWallpaperConfig = customWallpaper ?? null;

  if (legacyWallpapers.length > 0 && !updatedList.some((f) => f.id === WALLPAPERS_FOLDER_ID)) {
    const wpFolder: OSFileNode = {
      id: WALLPAPERS_FOLDER_ID,
      parentId: null,
      name: 'Wallpapers',
      type: 'folder',
      sizeBytes: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      storageLocation: 'builtin',
    };
    await idbUpsertFile(wpFolder).catch(() => {});
    updatedList.unshift(wpFolder);
  }

  for (const wpRec of legacyWallpapers) {
    if (!wpRec?.id || !wpRec?.blob) continue;
    const existsInFiles = updatedList.some((f) => f.id === wpRec.id);
    if (!existsInFiles) {
      try {
        const saved = await saveImportedBlob({
          blob: wpRec.blob,
          filename: wpRec.name || `wallpaper-${wpRec.id}`,
          mimeType: wpRec.mimeType || wpRec.blob.type,
          parentId: WALLPAPERS_FOLDER_ID,
          overrideId: wpRec.id,
        });
        updatedList.unshift(saved.node);
        blobKeys.add(wpRec.id);
        migratedCount++;
      } catch {
        // Never delete original wallpaper blob if migration cannot commit
      }
    }
    if (migratedWallpaperConfig && migratedWallpaperConfig.id === wpRec.id && !migratedWallpaperConfig.fileId) {
      migratedWallpaperConfig = {
        ...migratedWallpaperConfig,
        fileId: wpRec.id,
      };
    }
  }

  files = updatedList;
  return { files, migratedWallpaperConfig, migratedCount, brokenCount };
}

/**
 * Resolves a fresh playable/displayable URL for a file node.
 * Returns { url, revoke } — callers MUST call revoke() on unmount/change to avoid memory leaks.
 */
export async function resolveFileObjectUrl(
  node: OSFileNode,
): Promise<{ url: string | null; isObjectUrl: boolean; error?: string }> {
  if (node.hasBlob) {
    try {
      const rec = await idbLoadFileBlob(node.id);
      if (rec?.blob) {
        return { url: URL.createObjectURL(rec.blob), isObjectUrl: true };
      }
    } catch (err) {
      return {
        url: null,
        isObjectUrl: false,
        error: classifyStorageError(err).message,
      };
    }
  }

  // Fallback for built-in static assets (e.g. /src/assets/...) or legacy data URLs
  if (node.content && !isTemporaryObjectUrl(node.content)) {
    if (node.content.startsWith('data:') || node.content.startsWith('/src/') || node.content.startsWith('https://')) {
      return { url: node.content, isObjectUrl: false };
    }
  }

  return {
    url: null,
    isObjectUrl: false,
    error: node.blobStatus === 'missing_blob'
      ? 'This file content is missing from local storage. Re-import it or restore from cloud backup.'
      : 'Preview unavailable for this file.',
  };
}

export async function getFileBlob(fileId: string): Promise<Blob | null> {
  try {
    const rec = await idbLoadFileBlob(fileId);
    return rec?.blob ?? null;
  } catch {
    return null;
  }
}

export async function requestPersistentStorage(): Promise<{
  supported: boolean;
  persisted: boolean;
}> {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return { supported: false, persisted: false };
  }
  try {
    if (navigator.storage.persisted) {
      const already = await navigator.storage.persisted();
      if (already) return { supported: true, persisted: true };
    }
    if (navigator.storage.persist) {
      const granted = await navigator.storage.persist();
      return { supported: true, persisted: granted };
    }
    return { supported: false, persisted: false };
  } catch {
    return { supported: false, persisted: false };
  }
}

export async function getStorageHealthReport(files: OSFileNode[]): Promise<StorageHealthInfo> {
  const now = new Date().toISOString();
  let available = true;
  let blobCount = 0;
  let persisted = false;
  let persistSupported = false;
  let estimateSupported = false;
  let usageBytes = 0;
  let quotaBytes = 0;

  try {
    const keys = await idbListFileBlobKeys();
    blobCount = keys.size;
  } catch {
    available = false;
  }

  if (typeof navigator !== 'undefined' && navigator.storage) {
    if (navigator.storage.persisted) {
      persistSupported = true;
      persisted = await navigator.storage.persisted().catch(() => false);
    }
    if (navigator.storage.estimate) {
      estimateSupported = true;
      const est = await navigator.storage.estimate().catch(() => null);
      usageBytes = est?.usage ?? 0;
      quotaBytes = est?.quota ?? 0;
    }
  }

  const usagePercent = quotaBytes > 0 ? Math.min(100, Math.round((usageBytes / quotaBytes) * 100)) : 0;
  const corruptedCount = files.filter((f) => f.blobStatus === 'corrupted').length;
  const missingBlobCount = files.filter((f) => f.blobStatus === 'missing_blob').length;

  let health: StorageHealthInfo['health'] = 'healthy';
  let message = persisted
    ? 'Persistent IndexedDB storage is granted and healthy.'
    : 'IndexedDB is active. Click "Request persistent storage" so the browser avoids clearing files.';

  if (!available) {
    health = 'unavailable';
    message = 'IndexedDB is unavailable. Files cannot be safely persisted in this browsing session.';
  } else if (usagePercent >= 92 || corruptedCount > 0 || missingBlobCount > 0) {
    health = usagePercent >= 95 ? 'critical' : 'warning';
    const parts: string[] = [];
    if (usagePercent >= 92) parts.push(`Storage is ${usagePercent}% full.`);
    if (corruptedCount > 0) parts.push(`${corruptedCount} file(s) failed integrity verification.`);
    if (missingBlobCount > 0) parts.push(`${missingBlobCount} file(s) are missing binary content.`);
    message = parts.join(' ');
  }

  return {
    available,
    persisted,
    persistSupported,
    estimateSupported,
    usageBytes,
    quotaBytes,
    usagePercent,
    totalFiles: files.filter((f) => f.type !== 'folder').length,
    blobCount,
    corruptedCount,
    missingBlobCount,
    lastHealthCheckAt: now,
    health,
    message,
  };
}

/**
 * Uploads a locally persisted Blob to encrypted server-side cloud storage in resumable chunks.
 * Tracks failures inside `sync_queue` so interrupted uploads can be retried cleanly.
 */
export async function uploadFileToEncryptedCloud(
  node: OSFileNode,
  opts?: {
    orgId?: number | null;
    isWallpaper?: boolean;
    isRetry?: boolean;
    onProgress?: (pct: number) => void;
    onStatusChange?: (status: FileCloudSyncStatus, detail?: string) => void;
    chunkSize?: number;
    signal?: AbortSignal;
  },
): Promise<{
  ok: boolean;
  fileKey?: string;
  keyVersion?: string;
  sha256?: string;
  verifiedAt?: string;
  version?: number;
  error?: string;
}> {
  const chunkSize = opts?.chunkSize ?? CLOUD_CHUNK_BYTES;
  const targetOrgId = opts?.orgId ?? node.orgId ?? null;
  try {
    opts?.onStatusChange?.(opts?.isRetry ? 'retrying' : 'pending');
    let blob: Blob | null = await getFileBlob(node.id);
    if (!blob && node.type === 'text' && typeof node.content === 'string') {
      blob = new Blob([node.content], { type: node.mimeType || 'text/plain;charset=utf-8' });
    }
    if (!blob) {
      throw new Error('Local file content is unavailable for backup.');
    }
    if (opts?.signal?.aborted) {
      throw new Error('Upload cancelled.');
    }
    const sha256 = node.checksumSha256 || (await computeBlobSha256(blob));
    const totalChunks = Math.max(1, Math.ceil(blob.size / chunkSize));

    opts?.onProgress?.(5);
    const initRes = await authFetch('/api/storage/init', {
      method: 'POST',
      signal: opts?.signal,
      body: JSON.stringify({
        fileKey: node.cloudFileKey || node.id,
        filename: node.name,
        mimeType: node.mimeType || blob.type || inferMimeFromFilename(node.name),
        nodeType: node.type,
        parentKey: node.parentId,
        sizeBytes: blob.size,
        sha256Hash: sha256,
        totalChunks,
        orgId: targetOrgId,
        isWallpaper: Boolean(opts?.isWallpaper),
      }),
    });
    if (!initRes.ok) {
      const errJson = await initRes.json().catch(() => ({}));
      throw new Error(errJson.error || `Backup init failed (${initRes.status})`);
    }
    const initData = (await initRes.json()) as {
      fileKey: string;
      uploadToken: string;
      version?: number;
      alreadyReady?: boolean;
      existingChunks?: number[];
    };
    const alreadyUploaded = new Set<number>(initData.existingChunks || []);

    if (!initData.alreadyReady) {
      for (let idx = 0; idx < totalChunks; idx++) {
        if (opts?.signal?.aborted) {
          throw new Error('Upload cancelled. Resume anytime to finish remaining chunks.');
        }
        if (!alreadyUploaded.has(idx)) {
          const start = idx * chunkSize;
          const end = Math.min(blob.size, start + chunkSize);
          const slice = blob.slice(start, end);
          const chunkBytes = await slice.arrayBuffer();
          const chunkSha256 = await computeBlobSha256(slice);

          const putRes = await authFetch(
            `/api/storage/upload/${encodeURIComponent(initData.fileKey)}/chunk/${idx}`,
            {
              method: 'PUT',
              signal: opts?.signal,
              headers: {
                'Content-Type': 'application/octet-stream',
                'X-Upload-Token': initData.uploadToken,
                'X-Chunk-SHA256': chunkSha256,
              },
              body: chunkBytes,
            },
          );
          if (!putRes.ok) {
            const errJson = await putRes.json().catch(() => ({}));
            throw new Error(errJson.error || `Chunk ${idx + 1}/${totalChunks} upload failed.`);
          }
        }
        opts?.onProgress?.(Math.min(92, Math.round(((idx + 1) / totalChunks) * 90)));
      }
    } else {
      opts?.onProgress?.(90);
    }

    const finRes = await authFetch(
      `/api/storage/finalize/${encodeURIComponent(initData.fileKey)}`,
      {
        method: 'POST',
        signal: opts?.signal,
        headers: {
          'X-Upload-Token': initData.uploadToken,
        },
        body: JSON.stringify({ expectedSha256: sha256, orgId: targetOrgId }),
      },
    );
    if (!finRes.ok) {
      const errJson = await finRes.json().catch(() => ({}));
      throw new Error(errJson.error || 'Cloud integrity verification failed.');
    }
    const finData = (await finRes.json()) as {
      fileKey: string;
      keyVersion: string;
      verifiedAt: string;
      sha256Hash: string;
      version?: number;
    };

    const updated: OSFileNode = {
      ...node,
      checksumSha256: sha256,
      cloudFileKey: finData.fileKey,
      cloudKeyVersion: finData.keyVersion,
      cloudVerifiedAt: finData.verifiedAt,
      cloudStatus: 'synced',
      storageLocation: node.hasBlob ? 'hybrid' : 'cloud_encrypted',
      lastSyncError: undefined,
    };
    await idbUpsertFile(updated);
    await idbRemoveSyncQueueEntry(node.id).catch(() => {});
    opts?.onStatusChange?.('synced');
    opts?.onProgress?.(100);
    return {
      ok: true,
      fileKey: finData.fileKey,
      keyVersion: finData.keyVersion,
      sha256: finData.sha256Hash,
      verifiedAt: finData.verifiedAt,
      version: finData.version,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Cloud upload interrupted.';
    const queue = await idbLoadSyncQueue().catch(() => [] as FailedUploadEntry[]);
    const existingEntry = queue.find((e) => e.id === node.id || e.fileId === node.id);
    const failedEntry: FailedUploadEntry = {
      id: node.id,
      fileId: node.id,
      filename: node.name,
      sizeBytes: node.sizeBytes,
      orgId: opts?.orgId ?? node.orgId ?? null,
      attempts: nextSyncAttemptCount(existingEntry?.attempts),
      lastError: message,
      failedAt: new Date().toISOString(),
    };
    await idbUpsertSyncQueueEntry(failedEntry).catch(() => {});
    await idbUpsertFile({
      ...node,
      cloudStatus: 'failed',
      lastSyncError: message,
    }).catch(() => {});
    opts?.onStatusChange?.('failed', message);
    return { ok: false, error: message };
  }
}

export async function downloadFileFromEncryptedCloud(
  fileKey: string,
  expectedMeta: {
    id: string;
    filename: string;
    mimeType?: string;
    parentId: string | null;
    sha256Hash?: string;
    orgId?: number | null;
    ownerId?: string | null;
  },
  onProgress?: (pct: number) => void,
  signal?: AbortSignal,
): Promise<{ ok: boolean; node?: OSFileNode; error?: string }> {
  try {
    if (signal?.aborted) {
      throw new Error('Download cancelled.');
    }
    onProgress?.(10);
    const tokenRes = await authFetch(
      `/api/storage/files/${encodeURIComponent(fileKey)}/download-token${
        expectedMeta.orgId ? `?orgId=${encodeURIComponent(String(expectedMeta.orgId))}` : ''
      }`,
      { signal },
    );
    if (!tokenRes.ok) {
      const errJson = await tokenRes.json().catch(() => ({}));
      throw new Error(errJson.error || 'Download authorization failed.');
    }
    const { downloadUrl, sha256Hash } = (await tokenRes.json()) as {
      downloadUrl: string;
      sha256Hash?: string;
    };

    onProgress?.(35);
    const res = await fetch(downloadUrl, { signal });
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      throw new Error(errJson.error || `Cloud download failed (${res.status}).`);
    }
    const blob = await res.blob();
    if (signal?.aborted) {
      throw new Error('Download cancelled.');
    }
    onProgress?.(75);

    const actualHash = await computeBlobSha256(blob);
    const expectedHash = expectedMeta.sha256Hash || sha256Hash;
    if (expectedHash && actualHash !== expectedHash) {
      throw new Error('Integrity check failed after download: file checksum mismatch.');
    }

    const saved = await saveImportedBlob({
      blob,
      filename: expectedMeta.filename,
      mimeType: expectedMeta.mimeType || blob.type,
      parentId: expectedMeta.parentId,
      ownerId: expectedMeta.ownerId ?? null,
      orgId: expectedMeta.orgId ?? null,
      overrideId: expectedMeta.id,
    });
    const hydrated: OSFileNode = {
      ...saved.node,
      cloudFileKey: fileKey,
      cloudStatus: 'synced',
      storageLocation: 'hybrid',
      cloudVerifiedAt: new Date().toISOString(),
      lastSyncError: undefined,
    };
    await idbUpsertFile(hydrated);
    onProgress?.(100);
    return { ok: true, node: hydrated };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to restore file from cloud.',
    };
  }
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export { idbDeleteFile, idbDeleteFilesBatch, idbLoadSyncQueue, idbRemoveSyncQueueEntry, StorageError };
