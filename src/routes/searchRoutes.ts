import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import { consumeAiQuota, createRateLimiter } from '../middleware/security.ts';
import { getOrCreateUser } from '../db/repository.ts';
import {
  getSearchProviderStatus,
  runSmartSearchAiAnswer,
  runWebSearch,
  validateSearchProviderLive,
} from '../lib/searchProvider.ts';
import { isSafeHttpUrl, type SearchCategory } from '../lib/browserHelpers.ts';
import { hasGeminiApiKey } from '../lib/gemini.ts';

export const searchRouter = Router();

const webSearchLimiter = createRateLimiter({
  name: 'web-search',
  windowMs: 60_000,
  maxRequests: 40,
});

const aiAnswerLimiter = createRateLimiter({
  name: 'search-ai-answer',
  windowMs: 60_000,
  maxRequests: 15,
  keyFn: (req) => (req as AuthRequest).user?.uid || req.ip || 'anon',
});

const categorySchema = z.enum([
  'all',
  'images',
  'videos',
  'news',
  'maps',
  'shopping',
  'books',
  'documents',
]);

const webQuerySchema = z.object({
  q: z.string().trim().max(300).default(''),
  category: categorySchema.default('all'),
  page: z.coerce.number().int().min(1).max(10).default(1),
  limit: z.coerce.number().int().min(1).max(10).default(10),
  safe: z.enum(['true', 'false']).optional(),
});

const aiAnswerSchema = z.object({
  query: z.string().trim().min(1).max(300),
  category: categorySchema.default('all'),
  language: z.enum(['auto', 'en', 'hinglish']).default('auto'),
  retrievedResults: z
    .array(
      z.object({
        title: z.string().max(240),
        url: z.string().max(1024).refine(isSafeHttpUrl, 'Must be http/https URL'),
        snippet: z.string().max(600),
      }),
    )
    .max(8)
    .optional(),
});

// Public capability/status endpoint — NEVER leaks API keys or secrets.
// Pass ?validate=true to verify configured credentials (cached for 60s).
searchRouter.get('/status', webSearchLimiter, async (req, res) => {
  if (String(req.query['validate'] ?? '') === 'true') {
    const status = await validateSearchProviderLive();
    res.json(status);
    return;
  }
  res.json(getSearchProviderStatus());
});

// Real server-side web search (never fabricates results when unconfigured).
searchRouter.get('/web', webSearchLimiter, async (req, res) => {
  const parsed = webQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid search query parameters.' });
    return;
  }

  try {
    const result = await runWebSearch({
      query: parsed.data.q,
      category: parsed.data.category as SearchCategory,
      page: parsed.data.page,
      limit: parsed.data.limit,
      safeSearch: parsed.data.safe !== 'false',
    });
    res.json(result);
  } catch (err) {
    console.error('Web search route error:', err);
    res.status(502).json({
      error: 'Search provider request failed unexpectedly.',
    });
  }
});

// Honest suggestions endpoint: returns empty array when no suggestion API is configured
// (client merges real bookmarks + browsing history + recent searches).
searchRouter.get('/suggest', webSearchLimiter, (req, res) => {
  const q = String(req.query['q'] ?? '').trim().slice(0, 120);
  res.json({
    query: q,
    suggestions: [] as string[],
    source: 'local_only',
  });
});

// Authenticated + rate-limited + quota-checked grounded AI Answer powered by Gemini Interactions API.
searchRouter.post('/ai-answer', requireAuth, aiAnswerLimiter, async (req: AuthRequest, res) => {
  const parsed = aiAnswerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid AI search request payload.' });
    return;
  }

  try {
    if (!hasGeminiApiKey()) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Set GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }
    const user = req.user;
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const dbUser = await getOrCreateUser(
      user.uid,
      user.email ?? '',
      user.name ?? null,
      user.picture ?? null,
    );
    const quota = await consumeAiQuota({ userId: dbUser.id });
    if (!quota.allowed) {
      res.status(429).json({ error: quota.reason });
      return;
    }

    let retrieved = parsed.data.retrievedResults;
    if (!retrieved || retrieved.length === 0) {
      const status = getSearchProviderStatus();
      if (status.configured && status.validated !== false) {
        const webRes = await runWebSearch({
          query: parsed.data.query,
          category: parsed.data.category as SearchCategory,
          page: 1,
          limit: 6,
          safeSearch: true,
        });
        if (!webRes.error && webRes.results.length > 0) {
          retrieved = webRes.results.slice(0, 6).map((r) => ({
            title: r.title,
            url: r.url,
            snippet: r.snippet,
          }));
        }
      }
    }

    const answer = await runSmartSearchAiAnswer({
      query: parsed.data.query,
      category: parsed.data.category as SearchCategory,
      language: parsed.data.language,
      retrievedResults: retrieved,
    });
    res.json(answer);
  } catch (err) {
    const status = (err as { status?: number })?.status ?? 500;
    const message =
      err instanceof Error ? err.message : 'AI Search Answer failed unexpectedly.';
    console.error('Smart Search AI answer error:', err);
    res.status(status).json({ error: message });
  }
});
