import type { CompanyProfile, OrgRoleKey, ProfileFieldDiff } from '../types/enterprise.ts';

export const SOFT_DELETE_RETENTION_DAYS = 30;
export const MAX_LOGO_DATA_URL_BYTES = 350 * 1024;
export const MAX_LOGO_HTTP_URL_LENGTH = 500;

export const TRACKED_PROFILE_FIELDS: Array<keyof CompanyProfile> = [
  'companyName',
  'brandName',
  'logoUrl',
  'businessType',
  'industry',
  'description',
  'productsServices',
  'website',
  'country',
  'countryCode',
  'location',
  'currency',
  'locale',
  'timeZone',
  'taxName',
  'taxRatePercent',
  'taxRegime',
  'gstNumber',
  'financialYearStart',
  'operatingHours',
  'teamSize',
  'salesChannels',
  'existingSystems',
  'enabledModules',
  'onboardingCompleted',
];

function stableSerialize(val: unknown): string {
  if (Array.isArray(val)) {
    return JSON.stringify([...val].map(String).sort());
  }
  return JSON.stringify(val ?? null);
}

/**
 * Computes field-level changes between previous and updated company profiles for audit trails.
 */
export function computeProfileFieldDiff(
  before: Partial<CompanyProfile> | null | undefined,
  after: Partial<CompanyProfile>,
): ProfileFieldDiff[] {
  const diffs: ProfileFieldDiff[] = [];
  for (const field of TRACKED_PROFILE_FIELDS) {
    const prevVal = before?.[field] ?? null;
    const nextVal = after[field] ?? null;
    if (stableSerialize(prevVal) !== stableSerialize(nextVal)) {
      // Truncate large data URLs in audit log snapshots to keep logs compact
      const formatAuditValue = (v: unknown) => {
        if (field === 'logoUrl' && typeof v === 'string' && v.startsWith('data:')) {
          return `[uploaded image ${v.length} chars]`;
        }
        return v;
      };
      diffs.push({
        field,
        before: formatAuditValue(prevVal),
        after: formatAuditValue(nextVal),
      });
    }
  }
  return diffs;
}

/**
 * Validates company logo URLs: permits empty string, http(s) URLs, or safe raster data URLs.
 * Rejects javascript:, data:text/html, and SVG data URLs to prevent XSS.
 */
export function validateLogoUrl(raw: string | undefined | null): {
  valid: boolean;
  value: string;
  error?: string;
} {
  const value = (raw ?? '').trim();
  if (!value) return { valid: true, value: '' };

  if (value.startsWith('data:')) {
    const match = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value);
    if (!match) {
      return {
        valid: false,
        value: '',
        error: 'Logo upload must be a PNG, JPEG, WebP, or GIF image.',
      };
    }
    if (value.length > MAX_LOGO_DATA_URL_BYTES) {
      return {
        valid: false,
        value: '',
        error: 'Uploaded logo is too large (max ~250 KB image).',
      };
    }
    return { valid: true, value };
  }

  if (value.length > MAX_LOGO_HTTP_URL_LENGTH) {
    return {
      valid: false,
      value: '',
      error: 'Logo URL is too long (max 500 characters).',
    };
  }

  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        valid: false,
        value: '',
        error: 'Logo URL must start with https:// or http://.',
      };
    }
    return { valid: true, value: parsed.toString() };
  } catch {
    return {
      valid: false,
      value: '',
      error: 'Logo URL is not a valid web address.',
    };
  }
}

export function isCurrencyChangeConfirmationRequired(params: {
  previousCurrency: string;
  nextCurrency?: string;
  transactionCount: number;
  confirmed?: boolean;
}): boolean {
  if (!params.nextCurrency) return false;
  const prev = params.previousCurrency.trim().toUpperCase();
  const next = params.nextCurrency.trim().toUpperCase();
  if (prev === next) return false;
  if (params.transactionCount <= 0) return false;
  return !params.confirmed;
}

export type DeleteGuardResult =
  | { allowed: true; action: 'soft_delete' | 'purge' }
  | { allowed: false; status: number; code: string; error: string };

/**
 * Pure policy evaluator for safe startup deletion (soft-delete 30-day trash + post-retention purge).
 */
export function evaluateDeleteGuard(params: {
  roleKey: OrgRoleKey;
  orgName: string;
  confirmName: string;
  hasVerifiedBackup: boolean;
  exportConfirmed: boolean;
  secondConfirmation: boolean;
  mode: 'soft_delete' | 'purge';
  scheduledPurgeAt?: Date | string | null;
  now?: Date;
}): DeleteGuardResult {
  if (params.roleKey !== 'owner') {
    return {
      allowed: false,
      status: 403,
      code: 'OWNER_ONLY',
      error: 'Only the organization owner can delete this startup.',
    };
  }

  if (params.confirmName.trim() !== params.orgName) {
    return {
      allowed: false,
      status: 400,
      code: 'CONFIRM_NAME_MISMATCH',
      error: `Type "${params.orgName}" exactly to confirm deletion.`,
    };
  }

  if (!params.secondConfirmation) {
    return {
      allowed: false,
      status: 400,
      code: 'SECOND_CONFIRMATION_REQUIRED',
      error: 'Explicit second confirmation is required before deleting a startup.',
    };
  }

  if (!params.hasVerifiedBackup && !params.exportConfirmed) {
    return {
      allowed: false,
      status: 409,
      code: 'BACKUP_REQUIRED',
      error:
        'Create a verified backup or confirm that you have exported your data before deleting this startup.',
    };
  }

  if (params.mode === 'purge') {
    const now = params.now ?? new Date();
    const purgeAt = params.scheduledPurgeAt
      ? new Date(params.scheduledPurgeAt)
      : null;
    if (!purgeAt || Number.isNaN(purgeAt.getTime()) || purgeAt.getTime() > now.getTime()) {
      return {
        allowed: false,
        status: 409,
        code: 'RETENTION_ACTIVE',
        error: purgeAt
          ? `This startup is in the ${SOFT_DELETE_RETENTION_DAYS}-day recovery window until ${purgeAt.toISOString().slice(0, 10)}. Restore it or wait until retention expires to permanently purge.`
          : `Move the startup to ${SOFT_DELETE_RETENTION_DAYS}-day trash first before permanent purge.`,
      };
    }
    return { allowed: true, action: 'purge' };
  }

  return { allowed: true, action: 'soft_delete' };
}

export function computeScheduledPurgeDate(
  fromDate: Date = new Date(),
  retentionDays: number = SOFT_DELETE_RETENTION_DAYS,
): Date {
  return new Date(fromDate.getTime() + retentionDays * 24 * 60 * 60 * 1000);
}

export function filterActiveStartups<
  T extends { archivedAt?: string | null; deletedAt?: string | null },
>(orgs: T[]): T[] {
  return orgs.filter((o) => !o.archivedAt && !o.deletedAt);
}

export function filterArchivedStartups<
  T extends { archivedAt?: string | null; deletedAt?: string | null },
>(orgs: T[]): T[] {
  return orgs.filter((o) => Boolean(o.archivedAt) && !o.deletedAt);
}

export function filterPendingDeletionStartups<
  T extends { deletedAt?: string | null },
>(orgs: T[]): T[] {
  return orgs.filter((o) => Boolean(o.deletedAt));
}
