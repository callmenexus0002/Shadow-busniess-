import type { OrgRoleKey } from '../types/enterprise.ts';

/**
 * Parses a numeric input into a safe finite integer clamped between [min, max].
 * Prevents NaN, Infinity, and overflow crashes on PostgreSQL integer columns.
 */
export function safeInt(
  value: unknown,
  min = 0,
  max = 2_000_000_000,
  fallback = 0,
): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const rounded = Math.round(num);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

/**
 * Parses an optional date string into a valid Date object, returning null if invalid or empty.
 */
export function safeDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

/**
 * Enforces privilege hierarchy when changing an existing organization member's role.
 * - Non-owners cannot modify or demote an owner.
 * - The last active owner cannot be demoted.
 */
export function canChangeOrgMemberRole(params: {
  actorRole: OrgRoleKey;
  existingTargetRole: OrgRoleKey | null;
  nextRole: OrgRoleKey;
  activeOwnerCount: number;
}): { allowed: boolean; reason?: string } {
  if (params.existingTargetRole === 'owner') {
    if (params.actorRole !== 'owner') {
      return {
        allowed: false,
        reason: 'Forbidden: only an organization owner can modify another owner.',
      };
    }
    if (params.nextRole !== 'owner' && params.activeOwnerCount <= 1) {
      return {
        allowed: false,
        reason: 'Cannot demote the last active owner of the organization.',
      };
    }
  }
  return { allowed: true };
}

const READ_ONLY_ORG_ROLES = new Set<OrgRoleKey>(['viewer', 'analyst']);

/**
 * Determines whether a member role is permitted to upload or overwrite organization cloud files.
 */
export function canUploadOrgFile(roleKey: OrgRoleKey): boolean {
  return !READ_ONLY_ORG_ROLES.has(roleKey);
}
