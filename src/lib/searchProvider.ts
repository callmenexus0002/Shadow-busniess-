import {
  buildExternalSearchUrls,
  extractFaviconUrl,
  filterVerifiedCitations,
  formatDisplayUrl,
  getSiteName,
  isDownloadableUrl,
  isHinglishLikely,
  isSafeHttpUrl,
  normalizeSearchQuery,
  type SearchCategory,
  type SearchProviderStatus,
  type SearchResponsePayload,
  type SearchResultItem,
  type SmartSearchAiAnswer,
  type SmartSearchCitation,
} from './browserHelpers.ts';
import { formatGeminiError, getGeminiClient } from './gemini.ts';

const SEARCH_TIMEOUT_MS = 10_000;

interface SearchQueryOptions {
  query: string;
  category: SearchCategory;
  page: number;
  limit: number;
  safeSearch?: boolean;
}

interface SearchProviderAdapter {
  readonly id: 'google' | 'brave' | 'serper' | 'none';
  readonly displayName: string;
  readonly configured: boolean;
  readonly supportedCategories: SearchCategory[];
  readonly setupMessage?: string;
  search(opts: SearchQueryOptions): Promise<SearchResponsePayload>;
  suggest?(query: string): Promise<string[]>;
}

const VALIDATION_CACHE_TTL_MS = 60_000;
interface ProviderValidationEntry {
  validated: boolean;
  error?: string;
  checkedAt: number;
}
const validationCache = new Map<string, ProviderValidationEntry>();

function recordValidation(provider: string, validated: boolean, error?: string): void {
  validationCache.set(provider, { validated, error, checkedAt: Date.now() });
}

function getFreshValidation(provider: string): ProviderValidationEntry | null {
  const entry = validationCache.get(provider);
  if (!entry) return null;
  if (Date.now() - entry.checkedAt >= VALIDATION_CACHE_TTL_MS) {
    validationCache.delete(provider);
    return null;
  }
  return entry;
}

export function resetSearchValidationCache(): void {
  validationCache.clear();
}

async function fetchJsonWithTimeout(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = SEARCH_TIMEOUT_MS,
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers,
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

function makeUnconfiguredResponse(
  opts: SearchQueryOptions,
  setupMessage: string,
  provider: 'google' | 'brave' | 'none' = 'none',
  providerDisplayName = 'Web Search Provider',
  categorySupported = true,
): SearchResponsePayload {
  return {
    configured: false,
    provider,
    providerDisplayName,
    category: opts.category,
    categorySupported,
    query: opts.query,
    page: opts.page,
    limit: opts.limit,
    hasMore: false,
    results: [],
    fallbackUrls: buildExternalSearchUrls(opts.query, opts.category),
    notice: setupMessage,
  };
}

class GoogleCustomSearchProvider implements SearchProviderAdapter {
  readonly id = 'google' as const;
  readonly displayName = 'Google Custom Search JSON API';
  readonly configured = true;
  readonly supportedCategories: SearchCategory[] = [
    'all',
    'images',
    'videos',
    'news',
    'books',
    'documents',
  ];

  private readonly apiKey: string;
  private readonly cx: string;

  constructor(apiKey: string, cx: string) {
    this.apiKey = apiKey;
    this.cx = cx;
  }

  async search(opts: SearchQueryOptions): Promise<SearchResponsePayload> {
    const query = normalizeSearchQuery(opts.query);
    const limit = Math.min(10, Math.max(1, opts.limit));
    const page = Math.min(10, Math.max(1, opts.page));
    const start = (page - 1) * limit + 1;

    if (!this.supportedCategories.includes(opts.category)) {
      return {
        configured: true,
        provider: this.id,
        providerDisplayName: this.displayName,
        category: opts.category,
        categorySupported: false,
        query,
        page,
        limit,
        hasMore: false,
        results: [],
        fallbackUrls: buildExternalSearchUrls(query, opts.category),
        notice: `Google Custom Search JSON API does not expose a native ${opts.category} endpoint. Use the verified external search links below.`,
      };
    }

    if (start > 91) {
      return {
        configured: true,
        provider: this.id,
        providerDisplayName: this.displayName,
        category: opts.category,
        categorySupported: true,
        query,
        page,
        limit,
        hasMore: false,
        results: [],
        fallbackUrls: buildExternalSearchUrls(query, opts.category),
        notice: 'Google Custom Search JSON API returns up to 100 results per query.',
      };
    }

    let effectiveQuery = query;
    const params = new URLSearchParams({
      key: this.apiKey,
      cx: this.cx,
      num: String(limit),
      start: String(start),
      safe: opts.safeSearch === false ? 'off' : 'active',
    });

    if (opts.category === 'images') {
      params.set('searchType', 'image');
    } else if (opts.category === 'videos') {
      effectiveQuery = `${query} (site:youtube.com OR site:vimeo.com OR site:dailymotion.com)`;
    } else if (opts.category === 'news') {
      params.set('sort', 'date');
      params.set('dateRestrict', 'm1');
    } else if (opts.category === 'books') {
      effectiveQuery = `${query} (site:books.google.com OR site:openlibrary.org OR site:archive.org/details)`;
    } else if (opts.category === 'documents') {
      params.set('fileType', 'pdf');
    }

    params.set('q', effectiveQuery);

    try {
      const { ok, status, data } = await fetchJsonWithTimeout(
        `https://www.googleapis.com/customsearch/v1?${params.toString()}`,
      );
      const body = (data ?? {}) as {
        error?: { message?: string };
        searchInformation?: { totalResults?: string };
        queries?: { nextPage?: unknown[] };
        items?: Array<{
          title?: string;
          link?: string;
          snippet?: string;
          displayLink?: string;
          mime?: string;
          fileFormat?: string;
          image?: { thumbnailLink?: string; contextLink?: string };
          pagemap?: {
            cse_thumbnail?: Array<{ src?: string }>;
            metatags?: Array<{ 'article:published_time'?: string; 'og:site_name'?: string }>;
          };
        }>;
      };

      if (!ok) {
        const rawMsg = body.error?.message || '';
        const isInvalidKey =
          status === 400 && /api key not valid|invalid.*key|key_invalid/i.test(rawMsg);
        const msg = isInvalidKey
          ? 'The configured GOOGLE_SEARCH_API_KEY was rejected by Google (invalid API key). Update GOOGLE_SEARCH_API_KEY and GOOGLE_SEARCH_CX in server Secrets with a valid Google Cloud API key (Custom Search API enabled) and Programmable Search Engine ID, or use the external search links below.'
          : status === 429
            ? 'Google Custom Search quota limit reached. Try again later or open the external search links below.'
            : status === 403
              ? 'Google Custom Search API rejected the server credentials or exceeded daily quota.'
              : rawMsg || `Google Custom Search returned HTTP ${status}.`;
        recordValidation(this.id, false, msg);
        return {
          configured: true,
          provider: this.id,
          providerDisplayName: this.displayName,
          category: opts.category,
          categorySupported: true,
          query,
          page,
          limit,
          hasMore: false,
          results: [],
          fallbackUrls: buildExternalSearchUrls(query, opts.category),
          error: msg,
        };
      }
      recordValidation(this.id, true);

      const items = Array.isArray(body.items) ? body.items : [];
      const results: SearchResultItem[] = [];
      for (let i = 0; i < items.length; i++) {
        const raw = items[i];
        const url = String(raw.link ?? '').trim();
        if (!isSafeHttpUrl(url)) continue;
        const meta = raw.pagemap?.metatags?.[0];
        const thumb =
          opts.category === 'images'
            ? raw.image?.thumbnailLink || url
            : raw.pagemap?.cse_thumbnail?.[0]?.src;
        const safeThumb = thumb && isSafeHttpUrl(thumb) ? thumb : undefined;
        const mimeType = raw.mime || (opts.category === 'documents' ? 'application/pdf' : undefined);
        results.push({
          id: `gcs-${page}-${i}-${getSiteName(url)}`,
          title: String(raw.title ?? url).trim().slice(0, 220),
          url,
          displayUrl: formatDisplayUrl(url),
          siteName: meta?.['og:site_name'] || raw.displayLink || getSiteName(url),
          faviconUrl: extractFaviconUrl(url),
          snippet: String(raw.snippet ?? '').replace(/\s+/g, ' ').trim().slice(0, 420),
          category: opts.category,
          thumbnailUrl: safeThumb,
          publishedDate: meta?.['article:published_time'],
          mimeType,
          isDownloadable:
            opts.category === 'documents' || opts.category === 'images' || isDownloadableUrl(url),
          sourceProvider: 'google',
        });
      }

      const totalParsed = Number(body.searchInformation?.totalResults ?? 0);
      const hasMore = Boolean(body.queries?.nextPage?.length) && start + limit <= 91;

      return {
        configured: true,
        provider: this.id,
        providerDisplayName: this.displayName,
        category: opts.category,
        categorySupported: true,
        query,
        page,
        limit,
        hasMore,
        totalResults: Number.isFinite(totalParsed) && totalParsed > 0 ? totalParsed : undefined,
        results,
        fallbackUrls: buildExternalSearchUrls(query, opts.category),
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      return {
        configured: true,
        provider: this.id,
        providerDisplayName: this.displayName,
        category: opts.category,
        categorySupported: true,
        query,
        page,
        limit,
        hasMore: false,
        results: [],
        fallbackUrls: buildExternalSearchUrls(query, opts.category),
        error: isAbort
          ? 'Search request timed out after 10 seconds. Please retry or open external results below.'
          : 'Unable to reach Google Custom Search right now. Please retry or use external results below.',
      };
    }
  }
}

class BraveSearchProvider implements SearchProviderAdapter {
  readonly id = 'brave' as const;
  readonly displayName = 'Brave Search API';
  readonly configured = true;
  readonly supportedCategories: SearchCategory[] = [
    'all',
    'images',
    'videos',
    'news',
    'books',
    'documents',
  ];

  private readonly apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async search(opts: SearchQueryOptions): Promise<SearchResponsePayload> {
    const query = normalizeSearchQuery(opts.query);
    const limit = Math.min(20, Math.max(1, opts.limit));
    const page = Math.min(10, Math.max(1, opts.page));
    const offset = page - 1;

    if (!this.supportedCategories.includes(opts.category)) {
      return {
        configured: true,
        provider: this.id,
        providerDisplayName: this.displayName,
        category: opts.category,
        categorySupported: false,
        query,
        page,
        limit,
        hasMore: false,
        results: [],
        fallbackUrls: buildExternalSearchUrls(query, opts.category),
        notice: `Brave Search API does not expose a native ${opts.category} endpoint. Use the verified external search links below.`,
      };
    }

    let endpoint = 'https://api.search.brave.com/res/v1/web/search';
    let effectiveQuery = query;
    const params = new URLSearchParams({
      count: String(limit),
      safesearch: opts.safeSearch === false ? 'off' : 'moderate',
    });

    if (opts.category === 'images') {
      endpoint = 'https://api.search.brave.com/res/v1/images/search';
    } else if (opts.category === 'videos') {
      endpoint = 'https://api.search.brave.com/res/v1/videos/search';
      params.set('offset', String(offset));
    } else if (opts.category === 'news') {
      endpoint = 'https://api.search.brave.com/res/v1/news/search';
      params.set('offset', String(offset));
    } else {
      params.set('offset', String(offset));
      if (opts.category === 'documents') {
        effectiveQuery = `${query} filetype:pdf`;
      } else if (opts.category === 'books') {
        effectiveQuery = `${query} (site:books.google.com OR site:openlibrary.org OR site:archive.org/details)`;
      }
    }

    params.set('q', effectiveQuery);

    try {
      const { ok, status, data } = await fetchJsonWithTimeout(`${endpoint}?${params.toString()}`, {
        Accept: 'application/json',
        'X-Subscription-Token': this.apiKey,
      });

      if (!ok) {
        const errBody = (data ?? {}) as {
          error?: { code?: string; detail?: string };
          message?: string;
        };
        const detail = String(
          errBody.error?.detail || errBody.error?.code || errBody.message || '',
        )
          .replace(/[\r\n]/g, ' ')
          .trim()
          .slice(0, 180);
        const msg =
          status === 429
            ? 'Brave Search rate or quota limit reached. Please retry shortly.'
            : status === 401 || status === 403 || status === 422
              ? `Brave Search API rejected the request (HTTP ${status}${detail ? `: ${detail}` : ''}).`
              : `Brave Search API returned HTTP ${status}${detail ? `: ${detail}` : ''}.`;
        recordValidation(this.id, false, msg);
        return {
          configured: true,
          provider: this.id,
          providerDisplayName: this.displayName,
          category: opts.category,
          categorySupported: true,
          query,
          page,
          limit,
          hasMore: false,
          results: [],
          fallbackUrls: buildExternalSearchUrls(query, opts.category),
          error: msg,
        };
      }
      recordValidation(this.id, true);

      const body = (data ?? {}) as {
        web?: { results?: Array<Record<string, unknown>> };
        results?: Array<Record<string, unknown>>;
        query?: { more_results_available?: boolean };
      };
      const rawItems =
        opts.category === 'images' || opts.category === 'videos' || opts.category === 'news'
          ? Array.isArray(body.results)
            ? body.results
            : []
          : Array.isArray(body.web?.results)
            ? body.web.results
            : [];

      const results: SearchResultItem[] = [];
      for (let i = 0; i < rawItems.length; i++) {
        const raw = rawItems[i];
        const url = String(
          opts.category === 'images'
            ? (raw['properties'] as { url?: string } | undefined)?.url || raw['url'] || ''
            : raw['url'] || '',
        ).trim();
        if (!isSafeHttpUrl(url)) continue;
        const thumbObj = raw['thumbnail'] as { src?: string } | undefined;
        const safeThumb =
          thumbObj?.src && isSafeHttpUrl(thumbObj.src) ? thumbObj.src : undefined;
        const meta = raw['meta_url'] as { hostname?: string } | undefined;
        results.push({
          id: `brave-${page}-${i}-${getSiteName(url)}`,
          title: String(raw['title'] ?? url).trim().slice(0, 220),
          url,
          displayUrl: formatDisplayUrl(url),
          siteName: meta?.hostname?.replace(/^www\./, '') || getSiteName(url),
          faviconUrl: extractFaviconUrl(url),
          snippet: String(raw['description'] ?? '').replace(/<[^>]*>/g, '').trim().slice(0, 420),
          category: opts.category,
          thumbnailUrl: safeThumb,
          publishedDate: typeof raw['age'] === 'string' ? raw['age'] : undefined,
          mimeType: opts.category === 'documents' ? 'application/pdf' : undefined,
          isDownloadable:
            opts.category === 'documents' || opts.category === 'images' || isDownloadableUrl(url),
          sourceProvider: 'brave',
        });
      }

      return {
        configured: true,
        provider: this.id,
        providerDisplayName: this.displayName,
        category: opts.category,
        categorySupported: true,
        query,
        page,
        limit,
        hasMore: Boolean(body.query?.more_results_available) || (results.length >= limit && opts.category !== 'images'),
        results,
        fallbackUrls: buildExternalSearchUrls(query, opts.category),
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      return {
        configured: true,
        provider: this.id,
        providerDisplayName: this.displayName,
        category: opts.category,
        categorySupported: true,
        query,
        page,
        limit,
        hasMore: false,
        results: [],
        fallbackUrls: buildExternalSearchUrls(query, opts.category),
        error: isAbort
          ? 'Search request timed out after 10 seconds.'
          : 'Unable to reach Brave Search API right now.',
      };
    }
  }
}

class SerperSearchProvider implements SearchProviderAdapter {
  readonly id = 'serper' as const;
  readonly displayName = 'Serper Google Search API';
  readonly configured = true;
  readonly supportedCategories: SearchCategory[] = [
    'all',
    'images',
    'videos',
    'news',
    'shopping',
    'documents',
  ];

  private readonly apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async search(opts: SearchQueryOptions): Promise<SearchResponsePayload> {
    const query = normalizeSearchQuery(opts.query);
    const limit = Math.min(10, Math.max(1, opts.limit));
    const page = Math.min(10, Math.max(1, opts.page));

    if (!this.supportedCategories.includes(opts.category)) {
      return {
        configured: true,
        provider: this.id,
        providerDisplayName: this.displayName,
        category: opts.category,
        categorySupported: false,
        query,
        page,
        limit,
        hasMore: false,
        results: [],
        fallbackUrls: buildExternalSearchUrls(query, opts.category),
        notice: `Serper API does not expose a native ${opts.category} endpoint. Use the verified external search links below.`,
      };
    }

    let endpoint = 'https://google.serper.dev/search';
    let effectiveQuery = query;
    if (opts.category === 'images') endpoint = 'https://google.serper.dev/images';
    else if (opts.category === 'videos') endpoint = 'https://google.serper.dev/videos';
    else if (opts.category === 'news') endpoint = 'https://google.serper.dev/news';
    else if (opts.category === 'shopping') endpoint = 'https://google.serper.dev/shopping';
    else if (opts.category === 'documents') effectiveQuery = `${query} filetype:pdf`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'X-API-KEY': this.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ q: effectiveQuery, num: limit, page }),
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const msg =
          res.status === 401 || res.status === 403
            ? 'The configured SERPER_API_KEY was rejected. Verify SERPER_API_KEY in server Secrets.'
            : res.status === 429
              ? 'Serper quota or rate limit reached. Try again later.'
              : String(data['message'] || `Serper API returned HTTP ${res.status}.`);
        recordValidation(this.id, false, msg);
        return {
          configured: true,
          provider: this.id,
          providerDisplayName: this.displayName,
          category: opts.category,
          categorySupported: true,
          query,
          page,
          limit,
          hasMore: false,
          results: [],
          fallbackUrls: buildExternalSearchUrls(query, opts.category),
          error: msg,
        };
      }
      recordValidation(this.id, true);

      const listKey =
        opts.category === 'images'
          ? 'images'
          : opts.category === 'videos'
            ? 'videos'
            : opts.category === 'news'
              ? 'news'
              : opts.category === 'shopping'
                ? 'shopping'
                : 'organic';
      const rawItems = Array.isArray(data[listKey])
        ? (data[listKey] as Array<Record<string, unknown>>)
        : [];
      const results: SearchResultItem[] = [];
      for (let i = 0; i < rawItems.length; i++) {
        const raw = rawItems[i];
        const url = String(raw['link'] || raw['imageUrl'] || '').trim();
        if (!isSafeHttpUrl(url)) continue;
        const thumb = String(raw['imageUrl'] || raw['thumbnailUrl'] || '').trim();
        const safeThumb = thumb && isSafeHttpUrl(thumb) ? thumb : undefined;
        results.push({
          id: `serper-${page}-${i}-${getSiteName(url)}`,
          title: String(raw['title'] ?? url).trim().slice(0, 220),
          url,
          displayUrl: formatDisplayUrl(url),
          siteName: String(raw['source'] || getSiteName(url)),
          faviconUrl: extractFaviconUrl(url),
          snippet: String(raw['snippet'] || raw['price'] || '').trim().slice(0, 420),
          category: opts.category,
          thumbnailUrl: safeThumb,
          publishedDate: typeof raw['date'] === 'string' ? raw['date'] : undefined,
          mimeType: opts.category === 'documents' ? 'application/pdf' : undefined,
          isDownloadable:
            opts.category === 'documents' || opts.category === 'images' || isDownloadableUrl(url),
          sourceProvider: 'serper',
        });
      }

      return {
        configured: true,
        provider: this.id,
        providerDisplayName: this.displayName,
        category: opts.category,
        categorySupported: true,
        query,
        page,
        limit,
        hasMore: results.length >= limit,
        results,
        fallbackUrls: buildExternalSearchUrls(query, opts.category),
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      return {
        configured: true,
        provider: this.id,
        providerDisplayName: this.displayName,
        category: opts.category,
        categorySupported: true,
        query,
        page,
        limit,
        hasMore: false,
        results: [],
        fallbackUrls: buildExternalSearchUrls(query, opts.category),
        error: isAbort
          ? 'Serper search timed out after 10 seconds.'
          : 'Unable to reach Serper Search API right now.',
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

const DEFAULT_SETUP_MESSAGE =
  'Live embedded web search requires server-side search API credentials (GOOGLE_SEARCH_API_KEY + GOOGLE_SEARCH_CX, BRAVE_SEARCH_API_KEY, or SERPER_API_KEY) configured in server Secrets. Use the direct external search links below or switch to AI Answer (LISA) when signed in.';

class UnconfiguredSearchProvider implements SearchProviderAdapter {
  readonly id = 'none' as const;
  readonly displayName = 'Not configured';
  readonly configured = false;
  readonly supportedCategories: SearchCategory[] = [];
  readonly setupMessage: string;

  constructor(setupMessage = DEFAULT_SETUP_MESSAGE) {
    this.setupMessage = setupMessage;
  }

  async search(opts: SearchQueryOptions): Promise<SearchResponsePayload> {
    return makeUnconfiguredResponse(opts, this.setupMessage);
  }
}

export function cleanEnvSecret(raw: string | undefined): string {
  if (!raw) return '';
  let val = raw.trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  if (!val) return '';
  if (/^(MY_|YOUR_|REPLACE|TODO|CHANGEME|PLACEHOLDER|XXX|<)/i.test(val)) {
    return '';
  }
  return val;
}

function getEnvDiagnostics() {
  const googleKey = cleanEnvSecret(process.env['GOOGLE_SEARCH_API_KEY']);
  const googleCx = cleanEnvSecret(process.env['GOOGLE_SEARCH_CX']);
  const braveKey = cleanEnvSecret(process.env['BRAVE_SEARCH_API_KEY']);
  const serperKey = cleanEnvSecret(process.env['SERPER_API_KEY']);
  const geminiKey = cleanEnvSecret(process.env['GEMINI_API_KEY']);
  return {
    googleKey,
    googleCx,
    braveKey,
    serperKey,
    geminiKey,
    envPresence: {
      GOOGLE_SEARCH_API_KEY: Boolean(googleKey),
      GOOGLE_SEARCH_CX: Boolean(googleCx),
      BRAVE_SEARCH_API_KEY: Boolean(braveKey),
      SERPER_API_KEY: Boolean(serperKey),
      GEMINI_API_KEY: Boolean(geminiKey),
    },
  };
}

export function getSearchProvider(): SearchProviderAdapter {
  const preferred = String(process.env['SEARCH_PROVIDER'] ?? 'auto')
    .trim()
    .toLowerCase();
  const { googleKey, googleCx, braveKey, serperKey } = getEnvDiagnostics();

  if (preferred === 'google') {
    if (googleKey && googleCx) return new GoogleCustomSearchProvider(googleKey, googleCx);
    const missing = [
      ...(!googleKey ? ['GOOGLE_SEARCH_API_KEY'] : []),
      ...(!googleCx ? ['GOOGLE_SEARCH_CX'] : []),
    ];
    return new UnconfiguredSearchProvider(
      `SEARCH_PROVIDER=google is missing required secret(s): ${missing.join(', ')}. Configure them in server Secrets.`,
    );
  }
  if (preferred === 'brave') {
    if (braveKey) return new BraveSearchProvider(braveKey);
    return new UnconfiguredSearchProvider(
      'SEARCH_PROVIDER=brave requires BRAVE_SEARCH_API_KEY in server Secrets.',
    );
  }
  if (preferred === 'serper') {
    if (serperKey) return new SerperSearchProvider(serperKey);
    return new UnconfiguredSearchProvider(
      'SEARCH_PROVIDER=serper requires SERPER_API_KEY in server Secrets.',
    );
  }
  // auto (consistent priority: google -> brave -> serper)
  if (googleKey && googleCx) return new GoogleCustomSearchProvider(googleKey, googleCx);
  if (braveKey) return new BraveSearchProvider(braveKey);
  if (serperKey) return new SerperSearchProvider(serperKey);
  if (googleKey && !googleCx) {
    return new UnconfiguredSearchProvider(
      'GOOGLE_SEARCH_API_KEY is set, but GOOGLE_SEARCH_CX (Programmable Search Engine ID) is missing in server Secrets.',
    );
  }
  if (!googleKey && googleCx) {
    return new UnconfiguredSearchProvider(
      'GOOGLE_SEARCH_CX is set, but GOOGLE_SEARCH_API_KEY is missing in server Secrets.',
    );
  }
  return new UnconfiguredSearchProvider();
}

export function getSearchProviderStatus(): SearchProviderStatus {
  const adapter = getSearchProvider();
  const { googleKey, googleCx, envPresence } = getEnvDiagnostics();
  const missingEnvVars: string[] = [];
  if (!adapter.configured) {
    if (googleKey && !googleCx) missingEnvVars.push('GOOGLE_SEARCH_CX');
    else if (!googleKey && googleCx) missingEnvVars.push('GOOGLE_SEARCH_API_KEY');
    else missingEnvVars.push('GOOGLE_SEARCH_API_KEY + GOOGLE_SEARCH_CX (or BRAVE_SEARCH_API_KEY / SERPER_API_KEY)');
  }
  const freshValidation = getFreshValidation(adapter.id);

  return {
    configured: adapter.configured,
    provider: adapter.id,
    displayName: adapter.displayName,
    supportedCategories: adapter.supportedCategories,
    validated: adapter.configured ? (freshValidation ? freshValidation.validated : null) : false,
    validationError: freshValidation && !freshValidation.validated ? freshValidation.error : undefined,
    missingEnvVars: missingEnvVars.length > 0 ? missingEnvVars : undefined,
    envPresence,
    setupMessage: adapter.setupMessage,
  };
}

function getCandidateProviders(): SearchProviderAdapter[] {
  const preferred = String(process.env['SEARCH_PROVIDER'] ?? 'auto')
    .trim()
    .toLowerCase();
  const { googleKey, googleCx, braveKey, serperKey } = getEnvDiagnostics();
  const candidates: SearchProviderAdapter[] = [];

  if (preferred === 'google') {
    if (googleKey && googleCx) candidates.push(new GoogleCustomSearchProvider(googleKey, googleCx));
    return candidates;
  }
  if (preferred === 'brave') {
    if (braveKey) candidates.push(new BraveSearchProvider(braveKey));
    return candidates;
  }
  if (preferred === 'serper') {
    if (serperKey) candidates.push(new SerperSearchProvider(serperKey));
    return candidates;
  }
  // auto mode: prefer any provider NOT already known invalid
  const all: SearchProviderAdapter[] = [];
  if (googleKey && googleCx) all.push(new GoogleCustomSearchProvider(googleKey, googleCx));
  if (braveKey) all.push(new BraveSearchProvider(braveKey));
  if (serperKey) all.push(new SerperSearchProvider(serperKey));

  const healthyFirst = all.sort((a, b) => {
    const aEntry = getFreshValidation(a.id);
    const bEntry = getFreshValidation(b.id);
    const aBad = Boolean(aEntry && !aEntry.validated);
    const bBad = Boolean(bEntry && !bEntry.validated);
    return Number(aBad) - Number(bBad);
  });
  return healthyFirst;
}

export async function validateSearchProviderLive(): Promise<SearchProviderStatus> {
  const candidates = getCandidateProviders();
  if (candidates.length === 0) return getSearchProviderStatus();

  const errors: string[] = [];
  for (const adapter of candidates) {
    const fresh = getFreshValidation(adapter.id);
    if (fresh?.validated) {
      return {
        ...getSearchProviderStatus(),
        provider: adapter.id,
        displayName: adapter.displayName,
        supportedCategories: adapter.supportedCategories,
        validated: true,
        validationError: undefined,
      };
    }
    const res = await adapter.search({
      query: 'wikipedia',
      category: 'all',
      page: 1,
      limit: 1,
    });
    if (!res.error) {
      return {
        ...getSearchProviderStatus(),
        provider: adapter.id,
        displayName: adapter.displayName,
        supportedCategories: adapter.supportedCategories,
        validated: true,
        validationError: undefined,
      };
    }
    errors.push(`${adapter.displayName}: ${res.error}`);
  }

  return {
    ...getSearchProviderStatus(),
    validated: false,
    validationError: errors.join(' | '),
  };
}

export async function runWebSearch(opts: SearchQueryOptions): Promise<SearchResponsePayload> {
  const cleanQuery = normalizeSearchQuery(opts.query);
  const candidates = getCandidateProviders();
  if (!cleanQuery) {
    const active = candidates[0] ?? getSearchProvider();
    return {
      configured: active.configured,
      provider: active.id,
      providerDisplayName: active.displayName,
      category: opts.category,
      categorySupported: true,
      query: '',
      page: opts.page,
      limit: opts.limit,
      hasMore: false,
      results: [],
      fallbackUrls: [],
      notice: 'Enter a search query to begin.',
    };
  }
  if (candidates.length === 0) {
    return getSearchProvider().search({ ...opts, query: cleanQuery });
  }

  let lastResponse: SearchResponsePayload | null = null;
  const errors: string[] = [];
  for (const adapter of candidates) {
    const res = await adapter.search({ ...opts, query: cleanQuery });
    if (!res.error) {
      return res;
    }
    errors.push(`${adapter.displayName}: ${res.error}`);
    lastResponse = res;
  }
  return {
    ...(lastResponse as SearchResponsePayload),
    error: errors.length > 1 ? errors.join(' | ') : lastResponse?.error,
  };
}

/**
 * Pure parser helper exposed for unit testing.
 * Splits a Gemini grounded markdown response into honest separated sections
 * and strictly filters citations to real verified HTTP/HTTPS URLs.
 */
export function parseSmartSearchAiResponse(options: {
  query: string;
  rawText: string;
  rawCitations: Array<{ url?: string; title?: string }>;
  allowedUrls?: Set<string>;
  sourceMode: 'google_search_grounding' | 'retrieved_results';
}): SmartSearchAiAnswer {
  const detectedLanguage: 'en' | 'hinglish' = isHinglishLikely(options.query)
    ? 'hinglish'
    : 'en';
  const citations: SmartSearchCitation[] = filterVerifiedCitations(
    options.rawCitations,
    options.allowedUrls,
  );

  const text = String(options.rawText ?? '').trim();

  // Extract optional structured sections if the model followed our headings
  const extractSection = (headingPattern: RegExp): string => {
    const match = headingPattern.exec(text);
    if (!match) return '';
    const start = match.index + match[0].length;
    const rest = text.slice(start);
    const nextHeading = /\n#{2,3}\s+/.exec(rest);
    return (nextHeading ? rest.slice(0, nextHeading.index) : rest).trim();
  };

  const directRaw = extractSection(/(?:^|\n)#{2,3}\s*(?:Direct Answer|Answer)\s*\n/i);
  const factsRaw = extractSection(/(?:^|\n)#{2,3}\s*(?:Verified Source Facts|Verified Facts|From Sources)\s*\n/i);
  const explainRaw = extractSection(/(?:^|\n)#{2,3}\s*(?:AI Explanation|Explanation|Context)\s*\n/i);
  const queriesRaw = extractSection(/(?:^|\n)#{2,3}\s*(?:Suggested Queries|Related Searches)\s*\n/i);

  const bulletLines = (block: string): string[] =>
    block
      .split('\n')
      .map((l) => l.replace(/^\s*[-*•\d.)]+\s*/, '').trim())
      .filter((l) => l.length > 0)
      .slice(0, 6);

  const directAnswer = directRaw || text.split(/\n#{2,3}\s+/)[0]?.trim() || text;
  const verifiedFacts = factsRaw ? bulletLines(factsRaw) : [];
  const explanation = explainRaw || '';
  const suggestedQueries = queriesRaw
    ? bulletLines(queriesRaw).map((q) => q.replace(/^["'`]|["'`]$/g, '')).slice(0, 5)
    : [];

  return {
    query: options.query,
    detectedLanguage,
    directAnswer,
    verifiedFacts,
    explanation,
    suggestedQueries,
    citations,
    grounded: citations.length > 0,
    modelUsed: 'gemini-helium',
    sourceMode: options.sourceMode,
  };
}

/**
 * Generates a grounded AI Answer using Gemini Interactions API (gemini-helium)
 * with built-in google_search grounding OR strictly summarizing retrieved
 * search results. Never invents URLs or citations.
 */
export async function runSmartSearchAiAnswer(options: {
  query: string;
  category: SearchCategory;
  language?: 'auto' | 'en' | 'hinglish';
  retrievedResults?: Array<{ title: string; url: string; snippet: string }>;
}): Promise<SmartSearchAiAnswer> {
  const cleanQuery = normalizeSearchQuery(options.query);
  if (!cleanQuery) {
    throw new Error('Search query is required.');
  }

  const ai = getGeminiClient();
  const isHinglish =
    options.language === 'hinglish' ||
    (options.language !== 'en' && isHinglishLikely(cleanQuery));

  const validRetrieved = (options.retrievedResults ?? [])
    .filter((r) => isSafeHttpUrl(r.url))
    .slice(0, 8);

  const useRetrievedMode = validRetrieved.length > 0;
  const langInstruction = isHinglish
    ? 'Reply in clear, natural Hinglish (Hindi written in Roman script mixed with English terms) matching the user query.'
    : 'Reply clearly and concisely in English.';

  const systemInstruction = `You are LISA Smart Search inside SHADOW LEGION OS.
${langInstruction}
Rules:
1. NEVER fabricate URLs, statistics, quotes, dates, or source names.
2. Clearly separate facts directly supported by retrieved/grounded web sources from your own helpful explanation.
3. If the user query is vague or Hinglish, interpret their intent and suggest up to 3 sharper follow-up web search queries.
4. Use EXACTLY these markdown headings:
## Direct Answer
(Concise 1-3 sentence answer.)
## Verified Source Facts
(Bullet list of ONLY facts directly supported by retrieved/grounded sources.)
## AI Explanation
(Short helpful context or comparison clearly framed as explanation.)
## Suggested Queries
(Bullet list of 2-4 crisp search queries the user can click to explore deeper.)`;

  let inputPrompt: string;
  let tools: Array<{ type: 'google_search' }> | undefined;
  const rawCitations: Array<{ url?: string; title?: string }> = [];
  let allowedUrls: Set<string> | undefined;

  if (useRetrievedMode) {
    allowedUrls = new Set(validRetrieved.map((r) => r.url));
    for (const r of validRetrieved) {
      rawCitations.push({ url: r.url, title: r.title });
    }
    const sourcesText = validRetrieved
      .map(
        (r, idx) =>
          `[${idx + 1}] ${r.title}\nURL: ${r.url}\nSnippet: ${r.snippet.slice(0, 320)}`,
      )
      .join('\n\n');
    inputPrompt = `User query (${options.category} search): "${cleanQuery}"\n\nSummarize and compare ONLY these actually retrieved search results. Do NOT cite any external URL not listed below:\n\n${sourcesText}`;
  } else {
    tools = [{ type: 'google_search' }];
    inputPrompt = `User query (${options.category} search): "${cleanQuery}"\n\nUse Google Search grounding to find real, current web sources and provide a concise grounded answer.`;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const interaction = await Promise.race([
      ai.interactions.create({
        model: 'gemini-helium',
        input: inputPrompt,
        system_instruction: systemInstruction,
        ...(tools ? { tools } : {}),
        store: false,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('AI search timeout')), 30_000);
      }),
    ]);
    if (timer) clearTimeout(timer);

    type InteractionStep = {
      type?: string;
      content?: Array<{
        type?: string;
        annotations?: Array<{ type?: string; url?: string; title?: string }>;
      }>;
    };

    const steps = (interaction as unknown as { steps?: InteractionStep[] }).steps ?? [];
    for (const step of steps) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann.type === 'url_citation' && ann.url) {
                rawCitations.push({ url: ann.url, title: ann.title });
              }
            }
          }
        }
      }
    }

    const rawText = interaction.output_text?.trim() ?? '';
    if (!rawText) {
      throw new Error('AI search returned an empty response.');
    }

    return parseSmartSearchAiResponse({
      query: cleanQuery,
      rawText,
      rawCitations,
      allowedUrls,
      sourceMode: useRetrievedMode ? 'retrieved_results' : 'google_search_grounding',
    });
  } catch (err) {
    if (timer) clearTimeout(timer);
    const formatted = formatGeminiError(err);
    const wrapped = new Error(formatted.message) as Error & { status?: number };
    wrapped.status = formatted.status;
    throw wrapped;
  }
}
