const BLOCKED_EXTENSIONS = new Set([
  'exe',
  'msi',
  'bat',
  'cmd',
  'sh',
  'ps1',
  'vbs',
  'vbe',
  'js',
  'jse',
  'wsf',
  'scr',
  'dll',
  'com',
  'pif',
  'hta',
  'jar',
  'apk',
  'app',
  'dmg',
  'pkg',
  'deb',
  'rpm',
]);

export const ALLOWED_UPLOAD_MIMES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/xml',
  'text/yaml',
  'application/json',
  'application/xml',
  'application/x-yaml',
  'application/rtf',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/zip',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
  'audio/mpeg',
  'audio/wav',
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'audio/flac',
  'audio/aac',
  'audio/opus',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-matroska',
]);

export function sanitizeFilename(raw: string): string {
  const withoutPath = raw.replace(/\\/g, '/').split('/').pop() ?? 'file';
  const cleaned = withoutPath
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/\.\.+/g, '.')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'untitled-file';
  }
  return cleaned.slice(0, 180);
}

export function hasBlockedExtension(filename: string): boolean {
  const parts = filename.toLowerCase().split('.');
  if (parts.length < 2) return false;
  const ext = parts[parts.length - 1];
  return BLOCKED_EXTENSIONS.has(ext);
}

export interface UploadValidationResult {
  ok: boolean;
  safeName: string;
  error?: string;
}

export function validateUploadMetadata(input: {
  filename: string;
  mimeType?: string | null;
  sizeBytes: number;
  maxBytes?: number;
  allowedMimes?: Set<string>;
}): UploadValidationResult {
  const safeName = sanitizeFilename(input.filename);
  if (hasBlockedExtension(safeName)) {
    return {
      ok: false,
      safeName,
      error: `File type not allowed for security reasons: ${safeName}`,
    };
  }
  const limit = input.maxBytes ?? 100 * 1024 * 1024;
  if (!Number.isFinite(input.sizeBytes) || input.sizeBytes < 0 || input.sizeBytes > limit) {
    return {
      ok: false,
      safeName,
      error: `File exceeds maximum allowed size (${Math.round(limit / (1024 * 1024))} MB).`,
    };
  }
  if (input.mimeType && input.mimeType.trim()) {
    const normalized = input.mimeType.split(';')[0].trim().toLowerCase();
    const allowlist = input.allowedMimes ?? ALLOWED_UPLOAD_MIMES;
    if (normalized !== 'application/octet-stream' && !allowlist.has(normalized)) {
      return {
        ok: false,
        safeName,
        error: `Unsupported file MIME type: ${normalized}`,
      };
    }
  }
  return { ok: true, safeName };
}
