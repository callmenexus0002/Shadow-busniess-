import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Loader2,
  Presentation,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { LisaLanguageMode, OSFileNode } from '../../types/os.ts';
import { auth, authFetch } from '../../lib/firebase.ts';
import { getFileBlob } from '../../lib/fileStorage.ts';
import {
  DOC_FILE_ACCEPT,
  MAX_DOC_ANALYSIS_BYTES,
  formatDocSize,
  getDocTypeLabel,
  isSupportedDocFile,
  resolveSupportedDocMime,
  type DocAnalysisMode,
  type DocAnalysisResponse,
} from '../../lib/docAnalysis.ts';

interface DocumentAnalyzerPanelProps {
  files: OSFileNode[];
  language: LisaLanguageMode;
}

interface SelectedDoc {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  base64Data: string;
  source: 'upload' | 'workspace';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result ?? '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file bytes'));
    reader.readAsDataURL(blob);
  });
}

function DocIcon({ mimeType }: { mimeType: string }) {
  if (mimeType.includes('spreadsheetml')) {
    return <FileSpreadsheet size={18} className="text-emerald-500 shrink-0" />;
  }
  if (mimeType.includes('presentationml')) {
    return <Presentation size={18} className="text-amber-500 shrink-0" />;
  }
  if (mimeType.includes('wordprocessingml')) {
    return <FileText size={18} className="text-sky-500 shrink-0" />;
  }
  return <FileText size={18} className="text-rose-500 shrink-0" />;
}

export const DocumentAnalyzerPanel: React.FC<DocumentAnalyzerPanelProps> = ({
  files,
  language,
}) => {
  const [selectedDoc, setSelectedDoc] = useState<SelectedDoc | null>(null);
  const [mode, setMode] = useState<DocAnalysisMode>('summary');
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [readingFile, setReadingFile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DocAnalysisResponse | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);
  const [workspacePickerOpen, setWorkspacePickerOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const workspaceDocs = useMemo(
    () =>
      files
        .filter((f) => f.type !== 'folder' && isSupportedDocFile(f.name, f.mimeType))
        .slice(0, 30),
    [files],
  );

  const handleLocalFile = async (file: File) => {
    setError(null);
    setResult(null);
    const mimeType = resolveSupportedDocMime(file.name, file.type);
    if (!mimeType) {
      setError('Unsupported file format. Please upload a .pdf, .docx, .xlsx, or .pptx file.');
      return;
    }
    if (file.size === 0) {
      setError('The selected file is empty.');
      return;
    }
    if (file.size > MAX_DOC_ANALYSIS_BYTES) {
      setError(`File exceeds the ${Math.round(MAX_DOC_ANALYSIS_BYTES / (1024 * 1024))} MB limit.`);
      return;
    }
    setReadingFile(true);
    try {
      const base64Data = await blobToBase64(file);
      setSelectedDoc({
        fileName: file.name,
        mimeType,
        sizeBytes: file.size,
        base64Data,
        source: 'upload',
      });
    } catch {
      setError('Could not read the selected file from disk.');
    } finally {
      setReadingFile(false);
    }
  };

  const handleWorkspaceDoc = async (node: OSFileNode) => {
    setError(null);
    setResult(null);
    setWorkspacePickerOpen(false);
    const mimeType = resolveSupportedDocMime(node.name, node.mimeType);
    if (!mimeType) {
      setError('Unsupported workspace file format.');
      return;
    }
    setReadingFile(true);
    try {
      const blob = await getFileBlob(node.id);
      if (!blob) {
        setError('This file does not have stored binary content on this device yet. Re-upload it directly above.');
        return;
      }
      if (blob.size > MAX_DOC_ANALYSIS_BYTES) {
        setError(`File exceeds the ${Math.round(MAX_DOC_ANALYSIS_BYTES / (1024 * 1024))} MB limit.`);
        return;
      }
      const base64Data = await blobToBase64(blob);
      setSelectedDoc({
        fileName: node.name,
        mimeType,
        sizeBytes: blob.size,
        base64Data,
        source: 'workspace',
      });
    } catch {
      setError('Could not load this document from OS Files.');
    } finally {
      setReadingFile(false);
    }
  };

  const runAnalysis = async () => {
    if (!selectedDoc || busy) return;
    if (mode === 'qa' && !question.trim()) {
      setError('Enter a question grounded in the uploaded file.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await auth.authStateReady();
      if (!auth.currentUser) {
        throw new Error('Please sign in with Google or Email in Settings to analyze documents.');
      }
      const res = await authFetch('/api/docs/analyze', {
        method: 'POST',
        body: JSON.stringify({
          fileName: selectedDoc.fileName,
          mimeType: selectedDoc.mimeType,
          base64Data: selectedDoc.base64Data,
          mode,
          question: mode === 'qa' ? question.trim() : undefined,
          language,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) {
          throw new Error('Your session expired. Sign in again in Settings.');
        }
        throw new Error(
          typeof data.error === 'string'
            ? data.error
            : `Document analysis failed (HTTP ${res.status}).`,
        );
      }
      setResult(data as DocAnalysisResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Document analysis failed.');
    } finally {
      setBusy(false);
    }
  };

  const copyStructuredJson = () => {
    if (!result?.structured) return;
    void navigator.clipboard?.writeText(JSON.stringify(result.structured, null, 2)).then(() => {
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 1800);
    });
  };

  return (
    <div className="flex-1 overflow-y-auto os-scroll p-4 space-y-4">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-3">
        <div>
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Sparkles size={15} className="text-sky-500" />
            Analyze Documents &amp; Files
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Upload a PDF (.pdf), Word (.docx), Excel (.xlsx), or PowerPoint (.pptx) up to 20 MB to summarize key points, extract structured data, or ask grounded questions.
          </p>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept={DOC_FILE_ACCEPT}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void handleLocalFile(file);
          }}
        />

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy || readingFile}
            onClick={() => inputRef.current?.click()}
            className="min-h-[38px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-2"
          >
            <Upload size={14} />
            Upload PDF / Office File
          </button>

          {workspaceDocs.length > 0 && (
            <button
              type="button"
              disabled={busy || readingFile}
              onClick={() => setWorkspacePickerOpen((v) => !v)}
              className="min-h-[38px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-200/70 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-2"
            >
              <FolderOpen size={14} />
              Pick from OS Files ({workspaceDocs.length})
            </button>
          )}
        </div>

        {workspacePickerOpen && workspaceDocs.length > 0 && (
          <div className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 max-h-44 overflow-y-auto os-scroll p-1.5 space-y-1">
            {workspaceDocs.map((doc) => {
              const mime = resolveSupportedDocMime(doc.name, doc.mimeType) ?? '';
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => void handleWorkspaceDoc(doc)}
                  className="w-full text-left px-2.5 py-2 rounded-lg text-xs hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                >
                  <DocIcon mimeType={mime} />
                  <span className="truncate flex-1">{doc.name}</span>
                  <span className="text-[10px] text-slate-400 shrink-0">
                    {formatDocSize(doc.sizeBytes ?? 0)}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {readingFile && (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Loader2 size={14} className="animate-spin text-sky-500" />
            Reading file...
          </div>
        )}

        {selectedDoc && (
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 flex items-center gap-3">
            <DocIcon mimeType={selectedDoc.mimeType} />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold truncate">{selectedDoc.fileName}</div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                {getDocTypeLabel(selectedDoc.mimeType)} · {formatDocSize(selectedDoc.sizeBytes)} ·{' '}
                {selectedDoc.sizeBytes > 8 * 1024 * 1024 ? 'Files API (>8 MB)' : 'Inline payload'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedDoc(null);
                setResult(null);
              }}
              aria-label="Remove selected document"
              className="text-slate-500 hover:text-rose-500"
            >
              <X size={15} />
            </button>
          </div>
        )}

        {/* Mode selection */}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {(
            [
              { id: 'summary', label: 'Summarize Key Points' },
              { id: 'extract', label: 'Extract Structured Data' },
              { id: 'qa', label: 'Ask Question' },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                mode === m.id
                  ? 'bg-sky-600/15 border-sky-500 text-sky-700 dark:text-sky-300'
                  : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {mode === 'qa' && (
          <textarea
            rows={2}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask a specific question grounded in this file (English or Hinglish)..."
            className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
        )}

        <button
          type="button"
          disabled={!selectedDoc || busy || readingFile || (mode === 'qa' && !question.trim())}
          onClick={() => void runAnalysis()}
          className="min-h-[40px] px-4 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-2"
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
          {busy ? 'Analyzing with Gemini Helium...' : 'Run Document Analysis'}
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-400">
          {error}
        </div>
      )}

      {result && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <div className="min-w-0">
              <div className="font-semibold text-sm truncate">
                {result.structured?.title || result.fileName}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {result.modelUsed} · {result.transferMode === 'filesApi' ? 'Files API' : 'inlineData'} · {formatDocSize(result.sizeBytes)}
              </div>
            </div>
            {result.structured && (
              <button
                type="button"
                onClick={copyStructuredJson}
                className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 text-[11px]"
              >
                {copiedJson ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                {copiedJson ? 'Copied JSON' : 'Copy JSON'}
              </button>
            )}
          </div>

          {result.structured ? (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-700 dark:text-sky-300 font-medium">
                  Type: {result.structured.documentType}
                </span>
              </div>
              <p className="text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                {result.structured.summary}
              </p>

              {result.structured.keyPoints.length > 0 && (
                <div>
                  <div className="font-semibold mb-1">Key Points</div>
                  <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300">
                    {result.structured.keyPoints.map((pt, i) => (
                      <li key={i}>{pt}</li>
                    ))}
                  </ul>
                </div>
              )}

              {result.structured.entities.length > 0 && (
                <div>
                  <div className="font-semibold mb-1">Extracted Fields &amp; Entities</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {result.structured.entities.map((ent, i) => (
                      <div
                        key={i}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-2.5 py-1.5"
                      >
                        <div className="text-[10px] text-slate-500">{ent.label}</div>
                        <div className="font-medium break-words">{ent.value}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {result.structured.tablesOrMetrics.length > 0 && (
                <div>
                  <div className="font-semibold mb-1">Tables &amp; Metrics</div>
                  <div className="space-y-1.5">
                    {result.structured.tablesOrMetrics.map((tm, i) => (
                      <div
                        key={i}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-2.5 py-1.5"
                      >
                        <div className="font-medium">{tm.name}</div>
                        <div className="text-slate-600 dark:text-slate-400 whitespace-pre-wrap">{tm.details}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {result.structured.actionItems.length > 0 && (
                <div>
                  <div className="font-semibold mb-1">Action Items</div>
                  <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300">
                    {result.structured.actionItems.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <div className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-wrap">
              {result.answer}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
