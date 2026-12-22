import type { OSFileNode } from '../types/os.ts';

export interface SaveDeviceResult {
  saved: boolean;
  method: 'file-system-access' | 'browser-download' | 'cancelled';
  message: string;
}

export function nodeToBlob(node: OSFileNode): Blob | null {
  if (node.type === 'text') {
    return new Blob([node.content ?? ''], {
      type: node.mimeType ?? 'text/plain;charset=utf-8',
    });
  }
  if (!node.content) return null;
  if (node.content.startsWith('data:')) {
    const [header, b64] = node.content.split(',');
    const mimeMatch = /data:([^;]+)/.exec(header);
    const mime = mimeMatch ? mimeMatch[1] : node.mimeType || 'application/octet-stream';
    const binary = atob(b64 || '');
    const arr = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      arr[i] = binary.charCodeAt(i);
    }
    return new Blob([arr], { type: mime });
  }
  return null;
}

/**
 * Save a Blob to the user's actual device storage.
 * Uses File System Access API when supported (desktop Chromium), otherwise standard browser download.
 */
export async function saveBlobToDevice(
  blob: Blob,
  filename: string,
  preferPicker = false,
): Promise<SaveDeviceResult> {
  const safeName = filename.replace(/[<>:"/\\|?*]/g, '_') || 'download';

  if (preferPicker && typeof window !== 'undefined' && 'showSaveFilePicker' in window) {
    try {
      const picker = window as unknown as {
        showSaveFilePicker: (opts: { suggestedName: string }) => Promise<{
          createWritable: () => Promise<{
            write: (data: Blob) => Promise<void>;
            close: () => Promise<void>;
          }>;
        }>;
      };
      const handle = await picker.showSaveFilePicker({ suggestedName: safeName });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return {
        saved: true,
        method: 'file-system-access',
        message: `Saved "${safeName}" using your device file picker.`,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return {
          saved: false,
          method: 'cancelled',
          message: 'Save cancelled by user.',
        };
      }
      // Fall through to standard browser download
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return {
    saved: true,
    method: 'browser-download',
    message: `Started browser download for "${safeName}".`,
  };
}

export async function exportNodeToDevice(
  node: OSFileNode,
  preferPicker = false,
): Promise<SaveDeviceResult> {
  if (node.hasBlob) {
    try {
      const { idbLoadFileBlob } = await import('./idb.ts');
      const rec = await idbLoadFileBlob(node.id);
      if (rec?.blob) {
        return saveBlobToDevice(rec.blob, node.name, preferPicker);
      }
    } catch {
      // fall through to inline content fallback
    }
  }
  const blob = nodeToBlob(node);
  if (blob) {
    return saveBlobToDevice(blob, node.name, preferPicker);
  }
  if (node.content && !node.content.startsWith('blob:')) {
    const a = document.createElement('a');
    a.href = node.content;
    a.download = node.name;
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return {
      saved: true,
      method: 'browser-download',
      message: `Requested browser download for "${node.name}".`,
    };
  }
  return {
    saved: false,
    method: 'cancelled',
    message: 'No exportable content found for this item. Re-import or restore from cloud backup.',
  };
}

export async function getStorageUsageEstimate(): Promise<{
  usageBytes: number;
  quotaBytes: number;
  supported: boolean;
}> {
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      return {
        usageBytes: est.usage ?? 0,
        quotaBytes: est.quota ?? 0,
        supported: true,
      };
    }
  } catch {
    // ignore
  }
  return { usageBytes: 0, quotaBytes: 0, supported: false };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
