import { createHash, timingSafeEqual } from 'node:crypto';
import { canonicalizeJson } from './businessDomain.ts';

/**
 * Computes a SHA-256 hash over canonicalized JSON so approvals are strictly bound
 * to the exact action payload regardless of object key order.
 */
export function computeApprovalPayloadHash(payload: unknown): string {
  const canonical = canonicalizeJson(payload);
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Verifies in constant time that the current payload matches the approved hash.
 */
export function verifyApprovalPayloadBinding(
  storedHash: string | null | undefined,
  payload: unknown,
): boolean {
  if (!storedHash || storedHash.length !== 64) return false;
  const actualHash = computeApprovalPayloadHash(payload);
  const a = Buffer.from(storedHash, 'utf8');
  const b = Buffer.from(actualHash, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Returns true if an approval item has passed its expiry timestamp.
 */
export function isApprovalExpired(expiresAt: Date | string | null | undefined, nowMs = Date.now()): boolean {
  if (!expiresAt) return false;
  const ts = typeof expiresAt === 'string' ? Date.parse(expiresAt) : expiresAt.getTime();
  if (Number.isNaN(ts)) return false;
  return ts < nowMs;
}
