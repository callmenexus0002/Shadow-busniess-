import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  assertMasterKeyConfigured,
  decryptBytesEnvelope,
  decryptEnvelope,
  encryptBytesEnvelope,
  encryptEnvelope,
  getActiveKeyVersion,
  isDevEphemeralFallbackActive,
  isEncryptionKeyError,
  resetDevKeyStateForTest,
  rotateEnvelopeKey,
  signStorageToken,
  validateMasterKeyConfig,
  verifyStorageToken,
} from '../src/lib/encryption.ts';
import {
  createConcurrencyLimiter,
  didBackupVerifySucceed,
  nextSyncAttemptCount,
  planUploadVersion,
  runWithConcurrency,
  verifyChunksIntegrityStreaming,
} from '../src/lib/storageConcurrency.ts';

function withEnv(vars: Record<string, string | undefined>, fn: () => void): void {
  const prev: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) {
    prev[key] = process.env[key];
    if (vars[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = vars[key];
    }
  }
  try {
    fn();
  } finally {
    for (const key of Object.keys(vars)) {
      if (prev[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prev[key];
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 1. Encryption Key Safety
// ---------------------------------------------------------------------------

test('production rejects missing WORKSPACE_MASTER_KEY across encryption and token APIs', () => {
  withEnv(
    {
      NODE_ENV: 'production',
      WORKSPACE_MASTER_KEY: undefined,
      WORKSPACE_MASTER_KEY_VERSION: undefined,
    },
    () => {
      resetDevKeyStateForTest();
      const status = validateMasterKeyConfig();
      assert.equal(status.valid, false);
      assert.equal(status.ephemeralDevAllowed, false);
      assert.equal(status.code, 'MASTER_KEY_MISSING');
      assert.equal(isDevEphemeralFallbackActive(), false);
      assert.equal(getActiveKeyVersion(), 'invalid-key');

      assert.throws(
        () => assertMasterKeyConfigured(),
        (err) => isEncryptionKeyError(err) && err.status === 503 && err.code === 'MASTER_KEY_MISSING',
      );
      assert.throws(
        () => encryptEnvelope('secret-payload'),
        (err) => isEncryptionKeyError(err) && err.status === 503,
      );
      assert.throws(
        () => encryptBytesEnvelope(Buffer.from('binary-data')),
        (err) => isEncryptionKeyError(err) && err.status === 503,
      );
      assert.throws(
        () =>
          signStorageToken({
            fileKey: 'file-1',
            userId: 1,
            orgId: null,
            action: 'upload',
            version: 1,
          }),
        (err) => isEncryptionKeyError(err) && err.status === 503,
      );
    },
  );
});

test('invalid short WORKSPACE_MASTER_KEY is rejected in both dev and production', () => {
  for (const nodeEnv of ['development', 'production']) {
    withEnv(
      {
        NODE_ENV: nodeEnv,
        WORKSPACE_MASTER_KEY: 'too-short',
      },
      () => {
        resetDevKeyStateForTest();
        const status = validateMasterKeyConfig();
        assert.equal(status.valid, false);
        assert.equal(status.code, 'MASTER_KEY_INVALID');
        assert.equal(getActiveKeyVersion(), 'invalid-key');
        assert.throws(
          () => encryptEnvelope('hello'),
          (err) => isEncryptionKeyError(err) && err.code === 'MASTER_KEY_INVALID' && err.status === 503,
        );
      },
    );
  }
});

test('dev mode with unset key allows ephemeral fallback with explicit warning', () => {
  withEnv(
    {
      NODE_ENV: 'development',
      WORKSPACE_MASTER_KEY: undefined,
    },
    () => {
      resetDevKeyStateForTest();
      const status = validateMasterKeyConfig();
      assert.equal(status.valid, true);
      assert.equal(status.ephemeralDevAllowed, true);
      assert.match(status.warning ?? '', /DEV MODE WARNING/i);
      assert.equal(isDevEphemeralFallbackActive(), true);
      assert.equal(getActiveKeyVersion(), 'ephemeral-dev');

      const env = encryptEnvelope('dev-only');
      assert.equal(env.keyVersion, 'ephemeral-dev');
      assert.equal(decryptEnvelope(env), 'dev-only');
    },
  );
});

test('encrypted payloads survive simulated server restart and key rotation', () => {
  const keyV1 = 'shadow-legion-master-key-v1-abcdefghijklmnopqrstuvwxyz';
  const keyV2 = 'shadow-legion-master-key-v2-0123456789abcdefghijklmnop';
  let envelopeV1!: ReturnType<typeof encryptEnvelope>;
  let bytesEnvV1!: ReturnType<typeof encryptBytesEnvelope>;

  withEnv(
    {
      NODE_ENV: 'production',
      WORKSPACE_MASTER_KEY: keyV1,
      WORKSPACE_MASTER_KEY_VERSION: 'prod-v1',
      WORKSPACE_MASTER_KEY_PREVIOUS: undefined,
      WORKSPACE_MASTER_KEY_PREVIOUS_VERSION: undefined,
    },
    () => {
      envelopeV1 = encryptEnvelope('persistent-record-payload');
      bytesEnvV1 = encryptBytesEnvelope(Buffer.from('important-binary-backup'));
      assert.equal(envelopeV1.keyVersion, 'prod-v1');
    },
  );

  // Simulate process restart clearing any in-memory state
  resetDevKeyStateForTest();

  withEnv(
    {
      NODE_ENV: 'production',
      WORKSPACE_MASTER_KEY: keyV1,
      WORKSPACE_MASTER_KEY_VERSION: 'prod-v1',
    },
    () => {
      assert.equal(decryptEnvelope(envelopeV1), 'persistent-record-payload');
      assert.equal(decryptBytesEnvelope(bytesEnvV1).toString('utf8'), 'important-binary-backup');
    },
  );

  // Rotate primary key to prod-v2 while keeping prod-v1 as previous key
  withEnv(
    {
      NODE_ENV: 'production',
      WORKSPACE_MASTER_KEY: keyV2,
      WORKSPACE_MASTER_KEY_VERSION: 'prod-v2',
      WORKSPACE_MASTER_KEY_PREVIOUS: keyV1,
      WORKSPACE_MASTER_KEY_PREVIOUS_VERSION: 'prod-v1',
    },
    () => {
      assert.equal(decryptEnvelope(envelopeV1), 'persistent-record-payload');
      assert.equal(decryptBytesEnvelope(bytesEnvV1).toString('utf8'), 'important-binary-backup');

      const rotated = rotateEnvelopeKey(envelopeV1, keyV1, keyV2, 'prod-v2');
      assert.equal(rotated.keyVersion, 'prod-v2');
      assert.equal(decryptEnvelope(rotated), 'persistent-record-payload');
    },
  );
});

// ---------------------------------------------------------------------------
// 2. Safe Cloud File Replacement & Versioned Tokens
// ---------------------------------------------------------------------------

test('planUploadVersion never destroys verified ready chunks during replacement', () => {
  const initial = planUploadVersion(null, { sha256Hash: 'a'.repeat(64), sizeBytes: 100 });
  assert.deepEqual(initial, {
    mode: 'initial_upload',
    targetVersion: 1,
    clearTargetChunks: false,
    isStaging: false,
    preserveActiveReady: false,
  });

  const readyExisting = {
    status: 'ready',
    activeVersion: 3,
    sha256Hash: 'a'.repeat(64),
    sizeBytes: 100,
    stagingVersion: null,
    stagingSha256Hash: null,
    stagingSizeBytes: null,
  };

  // Same hash/size reuses active ready file untouched
  const reuse = planUploadVersion(readyExisting, { sha256Hash: 'a'.repeat(64), sizeBytes: 100 });
  assert.equal(reuse.mode, 'reuse_ready');
  assert.equal(reuse.targetVersion, 3);
  assert.equal(reuse.clearTargetChunks, false);
  assert.equal(reuse.preserveActiveReady, true);

  // Replacement with new content stages into activeVersion + 1
  const replace = planUploadVersion(readyExisting, { sha256Hash: 'b'.repeat(64), sizeBytes: 250 });
  assert.equal(replace.mode, 'stage_replacement');
  assert.equal(replace.targetVersion, 4);
  assert.equal(replace.isStaging, true);
  assert.equal(replace.preserveActiveReady, true);
  assert.equal(replace.clearTargetChunks, true);

  // Resuming the same interrupted replacement keeps staged chunks
  const resumeReplace = planUploadVersion(
    {
      ...readyExisting,
      stagingVersion: 4,
      stagingSha256Hash: 'b'.repeat(64),
      stagingSizeBytes: 250,
    },
    { sha256Hash: 'b'.repeat(64), sizeBytes: 250 },
  );
  assert.equal(resumeReplace.mode, 'stage_replacement');
  assert.equal(resumeReplace.targetVersion, 4);
  assert.equal(resumeReplace.clearTargetChunks, false);
  assert.equal(resumeReplace.preserveActiveReady, true);
});

test('signed upload tokens bind strictly to upload version, fileKey, and action', () => {
  withEnv(
    {
      NODE_ENV: 'production',
      WORKSPACE_MASTER_KEY: 'shadow-legion-token-signing-test-key-123456',
    },
    () => {
      const token = signStorageToken({
        fileKey: 'org-report.pdf',
        userId: 7,
        orgId: 42,
        action: 'upload',
        version: 2,
      });
      const verified = verifyStorageToken(token, { fileKey: 'org-report.pdf', action: 'upload' });
      assert.ok(verified);
      assert.equal(verified.version, 2);
      assert.equal(verified.orgId, 42);
      assert.equal(verified.userId, 7);

      assert.equal(verifyStorageToken(token, { fileKey: 'other.pdf', action: 'upload' }), null);
      assert.equal(verifyStorageToken(token, { fileKey: 'org-report.pdf', action: 'download' }), null);
      assert.equal(verifyStorageToken(`${token}x`, { fileKey: 'org-report.pdf', action: 'upload' }), null);
    },
  );
});

// ---------------------------------------------------------------------------
// 3. Large File Streaming Integrity & Concurrency Limits
// ---------------------------------------------------------------------------

test('verifyChunksIntegrityStreaming verifies multi-chunk payloads sequentially and detects tampering', async () => {
  const secret = 'shadow-legion-streaming-test-key-987654321';
  const chunks: Buffer[] = [];
  for (let i = 0; i < 6; i++) {
    chunks.push(Buffer.alloc(128 * 1024, i + 10));
  }
  const fullHasher = createHash('sha256');
  const stored = chunks.map((buf, idx) => {
    fullHasher.update(buf);
    const env = encryptBytesEnvelope(buf, secret, 'test-v1');
    return {
      chunkIndex: idx,
      encryptedPayload: JSON.stringify(env),
      chunkSha256: createHash('sha256').update(buf).digest('hex'),
    };
  });
  const expectedFullHash = fullHasher.digest('hex');

  const indicesFetched: number[] = [];
  const res = await verifyChunksIntegrityStreaming(
    stored.map((s) => s.chunkIndex),
    expectedFullHash,
    async (idx) => {
      indicesFetched.push(idx);
      return stored[idx] ?? null;
    },
    (payload) => decryptBytesEnvelope(JSON.parse(payload), secret),
  );
  assert.equal(res.ok, true);
  assert.equal(res.actualHash, expectedFullHash);
  assert.equal(res.totalBytes, 6 * 128 * 1024);
  assert.deepEqual(indicesFetched, [0, 1, 2, 3, 4, 5]);

  // Tampered chunk SHA must fail cleanly
  const tampered = [...stored];
  tampered[2] = { ...tampered[2], chunkSha256: '0'.repeat(64) };
  const badChunkRes = await verifyChunksIntegrityStreaming(
    tampered.map((s) => s.chunkIndex),
    expectedFullHash,
    async (idx) => tampered[idx] ?? null,
    (payload) => decryptBytesEnvelope(JSON.parse(payload), secret),
  );
  assert.equal(badChunkRes.ok, false);
  assert.match(badChunkRes.reason ?? '', /Chunk 2 SHA-256 mismatch/);

  // Wrong full-file SHA must fail cleanly
  const badFullRes = await verifyChunksIntegrityStreaming(
    stored.map((s) => s.chunkIndex),
    'f'.repeat(64),
    async (idx) => stored[idx] ?? null,
    (payload) => decryptBytesEnvelope(JSON.parse(payload), secret),
  );
  assert.equal(badFullRes.ok, false);
  assert.match(badFullRes.reason ?? '', /Full-file SHA-256 integrity mismatch/);
});

test('concurrency limiter and bounded runner enforce limits strictly', async () => {
  const limiter = createConcurrencyLimiter(3);
  assert.equal(limiter.tryAcquire(), true);
  assert.equal(limiter.tryAcquire(), true);
  assert.equal(limiter.tryAcquire(), true);
  assert.equal(limiter.tryAcquire(), false);
  assert.equal(limiter.activeCount(), 3);
  limiter.release();
  assert.equal(limiter.activeCount(), 2);
  assert.equal(limiter.tryAcquire(), true);
  limiter.release();
  limiter.release();
  limiter.release();
  assert.equal(limiter.activeCount(), 0);

  let inFlight = 0;
  let maxInFlight = 0;
  const output = await runWithConcurrency([10, 20, 30, 40, 50], 2, async (n) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 10));
    inFlight--;
    return n * 2;
  });
  assert.equal(maxInFlight, 2);
  assert.deepEqual(output, [20, 40, 60, 80, 100]);
});

// ---------------------------------------------------------------------------
// 4. Sync Error Visibility & Retry Accounting
// ---------------------------------------------------------------------------

test('sync attempt counter increments and backup verify checks server failedCount strictly', () => {
  assert.equal(nextSyncAttemptCount(undefined), 1);
  assert.equal(nextSyncAttemptCount(0), 1);
  assert.equal(nextSyncAttemptCount(1), 2);
  assert.equal(nextSyncAttemptCount(4), 5);

  // Exact match with server response schema { ok, verifiedCount, failedCount }
  assert.equal(didBackupVerifySucceed(0, true, { ok: true, failedCount: 0 }), true);
  assert.equal(didBackupVerifySucceed(0, true, { ok: false, failedCount: 2 }), false);
  assert.equal(didBackupVerifySucceed(0, true, { ok: true, failedCount: 1 }), false);
  // Regression guard against old `verifyJson.failed === 0` bug
  assert.equal(
    didBackupVerifySucceed(0, true, { ok: true } as unknown as { ok: boolean; failedCount: number }),
    false,
  );
  assert.equal(didBackupVerifySucceed(1, true, { ok: true, failedCount: 0 }), false);
  assert.equal(didBackupVerifySucceed(0, false, { ok: true, failedCount: 0 }), false);
  assert.equal(didBackupVerifySucceed(0, true, null), false);
});
