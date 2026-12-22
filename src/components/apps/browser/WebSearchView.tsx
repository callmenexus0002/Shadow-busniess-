import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Newspaper,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import {
  buildExternalSearchUrls,
  isDownloadableUrl,
  isHinglishLikely,
  isSafeHttpUrl,
  normalizeSearchQuery,
  SEARCH_CATEGORIES,
  type SearchCategory,
  type SearchFallbackLink,
  type SearchResponsePayload,
  type SearchResultItem,
  type SmartSearchAiAnswer,
} from '../../../lib/browserHelpers.ts';
import { auth, authFetch } from '../../../lib/firebase.ts';

const RECENT_SEARCHES_KEY = 'shadow_recent_web_searches_v1';
const MAX_RECENT_SEARCHES = 12;

export function loadRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
}

export function saveRecentSearch(query: string): string[] {
  const clean = normalizeSearchQuery(query);
  if (!clean) return loadRecentSearches();
  const prev = loadRecentSearches();
  const next = [clean, ...prev.filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(
    0,
    MAX_RECENT_SEARCHES,
  );
  try {
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors on localStorage
  }
  return next;
}

export function clearRecentSearches(): void {
  try {
    localStorage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // ignore
  }
}

function CategoryIcon({ id }: { id: SearchCategory }) {
  switch (id) {
    case 'images':
      return <ImageIcon size={13} />;
    case 'videos':
      return <Video size={13} />;
    case 'news':
      return <Newspaper size={13} />;
    case 'maps':
      return <MapPin size={13} />;
    case 'shopping':
      return <ShoppingBag size={13} />;
    case 'books':
      return <BookOpen size={13} />;
    case 'documents':
      return <FileText size={13} />;
    case 'all':
    default:
      return <Search size={13} />;
  }
}

function openExternalSafe(url: string): void {
  if (!isSafeHttpUrl(url)) return;
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

interface WebSearchViewProps {
  query: string;
  category?: SearchCategory;
  mode?: 'web' | 'ai';
  showInlineSearchBox?: boolean;
  onNavigateUrl: (url: string, title?: string) => void;
  onSearchChange: (nextQuery: string, nextCategory: SearchCategory, nextMode: 'web' | 'ai') => void;
  onDownloadUrl: (url: string, filename?: string) => void;
}

export const WebSearchView: React.FC<WebSearchViewProps> = ({
  query,
  category = 'all',
  mode = 'web',
  showInlineSearchBox = false,
  onNavigateUrl,
  onSearchChange,
  onDownloadUrl,
}) => {
  const [draft, setDraft] = useState(query);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [webResponse, setWebResponse] = useState<SearchResponsePayload | null>(null);
  const [webError, setWebError] = useState<string | null>(null);
  const [aiAnswer, setAiAnswer] = useState<SmartSearchAiAnswer | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());
  const [page, setPage] = useState(1);

  useEffect(() => {
    setDraft(query);
  }, [query]);

  const executeWebSearch = useCallback(
    async (targetQuery: string, targetCategory: SearchCategory, targetPage = 1, append = false) => {
      const clean = normalizeSearchQuery(targetQuery);
      if (!clean) {
        setWebResponse(null);
        setWebError(null);
        return;
      }
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setWebError(null);
      }
      try {
        const params = new URLSearchParams({
          q: clean,
          category: targetCategory,
          page: String(targetPage),
          limit: '10',
        });
        const res = await fetch(`/api/search/web?${params.toString()}`);
        const data = (await res.json()) as SearchResponsePayload & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || `Search request failed (HTTP ${res.status}).`);
        }
        setRecentSearches(saveRecentSearch(clean));
        setPage(targetPage);
        if (append && webResponse) {
          setWebResponse({
            ...data,
            results: [
              ...webResponse.results,
              ...data.results.filter((r) => !webResponse.results.some((e) => e.url === r.url)),
            ],
          });
        } else {
          setWebResponse(data);
        }
      } catch (err) {
        setWebError(
          err instanceof Error
            ? err.message
            : 'Unable to reach web search service right now.',
        );
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [webResponse],
  );

  const executeAiAnswer = useCallback(
    async (targetQuery: string, targetCategory: SearchCategory, retrieved?: SearchResultItem[]) => {
      const clean = normalizeSearchQuery(targetQuery);
      if (!clean) {
        setAiAnswer(null);
        setAiError(null);
        return;
      }
      setAiLoading(true);
      setAiError(null);
      setAiAnswer(null);
      try {
        await auth.authStateReady();
        if (!auth.currentUser) {
          throw new Error('Please sign in with Google in Settings to use LISA AI Answer (grounded web search).');
        }
        const payload = {
          query: clean,
          category: targetCategory,
          language: isHinglishLikely(clean) ? 'hinglish' : 'auto',
          retrievedResults:
            retrieved && retrieved.length > 0
              ? retrieved.slice(0, 6).map((r) => ({
                  title: r.title,
                  url: r.url,
                  snippet: r.snippet,
                }))
              : undefined,
        };
        const res = await authFetch('/api/search/ai-answer', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 401) {
            throw new Error('Your session expired. Sign in again in Settings to use AI Answer.');
          }
          throw new Error(data.error || `AI Answer request failed (HTTP ${res.status}).`);
        }
        setRecentSearches(saveRecentSearch(clean));
        setAiAnswer(data as SmartSearchAiAnswer);
      } catch (err) {
        setAiError(
          err instanceof Error
            ? err.message
            : 'Failed to generate grounded AI answer.',
        );
      } finally {
        setAiLoading(false);
      }
    },
    [],
  );

  // Trigger fetch when query, category, or mode changes
  useEffect(() => {
    const clean = normalizeSearchQuery(query);
    if (!clean) {
      setWebResponse(null);
      setAiAnswer(null);
      setWebError(null);
      setAiError(null);
      return;
    }
    if (mode === 'web') {
      void executeWebSearch(clean, category, 1, false);
    } else {
      const sameQueryResults =
        webResponse &&
        webResponse.configured &&
        webResponse.query.toLowerCase() === clean.toLowerCase() &&
        webResponse.results.length > 0
          ? webResponse.results
          : undefined;
      void executeAiAnswer(clean, category, sameQueryResults);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, category, mode]);

  const fallbackLinks: SearchFallbackLink[] =
    webResponse?.fallbackUrls?.length
      ? webResponse.fallbackUrls
      : query.trim()
        ? buildExternalSearchUrls(query, category)
        : [];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeSearchQuery(draft);
    if (!clean) return;
    setRecentSearches(saveRecentSearch(clean));
    onSearchChange(clean, category, mode);
  };

  return (
    <div className="flex flex-col h-full bg-[#090812] text-slate-100">
      {/* Header bar with optional inline search box + mode + category tabs */}
      <div className="border-b border-violet-500/20 bg-[#0f0c1d]/95 backdrop-blur px-3 sm:px-5 pt-3 space-y-2.5 shrink-0">
        {showInlineSearchBox && (
          <form onSubmit={handleSubmit} className="flex items-center gap-2 max-w-3xl">
            <div className="relative flex-1 min-w-0">
              <Search
                size={15}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-violet-300/70 pointer-events-none"
              />
              <input
                type="search"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Search web, PDFs, images, or ask in English / Hinglish..."
                className="w-full min-h-[42px] pl-10 pr-4 rounded-full bg-[#17122b] border border-violet-500/30 text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/70"
              />
            </div>
            <button
              type="submit"
              disabled={!draft.trim()}
              className="min-h-[42px] px-5 rounded-full bg-gradient-to-r from-violet-600 to-sky-600 hover:from-violet-500 hover:to-sky-500 disabled:opacity-40 text-white text-xs font-semibold shrink-0 transition"
            >
              Search
            </button>
          </form>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Category Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-2">
            {SEARCH_CATEGORIES.map((cat) => {
              const active = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => onSearchChange(query, cat.id, mode)}
                  title={cat.description}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-t-lg text-xs font-medium whitespace-nowrap shrink-0 border-b-2 transition ${
                    active
                      ? 'border-sky-400 text-sky-300 bg-violet-500/10'
                      : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-violet-500/5'
                  }`}
                >
                  <CategoryIcon id={cat.id} />
                  <span>{cat.label}</span>
                </button>
              );
            })}
          </div>

          {/* Mode switch: Web Search vs AI Answer (LISA) */}
          <div className="flex items-center gap-1 pb-2 shrink-0">
            <button
              type="button"
              onClick={() => onSearchChange(query, category, 'web')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                mode === 'web'
                  ? 'bg-sky-600/20 border-sky-400/50 text-sky-200'
                  : 'bg-transparent border-violet-500/20 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Globe size={13} />
              Web Results
            </button>
            <button
              type="button"
              onClick={() => onSearchChange(query, category, 'ai')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                mode === 'ai'
                  ? 'bg-violet-600/30 border-violet-400/60 text-violet-100'
                  : 'bg-transparent border-violet-500/20 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Sparkles size={13} />
              AI Answer
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto os-scroll px-3 sm:px-6 py-4 space-y-5">
        {!query.trim() ? (
          <div className="max-w-3xl mx-auto py-8 space-y-6">
            <div className="text-center space-y-2">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-violet-500/15 border border-violet-400/30 text-sky-300 mb-1">
                <Search size={22} />
              </div>
              <h3 className="font-display text-xl font-semibold text-white">
                Search the Web & Documents
              </h3>
              <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
                Search websites, articles, images, videos, news, books, and downloadable PDFs — or switch to AI Answer (LISA) for grounded English & Hinglish answers with citations.
              </p>
            </div>

            {/* Starter queries */}
            <div className="flex flex-wrap items-center justify-center gap-2">
              {[
                { q: 'TypeScript 5 documentation pdf', cat: 'documents' as SearchCategory, m: 'web' as const },
                { q: 'React performance optimization best practices', cat: 'all' as SearchCategory, m: 'web' as const },
                { q: 'UPI autopay kaise kaam karta hai', cat: 'all' as SearchCategory, m: 'ai' as const },
                { q: 'open source accounting tools small business', cat: 'all' as SearchCategory, m: 'ai' as const },
              ].map((sample) => (
                <button
                  key={sample.q}
                  type="button"
                  onClick={() => onSearchChange(sample.q, sample.cat, sample.m)}
                  className="px-3 py-1.5 rounded-lg bg-[#161229] border border-violet-500/25 hover:border-sky-400/50 text-xs text-slate-200 inline-flex items-center gap-1.5 transition"
                >
                  {sample.m === 'ai' ? (
                    <Sparkles size={12} className="text-violet-400" />
                  ) : (
                    <Search size={12} className="text-sky-400" />
                  )}
                  {sample.q}
                </button>
              ))}
            </div>

            {/* Recent Searches */}
            {recentSearches.length > 0 && (
              <div className="rounded-xl border border-violet-500/20 bg-[#110d20] p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-300 inline-flex items-center gap-1.5">
                    <Clock size={13} className="text-violet-400" />
                    Recent searches
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      clearRecentSearches();
                      setRecentSearches([]);
                    }}
                    className="text-[11px] text-rose-400 hover:text-rose-300 inline-flex items-center gap-1"
                  >
                    <Trash2 size={11} />
                    Clear
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {recentSearches.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => onSearchChange(item, 'all', mode)}
                      className="px-2.5 py-1 rounded-lg bg-[#1a1530] border border-violet-500/20 hover:border-sky-400/40 text-xs text-slate-300"
                    >
                      {item}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : mode === 'ai' ? (
          /* ===================== AI ANSWER MODE (LISA) ===================== */
          <div className="max-w-3xl mx-auto space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-violet-200">
                <Sparkles size={14} className="text-violet-400" />
                <span className="font-semibold">LISA Grounded AI Answer</span>
                {isHinglishLikely(query) && (
                  <span className="px-2 py-0.5 rounded bg-violet-500/20 border border-violet-400/30 text-[10px] text-violet-200">
                    Hinglish detected
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => void executeAiAnswer(query, category)}
                className="text-xs text-sky-300 hover:text-sky-200 inline-flex items-center gap-1 disabled:opacity-40"
              >
                <RefreshCw size={12} className={aiLoading ? 'animate-spin' : ''} />
                Refresh
              </button>
            </div>

            {aiLoading && (
              <div className="rounded-2xl border border-violet-500/25 bg-[#120e24] p-6 flex items-center gap-3 text-sm text-slate-300">
                <Loader2 size={18} className="animate-spin text-sky-400 shrink-0" />
                <div>
                  <div className="font-medium text-white">Searching live sources & verifying citations...</div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    LISA distinguishes verified source facts from AI explanation and never invents URLs.
                  </div>
                </div>
              </div>
            )}

            {aiError && !aiLoading && (
              <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 space-y-3">
                <div className="flex items-start gap-2.5 text-xs text-rose-200">
                  <AlertCircle size={16} className="text-rose-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-semibold text-rose-100">AI Answer unavailable</div>
                    <p className="leading-relaxed">{aiError}</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void executeAiAnswer(query, category)}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/30 text-xs text-rose-100 font-medium"
                  >
                    Retry AI Answer
                  </button>
                  <button
                    type="button"
                    onClick={() => onSearchChange(query, category, 'web')}
                    className="px-3 py-1.5 rounded-lg bg-[#1a1530] border border-violet-500/30 text-xs text-slate-200"
                  >
                    View Web Search links
                  </button>
                </div>
              </div>
            )}

            {aiAnswer && !aiLoading && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-violet-500/30 bg-[#120e24] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 text-emerald-300 font-medium">
                      <ShieldCheck size={13} />
                      {aiAnswer.sourceMode === 'retrieved_results'
                        ? 'Grounded in retrieved search results'
                        : aiAnswer.grounded
                          ? `Grounded in ${aiAnswer.citations.length} live web source${aiAnswer.citations.length === 1 ? '' : 's'}`
                          : 'Generated without returned URL citations'}
                    </span>
                    <span className="text-slate-400">
                      Model: {aiAnswer.modelUsed}
                    </span>
                  </div>

                  {/* Direct Answer */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] uppercase tracking-wider text-sky-300 font-semibold">
                      Direct Answer
                    </div>
                    <p className="text-sm text-slate-100 leading-relaxed whitespace-pre-wrap">
                      {aiAnswer.directAnswer}
                    </p>
                  </div>

                  {/* Verified Source Facts */}
                  {aiAnswer.verifiedFacts.length > 0 && (
                    <div className="pt-3 border-t border-violet-500/20 space-y-2">
                      <div className="text-[11px] uppercase tracking-wider text-emerald-300 font-semibold inline-flex items-center gap-1.5">
                        <CheckCircle2 size={13} />
                        Verified Source Facts
                      </div>
                      <ul className="space-y-1.5 text-xs text-slate-200 leading-relaxed">
                        {aiAnswer.verifiedFacts.map((fact, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <span className="text-emerald-400 mt-0.5">•</span>
                            <span>{fact}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* AI Explanation */}
                  {aiAnswer.explanation && (
                    <div className="pt-3 border-t border-violet-500/20 space-y-1.5">
                      <div className="text-[11px] uppercase tracking-wider text-violet-300 font-semibold inline-flex items-center gap-1.5">
                        <Sparkles size={12} />
                        AI Explanation & Context
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-wrap">
                        {aiAnswer.explanation}
                      </p>
                    </div>
                  )}
                </div>

                {/* Clickable Citations */}
                {aiAnswer.citations.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-300">
                      Cited Sources ({aiAnswer.citations.length})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {aiAnswer.citations.map((cite, idx) => (
                        <div
                          key={cite.url}
                          className="p-3 rounded-xl border border-violet-500/20 bg-[#120e24] hover:border-sky-400/50 transition flex flex-col justify-between gap-2"
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            <span className="text-[10px] font-mono-num text-sky-300 bg-sky-500/15 border border-sky-400/30 rounded px-1.5 py-0.5 shrink-0">
                              {idx + 1}
                            </span>
                            <div className="min-w-0 flex-1">
                              <button
                                type="button"
                                onClick={() => onNavigateUrl(cite.url, cite.title)}
                                className="text-xs font-medium text-sky-200 hover:underline text-left line-clamp-2"
                              >
                                {cite.title}
                              </button>
                              <div className="flex items-center gap-1.5 mt-1 text-[10px] text-slate-400 truncate">
                                {cite.faviconUrl && (
                                  <img
                                    src={cite.faviconUrl}
                                    alt=""
                                    className="w-3.5 h-3.5 rounded-sm shrink-0"
                                    onError={(e) => {
                                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                                    }}
                                  />
                                )}
                                <span className="truncate">{cite.siteName}</span>
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center justify-end gap-2 text-[10px]">
                            {isDownloadableUrl(cite.url) && (
                              <button
                                type="button"
                                onClick={() => onDownloadUrl(cite.url)}
                                className="text-emerald-300 hover:underline inline-flex items-center gap-1"
                              >
                                <Download size={10} />
                                Save File
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openExternalSafe(cite.url)}
                              className="text-slate-400 hover:text-sky-300 inline-flex items-center gap-0.5"
                            >
                              External
                              <ExternalLink size={10} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Suggested Follow-up Queries */}
                {aiAnswer.suggestedQueries.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-400">
                      Sharper follow-up searches
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {aiAnswer.suggestedQueries.map((sq) => (
                        <button
                          key={sq}
                          type="button"
                          onClick={() => onSearchChange(sq, category, 'web')}
                          className="px-3 py-1.5 rounded-lg bg-[#17122b] border border-violet-500/25 hover:border-sky-400/50 text-xs text-slate-200 inline-flex items-center gap-1.5"
                        >
                          <Search size={11} className="text-sky-400" />
                          {sq}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Direct external links footer */}
            {fallbackLinks.length > 0 && (
              <div className="pt-3 border-t border-violet-500/15">
                <div className="text-[11px] text-slate-400 mb-2">
                  Verify directly on external search engines:
                </div>
                <div className="flex flex-wrap gap-2">
                  {fallbackLinks.map((link) => (
                    <button
                      key={link.id}
                      type="button"
                      onClick={() => openExternalSafe(link.url)}
                      className="px-3 py-1.5 rounded-lg bg-[#151126] border border-violet-500/20 hover:border-sky-400/40 text-xs text-slate-300 inline-flex items-center gap-1.5"
                    >
                      {link.label}
                      <ExternalLink size={11} className="text-slate-400" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* ===================== WEB SEARCH RESULTS MODE ===================== */
          <div className="max-w-3xl mx-auto space-y-4">
            {loading && (
              <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-300">
                <Loader2 size={22} className="animate-spin text-sky-400" />
                <span className="text-xs">Searching real web results for &ldquo;{query}&rdquo;...</span>
              </div>
            )}

            {webError && !loading && (
              <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 space-y-3">
                <div className="flex items-start gap-2.5 text-xs text-rose-200">
                  <AlertCircle size={16} className="text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-rose-100">Search error</div>
                    <p className="mt-0.5 leading-relaxed">{webError}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void executeWebSearch(query, category, 1, false)}
                  className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/30 text-xs text-rose-100"
                >
                  Retry search
                </button>
              </div>
            )}

            {!loading && !webError && webResponse && (
              <>
                {/* Provider status / setup / notice banner */}
                {(!webResponse.configured || !webResponse.categorySupported || webResponse.error || webResponse.notice) && (
                  <div className="rounded-xl border border-violet-500/35 bg-[#16102d] p-4 space-y-3">
                    <div className="flex items-start gap-2.5 text-xs">
                      <AlertCircle
                        size={16}
                        className={
                          webResponse.error ? 'text-rose-400 shrink-0 mt-0.5' : 'text-sky-400 shrink-0 mt-0.5'
                        }
                      />
                      <div className="space-y-1">
                        <div className="font-semibold text-white">
                          {!webResponse.configured
                            ? 'Embedded Web Search API Not Configured'
                            : webResponse.error
                              ? 'Search Provider Error'
                              : !webResponse.categorySupported
                                ? `Open ${category.charAt(0).toUpperCase() + category.slice(1)} externally`
                                : 'Search notice'}
                        </div>
                        <p className="text-slate-300 leading-relaxed">
                          {webResponse.error || webResponse.notice}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {fallbackLinks.map((link) => (
                        <button
                          key={link.id}
                          type="button"
                          onClick={() => openExternalSafe(link.url)}
                          className="min-h-[36px] px-3.5 rounded-lg bg-gradient-to-r from-violet-600/80 to-sky-600/80 hover:from-violet-500 hover:to-sky-500 text-white text-xs font-medium inline-flex items-center gap-1.5"
                        >
                          {link.label}
                          <ArrowUpRight size={13} />
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => onSearchChange(query, category, 'ai')}
                        className="min-h-[36px] px-3.5 rounded-lg border border-violet-400/40 bg-violet-500/15 hover:bg-violet-500/25 text-violet-100 text-xs font-medium inline-flex items-center gap-1.5"
                      >
                        <Sparkles size={13} />
                        Ask LISA AI Answer
                      </button>
                    </div>
                  </div>
                )}

                {/* Result count meta */}
                {webResponse.configured && webResponse.results.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span>
                      {webResponse.totalResults
                        ? `About ${webResponse.totalResults.toLocaleString()} results`
                        : `${webResponse.results.length} results`}{' '}
                      via {webResponse.providerDisplayName}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSearchChange(query, category, 'ai')}
                      className="text-violet-300 hover:text-violet-200 inline-flex items-center gap-1 font-medium"
                    >
                      <Sparkles size={12} />
                      Summarize these results with LISA
                    </button>
                  </div>
                )}

                {/* Image grid layout */}
                {category === 'images' && webResponse.results.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {webResponse.results.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-xl border border-violet-500/20 bg-[#120e24] overflow-hidden flex flex-col"
                      >
                        <button
                          type="button"
                          onClick={() => onNavigateUrl(item.url, item.title)}
                          className="aspect-[4/3] bg-black/50 overflow-hidden relative group"
                        >
                          {item.thumbnailUrl ? (
                            <img
                              src={item.thumbnailUrl}
                              alt={item.title}
                              loading="lazy"
                              className="w-full h-full object-cover group-hover:scale-105 transition duration-200"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-slate-500">
                              <ImageIcon size={24} />
                            </div>
                          )}
                        </button>
                        <div className="p-2.5 space-y-1.5 flex-1 flex flex-col justify-between">
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-slate-100 truncate">
                              {item.title}
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              {item.siteName}
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[10px]">
                            <button
                              type="button"
                              onClick={() => onDownloadUrl(item.url)}
                              className="text-emerald-300 hover:underline inline-flex items-center gap-1"
                            >
                              <Download size={11} />
                              Download
                            </button>
                            <button
                              type="button"
                              onClick={() => openExternalSafe(item.url)}
                              className="text-sky-300 hover:underline inline-flex items-center gap-0.5"
                            >
                              Open
                              <ExternalLink size={10} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  /* Standard Google-style results list */
                  <div className="space-y-4">
                    {webResponse.results.map((item) => {
                      const canDownload = item.isDownloadable || isDownloadableUrl(item.url);
                      return (
                        <article
                          key={item.id}
                          className="rounded-xl border border-violet-500/15 bg-[#110d20]/80 hover:border-violet-400/40 p-3.5 sm:p-4 transition"
                        >
                          <div className="flex items-start gap-3">
                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                                {item.faviconUrl ? (
                                  <img
                                    src={item.faviconUrl}
                                    alt=""
                                    className="w-4 h-4 rounded-sm shrink-0 bg-slate-800"
                                    onError={(e) => {
                                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                                    }}
                                  />
                                ) : (
                                  <Globe size={13} className="shrink-0 text-violet-400" />
                                )}
                                <span className="font-medium text-slate-200 truncate">
                                  {item.siteName}
                                </span>
                                <span aria-hidden="true" className="text-slate-600">·</span>
                                <span className="truncate text-slate-400">{item.displayUrl}</span>
                                {item.category === 'documents' && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/30 text-[10px] text-amber-300 shrink-0">
                                    PDF
                                  </span>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={() => onNavigateUrl(item.url, item.title)}
                                className="text-base font-medium text-sky-300 hover:text-sky-200 hover:underline text-left leading-snug block"
                              >
                                {item.title}
                              </button>

                              {item.snippet && (
                                <p className="text-xs text-slate-300 leading-relaxed">
                                  {item.publishedDate && (
                                    <span className="text-slate-400 mr-1.5">
                                      {item.publishedDate} —
                                    </span>
                                  )}
                                  {item.snippet}
                                </p>
                              )}

                              <div className="flex flex-wrap items-center gap-3 pt-1.5 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => onNavigateUrl(item.url, item.title)}
                                  className="text-violet-300 hover:text-violet-200 hover:underline"
                                >
                                  Open in Browser
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openExternalSafe(item.url)}
                                  className="text-slate-400 hover:text-slate-200 inline-flex items-center gap-1"
                                >
                                  Open Externally
                                  <ExternalLink size={11} />
                                </button>
                                {canDownload && (
                                  <button
                                    type="button"
                                    onClick={() => onDownloadUrl(item.url)}
                                    className="text-emerald-300 hover:text-emerald-200 inline-flex items-center gap-1 font-medium"
                                  >
                                    <Download size={11} />
                                    Download to Files
                                  </button>
                                )}
                              </div>
                            </div>

                            {item.thumbnailUrl && (
                              <button
                                type="button"
                                onClick={() => onNavigateUrl(item.url, item.title)}
                                className="w-20 h-20 sm:w-24 sm:h-24 rounded-lg overflow-hidden bg-black/40 border border-violet-500/20 shrink-0 hidden sm:block"
                              >
                                <img
                                  src={item.thumbnailUrl}
                                  alt=""
                                  loading="lazy"
                                  className="w-full h-full object-cover"
                                  onError={(e) => {
                                    const btn = e.currentTarget.parentElement;
                                    if (btn) btn.style.display = 'none';
                                  }}
                                />
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}

                {/* Empty results state when provider IS configured */}
                {webResponse.configured &&
                  webResponse.categorySupported &&
                  !webResponse.error &&
                  webResponse.results.length === 0 && (
                    <div className="py-10 text-center space-y-2">
                      <X size={28} className="mx-auto text-slate-500" />
                      <div className="text-sm font-medium text-slate-200">
                        No results found for &ldquo;{query}&rdquo;
                      </div>
                      <p className="text-xs text-slate-400">
                        Try fewer keywords, switch category, or check external search engines below.
                      </p>
                    </div>
                  )}

                {/* Pagination / Load more */}
                {webResponse.hasMore && (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      disabled={loadingMore}
                      onClick={() => void executeWebSearch(query, category, page + 1, true)}
                      className="min-h-[40px] px-6 rounded-full bg-[#17122b] border border-violet-500/35 hover:border-sky-400/60 text-xs font-medium text-slate-100 inline-flex items-center gap-2 disabled:opacity-50"
                    >
                      {loadingMore ? (
                        <>
                          <Loader2 size={14} className="animate-spin text-sky-400" />
                          Loading more...
                        </>
                      ) : (
                        <>More results (page {page + 1})</>
                      )}
                    </button>
                  </div>
                )}

                {/* External search footer links */}
                {webResponse.configured && fallbackLinks.length > 0 && (
                  <div className="pt-4 border-t border-violet-500/15 flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-slate-500 mr-1">Also search on:</span>
                    {fallbackLinks.map((link) => (
                      <button
                        key={link.id}
                        type="button"
                        onClick={() => openExternalSafe(link.url)}
                        className="px-2.5 py-1 rounded-lg bg-[#151126] border border-violet-500/20 hover:border-sky-400/40 text-[11px] text-slate-300 inline-flex items-center gap-1"
                      >
                        {link.label}
                        <ExternalLink size={10} />
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
