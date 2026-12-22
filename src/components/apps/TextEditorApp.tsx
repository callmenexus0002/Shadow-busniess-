import React, { useEffect, useMemo, useState } from 'react';
import {
  Download,
  Eye,
  FilePlus,
  Loader2,
  PenLine,
  Save,
  Zap,
} from 'lucide-react';
import type { OSFileNode } from '../../types/os.ts';
import { auth, authFetch } from '../../lib/firebase.ts';

interface TextEditorAppProps {
  files: OSFileNode[];
  initialFileId?: string;
  onSaveFile: (file: OSFileNode) => void;
  onCreateFile: (name: string, parentId: string | null, content?: string) => OSFileNode;
  onDownloadFile: (file: OSFileNode) => void;
}

export const TextEditorApp: React.FC<TextEditorAppProps> = ({
  files,
  initialFileId,
  onSaveFile,
  onCreateFile,
  onDownloadFile,
}) => {
  const textFiles = useMemo(
    () => files.filter((f) => f.type === 'text'),
    [files],
  );
  const [activeId, setActiveId] = useState<string>(
    initialFileId || textFiles[0]?.id || '',
  );
  const [draftName, setDraftName] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [previewMode, setPreviewMode] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiOutput, setAiOutput] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const activeFile = useMemo(
    () => textFiles.find((f) => f.id === activeId) ?? null,
    [textFiles, activeId],
  );

  useEffect(() => {
    if (initialFileId && textFiles.some((f) => f.id === initialFileId)) {
      setActiveId(initialFileId);
    }
  }, [initialFileId, textFiles]);

  useEffect(() => {
    if (activeFile) {
      setDraftName(activeFile.name);
      setDraftContent(activeFile.content ?? '');
      setAiOutput(null);
      setAiError(null);
    }
  }, [activeFile?.id]);

  const wordCount = useMemo(() => {
    const trimmed = draftContent.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [draftContent]);

  const handleSave = () => {
    if (activeFile) {
      const updated: OSFileNode = {
        ...activeFile,
        name: draftName.trim() || activeFile.name,
        content: draftContent,
        sizeBytes: new Blob([draftContent]).size,
        updatedAt: new Date().toISOString(),
      };
      onSaveFile(updated);
      setSavedNotice('Saved');
      setTimeout(() => setSavedNotice(null), 1800);
    } else {
      const created = onCreateFile(
        draftName.trim() || 'Untitled Note.md',
        'folder-notes',
        draftContent,
      );
      setActiveId(created.id);
      setSavedNotice('Created & saved');
      setTimeout(() => setSavedNotice(null), 1800);
    }
  };

  const handleNew = () => {
    const created = onCreateFile(
      `Note ${textFiles.length + 1}.md`,
      'folder-notes',
      '',
    );
    setActiveId(created.id);
    setDraftName(created.name);
    setDraftContent('');
    setPreviewMode(false);
  };

  const runQuickAssist = async (
    task: 'summarize' | 'polish' | 'translate_hinglish' | 'action_items',
  ) => {
    if (!draftContent.trim()) return;
    setAiBusy(true);
    setAiError(null);
    setAiOutput(null);
    try {
      await auth.authStateReady();
      if (!auth.currentUser) {
        throw new Error('Please sign in with Google in Settings to use AI writing tools.');
      }
      const res = await authFetch('/api/editor/assist', {
        method: 'POST',
        body: JSON.stringify({ text: draftContent.slice(0, 12000), task }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) {
          throw new Error('Session expired. Please sign in again in Settings.');
        }
        if (res.status === 429) {
          throw new Error(data.error || 'Daily AI quota or rate limit reached. Try again later.');
        }
        throw new Error(data.error || 'Assistant request failed.');
      }
      setAiOutput(data.output || '');
    } catch (err) {
      setAiError(
        err instanceof Error ? err.message : 'Unable to reach assistant.',
      );
    } finally {
      setAiBusy(false);
    }
  };

  const renderMarkdownSafe = (text: string) => {
    const lines = text.split('\n');
    return lines.map((line, i) => {
      if (line.startsWith('### ')) {
        return (
          <h3 key={i} className="text-base font-semibold mt-4 mb-1.5">
            {line.slice(4)}
          </h3>
        );
      }
      if (line.startsWith('## ')) {
        return (
          <h2 key={i} className="text-lg font-semibold mt-5 mb-2">
            {line.slice(3)}
          </h2>
        );
      }
      if (line.startsWith('# ')) {
        return (
          <h1 key={i} className="text-2xl font-display font-bold mt-2 mb-3">
            {line.slice(2)}
          </h1>
        );
      }
      if (line.startsWith('- [ ] ')) {
        return (
          <div key={i} className="flex items-start gap-2 my-1 text-sm">
            <span className="mt-1 inline-block w-3.5 h-3.5 rounded border border-slate-400 shrink-0" />
            <span>{line.slice(6)}</span>
          </div>
        );
      }
      if (line.startsWith('- ')) {
        return (
          <li key={i} className="ml-5 list-disc my-1 text-sm leading-relaxed">
            {line.slice(2)}
          </li>
        );
      }
      if (line.trim() === '') return <div key={i} className="h-2.5" />;
      return (
        <p key={i} className="text-sm leading-relaxed my-1">
          {line}
        </p>
      );
    });
  };

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70">
        <select
          value={activeId}
          onChange={(e) => setActiveId(e.target.value)}
          aria-label="Open document"
          className="min-h-[38px] max-w-[180px] sm:max-w-[220px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs truncate"
        >
          {textFiles.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={handleNew}
          className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <FilePlus size={14} />
          New
        </button>

        <button
          type="button"
          onClick={handleSave}
          className="min-h-[38px] px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Save size={14} />
          {savedNotice ?? 'Save'}
        </button>

        <button
          type="button"
          onClick={() => setPreviewMode((v) => !v)}
          className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          {previewMode ? <PenLine size={14} /> : <Eye size={14} />}
          {previewMode ? 'Edit' : 'Preview'}
        </button>

        {activeFile && (
          <button
            type="button"
            onClick={() =>
              onDownloadFile({
                ...activeFile,
                name: draftName || activeFile.name,
                content: draftContent,
              })
            }
            aria-label="Download document"
            className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 flex items-center justify-center ml-auto"
          >
            <Download size={14} />
          </button>
        )}
      </div>

      {/* Document filename & fast AI actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-slate-200/80 dark:border-slate-800/80">
        <input
          type="text"
          value={draftName}
          onChange={(e) => setDraftName(e.target.value)}
          placeholder="Document title"
          className="flex-1 min-w-[140px] bg-transparent text-sm font-semibold focus:outline-none"
        />
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 mr-1 shrink-0">
            <Zap size={12} className="text-amber-500" />
            Fast
          </span>
          {(
            [
              { id: 'summarize', label: 'Summarize' },
              { id: 'polish', label: 'Polish' },
              { id: 'translate_hinglish', label: 'Hinglish' },
              { id: 'action_items', label: 'Tasks' },
            ] as const
          ).map((btn) => (
            <button
              key={btn.id}
              type="button"
              disabled={aiBusy || !draftContent.trim()}
              onClick={() => runQuickAssist(btn.id)}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              {btn.label}
            </button>
          ))}
        </div>
      </div>

      {/* Editor body */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {previewMode ? (
          <div className="flex-1 overflow-y-auto os-scroll p-5 sm:p-6 max-w-3xl">
            {renderMarkdownSafe(draftContent)}
          </div>
        ) : (
          <textarea
            value={draftContent}
            onChange={(e) => setDraftContent(e.target.value)}
            placeholder="Start typing your document..."
            className="flex-1 w-full resize-none p-4 sm:p-5 bg-transparent text-sm leading-relaxed focus:outline-none os-scroll font-sans"
          />
        )}

        {(aiBusy || aiOutput || aiError) && (
          <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-3 max-h-48 overflow-y-auto os-scroll">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                {aiBusy ? (
                  <>
                    <Loader2 size={13} className="animate-spin text-sky-500" />
                    Processing with Flash Lite...
                  </>
                ) : (
                  'Quick Assistant Result'
                )}
              </span>
              {!aiBusy && (
                <div className="flex items-center gap-2">
                  {aiOutput && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraftContent((prev) =>
                          prev ? `${prev}\n\n${aiOutput}` : aiOutput,
                        );
                        setAiOutput(null);
                      }}
                      className="text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline"
                    >
                      Append
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setAiOutput(null);
                      setAiError(null);
                    }}
                    className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white"
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </div>
            {aiError && (
              <p className="text-xs text-rose-500">{aiError}</p>
            )}
            {aiOutput && (
              <pre className="text-xs whitespace-pre-wrap font-sans leading-relaxed text-slate-700 dark:text-slate-300">
                {aiOutput}
              </pre>
            )}
          </div>
        )}
      </div>

      {/* Quiet status strip */}
      <div className="flex items-center justify-between px-4 py-1.5 text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800 tabular-nums">
        <span>{wordCount} words · {draftContent.length} characters</span>
        <span>{activeFile?.mimeType ?? 'text/markdown'}</span>
      </div>
    </div>
  );
};
