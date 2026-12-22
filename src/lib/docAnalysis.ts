/**
 * Shared validation and metadata helpers for AI document analysis.
 * Pure TypeScript (zero node:* imports) so browser and server enforce the exact same rules.
 */

export type DocAnalysisMode = 'summary' | 'extract' | 'qa';

export type SupportedDocExtension = 'pdf' | 'docx' | 'xlsx' | 'pptx';

export const MAX_DOC_ANALYSIS_BYTES = 20 * 1024 * 1024; // 20 MB
export const INLINE_DOC_THRESHOLD_BYTES = 8 * 1024 * 1024; // 8 MB -> above this uses Files API

export const SUPPORTED_DOC_MIME_BY_EXT: Record<SupportedDocExtension, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export const SUPPORTED_DOC_MIMES = new Set<string>(Object.values(SUPPORTED_DOC_MIME_BY_EXT));

export const SUPPORTED_DOC_LABELS: Record<string, string> = {
  'application/pdf': 'PDF Document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word (.docx)',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'Excel (.xlsx)',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PowerPoint (.pptx)',
};

export const DOC_FILE_ACCEPT =
  '.pdf,.docx,.xlsx,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation';

export interface StructuredDocExtraction {
  title: string;
  documentType: string;
  summary: string;
  keyPoints: string[];
  entities: Array<{ label: string; value: string }>;
  tablesOrMetrics: Array<{ name: string; details: string }>;
  actionItems: string[];
}

export interface DocAnalysisResponse {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  mode: DocAnalysisMode;
  transferMode: 'inlineData' | 'filesApi';
  modelUsed: string;
  answer: string;
  structured?: StructuredDocExtraction | null;
  analyzedAt: string;
}

export function getFileExtension(filename: string): string {
  const clean = filename.trim().toLowerCase();
  const idx = clean.lastIndexOf('.');
  if (idx < 0 || idx === clean.length - 1) return '';
  return clean.slice(idx + 1);
}

/**
 * Resolves a canonical supported MIME type for PDF, DOCX, XLSX, or PPTX.
 * Returns null for unsupported file types so callers fail closed.
 */
export function resolveSupportedDocMime(
  filename: string,
  declaredMime?: string | null,
): string | null {
  const ext = getFileExtension(filename);
  if (ext && ext in SUPPORTED_DOC_MIME_BY_EXT) {
    return SUPPORTED_DOC_MIME_BY_EXT[ext as SupportedDocExtension];
  }
  const normMime = (declaredMime ?? '').split(';')[0].trim().toLowerCase();
  if (normMime && SUPPORTED_DOC_MIMES.has(normMime)) {
    return normMime;
  }
  return null;
}

export function isSupportedDocFile(filename: string, mimeType?: string | null): boolean {
  return resolveSupportedDocMime(filename, mimeType) !== null;
}

/**
 * Validates binary magic bytes so renamed non-document files are rejected safely.
 * - PDF starts with "%PDF-" (0x25 0x50 0x44 0x46 0x2D)
 * - OOXML (.docx, .xlsx, .pptx) is a ZIP container starting with "PK\x03\x04" (or empty/spanned ZIP magic)
 */
export function hasValidDocMagicBytes(bytes: Uint8Array, mimeType: string): boolean {
  if (!bytes || bytes.length < 4) return false;
  if (mimeType === 'application/pdf') {
    return (
      bytes.length >= 5 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2d
    );
  }
  if (SUPPORTED_DOC_MIMES.has(mimeType)) {
    return (
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
      (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
    );
  }
  return false;
}

export function formatDocSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getDocTypeLabel(mimeType: string): string {
  return SUPPORTED_DOC_LABELS[mimeType] ?? 'Document';
}
