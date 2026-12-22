import { createHash } from 'node:crypto';

export interface VersionPlanExisting {
  status: string;
  activeVersion: number;
  sha256Hash: string;
  sizeBytes: number;
  stagingVersion: number | null;
  stagingSha256Hash: string | null;
  stagingSizeBytes: number | null;
}

export interface VersionPlanIncoming {
  sha256Hash: string;
  sizeBytes: number;
}

export interface UploadVersionPlan {
  /** 'reuse_ready' = identical already-verified active version; 'stage_replacement' = upload into new version without touching active ready file; 'initial_upload' = non-ready record */
  mode: 'reuse_ready' | 'stage_replacement' | 'initial_upload';
  targetVersion: number;
  clearTargetChunks: boolean;
  isStaging: boolean;
  preserveActiveReady: boolean;
}

/**
 * Computes the safe upload versioning plan so replacing a verified 'ready' file
 * NEVER deletes or invalidates active chunks before the new version passes full verification.
 */
export function planUploadVersion(
  existing: VersionPlanExisting | null | undefined,
  incoming: VersionPlanIncoming,
): UploadVersionPlan {
  if (!existing) {
    return {
      mode: 'initial_upload',
      targetVersion: 1,
      clearTargetChunks: false,
      isStaging: false,
      preserveActiveReady: false,
    };
  }

  if (existing.status === 'ready') {
    if (
      existing.sha256Hash === incoming.sha256Hash &&
      existing.sizeBytes === incoming.sizeBytes
    ) {
      return {
        mode: 'reuse_ready',
        targetVersion: existing.activeVersion,
        clearTargetChunks: false,
        isStaging: false,
        preserveActiveReady: true,
      };
    }

    const nextStagingVersion = existing.activeVersion + 1;
    const sameStagingDraft =
      existing.stagingVersion === nextStagingVersion &&
      existing.stagingSha256Hash === incoming.sha256Hash &&
      existing.stagingSizeBytes === incoming.sizeBytes;

    return {
      mode: 'stage_replacement',
      targetVersion: nextStagingVersion,
      clearTargetChunks: !sameStagingDraft,
      isStaging: true,
      preserveActiveReady: true,
    };
  }

  const sameInitialDraft =
    existing.sha256Hash === incoming.sha256Hash &&
    existing.sizeBytes === incoming.sizeBytes;

  return {
    mode: 'initial_upload',
    targetVersion: existing.activeVersion,
    clearTargetChunks: !sameInitialDraft,
    isStaging: false,
    preserveActiveReady: false,
  };
}

export interface StreamingChunkRef {
  chunkIndex: number;
  chunkSha256: string;
}

export interface StreamingIntegrityResult {
  ok: boolean;
  actualHash: string;
  totalBytes: number;
  reason?: string;
}

/**
 * Bounded-memory sequential chunk integrity verifier.
 * Loads, decrypts, validates per-chunk SHA-256, updates a streaming SHA-256 hasher,
 * and discards each chunk buffer before processing the next chunk (never uses Buffer.concat).
 */
export async function verifyChunksIntegrityStreaming(
  chunkIndices: number[],
  expectedFullSha256: string,
  fetchChunk: (chunkIndex: number) => Promise<{
    encryptedPayload: string;
    chunkSha256: string;
  } | null>,
  decryptPayload: (encryptedPayload: string) => Buffer,
  onChunkVerified?: (chunkIndex: number, plainBytes: Buffer) => Promise<void> | void,
): Promise<StreamingIntegrityResult> {
  const hasher = createHash('sha256');
  let totalBytes = 0;

  for (const idx of chunkIndices) {
    const row = await fetchChunk(idx);
    if (!row) {
      return {
        ok: false,
        actualHash: '',
        totalBytes,
        reason: `Missing chunk ${idx} during integrity verification.`,
      };
    }

    const plainBytes = decryptPayload(row.encryptedPayload);
    const chunkDigest = createHash('sha256').update(plainBytes).digest('hex');
    if (row.chunkSha256.length === 64 && chunkDigest !== row.chunkSha256) {
      return {
        ok: false,
        actualHash: '',
        totalBytes,
        reason: `Chunk ${idx} SHA-256 mismatch.`,
      };
    }

    hasher.update(plainBytes);
    totalBytes += plainBytes.byteLength;
    if (onChunkVerified) {
      await onChunkVerified(idx, plainBytes);
    }
  }

  const actualHash = hasher.digest('hex');
  if (expectedFullSha256.length === 64 && actualHash !== expectedFullSha256) {
    return {
      ok: false,
      actualHash,
      totalBytes,
      reason: 'Full-file SHA-256 integrity mismatch.',
    };
  }

  return { ok: true, actualHash, totalBytes };
}

export {
  createConcurrencyLimiter,
  didBackupVerifySucceed,
  nextSyncAttemptCount,
  runWithConcurrency,
  type ConcurrencyLimiter,
} from './syncHelpers.ts';
