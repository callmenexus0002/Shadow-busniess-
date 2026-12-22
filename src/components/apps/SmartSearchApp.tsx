import React, { useEffect, useRef, useState } from 'react';
import {
  FileText,
  Globe,
  Image as ImageIcon,
  Loader2,
  Music,
  Search,
  Sparkles,
} from 'lucide-react';
import type {
  AppId,
  OSFileNode,
  SemanticSearchResult,
} from '../../types/os.ts';
import type { SearchCategory } from '../../lib/browserHelpers.ts';
import { APP_CATALOG } from '../../lib/osData.ts';
import { AppIcon } from '../AppIcon.tsx';
import { auth, authFetch } from '../../lib/firebase.ts';
import { WebSearchView } from './browser/WebSearchView.tsx';

type SmartSearchTab = 'web' | 'ai' | 'semantic';

interface SmartSearchAppProps {
  files: OSFileNode[];
  initialQuery?: string;
  onOpenApp: (appId: AppId, payload?: Record<string, unknown>) => void;
  onOpenFile: (node: OSFileNode) => void;
  onStartDownload?: (url: string, filename?: string) => void;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result ?? '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export const SmartSearchApp: React.FC<SmartSearchAppProps> = ({
  files,
  initialQuery = '',
  onOpenApp,
  onOpenFile,
  onStartDownload,
}) => {
  const [activeTab, setActiveTab] = useState<SmartSearchTab>('web');
  const [webQuery, setWebQuery] = useState(initialQuery);
  const [webCategory, setWebCategory] = useState<SearchCategory>('all');

  // Existing OS Multimodal Semantic Search state (preserved intact)
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<SemanticSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [metaLabel, setMetaLabel] = useState<string | null>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);

  const buildCorpus = () => {
    const appItems = APP_CATALOG.map((app) => ({
      sourceType: 'app' as const,
      sourceKey: app.id,
      title: app.name,
      snippet: `${app.category} — ${app.description}`,
      appId: app.id,
    }));
    const fileItems = files
      .filter((f) => f.type !== 'folder')
      .slice(0, 22)
      .map((f) => ({
        sourceType: 'file' as const,
        sourceKey: f.id,
        title: f.name,
        snippet:
          f.type === 'text'
            ? (f.content ?? '').slice(0, 480)
            : `${f.type} file (${f.mimeType ?? 'media'})`,
        fileId: f.id,
      }));
    return [...appItems, ...fileItems].slice(0, 38);
  };

  const runSemanticSearch = async (payload: {
    query?: string;
    imageBase64?: string;
    imageMimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
    audioBase64?: string;
    audioMimeType?: 'audio/mpeg' | 'audio/wav' | 'audio/webm' | 'audio/mp4';
  }) => {
    setLoading(true);
    setError(null);
    try {
      await auth.authStateReady();
      if (!auth.currentUser) {
        throw new Error('Please sign in with Google in Settings to use semantic search.');
      }
      const res = await authFetch('/api/search/semantic', {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          items: buildCorpus(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) {
          throw new Error('Session expired. Please sign in again in Settings.');
        }
        if (res.status === 429) {
          throw new Error(data.error || 'Daily AI quota or rate limit reached. Try again later.');
        }
        throw new Error(data.error || 'Search failed.');
      }
      setResults(data.results ?? []);
      setMetaLabel(`Ranked by cosine similarity · ${data.modelUsed} · ${data.modality}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Semantic search failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialQuery.trim()) {
      setWebQuery(initialQuery);
      setQuery(initialQuery);
    }
  }, [initialQuery]);

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Please pick a JPEG, PNG, or WebP image.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setError('Image must be 4 MB or smaller for semantic matching.');
      return;
    }
    const base64 = await fileToBase64(file);
    await runSemanticSearch({
      imageBase64: base64,
      imageMimeType: file.type as 'image/jpeg' | 'image/png' | 'image/webp',
    });
  };

  const handleAudioPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setError('Audio clip must be 4 MB or smaller for semantic matching.');
      return;
    }
    const allowed = ['audio/mpeg', 'audio/wav', 'audio/webm', 'audio/mp4'];
    const mime = allowed.includes(file.type) ? file.type : 'audio/mpeg';
    const base64 = await fileToBase64(file);
    await runSemanticSearch({
      audioBase64: base64,
      audioMimeType: mime as 'audio/mpeg' | 'audio/wav' | 'audio/webm' | 'audio/mp4',
    });
  };

  return (
    <div className="flex flex-col h-full bg-[#090812] text-slate-100">
      {/* Top mode switcher preserving SHADOW LEGION OS identity */}
      <div className="flex items-center gap-1 px-3 py-2 bg-[#110d20] border-b border-violet-500/25 overflow-x-auto no-scrollbar shrink-0">
        <button
          type="button"
          onClick={() => setActiveTab('web')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition ${
            activeTab === 'web'
              ? 'bg-sky-600/25 border border-sky-400/50 text-sky-200'
              : 'text-slate-400 hover:text-slate-200 hover:bg-violet-500/10 border border-transparent'
          }`}
        >
          <Globe size={13} />
          Web Search
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('ai')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition ${
            activeTab === 'ai'
              ? 'bg-violet-600/30 border border-violet-400/55 text-violet-100'
              : 'text-slate-400 hover:text-slate-200 hover:bg-violet-500/10 border border-transparent'
          }`}
        >
          <Sparkles size={13} />
          AI Answer (LISA)
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('semantic')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition ${
            activeTab === 'semantic'
              ? 'bg-emerald-600/20 border border-emerald-400/45 text-emerald-200'
              : 'text-slate-400 hover:text-slate-200 hover:bg-violet-500/10 border border-transparent'
          }`}
        >
          <Search size={13} />
          OS Files &amp; Semantic
        </button>
      </div>

      {activeTab === 'web' || activeTab === 'ai' ? (
        <div className="flex-1 min-h-0">
          <WebSearchView
            query={webQuery}
            category={webCategory}
            mode={activeTab}
            showInlineSearchBox
            onNavigateUrl={(url) => onOpenApp('browser', { url })}
            onSearchChange={(nextQuery, nextCategory, nextMode) => {
              setWebQuery(nextQuery);
              setWebCategory(nextCategory);
              setActiveTab(nextMode);
            }}
            onDownloadUrl={(url, fname) => {
              if (onStartDownload) {
                onStartDownload(url, fname);
                onOpenApp('downloads');
              } else {
                onOpenApp('browser', { url });
              }
            }}
          />
        </div>
      ) : (
        /* Preserved multimodal semantic search for OS workspace files & apps */
        <div className="flex-1 flex flex-col min-h-0">
          <div className="p-4 border-b border-violet-500/20 bg-[#0f0c1d] space-y-3 shrink-0">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (query.trim()) void runSemanticSearch({ query: query.trim() });
              }}
              className="flex items-center gap-2"
            >
              <div className="relative flex-1 min-w-0">
                <Search
                  size={15}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search OS apps, notes & files by meaning (English or Hinglish)..."
                  className="w-full min-h-[42px] pl-9 pr-3 rounded-xl bg-[#17122b] border border-violet-500/30 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
              <button
                type="submit"
                disabled={loading || !query.trim()}
                className="min-h-[42px] px-4 rounded-xl bg-gradient-to-r from-violet-600 to-sky-600 hover:from-violet-500 hover:to-sky-500 disabled:opacity-45 text-white text-xs font-medium shrink-0"
              >
                Match
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={imgInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={handleImagePick}
              />
              <input
                ref={audioInputRef}
                type="file"
                accept="audio/mpeg,audio/wav,audio/webm,audio/mp4"
                className="hidden"
                onChange={handleAudioPick}
              />
              <button
                type="button"
                disabled={loading}
                onClick={() => imgInputRef.current?.click()}
                className="min-h-[34px] px-3 rounded-lg border border-violet-500/30 bg-[#161229] hover:bg-violet-500/15 text-xs font-medium inline-flex items-center gap-1.5"
              >
                <ImageIcon size={13} />
                Match by image
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => audioInputRef.current?.click()}
                className="min-h-[34px] px-3 rounded-lg border border-violet-500/30 bg-[#161229] hover:bg-violet-500/15 text-xs font-medium inline-flex items-center gap-1.5"
              >
                <Music size={13} />
                Match by audio
              </button>
              {metaLabel && (
                <span className="text-[11px] text-slate-400 ml-auto">
                  {metaLabel}
                </span>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto os-scroll p-4">
            {loading && (
              <div className="flex items-center justify-center py-12 gap-2 text-sm text-slate-400">
                <Loader2 size={18} className="animate-spin text-sky-400" />
                Computing semantic matches...
              </div>
            )}
            {error && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 mb-3">
                {error}
              </div>
            )}
            {!loading && results.length === 0 && !error && (
              <div className="text-center py-12 px-4">
                <Search size={32} className="text-violet-400/70 mx-auto mb-3" />
                <p className="text-sm font-medium text-white">Multimodal OS semantic search</p>
                <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                  Search workspace apps, notes, and files by concept, or upload an image or audio clip to find the closest matches.
                </p>
              </div>
            )}
            {!loading && results.length > 0 && (
              <div className="divide-y divide-violet-500/15">
                {results.map((item) => (
                  <button
                    key={`${item.sourceType}-${item.sourceKey}`}
                    type="button"
                    onClick={() => {
                      if (item.sourceType === 'app' && item.appId) {
                        onOpenApp(item.appId);
                      } else if (item.fileId) {
                        const node = files.find((f) => f.id === item.fileId);
                        if (node) onOpenFile(node);
                      }
                    }}
                    className="w-full flex items-center gap-3 py-3 px-2 text-left rounded-lg hover:bg-violet-500/10 transition-colors"
                  >
                    {item.sourceType === 'app' && item.appId ? (
                      <AppIcon appId={item.appId} size="sm" />
                    ) : (
                      <div className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
                        <FileText size={15} />
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-white truncate">{item.title}</div>
                      <div className="text-xs text-slate-400 truncate">{item.snippet}</div>
                    </div>
                    <span className="text-xs font-mono-num text-sky-300 shrink-0">
                      {Math.round(Math.max(0, item.score) * 100)}%
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
