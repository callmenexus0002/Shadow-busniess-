import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  EyeOff,
  FileText,
  Globe,
  Home,
  Lock,
  Plus,
  RotateCw,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BrowserBookmark,
  BrowserHistoryEntry,
} from '../../types/os.ts';
import {
  buildInternalSearchUrl,
  detectBrowserInput,
  getTabLabelFromUrl,
  isDownloadableUrl,
  isInternalSearchUrl,
  isLikelyBlockedEmbed,
  isSafeHttpUrl,
  parseInternalSearchUrl,
  SEARCH_CATEGORIES,
  type SearchCategory,
  type SearchProviderStatus,
} from '../../lib/browserHelpers.ts';
import {
  loadRecentSearches,
  saveRecentSearch,
  WebSearchView,
} from './browser/WebSearchView.tsx';

interface BrowserAppProps {
  bookmarks: BrowserBookmark[];
  history: BrowserHistoryEntry[];
  initialUrl?: string;
  onAddBookmark: (title: string, url: string) => void;
  onRemoveBookmark: (id: string) => void;
  onRecordHistory: (title: string, url: string) => void;
  onClearHistory: () => void;
  onStartDownload: (url: string, filename?: string) => void;
  onOpenDownloads: () => void;
}

interface BrowserTab {
  id: string;
  title: string;
  url: string;
  history: string[];
  historyIdx: number;
  isPrivate: boolean;
  isLoading: boolean;
  blockedReason?: string;
}

type BrowserPanel = 'none' | 'bookmarks' | 'history' | 'settings';

function createTab(isPrivate = false, initialUrl = 'shadow://home'): BrowserTab {
  const id = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const target = initialUrl && initialUrl.trim() ? initialUrl.trim() : 'shadow://home';
  return {
    id,
    title: isPrivate && target === 'shadow://home' ? 'Private Tab' : getTabLabelFromUrl(target),
    url: target,
    history: [target],
    historyIdx: 0,
    isPrivate,
    isLoading: false,
  };
}

export const BrowserApp: React.FC<BrowserAppProps> = ({
  bookmarks,
  history,
  initialUrl,
  onAddBookmark,
  onRemoveBookmark,
  onRecordHistory,
  onClearHistory,
  onStartDownload,
  onOpenDownloads,
}) => {
  const [tabs, setTabs] = useState<BrowserTab[]>(() => [
    createTab(false, initialUrl && isSafeHttpUrl(initialUrl) ? initialUrl : 'shadow://home'),
  ]);
  const [activeId, setActiveId] = useState<string>(() => tabs[0]?.id ?? 'tab-init');
  const [address, setAddress] = useState<string>(() =>
    initialUrl && isSafeHttpUrl(initialUrl) ? initialUrl : '',
  );
  const [searchFocused, setSearchFocused] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [panel, setPanel] = useState<BrowserPanel>('none');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [downloadUrlInput, setDownloadUrlInput] = useState('');
  const [bookmarkFilter, setBookmarkFilter] = useState('');
  const [historyFilter, setHistoryFilter] = useState('');
  const [newBmTitle, setNewBmTitle] = useState('');
  const [newBmUrl, setNewBmUrl] = useState('');
  const [providerStatus, setProviderStatus] = useState<SearchProviderStatus | null>(null);
  const [stoppedTabIds, setStoppedTabIds] = useState<Set<string>>(() => new Set());
  const [embedBlockedMap, setEmbedBlockedMap] = useState<Record<string, string>>({});
  const embedCheckedHostsRef = useRef<Set<string>>(new Set());
  const lastInitialUrlRef = useRef<string | undefined>(initialUrl);

  const activeTab = tabs.find((t) => t.id === activeId) ?? tabs[0];
  const canBack = activeTab.historyIdx > 0;
  const canForward = activeTab.historyIdx < activeTab.history.length - 1;
  const isHome = activeTab.url === 'shadow://home';
  const isSearchTab = isInternalSearchUrl(activeTab.url);
  const searchState = parseInternalSearchUrl(activeTab.url);
  const isExternalHttp = isSafeHttpUrl(activeTab.url);
  const activeHost = useMemo(() => {
    if (!isExternalHttp) return '';
    try {
      return new URL(activeTab.url).hostname.toLowerCase();
    } catch {
      return '';
    }
  }, [activeTab.url, isExternalHttp]);
  const dynamicBlockReason = activeHost ? embedBlockedMap[activeHost] : undefined;
  const isEmbedBlocked =
    isExternalHttp && (isLikelyBlockedEmbed(activeTab.url) || Boolean(dynamicBlockReason));
  const isBookmarked =
    isExternalHttp && bookmarks.some((b) => b.url === activeTab.url);

  // Sync activeId safely if tabs change
  useEffect(() => {
    if (!tabs.some((t) => t.id === activeId) && tabs[0]) {
      setActiveId(tabs[0].id);
    }
  }, [activeId, tabs]);

  // Fetch non-secret search provider capability & validation status
  useEffect(() => {
    let active = true;
    fetch('/api/search/status?validate=true')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data) setProviderStatus(data as SearchProviderStatus);
      })
      .catch(() => {
        // ignore network error silently; search view shows honest status
      });
    return () => {
      active = false;
    };
  }, []);

  // Probe unknown external websites once via /api/browser/check-embed
  // so sites with X-Frame-Options/CSP are detected honestly and never retried repeatedly.
  useEffect(() => {
    if (!isExternalHttp || !activeHost) return;
    if (isLikelyBlockedEmbed(activeTab.url)) return;
    if (embedCheckedHostsRef.current.has(activeHost)) return;

    embedCheckedHostsRef.current.add(activeHost);
    let cancelled = false;
    fetch(`/api/browser/check-embed?url=${encodeURIComponent(activeTab.url)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { embeddable?: boolean; reason?: string } | null) => {
        if (cancelled || !data) return;
        if (data.embeddable === false) {
          const reason =
            data.reason ||
            'This website restricts iframe embedding via X-Frame-Options or CSP headers.';
          setEmbedBlockedMap((prev) => ({ ...prev, [activeHost]: reason }));
          setTabs((prev) =>
            prev.map((t) => (t.id === activeTab.id ? { ...t, isLoading: false } : t)),
          );
        }
      })
      .catch(() => {
        // ignore probe error; iframe remains available with Open Externally toolbar
      });
    return () => {
      cancelled = true;
    };
  }, [activeHost, activeTab.id, activeTab.url, isExternalHttp]);

  // Open new initialUrl if launched with one from another OS app
  useEffect(() => {
    if (
      initialUrl &&
      initialUrl !== lastInitialUrlRef.current &&
      isSafeHttpUrl(initialUrl)
    ) {
      lastInitialUrlRef.current = initialUrl;
      const next = createTab(false, initialUrl);
      setTabs((prev) => [...prev, next]);
      setActiveId(next.id);
      setAddress(initialUrl);
    }
  }, [initialUrl]);

  const recentSearches = useMemo(() => loadRecentSearches(), [searchFocused, activeTab.url]);

  const suggestions = useMemo(() => {
    const q = address.trim().toLowerCase();
    const out: Array<{ label: string; sub: string; value: string; kind: 'search' | 'bookmark' | 'history' | 'recent' | 'ai' }> = [];

    if (!q) {
      for (const r of recentSearches.slice(0, 4)) {
        out.push({
          label: r,
          sub: 'Recent search',
          value: buildInternalSearchUrl(r, 'all', 'web'),
          kind: 'recent',
        });
      }
      for (const h of history.slice(0, 4)) {
        out.push({ label: h.title, sub: h.url, value: h.url, kind: 'history' });
      }
      return out.slice(0, 7);
    }

    const detected = detectBrowserInput(address);
    out.push({
      label:
        detected.kind === 'url'
          ? `Open ${detected.title}`
          : `Search web for "${address.trim()}"`,
      sub: detected.kind === 'url' ? detected.url : 'Google-style Web Search',
      value: address.trim(),
      kind: 'search',
    });

    if (detected.kind === 'search') {
      out.push({
        label: `Ask LISA AI: "${address.trim()}"`,
        sub: 'Grounded answer with citations',
        value: buildInternalSearchUrl(address.trim(), 'all', 'ai'),
        kind: 'ai',
      });
    }

    for (const b of bookmarks) {
      if (b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q)) {
        out.push({ label: b.title, sub: b.url, value: b.url, kind: 'bookmark' });
        if (out.length >= 6) break;
      }
    }
    for (const h of history) {
      if (
        (h.title.toLowerCase().includes(q) || h.url.toLowerCase().includes(q)) &&
        !out.some((x) => x.value === h.url)
      ) {
        out.push({ label: h.title, sub: h.url, value: h.url, kind: 'history' });
        if (out.length >= 8) break;
      }
    }
    return out;
  }, [address, bookmarks, history, recentSearches]);

  const navigate = (rawInput: string, customTitle?: string) => {
    const resolved = detectBrowserInput(rawInput);
    setSearchFocused(false);
    setPanel('none');
    setStoppedTabIds((prev) => {
      if (!prev.has(activeTab.id)) return prev;
      const next = new Set(prev);
      next.delete(activeTab.id);
      return next;
    });

    if (resolved.kind === 'blocked') {
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTab.id
            ? {
                ...t,
                title: 'Blocked URL',
                isLoading: false,
                blockedReason: resolved.reason,
              }
            : t,
        ),
      );
      return;
    }

    if (resolved.kind === 'search') {
      saveRecentSearch(resolved.query);
    }

    const nextTitle = customTitle?.trim() || resolved.title;
    const isEmbeddable =
      resolved.kind === 'url' && !isLikelyBlockedEmbed(resolved.url);

    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== activeTab.id) return t;
        const nextHistory = [...t.history.slice(0, t.historyIdx + 1), resolved.url];
        return {
          ...t,
          url: resolved.url,
          title: nextTitle,
          history: nextHistory,
          historyIdx: nextHistory.length - 1,
          isLoading: isEmbeddable,
          blockedReason: undefined,
        };
      }),
    );

    if (resolved.kind === 'home') {
      setAddress('');
    } else if (resolved.kind === 'search') {
      setAddress(resolved.query);
    } else {
      setAddress(resolved.url);
    }

    if (!activeTab.isPrivate && resolved.kind === 'url') {
      onRecordHistory(nextTitle, resolved.url);
    }
  };

  const navigateSearch = (
    nextQuery: string,
    nextCategory: SearchCategory = 'all',
    nextMode: 'web' | 'ai' = 'web',
  ) => {
    const url = buildInternalSearchUrl(nextQuery, nextCategory, nextMode);
    navigate(url, nextQuery.trim() ? `${nextQuery.trim()} — Search` : 'Search');
  };

  const goBack = () => {
    if (!canBack) return;
    const nextIdx = activeTab.historyIdx - 1;
    const targetUrl = activeTab.history[nextIdx];
    const parsedSearch = parseInternalSearchUrl(targetUrl);
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTab.id
          ? {
              ...t,
              url: targetUrl,
              title: getTabLabelFromUrl(targetUrl),
              historyIdx: nextIdx,
              isLoading: isSafeHttpUrl(targetUrl) && !isLikelyBlockedEmbed(targetUrl),
              blockedReason: undefined,
            }
          : t,
      ),
    );
    setAddress(
      targetUrl === 'shadow://home'
        ? ''
        : parsedSearch
          ? parsedSearch.query
          : targetUrl,
    );
  };

  const goForward = () => {
    if (!canForward) return;
    const nextIdx = activeTab.historyIdx + 1;
    const targetUrl = activeTab.history[nextIdx];
    const parsedSearch = parseInternalSearchUrl(targetUrl);
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTab.id
          ? {
              ...t,
              url: targetUrl,
              title: getTabLabelFromUrl(targetUrl),
              historyIdx: nextIdx,
              isLoading: isSafeHttpUrl(targetUrl) && !isLikelyBlockedEmbed(targetUrl),
              blockedReason: undefined,
            }
          : t,
      ),
    );
    setAddress(
      targetUrl === 'shadow://home'
        ? ''
        : parsedSearch
          ? parsedSearch.query
          : targetUrl,
    );
  };

  const addTab = (isPrivate = false) => {
    const next = createTab(isPrivate);
    setTabs((prev) => [...prev, next]);
    setActiveId(next.id);
    setAddress('');
    setPanel('none');
  };

  const closeTab = (id: string) => {
    if (tabs.length === 1) {
      navigate('shadow://home');
      return;
    }
    const idx = tabs.findIndex((t) => t.id === id);
    const next = tabs.filter((t) => t.id !== id);
    setTabs(next);
    if (activeId === id) {
      const target = next[Math.max(0, idx - 1)];
      setActiveId(target.id);
      const parsedSearch = parseInternalSearchUrl(target.url);
      setAddress(
        target.url === 'shadow://home'
          ? ''
          : parsedSearch
            ? parsedSearch.query
            : target.url,
      );
    }
  };

  const handleReloadOrStop = () => {
    if (activeTab.isLoading) {
      setStoppedTabIds((prev) => {
        const next = new Set(prev);
        next.add(activeTab.id);
        return next;
      });
      setTabs((prev) =>
        prev.map((t) => (t.id === activeTab.id ? { ...t, isLoading: false } : t)),
      );
      return;
    }
    setStoppedTabIds((prev) => {
      if (!prev.has(activeTab.id)) return prev;
      const next = new Set(prev);
      next.delete(activeTab.id);
      return next;
    });
    setReloadTick((v) => v + 1);
    if (isExternalHttp && !isLikelyBlockedEmbed(activeTab.url)) {
      setTabs((prev) =>
        prev.map((t) => (t.id === activeTab.id ? { ...t, isLoading: true } : t)),
      );
    }
  };

  const openExternal = (url: string) => {
    if (!isSafeHttpUrl(url)) return;
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleCopyUrl = async (urlToCopy: string) => {
    if (!urlToCopy || urlToCopy === 'shadow://home') return;
    try {
      await navigator.clipboard.writeText(urlToCopy);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // ignore clipboard denial
    }
  };

  const toggleBookmark = () => {
    if (!isExternalHttp) return;
    if (isBookmarked) {
      const match = bookmarks.find((b) => b.url === activeTab.url);
      if (match) onRemoveBookmark(match.id);
    } else {
      onAddBookmark(activeTab.title, activeTab.url);
    }
  };

  const filteredBookmarks = bookmarks.filter((b) => {
    const q = bookmarkFilter.trim().toLowerCase();
    if (!q) return true;
    return b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q);
  });

  const filteredHistory = history.filter((h) => {
    const q = historyFilter.trim().toLowerCase();
    if (!q) return true;
    return h.title.toLowerCase().includes(q) || h.url.toLowerCase().includes(q);
  });

  const isPrivate = activeTab.isPrivate;

  return (
    <div
      className={`flex flex-col h-full text-slate-100 ${
        isPrivate ? 'bg-[#06050c]' : 'bg-[#090812]'
      }`}
    >
      {/* Chrome-style tab strip */}
      <div className="flex items-center gap-1 px-2 pt-2 bg-[#110d20] border-b border-violet-500/20 overflow-x-auto no-scrollbar shrink-0">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTab.id;
          return (
            <div
              key={tab.id}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-t-lg text-xs max-w-[190px] shrink-0 border border-b-0 transition ${
                isActive
                  ? 'bg-[#090812] border-violet-500/35 text-white font-medium shadow-[0_-2px_12px_rgba(139,92,246,0.18)]'
                  : 'bg-transparent border-transparent text-slate-400 hover:bg-violet-500/10 hover:text-slate-200'
              }`}
            >
              {tab.isLoading ? (
                <span className="w-2.5 h-2.5 rounded-full border-2 border-sky-400 border-t-transparent animate-spin shrink-0" />
              ) : tab.isPrivate ? (
                <EyeOff size={12} className="text-violet-400 shrink-0" />
              ) : isInternalSearchUrl(tab.url) ? (
                <Search size={11} className="text-sky-400 shrink-0" />
              ) : (
                <Globe size={11} className="text-violet-300/80 shrink-0" />
              )}
              <button
                type="button"
                onClick={() => {
                  setActiveId(tab.id);
                  const parsedSearch = parseInternalSearchUrl(tab.url);
                  setAddress(
                    tab.url === 'shadow://home'
                      ? ''
                      : parsedSearch
                        ? parsedSearch.query
                        : tab.url,
                  );
                }}
                className="truncate flex-1 text-left"
              >
                {tab.title}
              </button>
              <button
                type="button"
                onClick={() => closeTab(tab.id)}
                aria-label={`Close ${tab.title}`}
                className="text-slate-500 hover:text-white"
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          onClick={() => addTab(false)}
          title="New tab"
          aria-label="New tab"
          className="min-w-[30px] min-h-[28px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-violet-500/15 shrink-0"
        >
          <Plus size={14} />
        </button>
        <button
          type="button"
          onClick={() => addTab(true)}
          title="New private tab (does not record history)"
          aria-label="New private tab"
          className="min-w-[30px] min-h-[28px] flex items-center justify-center rounded-lg text-slate-400 hover:text-violet-300 hover:bg-violet-500/15 shrink-0"
        >
          <EyeOff size={13} />
        </button>
      </div>

      {/* Navigation bar */}
      <div className="flex items-center gap-1 px-2 sm:px-3 py-2 bg-[#0d0a1a] border-b border-violet-500/20 relative shrink-0">
        <button
          type="button"
          disabled={!canBack}
          onClick={goBack}
          aria-label="Back"
          className="min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center text-slate-300 disabled:opacity-30 hover:bg-violet-500/15 shrink-0"
        >
          <ArrowLeft size={15} />
        </button>
        <button
          type="button"
          disabled={!canForward}
          onClick={goForward}
          aria-label="Forward"
          className="min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center text-slate-300 disabled:opacity-30 hover:bg-violet-500/15 shrink-0"
        >
          <ArrowRight size={15} />
        </button>
        <button
          type="button"
          onClick={handleReloadOrStop}
          aria-label={activeTab.isLoading ? 'Stop loading' : 'Reload'}
          title={activeTab.isLoading ? 'Stop loading' : 'Reload'}
          className="min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center text-slate-300 hover:bg-violet-500/15 shrink-0"
        >
          {activeTab.isLoading ? <Square size={12} /> : <RotateCw size={14} />}
        </button>
        <button
          type="button"
          onClick={() => navigate('shadow://home')}
          aria-label="Home"
          className="hidden sm:flex min-w-[32px] min-h-[32px] rounded-lg items-center justify-center text-slate-300 hover:bg-violet-500/15 shrink-0"
        >
          <Home size={14} />
        </button>

        {/* Address / Omnibox */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            navigate(address);
          }}
          className="flex-1 min-w-0 relative"
        >
          <span className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none">
            {isExternalHttp ? (
              <Lock size={12} className="text-emerald-400" />
            ) : isPrivate ? (
              <EyeOff size={12} className="text-violet-400" />
            ) : (
              <Search size={12} className="text-sky-400" />
            )}
          </span>
          <input
            type="text"
            value={address}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Search web, Hinglish, PDFs or enter URL (e.g. wikipedia.org)..."
            className="w-full min-h-[36px] pl-8 pr-16 rounded-full border border-violet-500/30 bg-[#17122b] text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/70"
          />

          <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
            {isExternalHttp && (
              <>
                <button
                  type="button"
                  onClick={() => void handleCopyUrl(activeTab.url)}
                  title="Copy URL"
                  aria-label="Copy URL"
                  className="p-1 rounded-full text-slate-400 hover:text-sky-300"
                >
                  {copiedUrl ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                </button>
                <button
                  type="button"
                  onClick={toggleBookmark}
                  aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark page'}
                  className={`p-1 rounded-full ${
                    isBookmarked ? 'text-amber-400' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Bookmark size={12} fill={isBookmarked ? 'currentColor' : 'none'} />
                </button>
              </>
            )}
          </div>

          {/* Real Suggestions Dropdown */}
          {searchFocused && suggestions.length > 0 && (
            <div className="absolute left-0 right-0 top-10 z-30 rounded-xl border border-violet-500/30 bg-[#130f26] shadow-2xl py-1 overflow-hidden">
              {suggestions.map((s, idx) => (
                <button
                  key={`${s.value}-${idx}`}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    navigate(s.value);
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-xs hover:bg-violet-500/15 transition"
                >
                  {s.kind === 'search' ? (
                    <Search size={13} className="text-sky-400 shrink-0" />
                  ) : s.kind === 'ai' ? (
                    <Sparkles size={13} className="text-violet-400 shrink-0" />
                  ) : s.kind === 'bookmark' ? (
                    <Bookmark size={13} className="text-amber-400 shrink-0" />
                  ) : (
                    <Clock size={13} className="text-slate-400 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-slate-100 truncate">{s.label}</div>
                    <div className="text-[10px] text-slate-400 truncate">{s.sub}</div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </form>

        <button
          type="button"
          onClick={() => setPanel((p) => (p === 'bookmarks' ? 'none' : 'bookmarks'))}
          title="Bookmarks"
          aria-label="Bookmarks"
          className={`min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center shrink-0 ${
            panel === 'bookmarks'
              ? 'bg-violet-600 text-white'
              : 'text-slate-300 hover:bg-violet-500/15'
          }`}
        >
          <Bookmark size={14} />
        </button>
        <button
          type="button"
          onClick={() => setPanel((p) => (p === 'history' ? 'none' : 'history'))}
          title="History"
          aria-label="History"
          className={`min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center shrink-0 ${
            panel === 'history'
              ? 'bg-violet-600 text-white'
              : 'text-slate-300 hover:bg-violet-500/15'
          }`}
        >
          <Clock size={14} />
        </button>
        <button
          type="button"
          onClick={onOpenDownloads}
          title="Downloads"
          aria-label="Open Downloads"
          className="min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center text-slate-300 hover:bg-violet-500/15 shrink-0"
        >
          <Download size={14} />
        </button>
        <button
          type="button"
          onClick={() => setPanel((p) => (p === 'settings' ? 'none' : 'settings'))}
          title="Browser settings"
          aria-label="Browser settings"
          className={`min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center shrink-0 ${
            panel === 'settings'
              ? 'bg-violet-600 text-white'
              : 'text-slate-300 hover:bg-violet-500/15'
          }`}
        >
          <Settings size={14} />
        </button>

        {/* Loading progress indicator */}
        {activeTab.isLoading && (
          <div className="absolute left-0 right-0 bottom-0 h-[2px] bg-violet-950 overflow-hidden">
            <div className="h-full w-2/5 bg-gradient-to-r from-violet-500 via-sky-400 to-violet-500 animate-pulse" />
          </div>
        )}
      </div>

      {/* Bookmarks quick bar */}
      {bookmarks.length > 0 && (
        <div className="flex items-center gap-1.5 px-3 py-1 bg-[#0b0817] text-[11px] border-b border-violet-500/15 overflow-x-auto no-scrollbar shrink-0">
          {bookmarks.map((bm) => (
            <button
              key={bm.id}
              type="button"
              onClick={() => navigate(bm.url, bm.title)}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded hover:bg-violet-500/15 whitespace-nowrap shrink-0 text-slate-300 hover:text-white"
            >
              <Globe size={10} className="text-sky-400" />
              {bm.title}
            </button>
          ))}
        </div>
      )}

      {/* Main viewport + optional right panel */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 overflow-y-auto os-scroll flex flex-col min-w-0">
          {activeTab.blockedReason ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
              <ShieldAlert size={36} className="text-rose-400" />
              <h3 className="font-display text-lg font-semibold text-white">
                URL Blocked for Safety
              </h3>
              <p className="text-xs text-slate-400 max-w-sm leading-relaxed">
                {activeTab.blockedReason}
              </p>
              <button
                type="button"
                onClick={() => navigate('shadow://home')}
                className="min-h-[38px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-medium text-white"
              >
                Return to New Tab
              </button>
            </div>
          ) : isHome ? (
            <div className="flex-1 flex flex-col items-center justify-center p-5 sm:p-10 text-center bg-[radial-gradient(ellipse_at_top,_rgba(124,58,237,0.16),_transparent_58%)]">
              {isPrivate && (
                <div className="inline-flex items-center gap-2 text-xs text-violet-300 mb-3">
                  <EyeOff size={15} />
                  Private tab — browsing history is not recorded in SHADOW LEGION OS
                </div>
              )}

              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-violet-500/25 bg-violet-500/10 text-[11px] text-sky-300 mb-3">
                <Globe size={12} />
                {providerStatus?.configured
                  ? `Search active via ${providerStatus.displayName}`
                  : 'External Search + LISA AI Grounded Mode'}
              </div>

              <h2 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight bg-gradient-to-r from-white via-violet-200 to-sky-300 bg-clip-text text-transparent mb-2">
                SHADOW Browser
              </h2>
              <p className="text-xs text-slate-400 max-w-md mb-6 leading-relaxed">
                Enter any URL or search websites, images, news, books, and PDFs. Use AI Answer (LISA) for grounded English &amp; Hinglish answers with citations.
              </p>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (address.trim()) navigate(address);
                }}
                className="w-full max-w-xl flex items-center gap-2 mb-4"
              >
                <div className="relative flex-1 min-w-0">
                  <Search
                    size={16}
                    className="absolute left-4 top-1/2 -translate-y-1/2 text-violet-300/70"
                  />
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Search the web, Hinglish, PDFs or enter a website URL..."
                    className="w-full min-h-[48px] pl-11 pr-4 rounded-full border border-violet-500/35 bg-[#151029] text-sm text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/70 shadow-[0_0_24px_rgba(124,58,237,0.12)]"
                  />
                </div>
                <button
                  type="submit"
                  className="min-h-[48px] px-5 rounded-full bg-gradient-to-r from-violet-600 to-sky-600 hover:from-violet-500 hover:to-sky-500 text-white text-xs font-semibold shrink-0"
                >
                  Go
                </button>
              </form>

              {/* Category quick-search pills */}
              <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-xl mb-8">
                {SEARCH_CATEGORIES.slice(0, 6).map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => navigateSearch(address.trim() || '', cat.id, 'web')}
                    className="px-3 py-1 rounded-lg bg-[#140f26] border border-violet-500/20 hover:border-sky-400/50 text-[11px] text-slate-300 hover:text-white transition"
                  >
                    {cat.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => navigateSearch(address.trim() || '', 'all', 'ai')}
                  className="px-3 py-1 rounded-lg bg-violet-600/20 border border-violet-400/40 hover:bg-violet-600/30 text-[11px] text-violet-200 inline-flex items-center gap-1"
                >
                  <Sparkles size={11} />
                  AI Answer
                </button>
              </div>

              {/* Recently visited */}
              {!isPrivate && history.length > 0 && (
                <div className="w-full max-w-xl text-left">
                  <div className="text-xs font-semibold text-slate-400 mb-2">
                    Recently visited
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {history.slice(0, 4).map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => navigate(h.url, h.title)}
                        className="p-3 rounded-xl border border-violet-500/20 bg-[#120e24] hover:border-sky-400/50 text-left flex items-center gap-2.5 transition"
                      >
                        <Clock size={14} className="text-violet-400 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium text-slate-100 truncate">{h.title}</div>
                          <div className="text-[10px] text-slate-400 truncate">{h.url}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : isSearchTab && searchState ? (
            <WebSearchView
              query={searchState.query}
              category={searchState.category}
              mode={searchState.mode}
              onNavigateUrl={(url, title) => navigate(url, title)}
              onSearchChange={navigateSearch}
              onDownloadUrl={(url, fname) => {
                onStartDownload(url, fname);
                onOpenDownloads();
              }}
            />
          ) : isEmbedBlocked ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 sm:p-10 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-violet-500/15 border border-violet-400/30 flex items-center justify-center text-sky-400">
                <Globe size={28} />
              </div>
              <h3 className="font-display text-xl font-semibold text-white">
                {activeTab.title}
              </h3>
              <p className="text-xs text-slate-400 max-w-md leading-relaxed">
                {dynamicBlockReason ||
                  'This website sends X-Frame-Options or CSP framing headers that block embedded viewing inside web iframes.'}{' '}
                Open it directly in your device browser to interact with the live page.
              </p>
              <p className="text-[11px] font-mono-num text-slate-500 break-all max-w-md">
                {activeTab.url}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => openExternal(activeTab.url)}
                  className="min-h-[42px] px-5 rounded-xl bg-gradient-to-r from-violet-600 to-sky-600 hover:from-violet-500 hover:to-sky-500 text-white text-xs font-medium inline-flex items-center gap-2"
                >
                  Open in external browser
                  <ExternalLink size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyUrl(activeTab.url)}
                  className="min-h-[42px] px-4 rounded-xl border border-violet-500/30 bg-[#151029] text-xs text-slate-200 hover:bg-violet-500/15 inline-flex items-center gap-1.5"
                >
                  {copiedUrl ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
                  {copiedUrl ? 'Copied' : 'Copy URL'}
                </button>
                {isDownloadableUrl(activeTab.url) && (
                  <button
                    type="button"
                    onClick={() => {
                      onStartDownload(activeTab.url);
                      onOpenDownloads();
                    }}
                    className="min-h-[42px] px-4 rounded-xl border border-emerald-500/35 bg-emerald-500/15 text-xs text-emerald-200 inline-flex items-center gap-1.5"
                  >
                    <Download size={13} />
                    Download File
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-[#120e24] border-b border-violet-500/20 text-[11px] text-slate-400 shrink-0">
                <span className="truncate max-w-[60%]">
                  {activeTab.url} · If blank, this site restricts iframe embedding.
                </span>
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      onStartDownload(activeTab.url);
                      onOpenDownloads();
                    }}
                    className="inline-flex items-center gap-1 text-emerald-300 hover:underline"
                  >
                    <Download size={11} />
                    Download
                  </button>
                  <button
                    type="button"
                    onClick={() => openExternal(activeTab.url)}
                    className="inline-flex items-center gap-1 text-sky-300 hover:underline"
                  >
                    Open externally
                    <ExternalLink size={11} />
                  </button>
                </div>
              </div>
              {stoppedTabIds.has(activeTab.id) ? (
                <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3 bg-[#090812]">
                  <p className="text-sm font-medium text-slate-200">Page loading stopped.</p>
                  <button
                    type="button"
                    onClick={handleReloadOrStop}
                    className="min-h-[38px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-medium text-white inline-flex items-center gap-1.5"
                  >
                    <RotateCw size={13} />
                    Reload page
                  </button>
                </div>
              ) : (
                <iframe
                  key={`${activeTab.id}-${reloadTick}`}
                  src={activeTab.url}
                  title={activeTab.title}
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                  referrerPolicy="no-referrer"
                  onLoad={() => {
                    setTabs((prev) =>
                      prev.map((t) =>
                        t.id === activeTab.id ? { ...t, isLoading: false } : t,
                      ),
                    );
                  }}
                  className="flex-1 w-full bg-white border-0"
                />
              )}
            </div>
          )}
        </div>

        {/* Right utility panel: Bookmarks / History / Settings */}
        {panel !== 'none' && (
          <aside className="w-72 max-w-[85%] border-l border-violet-500/25 bg-[#0f0b1e] flex flex-col overflow-hidden shrink-0">
            <div className="px-3 py-2.5 flex items-center justify-between border-b border-violet-500/20">
              <span className="text-xs font-semibold capitalize text-white">{panel}</span>
              <button
                type="button"
                onClick={() => setPanel('none')}
                aria-label="Close panel"
                className="p-1 rounded text-slate-400 hover:text-white hover:bg-violet-500/15"
              >
                <X size={14} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto os-scroll p-3 space-y-2.5">
              {panel === 'bookmarks' && (
                <>
                  <input
                    type="search"
                    value={bookmarkFilter}
                    onChange={(e) => setBookmarkFilter(e.target.value)}
                    placeholder="Filter bookmarks..."
                    className="w-full min-h-[34px] px-2.5 rounded-lg bg-[#17122b] border border-violet-500/25 text-xs text-slate-100 placeholder:text-slate-500"
                  />
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const cleanUrl = newBmUrl.trim();
                      if (!isSafeHttpUrl(cleanUrl)) return;
                      onAddBookmark(newBmTitle.trim() || cleanUrl, cleanUrl);
                      setNewBmTitle('');
                      setNewBmUrl('');
                    }}
                    className="p-2.5 rounded-lg border border-violet-500/20 bg-[#140f26] space-y-1.5"
                  >
                    <div className="text-[10px] font-semibold text-slate-400">Add bookmark</div>
                    <input
                      type="text"
                      value={newBmTitle}
                      onChange={(e) => setNewBmTitle(e.target.value)}
                      placeholder="Title"
                      className="w-full px-2 py-1.5 rounded bg-[#0c0917] border border-violet-500/20 text-[11px] text-white"
                    />
                    <input
                      type="url"
                      value={newBmUrl}
                      onChange={(e) => setNewBmUrl(e.target.value)}
                      placeholder="https://example.com"
                      className="w-full px-2 py-1.5 rounded bg-[#0c0917] border border-violet-500/20 text-[11px] text-white"
                    />
                    <button
                      type="submit"
                      disabled={!isSafeHttpUrl(newBmUrl.trim())}
                      className="w-full py-1.5 rounded bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-[11px] font-medium text-white"
                    >
                      Save Bookmark
                    </button>
                  </form>

                  {filteredBookmarks.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-4">No matching bookmarks.</p>
                  ) : (
                    filteredBookmarks.map((bm) => (
                      <div
                        key={bm.id}
                        className="flex items-center gap-2 p-2 rounded-lg hover:bg-violet-500/10"
                      >
                        <button
                          type="button"
                          onClick={() => navigate(bm.url, bm.title)}
                          className="flex-1 min-w-0 text-left"
                        >
                          <div className="text-xs font-medium text-slate-100 truncate">{bm.title}</div>
                          <div className="text-[10px] text-slate-400 truncate">{bm.url}</div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveBookmark(bm.id)}
                          aria-label={`Remove ${bm.title}`}
                          className="p-1 text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))
                  )}
                </>
              )}

              {panel === 'history' && (
                <>
                  <input
                    type="search"
                    value={historyFilter}
                    onChange={(e) => setHistoryFilter(e.target.value)}
                    placeholder="Filter history..."
                    className="w-full min-h-[34px] px-2.5 rounded-lg bg-[#17122b] border border-violet-500/25 text-xs text-slate-100 placeholder:text-slate-500"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={onClearHistory}
                      className="text-[11px] text-rose-400 hover:underline"
                    >
                      Clear all history
                    </button>
                  </div>
                  {filteredHistory.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-6">
                      No browsing history yet.
                    </p>
                  ) : (
                    filteredHistory.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => navigate(h.url, h.title)}
                        className="w-full p-2 rounded-lg hover:bg-violet-500/10 text-left"
                      >
                        <div className="text-xs font-medium text-slate-100 truncate">{h.title}</div>
                        <div className="text-[10px] text-slate-400 truncate">{h.url}</div>
                      </button>
                    ))
                  )}
                </>
              )}

              {panel === 'settings' && (
                <div className="space-y-4 text-xs">
                  <div className="p-3 rounded-lg border border-violet-500/25 bg-[#140f26] space-y-1.5">
                    <div className="font-semibold text-white">Search Engine Status</div>
                    <p className="text-[11px] text-slate-300 leading-relaxed">
                      {!providerStatus
                        ? 'Checking server search configuration...'
                        : providerStatus.configured && providerStatus.validated === true
                          ? `Active & verified: ${providerStatus.displayName} (server-side).`
                          : providerStatus.configured && providerStatus.validated === false
                            ? providerStatus.validationError ||
                              `${providerStatus.displayName} credentials were rejected by the provider.`
                            : providerStatus.configured
                              ? `Configured: ${providerStatus.displayName} (not yet live-verified).`
                              : providerStatus.setupMessage ||
                                'No embedded web search API credentials configured on the server yet. External search links and LISA AI Answer (when signed in) are ready to use.'}
                    </p>
                    {providerStatus?.missingEnvVars && providerStatus.missingEnvVars.length > 0 && (
                      <p className="text-[10px] text-amber-300 leading-relaxed">
                        Missing: {providerStatus.missingEnvVars.join(', ')}
                      </p>
                    )}
                    <p className="text-[10px] text-slate-500 leading-relaxed">
                      API keys are managed strictly via server environment secrets (never entered in browser UI).
                    </p>
                  </div>

                  <div className="pt-2 border-t border-violet-500/20 space-y-2">
                    <div className="font-semibold text-white inline-flex items-center gap-1.5">
                      <FileText size={12} className="text-emerald-400" />
                      Direct file download
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Paste a public http/https link (PDF, image, doc, zip, audio, video) to save into persistent OS Files → Downloads.
                    </p>
                    <input
                      type="url"
                      value={downloadUrlInput}
                      onChange={(e) => setDownloadUrlInput(e.target.value)}
                      placeholder="https://example.com/guide.pdf"
                      className="w-full min-h-[36px] px-2.5 rounded-lg bg-[#17122b] border border-violet-500/25 text-xs text-white"
                    />
                    <button
                      type="button"
                      disabled={!isSafeHttpUrl(downloadUrlInput.trim())}
                      onClick={() => {
                        onStartDownload(downloadUrlInput.trim());
                        setDownloadUrlInput('');
                        onOpenDownloads();
                      }}
                      className="w-full min-h-[36px] rounded-lg bg-gradient-to-r from-violet-600 to-sky-600 hover:from-violet-500 hover:to-sky-500 disabled:opacity-40 text-white font-medium"
                    >
                      Download to Files
                    </button>
                  </div>

                  <p className="text-[10px] text-slate-500 leading-relaxed pt-2 border-t border-violet-500/20">
                    SHADOW Browser runs safely inside your browser. Sites that send X-Frame-Options or CSP headers open externally.
                  </p>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
