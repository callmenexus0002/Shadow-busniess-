import type { NextFunction, Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../db/index.ts';

interface Bucket {
  count: number;
  resetAt: number;
}

const memoryBuckets = new Map<string, Bucket>();

// Prune expired in-memory fallback buckets periodically
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of memoryBuckets.entries()) {
    if (bucket.resetAt <= now) memoryBuckets.delete(key);
  }
}, 60_000).unref();

function getClientKey(req: Request, keyFn?: (req: Request) => string): string {
  if (keyFn) return keyFn(req);
  const fwd = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim();
  return fwd || req.socket.remoteAddress || 'unknown';
}

function applyMemoryLimit(bucketKey: string, windowMs: number, maxRequests: number) {
  const now = Date.now();
  const existing = memoryBuckets.get(bucketKey);
  if (!existing || existing.resetAt <= now) {
    memoryBuckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: maxRequests - 1, retryAfterSec: 0 };
  }
  existing.count += 1;
  const remaining = Math.max(0, maxRequests - existing.count);
  if (existing.count > maxRequests) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  return { allowed: true, remaining, retryAfterSec: 0 };
}

/**
 * Concurrency-safe PostgreSQL-backed rate limiter suitable for multi-instance deployments.
 * Falls back gracefully to in-memory counting if the database is transiently unavailable.
 */
export function createRateLimiter(options: {
  name: string;
  windowMs: number;
  maxRequests: number;
  keyFn?: (req: Request) => string;
  useDatabase?: boolean;
}) {
  const useDb = options.useDatabase !== false;

  return (req: Request, res: Response, next: NextFunction): void => {
    const identity = getClientKey(req, options.keyFn).slice(0, 120);
    const bucketKey = `${options.name}:${identity}`;

    if (!useDb) {
      const check = applyMemoryLimit(bucketKey, options.windowMs, options.maxRequests);
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(check.remaining));
      if (!check.allowed) {
        res.setHeader('Retry-After', String(check.retryAfterSec));
        res.status(429).json({
          error: `Rate limit reached for ${options.name}. Please wait ${check.retryAfterSec}s and try again.`,
        });
        return;
      }
      next();
      return;
    }

    const now = new Date();
    const nextReset = new Date(now.getTime() + options.windowMs);

    void db
      .execute<{ request_count: number; reset_at: string | Date }>(sql`
        INSERT INTO api_rate_limits (bucket_key, request_count, reset_at, updated_at)
        VALUES (${bucketKey}, 1, ${nextReset.toISOString()}::timestamptz, NOW())
        ON CONFLICT (bucket_key) DO UPDATE SET
          request_count = CASE
            WHEN api_rate_limits.reset_at <= NOW() THEN 1
            ELSE api_rate_limits.request_count + 1
          END,
          reset_at = CASE
            WHEN api_rate_limits.reset_at <= NOW() THEN ${nextReset.toISOString()}::timestamptz
            ELSE api_rate_limits.reset_at
          END,
          updated_at = NOW()
        RETURNING request_count, reset_at
      `)
      .then((result) => {
        const row = result.rows?.[0];
        if (!row) {
          next();
          return;
        }
        const count = Number(row.request_count ?? 1);
        const resetMs = new Date(row.reset_at).getTime();
        const remaining = Math.max(0, options.maxRequests - count);
        res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
        res.setHeader('X-RateLimit-Remaining', String(remaining));
        if (count > options.maxRequests) {
          const retryAfterSec = Math.max(1, Math.ceil((resetMs - Date.now()) / 1000));
          res.setHeader('Retry-After', String(retryAfterSec));
          res.status(429).json({
            error: `Rate limit reached for ${options.name}. Please wait ${retryAfterSec}s and try again.`,
          });
          return;
        }
        next();
      })
      .catch(() => {
        // Transient DB failure fallback so legitimate requests aren't blocked while staying bounded
        const check = applyMemoryLimit(bucketKey, options.windowMs, options.maxRequests);
        res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
        res.setHeader('X-RateLimit-Remaining', String(check.remaining));
        if (!check.allowed) {
          res.setHeader('Retry-After', String(check.retryAfterSec));
          res.status(429).json({
            error: `Rate limit reached for ${options.name}. Please wait ${check.retryAfterSec}s and try again.`,
          });
          return;
        }
        next();
      });
  };
}

export const AI_USER_DAILY_LIMIT = 100;
export const AI_ORG_DAILY_LIMIT = 500;

export async function consumeAiQuota(params: {
  userId: number;
  orgId?: number | null;
  units?: number;
}): Promise<{ allowed: boolean; reason?: string; userUsed: number; userLimit: number }> {
  const dayKey = new Date().toISOString().slice(0, 10);
  const inc = Math.max(1, Math.round(params.units ?? 1));
  const userScope = `user:${params.userId}`;

  // Pre-check org quota so an exhausted workspace never charges the caller's personal quota
  if (params.orgId) {
    const orgScope = `org:${params.orgId}`;
    const orgCheck = await db.execute<{ request_count: number }>(sql`
      SELECT request_count FROM ai_usage_quotas
      WHERE scope_key = ${orgScope} AND day_key = ${dayKey}
      LIMIT 1
    `);
    const currentOrgUsed = Number(orgCheck.rows?.[0]?.request_count ?? 0);
    if (currentOrgUsed + inc > AI_ORG_DAILY_LIMIT) {
      const userCheck = await db.execute<{ request_count: number }>(sql`
        SELECT request_count FROM ai_usage_quotas
        WHERE scope_key = ${userScope} AND day_key = ${dayKey}
        LIMIT 1
      `);
      return {
        allowed: false,
        reason: `Daily organization AI quota reached (${AI_ORG_DAILY_LIMIT}/day). Contact your workspace owner.`,
        userUsed: Number(userCheck.rows?.[0]?.request_count ?? 0),
        userLimit: AI_USER_DAILY_LIMIT,
      };
    }
  }

  const userRes = await db.execute<{ request_count: number }>(sql`
    INSERT INTO ai_usage_quotas (scope_key, scope_type, day_key, request_count, updated_at)
    VALUES (${userScope}, 'user', ${dayKey}, ${inc}, NOW())
    ON CONFLICT (scope_key, day_key) DO UPDATE SET
      request_count = ai_usage_quotas.request_count + ${inc},
      updated_at = NOW()
    RETURNING request_count
  `);
  const userUsed = Number(userRes.rows?.[0]?.request_count ?? inc);
  if (userUsed > AI_USER_DAILY_LIMIT) {
    await db.execute(sql`
      UPDATE ai_usage_quotas
      SET request_count = GREATEST(0, request_count - ${inc}), updated_at = NOW()
      WHERE scope_key = ${userScope} AND day_key = ${dayKey}
    `).catch(() => {});
    return {
      allowed: false,
      reason: `Daily personal AI quota reached (${AI_USER_DAILY_LIMIT}/day). Try again tomorrow.`,
      userUsed: Math.max(0, userUsed - inc),
      userLimit: AI_USER_DAILY_LIMIT,
    };
  }

  if (params.orgId) {
    const orgScope = `org:${params.orgId}`;
    const orgRes = await db.execute<{ request_count: number }>(sql`
      INSERT INTO ai_usage_quotas (scope_key, scope_type, day_key, request_count, updated_at)
      VALUES (${orgScope}, 'org', ${dayKey}, ${inc}, NOW())
      ON CONFLICT (scope_key, day_key) DO UPDATE SET
        request_count = ai_usage_quotas.request_count + ${inc},
        updated_at = NOW()
      RETURNING request_count
    `);
    const orgUsed = Number(orgRes.rows?.[0]?.request_count ?? inc);
    if (orgUsed > AI_ORG_DAILY_LIMIT) {
      await db.execute(sql`
        UPDATE ai_usage_quotas
        SET request_count = GREATEST(0, request_count - ${inc}), updated_at = NOW()
        WHERE scope_key IN (${userScope}, ${orgScope}) AND day_key = ${dayKey}
      `).catch(() => {});
      return {
        allowed: false,
        reason: `Daily organization AI quota reached (${AI_ORG_DAILY_LIMIT}/day). Contact your workspace owner.`,
        userUsed: Math.max(0, userUsed - inc),
        userLimit: AI_USER_DAILY_LIMIT,
      };
    }
  }

  return { allowed: true, userUsed, userLimit: AI_USER_DAILY_LIMIT };
}

export async function getAiQuotaStatus(userId: number, orgId?: number | null) {
  const dayKey = new Date().toISOString().slice(0, 10);
  const userScope = `user:${userId}`;
  const userRes = await db.execute<{ request_count: number }>(sql`
    SELECT request_count FROM ai_usage_quotas
    WHERE scope_key = ${userScope} AND day_key = ${dayKey}
    LIMIT 1
  `);
  let orgUsed = 0;
  if (orgId) {
    const orgScope = `org:${orgId}`;
    const orgRes = await db.execute<{ request_count: number }>(sql`
      SELECT request_count FROM ai_usage_quotas
      WHERE scope_key = ${orgScope} AND day_key = ${dayKey}
      LIMIT 1
    `);
    orgUsed = Number(orgRes.rows?.[0]?.request_count ?? 0);
  }
  return {
    dayKey,
    userUsed: Number(userRes.rows?.[0]?.request_count ?? 0),
    userLimit: AI_USER_DAILY_LIMIT,
    orgUsed,
    orgLimit: AI_ORG_DAILY_LIMIT,
  };
}

export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=()');
  next();
}

export function logStructured(
  level: 'info' | 'warn' | 'error',
  event: string,
  meta: Record<string, unknown> = {},
): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...meta,
  };
  if (level === 'error') {
    console.error(JSON.stringify(entry));
  } else if (level === 'warn') {
    console.warn(JSON.stringify(entry));
  } else {
    console.log(JSON.stringify(entry));
  }
}

export function safeErrorResponse(
  res: Response,
  status: number,
  publicMessage: string,
  event: string,
  error?: unknown,
): void {
  logStructured('error', event, {
    status,
    error: error instanceof Error ? error.message : String(error ?? ''),
  });
  if (!res.headersSent) {
    res.status(status).json({ error: publicMessage });
  }
}
