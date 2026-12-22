import express, { Router, type Response } from 'express';
import { and, asc, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { storedFileChunks, storedFiles } from '../db/schema.ts';
import { verifyOrgMembership } from '../db/enterpriseRepo.ts';
import { getOrCreateUser } from '../db/repository.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  assertMasterKeyConfigured,
  computeBytesSha256,
  decryptBytesEnvelope,
  encryptBytesEnvelope,
  getActiveKeyVersion,
  isDevEphemeralFallbackActive,
  isEncryptionKeyError,
  isMasterKeyConfigured,
  isProductionEnv,
  signStorageToken,
  validateMasterKeyConfig,
  verifyStorageToken,
  type EnvelopePayload,
} from '../lib/encryption.ts';
import {
  createConcurrencyLimiter,
  planUploadVersion,
  verifyChunksIntegrityStreaming,
} from '../lib/storageConcurrency.ts';
import { validateUploadMetadata } from '../lib/uploadValidation.ts';
import { canUploadOrgFile } from '../lib/validation.ts';

export const fileStorageRouter = Router();

const MAX_CLOUD_FILE_BYTES = 100 * 1024 * 1024; // 100 MB per encrypted cloud file
const MAX_CHUNKS_PER_FILE = 256;
const USER_STORAGE_QUOTA_BYTES = 500 * 1024 * 1024; // 500 MB per personal workspace
const ORG_STORAGE_QUOTA_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB per organization workspace
const MAX_CONCURRENT_HEAVY_STORAGE_OPS = 3;
const rawChunkParser = express.raw({ type: 'application/octet-stream', limit: '2mb' });
const heavyOpLimiter = createConcurrencyLimiter(MAX_CONCURRENT_HEAVY_STORAGE_OPS);

const initSchema = z.object({
  fileKey: z.string().min(1).max(120).regex(/^[a-zA-Z0-9._-]+$/),
  filename: z.string().min(1).max(200),
  mimeType: z.string().max(120).default('application/octet-stream'),
  nodeType: z
    .enum(['text', 'pdf', 'document', 'image', 'audio', 'video', 'binary'])
    .default('binary'),
  parentKey: z.string().max(120).nullable().optional(),
  sizeBytes: z.number().int().min(0).max(MAX_CLOUD_FILE_BYTES),
  sha256Hash: z.string().min(8).max(128),
  totalChunks: z.number().int().min(1).max(MAX_CHUNKS_PER_FILE),
  orgId: z.number().int().positive().nullable().optional(),
  isWallpaper: z.boolean().optional(),
});

const chunkSchema = z.object({
  dataBase64: z.string().max(2 * 1024 * 1024),
  chunkSha256: z.string().min(8).max(128),
  sizeBytes: z.number().int().min(0).max(1024 * 1024),
});

async function resolveDbUser(req: AuthRequest) {
  if (!req.user) throw new Error('Missing authenticated user');
  return getOrCreateUser(
    req.user.uid,
    req.user.email ?? '',
    req.user.name ?? null,
    req.user.picture ?? null,
  );
}

function handleStorageError(res: Response, error: unknown, fallbackMessage: string, logLabel: string): void {
  if (isEncryptionKeyError(error)) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  console.error(`${logLabel}:`, error);
  if (!res.headersSent) {
    res.status(500).json({ error: fallbackMessage });
  } else {
    res.end();
  }
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as { code?: string; cause?: { code?: string } };
  return obj.code === '23505' || obj.cause?.code === '23505';
}

function findScopedFileCondition(userId: number, orgId: number | null, fileKey: string) {
  return orgId
    ? and(eq(storedFiles.orgId, orgId), eq(storedFiles.fileKey, fileKey))
    : and(
        eq(storedFiles.ownerUserId, userId),
        isNull(storedFiles.orgId),
        eq(storedFiles.fileKey, fileKey),
      );
}

async function authorizeFileAccess(
  userId: number,
  fileRow: typeof storedFiles.$inferSelect,
  permission: 'org:read' | 'org:write' | 'org:delete' = 'org:read',
): Promise<boolean> {
  if (fileRow.orgId) {
    const perm = permission === 'org:delete' ? 'org:manage' : permission === 'org:write' ? 'orders:write' : 'org:read';
    const membership = await verifyOrgMembership(userId, fileRow.orgId, perm);
    return Boolean(membership);
  }
  return fileRow.ownerUserId === userId;
}

async function listChunkIndices(storedFileId: number, version: number): Promise<number[]> {
  const rows = await db
    .select({ chunkIndex: storedFileChunks.chunkIndex })
    .from(storedFileChunks)
    .where(
      and(
        eq(storedFileChunks.storedFileId, storedFileId),
        eq(storedFileChunks.version, version),
      ),
    )
    .orderBy(asc(storedFileChunks.chunkIndex));
  return rows.map((r) => r.chunkIndex);
}

async function fetchSingleChunk(storedFileId: number, version: number, chunkIndex: number) {
  const [row] = await db
    .select({
      encryptedPayload: storedFileChunks.encryptedPayload,
      chunkSha256: storedFileChunks.chunkSha256,
    })
    .from(storedFileChunks)
    .where(
      and(
        eq(storedFileChunks.storedFileId, storedFileId),
        eq(storedFileChunks.version, version),
        eq(storedFileChunks.chunkIndex, chunkIndex),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function clearStagingMetadata(storedFileId: number, stagingVersion: number) {
  await db
    .delete(storedFileChunks)
    .where(
      and(
        eq(storedFileChunks.storedFileId, storedFileId),
        eq(storedFileChunks.version, stagingVersion),
      ),
    );
  await db
    .update(storedFiles)
    .set({
      stagingVersion: null,
      stagingFilename: null,
      stagingMimeType: null,
      stagingNodeType: null,
      stagingParentKey: null,
      stagingSizeBytes: null,
      stagingSha256Hash: null,
      stagingTotalChunks: null,
      stagingUploadedChunks: 0,
      stagingEncryptedSizeBytes: 0,
      stagingKeyVersion: null,
      stagingIsWallpaper: null,
      updatedAt: new Date(),
    })
    .where(eq(storedFiles.id, storedFileId));
}

async function writeChunkWithBackpressure(res: Response, chunk: Buffer): Promise<void> {
  if (res.writableEnded || res.destroyed) return;
  const ok = res.write(chunk);
  if (ok) return;
  await new Promise<void>((resolve) => {
    const onDone = () => {
      res.removeListener('drain', onDone);
      res.removeListener('close', onDone);
      resolve();
    };
    res.once('drain', onDone);
    res.once('close', onDone);
  });
}

/**
 * GET /api/storage/health
 * Returns honest cloud storage backend & encryption key status.
 */
fileStorageRouter.get('/health', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const keyStatus = validateMasterKeyConfig();
    const rows = await db
      .select({
        status: storedFiles.status,
        sizeBytes: storedFiles.sizeBytes,
        encryptedSizeBytes: storedFiles.encryptedSizeBytes,
      })
      .from(storedFiles)
      .where(and(eq(storedFiles.ownerUserId, dbUser.id), isNull(storedFiles.orgId)));

    const ready = rows.filter((r) => r.status === 'ready');
    res.json({
      backend: 'postgres_encrypted',
      masterKeyConfigured: isMasterKeyConfigured(),
      masterKeyValid: keyStatus.valid,
      masterKeyRequired: isProductionEnv(),
      devEphemeralFallback: isDevEphemeralFallbackActive(),
      activeKeyVersion: getActiveKeyVersion(),
      algorithm: 'AES-256-GCM',
      totalFiles: ready.length,
      uploadingFiles: rows.filter((r) => r.status === 'uploading').length,
      totalBytes: ready.reduce((s, r) => s + r.sizeBytes, 0),
      encryptedBytes: ready.reduce((s, r) => s + r.encryptedSizeBytes, 0),
      maxFileBytes: MAX_CLOUD_FILE_BYTES,
      quotaBytes: USER_STORAGE_QUOTA_BYTES,
      warning: keyStatus.warning,
    });
  } catch (error) {
    handleStorageError(res, error, 'Unable to check cloud storage health.', 'Storage health error');
  }
});

/**
 * GET /api/storage/files?orgId=
 * Lists authorized encrypted cloud files (personal or organization-scoped).
 */
fileStorageRouter.get('/files', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const rawOrgId = req.query['orgId'] ? Number(req.query['orgId']) : null;
    let rows: Array<typeof storedFiles.$inferSelect>;

    if (rawOrgId && Number.isInteger(rawOrgId) && rawOrgId > 0) {
      const membership = await verifyOrgMembership(dbUser.id, rawOrgId, 'org:read');
      if (!membership) {
        res.status(403).json({ error: 'Forbidden: organization file access denied.' });
        return;
      }
      rows = await db
        .select()
        .from(storedFiles)
        .where(eq(storedFiles.orgId, rawOrgId))
        .orderBy(desc(storedFiles.updatedAt));
    } else {
      rows = await db
        .select()
        .from(storedFiles)
        .where(and(eq(storedFiles.ownerUserId, dbUser.id), isNull(storedFiles.orgId)))
        .orderBy(desc(storedFiles.updatedAt));
    }

    res.json({
      files: rows.map((r) => ({
        id: r.fileKey,
        fileKey: r.fileKey,
        parentId: r.parentKey,
        name: r.filename,
        filename: r.filename,
        type: r.nodeType,
        nodeType: r.nodeType,
        mimeType: r.mimeType,
        sizeBytes: r.sizeBytes,
        sha256Hash: r.sha256Hash,
        keyVersion: r.keyVersion,
        status: r.status,
        activeVersion: r.activeVersion,
        hasPendingReplacement: r.stagingVersion !== null,
        isWallpaper: r.isWallpaper,
        orgId: r.orgId,
        hasBlob: r.status === 'ready',
        storageLocation: 'cloud_encrypted',
        cloudStatus: r.status === 'ready' ? 'synced' : r.status === 'uploading' ? 'pending' : 'failed',
        verifiedAt: r.verifiedAt?.toISOString() ?? null,
        cloudVerifiedAt: r.verifiedAt?.toISOString() ?? undefined,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
    });
  } catch (error) {
    handleStorageError(res, error, 'Failed to list encrypted cloud files.', 'List cloud files error');
  }
});

/**
 * POST /api/storage/init
 * Validates master key configuration, upload metadata, and org/owner permissions.
 * When replacing a verified 'ready' file, stages the new upload into activeVersion + 1
 * so existing verified chunks are NEVER deleted before the replacement passes full verification.
 */
fileStorageRouter.post('/init', requireAuth, async (req: AuthRequest, res) => {
  const parsed = initSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid upload initialization payload.' });
    return;
  }
  const uploadCheck = validateUploadMetadata({
    filename: parsed.data.filename,
    mimeType: parsed.data.mimeType,
    sizeBytes: parsed.data.sizeBytes,
    maxBytes: MAX_CLOUD_FILE_BYTES,
  });
  if (!uploadCheck.ok) {
    res.status(400).json({ error: uploadCheck.error || 'Unsupported or unsafe file.' });
    return;
  }

  try {
    // Reject immediately in production when WORKSPACE_MASTER_KEY is missing, or in any env when invalid
    assertMasterKeyConfigured();

    const dbUser = await resolveDbUser(req);
    let verifiedOrgId: number | null = null;
    if (parsed.data.orgId) {
      const membership = await verifyOrgMembership(dbUser.id, parsed.data.orgId, 'org:read');
      if (!membership) {
        res.status(403).json({ error: 'Forbidden: you do not belong to that organization.' });
        return;
      }
      if (!canUploadOrgFile(membership.roleKey)) {
        res.status(403).json({ error: 'Forbidden: your organization role is read-only and cannot upload files.' });
        return;
      }
      verifiedOrgId = membership.orgId;
    }

    let [existing] = await db
      .select()
      .from(storedFiles)
      .where(findScopedFileCondition(dbUser.id, verifiedOrgId, parsed.data.fileKey))
      .limit(1);

    // Enforce total workspace storage quota (excluding the file currently being replaced)
    const quotaLimit = verifiedOrgId ? ORG_STORAGE_QUOTA_BYTES : USER_STORAGE_QUOTA_BYTES;
    const usageScopeCond = verifiedOrgId
      ? eq(storedFiles.orgId, verifiedOrgId)
      : and(eq(storedFiles.ownerUserId, dbUser.id), isNull(storedFiles.orgId));
    const usageRes = await db
      .select({ total: sql<number>`COALESCE(SUM(${storedFiles.sizeBytes}), 0)` })
      .from(storedFiles)
      .where(
        existing
          ? and(usageScopeCond, ne(storedFiles.id, existing.id))
          : usageScopeCond,
      );
    const usedBytes = Number(usageRes[0]?.total ?? 0);
    if (usedBytes + parsed.data.sizeBytes > quotaLimit) {
      const limitMb = Math.round(quotaLimit / (1024 * 1024));
      res.status(413).json({
        error: `Storage quota exceeded (${limitMb} MB workspace limit). Delete unused cloud backups before uploading.`,
      });
      return;
    }

    const activeKeyVersion = getActiveKeyVersion();
    let fileRow = existing;

    if (!existing) {
      try {
        const [inserted] = await db
          .insert(storedFiles)
          .values({
            fileKey: parsed.data.fileKey,
            ownerUserId: dbUser.id,
            orgId: verifiedOrgId,
            parentKey: parsed.data.parentKey ?? null,
            filename: uploadCheck.safeName,
            mimeType: parsed.data.mimeType,
            nodeType: parsed.data.nodeType,
            sizeBytes: parsed.data.sizeBytes,
            sha256Hash: parsed.data.sha256Hash,
            keyVersion: activeKeyVersion,
            totalChunks: parsed.data.totalChunks,
            uploadedChunks: 0,
            status: 'uploading',
            activeVersion: 1,
            isWallpaper: Boolean(parsed.data.isWallpaper),
            storageBackend: 'postgres_encrypted',
          })
          .returning();
        fileRow = inserted;
      } catch (insertErr) {
        if (!isUniqueConstraintError(insertErr)) throw insertErr;
        // Concurrent member upload won the unique constraint race — re-read and plan safely
        const [winner] = await db
          .select()
          .from(storedFiles)
          .where(findScopedFileCondition(dbUser.id, verifiedOrgId, parsed.data.fileKey))
          .limit(1);
        if (!winner) throw insertErr;
        existing = winner;
        fileRow = winner;
      }
    }

    if (!fileRow) {
      res.status(500).json({ error: 'Unable to prepare upload record.' });
      return;
    }

    if (fileRow.orgId !== verifiedOrgId) {
      res.status(403).json({ error: 'Forbidden: cannot overwrite a file in a different organization scope.' });
      return;
    }

    const plan = planUploadVersion(
      existing
        ? {
            status: existing.status,
            activeVersion: existing.activeVersion,
            sha256Hash: existing.sha256Hash,
            sizeBytes: existing.sizeBytes,
            stagingVersion: existing.stagingVersion,
            stagingSha256Hash: existing.stagingSha256Hash,
            stagingSizeBytes: existing.stagingSizeBytes,
          }
        : null,
      {
        sha256Hash: parsed.data.sha256Hash,
        sizeBytes: parsed.data.sizeBytes,
      },
    );

    if (existing) {
      if (plan.mode === 'stage_replacement') {
        if (plan.clearTargetChunks) {
          // Delete ONLY previous incomplete staging version chunks — NEVER touch activeVersion chunks!
          await db
            .delete(storedFileChunks)
            .where(
              and(
                eq(storedFileChunks.storedFileId, existing.id),
                ne(storedFileChunks.version, existing.activeVersion),
              ),
            );
        }
        const [updated] = await db
          .update(storedFiles)
          .set({
            stagingVersion: plan.targetVersion,
            stagingFilename: uploadCheck.safeName,
            stagingMimeType: parsed.data.mimeType,
            stagingNodeType: parsed.data.nodeType,
            stagingParentKey: parsed.data.parentKey ?? null,
            stagingSizeBytes: parsed.data.sizeBytes,
            stagingSha256Hash: parsed.data.sha256Hash,
            stagingTotalChunks: parsed.data.totalChunks,
            stagingUploadedChunks: plan.clearTargetChunks ? 0 : existing.stagingUploadedChunks,
            stagingEncryptedSizeBytes: plan.clearTargetChunks ? 0 : existing.stagingEncryptedSizeBytes,
            stagingKeyVersion: activeKeyVersion,
            stagingIsWallpaper: Boolean(parsed.data.isWallpaper),
            updatedAt: new Date(),
          })
          .where(eq(storedFiles.id, existing.id))
          .returning();
        fileRow = updated;
      } else if (plan.mode === 'initial_upload' && plan.clearTargetChunks) {
        await db
          .delete(storedFileChunks)
          .where(
            and(
              eq(storedFileChunks.storedFileId, existing.id),
              eq(storedFileChunks.version, plan.targetVersion),
            ),
          );
        const [updated] = await db
          .update(storedFiles)
          .set({
            filename: uploadCheck.safeName,
            mimeType: parsed.data.mimeType,
            nodeType: parsed.data.nodeType,
            parentKey: parsed.data.parentKey ?? null,
            sizeBytes: parsed.data.sizeBytes,
            sha256Hash: parsed.data.sha256Hash,
            totalChunks: parsed.data.totalChunks,
            uploadedChunks: 0,
            encryptedSizeBytes: 0,
            status: 'uploading',
            isWallpaper: Boolean(parsed.data.isWallpaper),
            keyVersion: activeKeyVersion,
            updatedAt: new Date(),
          })
          .where(eq(storedFiles.id, existing.id))
          .returning();
        fileRow = updated;
      }
    }

    const existingChunks = await listChunkIndices(fileRow.id, plan.targetVersion);

    const uploadToken = signStorageToken({
      fileKey: fileRow.fileKey,
      userId: dbUser.id,
      orgId: verifiedOrgId,
      action: 'upload',
      version: plan.targetVersion,
    });

    res.json({
      fileKey: fileRow.fileKey,
      uploadToken,
      version: plan.targetVersion,
      activeVersion: fileRow.activeVersion,
      isReplacement: plan.isStaging,
      alreadyReady: plan.mode === 'reuse_ready',
      existingChunks,
      expiresInSeconds: 300,
    });
  } catch (error) {
    handleStorageError(res, error, 'Failed to initialize encrypted upload.', 'Storage init error');
  }
});

/**
 * PUT /api/storage/upload/:fileKey/chunk/:chunkIndex
 * Validates short-lived versioned upload token + chunk checksum, envelope-encrypts raw bytes, persists chunk.
 */
fileStorageRouter.put(
  '/upload/:fileKey/chunk/:chunkIndex',
  requireAuth,
  rawChunkParser,
  async (req: AuthRequest, res) => {
    const fileKey = String(req.params['fileKey'] ?? '');
    const chunkIndex = Number(req.params['chunkIndex']);
    if (!fileKey || !Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= MAX_CHUNKS_PER_FILE) {
      res.status(400).json({ error: 'Invalid chunk identifier.' });
      return;
    }

    try {
      assertMasterKeyConfigured();

      const token = String(req.headers['x-upload-token'] ?? '');
      const claims = verifyStorageToken(token, { fileKey, action: 'upload' });
      if (!claims) {
        res.status(403).json({ error: 'Upload token is missing, invalid, or expired.' });
        return;
      }

      let rawBytes: Buffer;
      let declaredSha = '';
      if (Buffer.isBuffer(req.body)) {
        rawBytes = req.body;
        declaredSha = String(req.headers['x-chunk-sha256'] ?? '').trim().toLowerCase();
        if (rawBytes.byteLength > 1024 * 1024) {
          res.status(413).json({ error: 'Binary chunk exceeds 1 MB maximum chunk size.' });
          return;
        }
      } else {
        const parsed = chunkSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid chunk payload.' });
          return;
        }
        rawBytes = Buffer.from(parsed.data.dataBase64, 'base64');
        declaredSha = parsed.data.chunkSha256.trim().toLowerCase();
      }

      const dbUser = await resolveDbUser(req);
      if (claims.userId !== dbUser.id) {
        res.status(403).json({ error: 'Forbidden: upload token belongs to another user.' });
        return;
      }

      if (claims.orgId) {
        const membership = await verifyOrgMembership(dbUser.id, claims.orgId, 'org:read');
        if (!membership || !canUploadOrgFile(membership.roleKey)) {
          res.status(403).json({ error: 'Forbidden: insufficient organization permission for chunk upload.' });
          return;
        }
      }

      const [fileRow] = await db
        .select()
        .from(storedFiles)
        .where(findScopedFileCondition(dbUser.id, claims.orgId, fileKey))
        .limit(1);

      if (!fileRow) {
        res.status(404).json({ error: 'Upload session not found.' });
        return;
      }

      const targetVersion = claims.version ?? fileRow.activeVersion;
      const isStaging = fileRow.status === 'ready' && fileRow.stagingVersion === targetVersion;
      const isInitial = fileRow.status !== 'ready' && fileRow.activeVersion === targetVersion;

      if (fileRow.status === 'ready' && targetVersion === fileRow.activeVersion) {
        // Idempotent retry on already-verified active file: don't overwrite verified chunks
        res.json({
          ok: true,
          chunkIndex,
          version: targetVersion,
          uploadedChunks: fileRow.uploadedChunks,
          keyVersion: fileRow.keyVersion,
          alreadyReady: true,
        });
        return;
      }

      if (!isStaging && !isInitial) {
        res.status(409).json({
          error: 'Upload session version is stale because a newer replacement started. Re-initialize the upload.',
        });
        return;
      }

      const expectedTotalChunks = isStaging
        ? (fileRow.stagingTotalChunks ?? fileRow.totalChunks)
        : fileRow.totalChunks;
      if (chunkIndex >= expectedTotalChunks) {
        res.status(400).json({ error: 'Chunk index exceeds declared chunk count.' });
        return;
      }

      const actualSha = computeBytesSha256(rawBytes);
      if (declaredSha.length === 64 && actualSha !== declaredSha) {
        res.status(400).json({ error: 'Chunk integrity check failed: checksum mismatch.' });
        return;
      }

      if (req.aborted || res.writableEnded) {
        return;
      }

      const envelope = encryptBytesEnvelope(rawBytes);
      const encryptedPayload = JSON.stringify(envelope);

      await db
        .insert(storedFileChunks)
        .values({
          storedFileId: fileRow.id,
          version: targetVersion,
          chunkIndex,
          encryptedPayload,
          chunkSha256: actualSha,
          sizeBytes: rawBytes.byteLength,
        })
        .onConflictDoUpdate({
          target: [storedFileChunks.storedFileId, storedFileChunks.version, storedFileChunks.chunkIndex],
          set: {
            encryptedPayload,
            chunkSha256: actualSha,
            sizeBytes: rawBytes.byteLength,
          },
        });

      const [stats] = await db
        .select({
          cnt: sql<number>`COUNT(*)`,
          encBytes: sql<number>`COALESCE(SUM(LENGTH(${storedFileChunks.encryptedPayload})), 0)`,
        })
        .from(storedFileChunks)
        .where(
          and(
            eq(storedFileChunks.storedFileId, fileRow.id),
            eq(storedFileChunks.version, targetVersion),
          ),
        );
      const uploadedCount = Number(stats?.cnt ?? 0);
      const encryptedSizeBytes = Number(stats?.encBytes ?? 0);

      if (isStaging) {
        await db
          .update(storedFiles)
          .set({
            stagingUploadedChunks: uploadedCount,
            stagingEncryptedSizeBytes: encryptedSizeBytes,
            stagingKeyVersion: envelope.keyVersion,
            updatedAt: new Date(),
          })
          .where(eq(storedFiles.id, fileRow.id));
      } else {
        await db
          .update(storedFiles)
          .set({
            uploadedChunks: uploadedCount,
            encryptedSizeBytes,
            keyVersion: envelope.keyVersion,
            updatedAt: new Date(),
          })
          .where(eq(storedFiles.id, fileRow.id));
      }

      res.json({
        ok: true,
        chunkIndex,
        version: targetVersion,
        isReplacement: isStaging,
        uploadedChunks: uploadedCount,
        keyVersion: envelope.keyVersion,
      });
    } catch (error) {
      handleStorageError(res, error, 'Failed to encrypt and save chunk.', 'Chunk upload error');
    }
  },
);

/**
 * POST /api/storage/finalize/:fileKey
 * Sequentially decrypts and SHA-256 verifies chunks with bounded memory (~1 MB peak per file),
 * then atomically activates the verified version inside a transaction. Old chunks are deleted
 * ONLY AFTER successful activation.
 */
fileStorageRouter.post('/finalize/:fileKey', requireAuth, async (req: AuthRequest, res) => {
  const fileKey = String(req.params['fileKey'] ?? '');
  const rawOrgId = req.body?.orgId ? Number(req.body.orgId) : null;

  if (!heavyOpLimiter.tryAcquire()) {
    res.setHeader('Retry-After', '5');
    res.status(429).json({ error: 'Server is busy verifying other large files. Please retry in a few seconds.' });
    return;
  }

  try {
    assertMasterKeyConfigured();

    const dbUser = await resolveDbUser(req);
    const verifiedOrgId = rawOrgId && Number.isInteger(rawOrgId) && rawOrgId > 0 ? rawOrgId : null;
    if (verifiedOrgId) {
      const membership = await verifyOrgMembership(dbUser.id, verifiedOrgId, 'org:read');
      if (!membership || !canUploadOrgFile(membership.roleKey)) {
        res.status(403).json({ error: 'Forbidden: insufficient organization permission to finalize upload.' });
        return;
      }
    }

    const tokenHeader = String(req.headers['x-upload-token'] ?? '').trim();
    let tokenVersion: number | undefined;
    if (tokenHeader) {
      const claims = verifyStorageToken(tokenHeader, { fileKey, action: 'upload' });
      if (!claims || claims.userId !== dbUser.id || claims.orgId !== verifiedOrgId) {
        res.status(403).json({ error: 'Upload token is invalid or does not match this upload session.' });
        return;
      }
      tokenVersion = claims.version;
    }

    const [fileRow] = await db
      .select()
      .from(storedFiles)
      .where(findScopedFileCondition(dbUser.id, verifiedOrgId, fileKey))
      .limit(1);

    if (!fileRow) {
      res.status(404).json({ error: 'File upload record not found.' });
      return;
    }

    const targetVersion = tokenVersion ?? fileRow.stagingVersion ?? fileRow.activeVersion;
    const isStaging = fileRow.status === 'ready' && fileRow.stagingVersion === targetVersion;

    // Already verified active version (idempotent finalize)
    if (fileRow.status === 'ready' && targetVersion === fileRow.activeVersion) {
      res.json({
        ok: true,
        fileKey: fileRow.fileKey,
        version: fileRow.activeVersion,
        sha256Hash: fileRow.sha256Hash,
        sizeBytes: fileRow.sizeBytes,
        keyVersion: fileRow.keyVersion,
        verifiedAt: fileRow.verifiedAt?.toISOString() ?? new Date().toISOString(),
        alreadyReady: true,
      });
      return;
    }

    if (!isStaging && targetVersion !== fileRow.activeVersion) {
      res.status(409).json({
        error: 'Upload version is stale because another replacement started. Please retry.',
      });
      return;
    }

    const expectedTotalChunks = isStaging
      ? (fileRow.stagingTotalChunks ?? 1)
      : fileRow.totalChunks;
    const expectedHash = isStaging
      ? (fileRow.stagingSha256Hash ?? '')
      : fileRow.sha256Hash;

    const chunkIndices = await listChunkIndices(fileRow.id, targetVersion);
    if (chunkIndices.length < expectedTotalChunks) {
      res.status(409).json({
        error: `Upload incomplete (${chunkIndices.length}/${expectedTotalChunks} chunks received). Retry to resume.`,
        received: chunkIndices.length,
        expected: expectedTotalChunks,
      });
      return;
    }

    const integrity = await verifyChunksIntegrityStreaming(
      chunkIndices,
      expectedHash,
      (idx) => fetchSingleChunk(fileRow.id, targetVersion, idx),
      (encryptedPayload) => decryptBytesEnvelope(JSON.parse(encryptedPayload) as EnvelopePayload),
    );

    if (!integrity.ok) {
      if (isStaging) {
        // Preserve the existing verified 'ready' file completely intact; discard only broken staging version
        await clearStagingMetadata(fileRow.id, targetVersion);
      } else {
        await db
          .update(storedFiles)
          .set({ status: 'corrupted', updatedAt: new Date() })
          .where(eq(storedFiles.id, fileRow.id));
      }
      res.status(422).json({
        error: `Full-file integrity verification failed (${integrity.reason ?? 'checksum mismatch'}). ${
          isStaging ? 'Previous verified file was preserved.' : 'Upload rejected.'
        }`,
      });
      return;
    }

    const verifiedAt = new Date();
    const promotedKeyVersion = isStaging
      ? (fileRow.stagingKeyVersion ?? fileRow.keyVersion)
      : fileRow.keyVersion;

    await db.transaction(async (tx) => {
      if (isStaging) {
        await tx
          .update(storedFiles)
          .set({
            activeVersion: targetVersion,
            filename: fileRow.stagingFilename ?? fileRow.filename,
            mimeType: fileRow.stagingMimeType ?? fileRow.mimeType,
            nodeType: fileRow.stagingNodeType ?? fileRow.nodeType,
            parentKey: fileRow.stagingParentKey,
            sizeBytes: integrity.totalBytes,
            encryptedSizeBytes: fileRow.stagingEncryptedSizeBytes,
            sha256Hash: integrity.actualHash,
            keyVersion: promotedKeyVersion,
            totalChunks: expectedTotalChunks,
            uploadedChunks: chunkIndices.length,
            isWallpaper: fileRow.stagingIsWallpaper ?? fileRow.isWallpaper,
            status: 'ready',
            stagingVersion: null,
            stagingFilename: null,
            stagingMimeType: null,
            stagingNodeType: null,
            stagingParentKey: null,
            stagingSizeBytes: null,
            stagingSha256Hash: null,
            stagingTotalChunks: null,
            stagingUploadedChunks: 0,
            stagingEncryptedSizeBytes: 0,
            stagingKeyVersion: null,
            stagingIsWallpaper: null,
            verifiedAt,
            updatedAt: verifiedAt,
          })
          .where(eq(storedFiles.id, fileRow.id));
      } else {
        await tx
          .update(storedFiles)
          .set({
            status: 'ready',
            sha256Hash: integrity.actualHash,
            sizeBytes: integrity.totalBytes,
            uploadedChunks: chunkIndices.length,
            verifiedAt,
            updatedAt: verifiedAt,
          })
          .where(eq(storedFiles.id, fileRow.id));
      }
    });

    // Delete old version chunks ONLY AFTER the new version has been atomically activated!
    await db
      .delete(storedFileChunks)
      .where(
        and(
          eq(storedFileChunks.storedFileId, fileRow.id),
          ne(storedFileChunks.version, targetVersion),
        ),
      );

    res.json({
      ok: true,
      fileKey: fileRow.fileKey,
      version: targetVersion,
      sha256Hash: integrity.actualHash,
      sizeBytes: integrity.totalBytes,
      keyVersion: promotedKeyVersion,
      verifiedAt: verifiedAt.toISOString(),
    });
  } catch (error) {
    handleStorageError(res, error, 'Failed to verify and finalize encrypted upload.', 'Finalize upload error');
  } finally {
    heavyOpLimiter.release();
  }
});

/**
 * GET /api/storage/files/:fileKey/download-token
 * Authorizes ownership or org membership and issues a short-lived signed download URL (5 min TTL).
 */
fileStorageRouter.get('/files/:fileKey/download-token', requireAuth, async (req: AuthRequest, res) => {
  const fileKey = String(req.params['fileKey'] ?? '');
  try {
    assertMasterKeyConfigured();
    const dbUser = await resolveDbUser(req);
    const rawOrgId = req.query['orgId'] ? Number(req.query['orgId']) : null;
    const verifiedOrgId = rawOrgId && Number.isInteger(rawOrgId) && rawOrgId > 0 ? rawOrgId : null;

    const [fileRow] = await db
      .select()
      .from(storedFiles)
      .where(findScopedFileCondition(dbUser.id, verifiedOrgId, fileKey))
      .limit(1);

    if (!fileRow) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    const allowed = await authorizeFileAccess(dbUser.id, fileRow, 'org:read');
    if (!allowed) {
      res.status(403).json({ error: 'Forbidden: you do not have access to this file.' });
      return;
    }

    const token = signStorageToken({
      fileKey: fileRow.fileKey,
      userId: fileRow.ownerUserId,
      orgId: fileRow.orgId,
      action: 'download',
      version: fileRow.activeVersion,
    });

    res.json({
      downloadUrl: `/api/storage/files/${encodeURIComponent(fileRow.fileKey)}/download?token=${encodeURIComponent(token)}`,
      expiresInSeconds: 300,
      sha256Hash: fileRow.sha256Hash,
      sizeBytes: fileRow.sizeBytes,
      filename: fileRow.filename,
      version: fileRow.activeVersion,
    });
  } catch (error) {
    handleStorageError(res, error, 'Unable to authorize file download.', 'Download token error');
  }
});

/**
 * GET /api/storage/files/:fileKey/download?token=...
 * Verifies full-file integrity in bounded memory (~1 MB peak), then streams decrypted chunks
 * sequentially with backpressure and disconnect cancellation.
 */
fileStorageRouter.get('/files/:fileKey/download', async (req, res) => {
  const fileKey = String(req.params['fileKey'] ?? '');
  const token = String(req.query['token'] ?? '');

  if (!heavyOpLimiter.tryAcquire()) {
    res.setHeader('Retry-After', '5');
    res.status(429).json({ error: 'Server is busy serving other large downloads. Please retry shortly.' });
    return;
  }

  let aborted = false;
  const onClose = () => {
    aborted = true;
  };
  req.once('close', onClose);

  try {
    assertMasterKeyConfigured();
    const claims = verifyStorageToken(token, { fileKey, action: 'download' });
    if (!claims) {
      res.status(403).json({ error: 'Download link is missing, invalid, or expired.' });
      return;
    }

    const [fileRow] = await db
      .select()
      .from(storedFiles)
      .where(findScopedFileCondition(claims.userId, claims.orgId, fileKey))
      .limit(1);

    if (!fileRow || fileRow.status !== 'ready') {
      res.status(404).json({ error: 'Cloud file is not available.' });
      return;
    }

    const serveVersion = fileRow.activeVersion;
    const chunkIndices = await listChunkIndices(fileRow.id, serveVersion);
    if (chunkIndices.length === 0) {
      res.status(404).json({ error: 'Cloud file data is missing.' });
      return;
    }

    // Pass 1: Bounded-memory full-file integrity check before streaming a single byte to client
    const integrity = await verifyChunksIntegrityStreaming(
      chunkIndices,
      fileRow.sha256Hash,
      (idx) => {
        if (aborted) return Promise.resolve(null);
        return fetchSingleChunk(fileRow.id, serveVersion, idx);
      },
      (encryptedPayload) => decryptBytesEnvelope(JSON.parse(encryptedPayload) as EnvelopePayload),
    );
    if (aborted) return;

    if (!integrity.ok) {
      res.status(500).json({ error: 'Integrity check failed during cloud download.' });
      return;
    }

    const safeName = fileRow.filename.replace(/["\r\n]/g, '_');
    res.setHeader('Content-Type', fileRow.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('Content-Length', String(integrity.totalBytes));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-File-SHA256', integrity.actualHash);
    res.setHeader('X-File-Version', String(serveVersion));
    res.setHeader('Cache-Control', 'no-store');
    res.flushHeaders?.();

    // Pass 2: Stream one decrypted chunk at a time with backpressure + disconnect cancellation
    for (const idx of chunkIndices) {
      if (aborted || res.destroyed || res.writableEnded) return;
      const chunkRow = await fetchSingleChunk(fileRow.id, serveVersion, idx);
      if (!chunkRow) {
        res.destroy(new Error(`Missing chunk ${idx} during stream.`));
        return;
      }
      const plainBytes = decryptBytesEnvelope(JSON.parse(chunkRow.encryptedPayload) as EnvelopePayload);
      await writeChunkWithBackpressure(res, plainBytes);
    }

    if (!res.writableEnded && !res.destroyed) {
      res.end();
    }
  } catch (error) {
    handleStorageError(res, error, 'Failed to decrypt and download file.', 'Cloud download error');
  } finally {
    req.removeListener('close', onClose);
    heavyOpLimiter.release();
  }
});

/**
 * POST /api/storage/backup/verify
 * Bounded-memory sequential decryption & SHA-256 integrity verification for all ready files.
 */
fileStorageRouter.post('/backup/verify', requireAuth, async (req: AuthRequest, res) => {
  if (!heavyOpLimiter.tryAcquire()) {
    res.setHeader('Retry-After', '5');
    res.status(429).json({ error: 'Server is busy verifying backups. Please retry shortly.' });
    return;
  }

  try {
    assertMasterKeyConfigured();
    const dbUser = await resolveDbUser(req);
    const rawOrgId = req.body?.orgId ? Number(req.body.orgId) : null;
    let rows: Array<typeof storedFiles.$inferSelect>;
    if (rawOrgId && Number.isInteger(rawOrgId) && rawOrgId > 0) {
      const m = await verifyOrgMembership(dbUser.id, rawOrgId, 'org:read');
      if (!m) {
        res.status(403).json({ error: 'Forbidden: organization access denied.' });
        return;
      }
      rows = await db.select().from(storedFiles).where(eq(storedFiles.orgId, rawOrgId));
    } else {
      rows = await db
        .select()
        .from(storedFiles)
        .where(and(eq(storedFiles.ownerUserId, dbUser.id), isNull(storedFiles.orgId)));
    }

    let verifiedCount = 0;
    let failedCount = 0;
    const failures: Array<{ fileKey: string; filename: string; reason: string }> = [];

    for (const fileRow of rows.filter((r) => r.status === 'ready')) {
      try {
        const chunkIndices = await listChunkIndices(fileRow.id, fileRow.activeVersion);
        if (chunkIndices.length < fileRow.totalChunks) {
          failedCount++;
          failures.push({
            fileKey: fileRow.fileKey,
            filename: fileRow.filename,
            reason: `Incomplete chunks (${chunkIndices.length}/${fileRow.totalChunks})`,
          });
          continue;
        }
        const integrity = await verifyChunksIntegrityStreaming(
          chunkIndices,
          fileRow.sha256Hash,
          (idx) => fetchSingleChunk(fileRow.id, fileRow.activeVersion, idx),
          (encryptedPayload) => decryptBytesEnvelope(JSON.parse(encryptedPayload) as EnvelopePayload),
        );
        if (!integrity.ok) {
          failedCount++;
          failures.push({
            fileKey: fileRow.fileKey,
            filename: fileRow.filename,
            reason: integrity.reason ?? 'Checksum mismatch',
          });
        } else {
          verifiedCount++;
          await db.update(storedFiles).set({ verifiedAt: new Date() }).where(eq(storedFiles.id, fileRow.id));
        }
      } catch (err) {
        if (isEncryptionKeyError(err)) throw err;
        failedCount++;
        failures.push({
          fileKey: fileRow.fileKey,
          filename: fileRow.filename,
          reason: 'Decryption failed (check WORKSPACE_MASTER_KEY)',
        });
      }
    }

    res.json({
      ok: failedCount === 0,
      verifiedCount,
      failedCount,
      failures,
      verifiedAt: new Date().toISOString(),
    });
  } catch (error) {
    handleStorageError(res, error, 'Unable to verify cloud backups.', 'Backup verify error');
  } finally {
    heavyOpLimiter.release();
  }
});

/**
 * DELETE /api/storage/files/:fileKey
 * Enforces owner/org authorization and wallpaper reference protection unless force=true.
 */
fileStorageRouter.delete('/files/:fileKey', requireAuth, async (req: AuthRequest, res) => {
  const fileKey = String(req.params['fileKey'] ?? '');
  const force = req.query['force'] === 'true';
  const rawOrgId = req.query['orgId'] ? Number(req.query['orgId']) : null;
  try {
    const dbUser = await resolveDbUser(req);
    const verifiedOrgId = rawOrgId && Number.isInteger(rawOrgId) && rawOrgId > 0 ? rawOrgId : null;
    const [fileRow] = await db
      .select()
      .from(storedFiles)
      .where(findScopedFileCondition(dbUser.id, verifiedOrgId, fileKey))
      .limit(1);

    if (!fileRow) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const allowed = await authorizeFileAccess(dbUser.id, fileRow, 'org:delete');
    if (!allowed) {
      res.status(403).json({ error: 'Forbidden: insufficient permission to delete this file.' });
      return;
    }
    if (fileRow.isWallpaper && !force) {
      res.status(409).json({
        error: 'This file is referenced as an active wallpaper. Unselect it or confirm forced deletion.',
      });
      return;
    }
    await db.delete(storedFiles).where(eq(storedFiles.id, fileRow.id));
    res.json({ ok: true, fileKey });
  } catch (error) {
    handleStorageError(res, error, 'Failed to delete cloud file.', 'Delete cloud file error');
  }
});
