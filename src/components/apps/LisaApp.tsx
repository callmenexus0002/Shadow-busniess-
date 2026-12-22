import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  Loader2,
  Mic,
  MicOff,
  Paperclip,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type {
  LisaActionCommand,
  LisaLanguageMode,
  LisaMessage,
  LisaModelMode,
  OSFileNode,
} from '../../types/os.ts';
import { LISA_AVATAR_SRC } from '../../lib/osData.ts';
import { DocumentAnalyzerPanel } from './DocumentAnalyzerPanel.tsx';

interface LisaAppProps {
  messages: LisaMessage[];
  modelMode: LisaModelMode;
  language: LisaLanguageMode;
  files: OSFileNode[];
  onChangeModel: (mode: LisaModelMode) => void;
  onChangeLanguage: (lang: LisaLanguageMode) => void;
  onSendMessage: (prompt: string, attachedFile?: OSFileNode | null) => Promise<void>;
  onApproveAction: (messageId: string, actionIndex: number, action: LisaActionCommand) => void;
  onRejectAction: (messageId: string, actionIndex: number) => void;
  onClearHistory: () => void;
  busy: boolean;
  error: string | null;
}

const QUICK_CHIPS = [
  'Open browser',
  'Open my Files',
  'Create a new folder',
  'Open Terminal',
  'Create a business report',
  'Help me manage my inventory',
];

function describeAction(action: LisaActionCommand): string {
  switch (action.type) {
    case 'open_app':
      return `Opened ${action.appId}`;
    case 'close_app':
      return `Closed ${action.appId}`;
    case 'set_theme':
      return `Set theme to ${action.theme}`;
    case 'set_wallpaper':
      return `Changed wallpaper to ${action.wallpaperId}`;
    case 'create_note':
      return `Created note "${action.title}"`;
    case 'create_folder':
      return `Created folder "${action.folderName}"`;
    case 'search_workspace':
      return `Searched "${action.query}"`;
    case 'delete_file':
      return `Delete file "${action.fileName || 'unknown'}"`;
    case 'create_business_report':
      return `Save report "${action.title || 'Business Report'}"`;
    default:
      return action.description || action.type;
  }
}

interface ContentPart {
  kind: 'text' | 'code';
  content: string;
  lang?: string;
}

function parseCodeBlocks(text: string): ContentPart[] {
  const parts: ContentPart[] = [];
  const regex = /```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ kind: 'text', content: text.slice(lastIndex, match.index) });
    }
    parts.push({
      kind: 'code',
      lang: match[1] || 'code',
      content: match[2].replace(/\n$/, ''),
    });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < text.length) {
    parts.push({ kind: 'text', content: text.slice(lastIndex) });
  }
  return parts.length ? parts : [{ kind: 'text', content: text }];
}

const CodeBlock: React.FC<{ lang?: string; code: string }> = ({ lang, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <div className="my-2 rounded-xl overflow-hidden border border-slate-700/70 bg-[#0b1016] text-slate-100">
      <div className="flex items-center justify-between px-3 py-1.5 bg-slate-900/90 border-b border-slate-800 text-[10px] text-slate-400">
        <span className="uppercase tracking-wider">{lang || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 hover:text-white transition-colors"
        >
          {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-xs font-mono-num leading-relaxed whitespace-pre">
        {code}
      </pre>
    </div>
  );
};

export const LisaApp: React.FC<LisaAppProps> = ({
  messages,
  modelMode,
  language,
  files,
  onChangeModel,
  onChangeLanguage,
  onSendMessage,
  onApproveAction,
  onRejectAction,
  onClearHistory,
  busy,
  error,
}) => {
  const [input, setInput] = useState('');
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({});
  const [activeTab, setActiveTab] = useState<'chat' | 'docs'>('chat');
  const [attachOpen, setAttachOpen] = useState(false);
  const [attachedFileId, setAttachedFileId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const attachableFiles = useMemo(
    () => files.filter((f) => f.type === 'text').slice(0, 40),
    [files],
  );

  const attachedFile = useMemo(
    () => attachableFiles.find((f) => f.id === attachedFileId) ?? null,
    [attachableFiles, attachedFileId],
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, busy]);

  const submit = async (text?: string) => {
    const prompt = (text ?? input).trim();
    if (!prompt || busy) return;
    const fileToSend = attachedFile;
    setInput('');
    setAttachedFileId(null);
    setAttachOpen(false);
    await onSendMessage(prompt, fileToSend);
  };

  const toggleVoice = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceNote('Voice input is not supported in this browser.');
      setTimeout(() => setVoiceNote(null), 3000);
      return;
    }
    if (listening) {
      setListening(false);
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.lang = language === 'hinglish' ? 'hi-IN' : 'en-US';
      rec.interimResults = false;
      setListening(true);
      setVoiceNote('Listening...');
      rec.onresult = (event) => {
        const transcript = event.results[0]?.[0]?.transcript ?? '';
        if (transcript) {
          setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
        }
      };
      rec.onerror = () => {
        setVoiceNote('Microphone permission denied or unavailable.');
        setTimeout(() => setVoiceNote(null), 3000);
      };
      rec.onend = () => {
        setListening(false);
        setVoiceNote(null);
      };
      rec.start();
    } catch {
      setListening(false);
      setVoiceNote('Could not start voice input.');
    }
  };

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Compact top control bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70">
        <div className="flex items-center gap-2">
          <img
            src={LISA_AVATAR_SRC}
            alt="LISA"
            referrerPolicy="no-referrer"
            className="w-7 h-7 rounded-lg object-cover border border-slate-300 dark:border-slate-700"
          />
          <select
            value={modelMode}
            onChange={(e) => onChangeModel(e.target.value as LisaModelMode)}
            aria-label="LISA model mode"
            className="min-h-[34px] px-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs"
          >
            <option value="flash-lite">Flash Lite (Fast)</option>
            <option value="helium">Helium (Analyst)</option>
          </select>
          <select
            value={language}
            onChange={(e) => onChangeLanguage(e.target.value as LisaLanguageMode)}
            aria-label="LISA language"
            className="min-h-[34px] px-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs"
          >
            <option value="auto">Auto</option>
            <option value="en">English</option>
            <option value="hinglish">Hinglish</option>
          </select>
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-200/80 dark:bg-slate-800/80">
            <button
              type="button"
              onClick={() => setActiveTab('chat')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                activeTab === 'chat'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Chat
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('docs')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                activeTab === 'docs'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Analyze Docs
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={onClearHistory}
          aria-label="Clear conversation"
          className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-500 hover:bg-slate-200 dark:hover:bg-slate-800"
        >
          <Trash2 size={14} />
        </button>
      </div>

      {activeTab === 'docs' ? (
        <DocumentAnalyzerPanel files={files} language={language} />
      ) : (
      <>
      {/* Thread */}
      <div className="flex-1 overflow-y-auto os-scroll p-4 space-y-4">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-4 px-3">
            <img
              src={LISA_AVATAR_SRC}
              alt="LISA"
              referrerPolicy="no-referrer"
              className="w-16 h-16 rounded-2xl object-cover shadow-md mb-4 border border-slate-200 dark:border-slate-800"
            />
            <h3 className="font-display text-lg font-semibold">
              LISA AI Copilot
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xs leading-relaxed">
              English &amp; Hinglish support, code help, document analysis, business guidance, and approval-gated OS actions.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-sm mt-5">
              {QUICK_CHIPS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void submit(s)}
                  className="text-left px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-sky-500/60 bg-slate-50 dark:bg-slate-900/70 text-xs transition-colors"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => {
            const parts = m.role === 'assistant' ? parseCodeBlocks(m.content) : null;
            const autoActions = (m.actions ?? []).filter((a) => !a.requiresApproval);
            const approvalActions = (m.actions ?? [])
              .map((action, index) => ({ action, index }))
              .filter((entry) => entry.action.requiresApproval);

            return (
              <div
                key={m.id}
                className={`flex flex-col ${
                  m.role === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                <div
                  className={`max-w-[92%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-sky-600 text-white whitespace-pre-wrap'
                      : 'bg-slate-100 dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200/80 dark:border-slate-800'
                  }`}
                >
                  {m.thoughtSummary && (
                    <div className="mb-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedThoughts((prev) => ({
                            ...prev,
                            [m.id]: !prev[m.id],
                          }))
                        }
                        className="text-[11px] font-medium text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 hover:text-slate-800 dark:hover:text-slate-200"
                      >
                        {expandedThoughts[m.id] ? (
                          <ChevronDown size={13} />
                        ) : (
                          <ChevronRight size={13} />
                        )}
                        Reasoning summary
                      </button>
                      {expandedThoughts[m.id] && (
                        <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 whitespace-pre-wrap">
                          {m.thoughtSummary}
                        </p>
                      )}
                    </div>
                  )}

                  {parts ? (
                    parts.map((part, idx) =>
                      part.kind === 'code' ? (
                        <CodeBlock key={idx} lang={part.lang} code={part.content} />
                      ) : (
                        <span key={idx} className="whitespace-pre-wrap">
                          {part.content}
                        </span>
                      ),
                    )
                  ) : (
                    m.content
                  )}
                </div>

                {/* Approval-gated action cards */}
                {approvalActions.length > 0 && (
                  <div className="mt-2 space-y-2 w-full max-w-[92%]">
                    {approvalActions.map(({ action, index }) => {
                      const status = action.approvalStatus ?? 'pending';
                      return (
                        <div
                          key={`${m.id}-act-${index}`}
                          className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 dark:bg-amber-950/30 text-xs space-y-2"
                        >
                          <div className="flex items-start gap-2">
                            <ShieldAlert
                              size={15}
                              className="text-amber-500 shrink-0 mt-0.5"
                            />
                            <div className="flex-1 min-w-0">
                              <div className="font-semibold text-amber-800 dark:text-amber-300">
                                Approval Required
                              </div>
                              <div className="text-slate-700 dark:text-slate-300 mt-0.5">
                                {action.description || describeAction(action)}
                              </div>
                            </div>
                          </div>
                          {status === 'pending' ? (
                            <div className="flex items-center gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => onApproveAction(m.id, index, action)}
                                className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium transition-colors"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => onRejectAction(m.id, index)}
                                className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div
                              className={`text-[11px] font-medium ${
                                status === 'approved'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-500'
                              }`}
                            >
                              {status === 'approved' ? 'Approved & executed' : 'Cancelled by user'}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {autoActions.length > 0 && (
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 px-1">
                    {autoActions.map(describeAction).join(' · ')}
                  </div>
                )}
                {m.role === 'assistant' && m.modelUsed && (
                  <div className="mt-0.5 text-[10px] text-slate-400 px-1">
                    {m.modelUsed}
                  </div>
                )}
              </div>
            );
          })
        )}

        {busy && (
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 px-1">
            <Loader2 size={14} className="animate-spin text-sky-500" />
            <span>
              {modelMode === 'flash-lite'
                ? 'LISA is responding quickly...'
                : 'LISA is analyzing...'}
            </span>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-400">
            {error}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 space-y-2 relative"
      >
        {/* Attached document chip */}
        {attachedFile && (
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-sky-500/10 border border-sky-500/30 text-xs text-sky-700 dark:text-sky-300 w-fit max-w-full">
            <FileText size={13} className="shrink-0" />
            <span className="truncate">{attachedFile.name}</span>
            <button
              type="button"
              onClick={() => setAttachedFileId(null)}
              aria-label="Remove attached file"
              className="hover:text-rose-500"
            >
              <X size={13} />
            </button>
          </div>
        )}

        {/* File attachment dropdown */}
        {attachOpen && (
          <div className="absolute bottom-full left-3 right-3 mb-2 max-h-48 overflow-y-auto os-scroll rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-2 z-20">
            <div className="flex items-center justify-between px-2 pb-1.5 mb-1 border-b border-slate-200 dark:border-slate-800">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Attach Workspace Document
              </span>
              <button
                type="button"
                onClick={() => setAttachOpen(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X size={13} />
              </button>
            </div>
            {attachableFiles.length === 0 ? (
              <p className="text-xs text-slate-500 p-2">
                No text documents found in OS Files.
              </p>
            ) : (
              attachableFiles.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setAttachedFileId(f.id);
                    setAttachOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-lg text-xs hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 truncate"
                >
                  <FileText size={13} className="text-sky-500 shrink-0" />
                  <span className="truncate">{f.name}</span>
                </button>
              ))
            )}
          </div>
        )}

        {/* Quick chips when conversation is active */}
        {messages.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {QUICK_CHIPS.slice(0, 4).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void submit(s)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-[11px] text-slate-600 dark:text-slate-300 hover:border-sky-500/60 whitespace-nowrap shrink-0"
              >
                {s}
              </button>
            ))}
          </div>
        )}

        {voiceNote && (
          <div className="text-[11px] text-sky-500 px-1">{voiceNote}</div>
        )}

        <div className="flex items-end gap-1.5">
          <button
            type="button"
            onClick={() => setAttachOpen((v) => !v)}
            aria-label="Attach workspace document"
            className={`min-h-[44px] min-w-[40px] rounded-xl flex items-center justify-center border shrink-0 transition-colors ${
              attachedFile
                ? 'border-sky-500 text-sky-600 dark:text-sky-400 bg-sky-500/10'
                : 'border-slate-300 dark:border-slate-700 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <Paperclip size={17} />
          </button>
          <button
            type="button"
            onClick={toggleVoice}
            aria-label={listening ? 'Stop voice input' : 'Start voice input'}
            className={`min-h-[44px] min-w-[40px] rounded-xl flex items-center justify-center border shrink-0 transition-colors ${
              listening
                ? 'bg-rose-600 text-white border-rose-600'
                : 'border-slate-300 dark:border-slate-700 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            {listening ? <MicOff size={17} /> : <Mic size={17} />}
          </button>
          <textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
            placeholder="Message LISA in English or Hinglish..."
            className="flex-1 min-h-[44px] max-h-28 resize-none px-3 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            aria-label="Send message"
            className="min-h-[44px] min-w-[44px] rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white flex items-center justify-center shrink-0"
          >
            <Send size={17} />
          </button>
        </div>
      </form>
      </>
      )}
    </div>
  );
};
