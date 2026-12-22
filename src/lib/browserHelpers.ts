/**
 * Shared browser, search, download, and citation helpers.
 * Pure TypeScript with zero Node.js imports so it runs safely in both
 * Vite client bundles and Express server routes.
 */

export type SearchCategory =
  | 'all'
  | 'images'
  | 'videos'
  | 'news'
  | 'maps'
  | 'shopping'
  | 'books'
  | 'documents';

export interface SearchCategoryDef {
  id: SearchCategory;
  label: string;
  shortLabel: string;
  description: string;
}

export const SEARCH_CATEGORIES: readonly SearchCategoryDef[] = [
  { id: 'all', label: 'All', shortLabel: 'All', description: 'Websites, articles & general topics' },
  { id: 'images', label: 'Images', shortLabel: 'Images', description: 'Photos, diagrams & visual assets' },
  { id: 'videos', label: 'Videos', shortLabel: 'Videos', description: 'Tutorials, talks & video pages' },
  { id: 'news', label: 'News', shortLabel: 'News', description: 'Recent reporting & updates' },
  { id: 'maps', label: 'Maps', shortLabel: 'Maps', description: 'Places, addresses & directions' },
  { id: 'shopping', label: 'Shopping', shortLabel: 'Shop', description: 'Products & price comparison' },
  { id: 'books', label: 'Books', shortLabel: 'Books', description: 'Books, papers & reading lists' },
  { id: 'documents', label: 'PDFs & Docs', shortLabel: 'PDFs', description: 'Downloadable PDFs & documents' },
] as const;

export interface SearchResultItem {
  id: string;
  title: string;
  url: string;
  displayUrl: string;
  siteName: string;
  faviconUrl: string;
  snippet: string;
  category: SearchCategory;
  thumbnailUrl?: string;
  publishedDate?: string;
  mimeType?: string;
  isDownloadable?: boolean;
  sourceProvider: 'google' | 'brave' | 'serper';
}

export interface SearchFallbackLink {
  id: string;
  label: string;
  url: string;
  description: string;
}

export interface SearchProviderStatus {
  configured: boolean;
  provider: 'google' | 'brave' | 'serper' | 'none';
  displayName: string;
  supportedCategories: SearchCategory[];
  validated?: boolean | null;
  validationError?: string;
  missingEnvVars?: string[];
  envPresence?: {
    GOOGLE_SEARCH_API_KEY: boolean;
    GOOGLE_SEARCH_CX: boolean;
    BRAVE_SEARCH_API_KEY: boolean;
    SERPER_API_KEY: boolean;
    GEMINI_API_KEY: boolean;
  };
  setupMessage?: string;
}

export interface SearchResponsePayload {
  configured: boolean;
  provider: 'google' | 'brave' | 'serper' | 'none';
  providerDisplayName: string;
  category: SearchCategory;
  categorySupported: boolean;
  query: string;
  page: number;
  limit: number;
  hasMore: boolean;
  totalResults?: number;
  results: SearchResultItem[];
  fallbackUrls: SearchFallbackLink[];
  notice?: string;
  error?: string;
}

export interface SmartSearchCitation {
  title: string;
  url: string;
  siteName: string;
  faviconUrl: string;
}

export interface SmartSearchAiAnswer {
  query: string;
  detectedLanguage: 'en' | 'hinglish';
  directAnswer: string;
  verifiedFacts: string[];
  explanation: string;
  suggestedQueries: string[];
  citations: SmartSearchCitation[];
  grounded: boolean;
  modelUsed: string;
  sourceMode: 'google_search_grounding' | 'retrieved_results' | 'ungrounded_error';
}

export type BrowserInputResolution =
  | { kind: 'home'; url: 'shadow://home'; query: ''; title: 'New Tab' }
  | { kind: 'blocked'; url: string; query: ''; title: 'Blocked URL'; reason: string }
  | { kind: 'url'; url: string; query: ''; title: string }
  | { kind: 'search'; url: string; query: string; title: string };

const BLOCKED_SCHEMES_RE = /^\s*(javascript|data|vbscript|file|blob|chrome|about):/i;

const KNOWN_FRAME_BLOCKING_HOSTS = [
  'google.com',
  'google.co.in',
  'google.co.uk',
  'google.de',
  'google.fr',
  'google.ca',
  'google.com.au',
  'github.com',
  'youtube.com',
  'youtu.be',
  'bing.com',
  'duckduckgo.com',
  'reddit.com',
  'x.com',
  'twitter.com',
  'facebook.com',
  'instagram.com',
  'linkedin.com',
  'amazon.com',
  'amazon.in',
  'flipkart.com',
  'notion.so',
  'figma.com',
  'chatgpt.com',
  'openai.com',
  'apple.com',
  'microsoft.com',
  'netflix.com',
  'spotify.com',
  'discord.com',
  'slack.com',
  'web.whatsapp.com',
  'gmail.com',
  'mail.google.com',
  'drive.google.com',
  'docs.google.com',
  'accounts.google.com',
];

const DOWNLOADABLE_EXTENSIONS_RE =
  /\.(pdf|doc|docx|xls|xlsx|ppt|pptx|csv|txt|md|json|xml|zip|tar|gz|7z|png|jpe?g|webp|gif|svg|bmp|ico|mp3|wav|ogg|m4a|flac|mp4|webm|mov|avi|mkv|epub)$/i;

const DANGEROUS_EXTENSIONS_RE =
  /\.(exe|msi|bat|cmd|sh|ps1|vbs|dll|scr|hta|jar|com|pif)$/i;

const HINGLISH_KEYWORDS = new Set([
  'kya',
  'kaise',
  'kaun',
  'kyu',
  'kyun',
  'hai',
  'hain',
  'nahi',
  'batao',
  'samjhao',
  'karna',
  'karo',
  'chahiye',
  'accha',
  'achha',
  'mera',
  'meri',
  'mere',
  'aapka',
  'apna',
  'wala',
  'wali',
  'liye',
  'mein',
  'mujhe',
  'kaise',
  'kahan',
  'kitna',
  'kitne',
  'sakta',
  'sakti',
  'hota',
  'hoti',
  'bhi',
  'aur',
  'lekin',
  'kyunki',
  'se',
  'ko',
  'ka',
  'ki',
  'ke',
  'pe',
  'par',
  'kuch',
  'sabse',
  'tareeka',
  'tarika',
  'jankari',
  'matlab',
  'shuru',
]);

export function normalizeSearchQuery(raw: string): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

export function isSafeHttpUrl(value: string): boolean {
  if (!value || typeof value !== 'string') return false;
  if (BLOCKED_SCHEMES_RE.test(value)) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isInternalSearchUrl(url: string): boolean {
  return url.startsWith('shadow://search');
}

export function buildInternalSearchUrl(
  query: string,
  category: SearchCategory = 'all',
  mode: 'web' | 'ai' = 'web',
): string {
  const clean = normalizeSearchQuery(query);
  const params = new URLSearchParams();
  params.set('q', clean);
  if (category !== 'all') params.set('cat', category);
  if (mode === 'ai') params.set('mode', 'ai');
  return `shadow://search?${params.toString()}`;
}

export function parseInternalSearchUrl(url: string): {
  query: string;
  category: SearchCategory;
  mode: 'web' | 'ai';
} | null {
  if (!isInternalSearchUrl(url)) return null;
  const qIdx = url.indexOf('?');
  const params = new URLSearchParams(qIdx >= 0 ? url.slice(qIdx + 1) : '');
  const query = normalizeSearchQuery(params.get('q') ?? '');
  const rawCat = params.get('cat') ?? 'all';
  const validCats = new Set<string>(SEARCH_CATEGORIES.map((c) => c.id));
  const category = (validCats.has(rawCat) ? rawCat : 'all') as SearchCategory;
  const mode = params.get('mode') === 'ai' ? 'ai' : 'web';
  return { query, category, mode };
}

export function detectBrowserInput(
  raw: string,
  defaultCategory: SearchCategory = 'all',
): BrowserInputResolution {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed === 'shadow://home') {
    return { kind: 'home', url: 'shadow://home', query: '', title: 'New Tab' };
  }
  if (isInternalSearchUrl(trimmed)) {
    const parsed = parseInternalSearchUrl(trimmed);
    const q = parsed?.query ?? '';
    return {
      kind: 'search',
      url: buildInternalSearchUrl(q, parsed?.category ?? defaultCategory, parsed?.mode ?? 'web'),
      query: q,
      title: q ? `${q} — Search` : 'Search',
    };
  }
  if (BLOCKED_SCHEMES_RE.test(trimmed)) {
    return {
      kind: 'blocked',
      url: '',
      query: '',
      title: 'Blocked URL',
      reason: 'For security reasons, only http:// and https:// web URLs are allowed.',
    };
  }
  if (/^https?:\/\//i.test(trimmed)) {
    if (isSafeHttpUrl(trimmed)) {
      const u = new URL(trimmed);
      return {
        kind: 'url',
        url: u.toString(),
        query: '',
        title: u.hostname.replace(/^www\./, ''),
      };
    }
    return {
      kind: 'blocked',
      url: '',
      query: '',
      title: 'Blocked URL',
      reason: 'That URL is malformed or uses an unsupported format.',
    };
  }
  // Domain-like input without spaces (e.g. "wikipedia.org", "developer.mozilla.org/en-US/")
  if (
    !trimmed.includes(' ') &&
    /^[a-z0-9-]+(\.[a-z0-9-]+)+([/:?#].*)?$/i.test(trimmed) &&
    !/\.$/.test(trimmed.split('/')[0] ?? '')
  ) {
    const candidate = `https://${trimmed}`;
    if (isSafeHttpUrl(candidate)) {
      const u = new URL(candidate);
      return {
        kind: 'url',
        url: u.toString(),
        query: '',
        title: u.hostname.replace(/^www\./, ''),
      };
    }
  }

  const cleanQuery = normalizeSearchQuery(trimmed);
  return {
    kind: 'search',
    url: buildInternalSearchUrl(cleanQuery, defaultCategory, 'web'),
    query: cleanQuery,
    title: `${cleanQuery} — Search`,
  };
}

export function isLikelyBlockedEmbed(url: string): boolean {
  if (!isSafeHttpUrl(url)) return false;
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return KNOWN_FRAME_BLOCKING_HOSTS.some(
      (blocked) => host === blocked || host.endsWith(`.${blocked}`),
    );
  } catch {
    return false;
  }
}

/**
 * Parses actual HTTP X-Frame-Options and Content-Security-Policy frame-ancestors
 * response headers to honestly detect whether a site blocks iframe embedding.
 */
export function parseEmbedPolicy(headers: {
  xFrameOptions?: string | string[];
  csp?: string | string[];
}): { embeddable: boolean; reason?: string } {
  const xfoRaw = Array.isArray(headers.xFrameOptions)
    ? headers.xFrameOptions.join(', ')
    : String(headers.xFrameOptions ?? '');
  const xfo = xfoRaw.trim().toLowerCase();
  if (xfo.includes('deny')) {
    return { embeddable: false, reason: 'Blocked by X-Frame-Options: DENY header.' };
  }
  if (xfo.includes('sameorigin')) {
    return { embeddable: false, reason: 'Blocked by X-Frame-Options: SAMEORIGIN header.' };
  }
  if (xfo.includes('allow-from')) {
    return { embeddable: false, reason: 'Blocked by X-Frame-Options: ALLOW-FROM restriction.' };
  }

  const cspList = Array.isArray(headers.csp)
    ? headers.csp
    : headers.csp
      ? [headers.csp]
      : [];
  for (const policy of cspList) {
    const directives = String(policy)
      .split(';')
      .map((d) => d.trim());
    for (const directive of directives) {
      if (/^frame-ancestors\s+/i.test(directive)) {
        const value = directive.replace(/^frame-ancestors\s+/i, '').trim().toLowerCase();
        const tokens = value.split(/\s+/).filter(Boolean);
        // Wildcard * or https: allows third-party framing; anything else restricts it
        if (!tokens.includes('*') && !tokens.includes('https:') && !tokens.includes('http:')) {
          return {
            embeddable: false,
            reason: `Blocked by Content-Security-Policy: frame-ancestors ${value}.`,
          };
        }
      }
    }
  }
  return { embeddable: true };
}

export function isDownloadableUrl(url: string): boolean {
  if (!isSafeHttpUrl(url)) return false;
  try {
    const pathname = new URL(url).pathname;
    if (DANGEROUS_EXTENSIONS_RE.test(pathname)) return false;
    return DOWNLOADABLE_EXTENSIONS_RE.test(pathname);
  } catch {
    return false;
  }
}

export function isDangerousFileExtension(filename: string): boolean {
  return DANGEROUS_EXTENSIONS_RE.test(filename.trim());
}

export function sanitizeDownloadFilename(raw: string, fallback = 'download'): string {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n\u0000-\u001f\u007f]/g, '')
    .replace(/(?:\.\.[/\\]+)+/g, '')
    .replace(/[/\\]+/g, '_')
    .replace(/[<>:"|?*]/g, '_')
    .replace(/^[._]+/, '')
    .trim();
  const base = cleaned || fallback;
  if (base.length <= 140) return base;
  const dot = base.lastIndexOf('.');
  if (dot > 0 && base.length - dot <= 12) {
    const ext = base.slice(dot);
    return `${base.slice(0, 140 - ext.length)}${ext}`;
  }
  return base.slice(0, 140);
}

export function getSiteName(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

export function formatDisplayUrl(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./i, '');
    const pathParts = u.pathname
      .split('/')
      .filter(Boolean)
      .slice(0, 3);
    if (!pathParts.length) return host;
    const formatted = `${host} › ${pathParts.join(' › ')}`;
    return formatted.length > 72 ? `${formatted.slice(0, 69)}...` : formatted;
  } catch {
    return url.slice(0, 72);
  }
}

export function extractFaviconUrl(url: string): string {
  const host = getSiteName(url);
  if (!host) return '';
  return `https://www.google.com/s2/favicons?sz=32&domain=${encodeURIComponent(host)}`;
}

export function isHinglishLikely(text: string): boolean {
  const tokens = String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) return false;
  let hits = 0;
  for (const t of tokens) {
    if (HINGLISH_KEYWORDS.has(t)) hits += 1;
  }
  return hits >= 2 || (tokens.length <= 5 && hits >= 1 && /\b(kya|kaise|kaun|kyu|kyun|batao|samjhao|chahiye|nahi|hai|hain|matlab)\b/.test(tokens.join(' ')));
}

export function buildExternalSearchUrls(
  rawQuery: string,
  category: SearchCategory = 'all',
): SearchFallbackLink[] {
  const query = normalizeSearchQuery(rawQuery);
  const enc = encodeURIComponent(query);
  const links: SearchFallbackLink[] = [];

  if (category === 'images') {
    links.push(
      { id: 'google-images', label: 'Google Images', url: `https://www.google.com/search?tbm=isch&q=${enc}`, description: 'Search images directly on Google' },
      { id: 'ddg-images', label: 'DuckDuckGo Images', url: `https://duckduckgo.com/?q=${enc}&iax=images&ia=images`, description: 'Search images on DuckDuckGo' },
      { id: 'bing-images', label: 'Bing Images', url: `https://www.bing.com/images/search?q=${enc}`, description: 'Search images on Bing' },
    );
    return links;
  }
  if (category === 'videos') {
    links.push(
      { id: 'youtube', label: 'YouTube', url: `https://www.youtube.com/results?search_query=${enc}`, description: 'Search videos on YouTube' },
      { id: 'google-videos', label: 'Google Videos', url: `https://www.google.com/search?tbm=vid&q=${enc}`, description: 'Search videos across the web on Google' },
      { id: 'ddg-videos', label: 'DuckDuckGo Videos', url: `https://duckduckgo.com/?q=${enc}&iax=videos&ia=videos`, description: 'Search videos on DuckDuckGo' },
    );
    return links;
  }
  if (category === 'news') {
    links.push(
      { id: 'google-news', label: 'Google News', url: `https://news.google.com/search?q=${enc}`, description: 'Latest coverage on Google News' },
      { id: 'google-news-web', label: 'Google News Tab', url: `https://www.google.com/search?tbm=nws&q=${enc}`, description: 'News results on Google Search' },
      { id: 'bing-news', label: 'Bing News', url: `https://www.bing.com/news/search?q=${enc}`, description: 'News results on Bing' },
    );
    return links;
  }
  if (category === 'maps') {
    links.push(
      { id: 'google-maps', label: 'Google Maps', url: `https://www.google.com/maps/search/?api=1&query=${enc}`, description: 'Search places & directions on Google Maps' },
      { id: 'osm', label: 'OpenStreetMap', url: `https://www.openstreetmap.org/search?query=${enc}`, description: 'Open-source map search' },
    );
    return links;
  }
  if (category === 'shopping') {
    links.push(
      { id: 'google-shopping', label: 'Google Shopping', url: `https://www.google.com/search?tbm=shop&q=${enc}`, description: 'Compare products on Google Shopping' },
      { id: 'bing-shopping', label: 'Bing Shopping', url: `https://www.bing.com/shop?q=${enc}`, description: 'Browse products on Bing Shopping' },
    );
    return links;
  }
  if (category === 'books') {
    links.push(
      { id: 'google-books', label: 'Google Books', url: `https://www.google.com/search?tbm=bks&q=${enc}`, description: 'Search books on Google Books' },
      { id: 'openlibrary', label: 'Open Library', url: `https://openlibrary.org/search?q=${enc}`, description: 'Search open books catalog' },
      { id: 'google-scholar', label: 'Google Scholar', url: `https://scholar.google.com/scholar?q=${enc}`, description: 'Academic papers & citations' },
    );
    return links;
  }
  if (category === 'documents') {
    const pdfEnc = encodeURIComponent(`${query} filetype:pdf`);
    links.push(
      { id: 'google-pdf', label: 'Google PDFs', url: `https://www.google.com/search?q=${pdfEnc}`, description: 'Find PDF documents on Google' },
      { id: 'google-scholar-pdf', label: 'Google Scholar', url: `https://scholar.google.com/scholar?q=${enc}`, description: 'Academic PDFs & research papers' },
      { id: 'ddg-pdf', label: 'DuckDuckGo PDFs', url: `https://duckduckgo.com/?q=${pdfEnc}`, description: 'Find PDF documents on DuckDuckGo' },
    );
    return links;
  }

  links.push(
    { id: 'google', label: 'Google Search', url: `https://www.google.com/search?q=${enc}`, description: 'Open live results on Google' },
    { id: 'duckduckgo', label: 'DuckDuckGo', url: `https://duckduckgo.com/?q=${enc}`, description: 'Privacy-focused web search' },
    { id: 'bing', label: 'Bing', url: `https://www.bing.com/search?q=${enc}`, description: 'Search the web on Bing' },
  );
  return links;
}

export function filterVerifiedCitations(
  rawCitations: Array<{ url?: string; title?: string }>,
  allowedUrls?: Set<string>,
): SmartSearchCitation[] {
  const seen = new Set<string>();
  const out: SmartSearchCitation[] = [];
  for (const item of rawCitations) {
    const rawUrl = String(item?.url ?? '').trim();
    if (!isSafeHttpUrl(rawUrl)) continue;
    let normalized: string;
    try {
      const u = new URL(rawUrl);
      u.hash = '';
      normalized = u.toString();
    } catch {
      continue;
    }
    if (allowedUrls && allowedUrls.size > 0 && !allowedUrls.has(normalized) && !allowedUrls.has(rawUrl)) {
      continue;
    }
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    const siteName = getSiteName(normalized);
    out.push({
      url: normalized,
      title: String(item?.title ?? '').trim().slice(0, 160) || siteName || normalized,
      siteName,
      faviconUrl: extractFaviconUrl(normalized),
    });
  }
  return out.slice(0, 12);
}

export function detectDuplicateDownload(
  existing: Array<{ url: string; status: string; filename: string }>,
  candidateUrl: string,
): { duplicate: boolean; existingFilename?: string; inProgress?: boolean } {
  const target = candidateUrl.trim();
  const inProgress = existing.find((d) => d.url === target && (d.status === 'in_progress' || d.status === 'paused'));
  if (inProgress) {
    return { duplicate: true, existingFilename: inProgress.filename, inProgress: true };
  }
  const completed = existing.find((d) => d.url === target && d.status === 'completed');
  if (completed) {
    return { duplicate: true, existingFilename: completed.filename, inProgress: false };
  }
  return { duplicate: false };
}

export function getTabLabelFromUrl(url: string): string {
  if (!url || url === 'shadow://home') return 'New Tab';
  if (isInternalSearchUrl(url)) {
    const parsed = parseInternalSearchUrl(url);
    return parsed?.query ? `${parsed.query} — Search` : 'Search';
  }
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return 'Browser';
  }
}
