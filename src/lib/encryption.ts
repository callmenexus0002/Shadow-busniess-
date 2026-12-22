import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export interface EnvelopePayload {
  ciphertextBase64: string;
  ivBase64: string;
  authTagBase64: string;
  wrappedDekBase64: string;
  wrappedDekIvBase64: string;
  wrappedDekTagBase64: string;
  keyVersion: string;
  sha256Hash: string;
  algorithm: 'AES-256-GCM';
}

const DEFAULT_KEY_VERSION = 'env-v1';
const MIN_MASTER_KEY_LENGTH = 16;

export type EncryptionKeyErrorCode = 'MASTER_KEY_MISSING' | 'MASTER_KEY_INVALID';

export class EncryptionKeyError extends Error {
  readonly status = 503;
  readonly code: EncryptionKeyErrorCode;

  constructor(code: EncryptionKeyErrorCode, message: string) {
    super(message);
    this.name = 'EncryptionKeyError';
    this.code = code;
  }
}

export function isEncryptionKeyError(err: unknown): err is EncryptionKeyError {
  return err instanceof EncryptionKeyError;
}

// Development-only process-scoped fallback ONLY when NODE_ENV !== 'production' and WORKSPACE_MASTER_KEY is completely unset.
let ephemeralFallbackKey: Buffer | null = null;
let devWarningEmitted = false;

export function isProductionEnv(): boolean {
  return process.env['NODE_ENV'] === 'production';
}

export interface MasterKeyValidationResult {
  configured: boolean;
  valid: boolean;
  ephemeralDevAllowed: boolean;
  code?: EncryptionKeyErrorCode;
  warning: string | null;
}

export function validateMasterKeyConfig(): MasterKeyValidationResult {
  const raw = process.env['WORKSPACE_MASTER_KEY'];
  const trimmed = typeof raw === 'string' ? raw.trim() : '';

  if (trimmed.length >= MIN_MASTER_KEY_LENGTH) {
    return {
      configured: true,
      valid: true,
      ephemeralDevAllowed: false,
      warning: null,
    };
  }

  if (trimmed.length > 0) {
    return {
      configured: false,
      valid: false,
      ephemeralDevAllowed: false,
      code: 'MASTER_KEY_INVALID',
      warning: `WORKSPACE_MASTER_KEY is invalid (must be at least ${MIN_MASTER_KEY_LENGTH} characters). Encryption-dependent operations are blocked until fixed.`,
    };
  }

  if (isProductionEnv()) {
    return {
      configured: false,
      valid: false,
      ephemeralDevAllowed: false,
      code: 'MASTER_KEY_MISSING',
      warning: 'WORKSPACE_MASTER_KEY is not configured in production. Cloud uploads, encrypted backups, and decryption are rejected.',
    };
  }

  return {
    configured: false,
    valid: true,
    ephemeralDevAllowed: true,
    warning:
      'DEV MODE WARNING: WORKSPACE_MASTER_KEY is unset. Using a temporary in-memory key that will be lost on server restart. Configure WORKSPACE_MASTER_KEY in Secrets for persistent storage.',
  };
}

export function isMasterKeyConfigured(): boolean {
  const raw = process.env['WORKSPACE_MASTER_KEY'];
  return typeof raw === 'string' && raw.trim().length >= MIN_MASTER_KEY_LENGTH;
}

export function isDevEphemeralFallbackActive(): boolean {
  return !isProductionEnv() && !process.env['WORKSPACE_MASTER_KEY']?.trim();
}

export function assertMasterKeyConfigured(): void {
  const check = validateMasterKeyConfig();
  if (!check.valid && check.code) {
    throw new EncryptionKeyError(check.code, check.warning ?? 'Encryption key is not properly configured.');
  }
}

export function resetDevKeyStateForTest(): void {
  ephemeralFallbackKey = null;
  devWarningEmitted = false;
}

export function getActiveKeyVersion(): string {
  const check = validateMasterKeyConfig();
  if (!check.valid) {
    return 'invalid-key';
  }
  const version = process.env['WORKSPACE_MASTER_KEY_VERSION']?.trim();
  if (check.configured) {
    return version && version.length <= 32 ? version : DEFAULT_KEY_VERSION;
  }
  return 'ephemeral-dev';
}

function deriveKeyFromSecret(secret: string, saltLabel: string): Buffer {
  // Deterministic 256-bit KEK derived via scrypt from server-side environment secret
  return scryptSync(secret, `shadow-legion-os:${saltLabel}`, 32);
}

function getKeyEncryptionKey(requestedVersion?: string): { key: Buffer; version: string; ephemeral: boolean } {
  const check = validateMasterKeyConfig();
  if (!check.valid && check.code) {
    throw new EncryptionKeyError(check.code, check.warning ?? 'Encryption key is missing or invalid.');
  }

  const primarySecret = process.env['WORKSPACE_MASTER_KEY']?.trim();
  const primaryVersion = getActiveKeyVersion();

  if (requestedVersion && requestedVersion !== primaryVersion) {
    const previousSecret = process.env['WORKSPACE_MASTER_KEY_PREVIOUS']?.trim();
    const previousVersion = process.env['WORKSPACE_MASTER_KEY_PREVIOUS_VERSION']?.trim();
    if (previousSecret && previousSecret.length >= MIN_MASTER_KEY_LENGTH && (!previousVersion || previousVersion === requestedVersion)) {
      return {
        key: deriveKeyFromSecret(previousSecret, requestedVersion),
        version: requestedVersion,
        ephemeral: false,
      };
    }
  }

  if (primarySecret && primarySecret.length >= MIN_MASTER_KEY_LENGTH) {
    return {
      key: deriveKeyFromSecret(primarySecret, primaryVersion),
      version: primaryVersion,
      ephemeral: false,
    };
  }

  if (!ephemeralFallbackKey) {
    ephemeralFallbackKey = randomBytes(32);
  }
  if (!devWarningEmitted) {
    devWarningEmitted = true;
    console.warn(
      '[SHADOW LEGION OS] SECURITY WARNING: WORKSPACE_MASTER_KEY is unset in non-production mode. ' +
        'Using an ephemeral process-only key. Data encrypted now CANNOT be decrypted after a server restart. ' +
        'Set WORKSPACE_MASTER_KEY (min 16 chars) in Secrets for persistent storage.',
    );
  }
  return { key: ephemeralFallbackKey, version: 'ephemeral-dev', ephemeral: true };
}

export function computeSha256(data: string): string {
  return createHash('sha256').update(data, 'utf8').digest('hex');
}

/**
 * Encrypts a UTF-8 JSON/text payload using AES-256-GCM envelope encryption:
 * 1. Generate unique random 256-bit Data Encryption Key (DEK) per record.
 * 2. Encrypt plaintext with DEK + random 12-byte IV -> ciphertext + auth tag.
 * 3. Wrap DEK with KEK derived strictly from server env WORKSPACE_MASTER_KEY.
 * 4. Record SHA-256 digest of plaintext for post-decrypt integrity verification.
 */
export function encryptEnvelope(
  plaintext: string,
  overrideSecret?: string,
  overrideVersion?: string,
): EnvelopePayload {
  const kek = overrideSecret
    ? { key: deriveKeyFromSecret(overrideSecret, overrideVersion || 'custom-v1'), version: overrideVersion || 'custom-v1' }
    : getKeyEncryptionKey();

  const dek = randomBytes(32);
  const dataIv = randomBytes(12);
  const dataCipher = createCipheriv('aes-256-gcm', dek, dataIv);
  const ciphertext = Buffer.concat([dataCipher.update(plaintext, 'utf8'), dataCipher.final()]);
  const dataTag = dataCipher.getAuthTag();

  const wrapIv = randomBytes(12);
  const wrapCipher = createCipheriv('aes-256-gcm', kek.key, wrapIv);
  const wrappedDek = Buffer.concat([wrapCipher.update(dek), wrapCipher.final()]);
  const wrapTag = wrapCipher.getAuthTag();

  return {
    ciphertextBase64: ciphertext.toString('base64'),
    ivBase64: dataIv.toString('base64'),
    authTagBase64: dataTag.toString('base64'),
    wrappedDekBase64: wrappedDek.toString('base64'),
    wrappedDekIvBase64: wrapIv.toString('base64'),
    wrappedDekTagBase64: wrapTag.toString('base64'),
    keyVersion: kek.version,
    sha256Hash: computeSha256(plaintext),
    algorithm: 'AES-256-GCM',
  };
}

/**
 * Decrypts and strictly authenticates an AES-256-GCM envelope payload.
 * Fails immediately if auth tag is tampered or SHA-256 hash mismatches.
 */
export function decryptEnvelope(
  envelope: EnvelopePayload,
  overrideSecret?: string,
): string {
  const kek = overrideSecret
    ? { key: deriveKeyFromSecret(overrideSecret, envelope.keyVersion), version: envelope.keyVersion }
    : getKeyEncryptionKey(envelope.keyVersion);

  const wrapDecipher = createDecipheriv(
    'aes-256-gcm',
    kek.key,
    Buffer.from(envelope.wrappedDekIvBase64, 'base64'),
  );
  wrapDecipher.setAuthTag(Buffer.from(envelope.wrappedDekTagBase64, 'base64'));
  const dek = Buffer.concat([
    wrapDecipher.update(Buffer.from(envelope.wrappedDekBase64, 'base64')),
    wrapDecipher.final(),
  ]);

  const dataDecipher = createDecipheriv(
    'aes-256-gcm',
    dek,
    Buffer.from(envelope.ivBase64, 'base64'),
  );
  dataDecipher.setAuthTag(Buffer.from(envelope.authTagBase64, 'base64'));
  const plaintext = Buffer.concat([
    dataDecipher.update(Buffer.from(envelope.ciphertextBase64, 'base64')),
    dataDecipher.final(),
  ]).toString('utf8');

  const actualHash = computeSha256(plaintext);
  if (actualHash !== envelope.sha256Hash) {
    throw new Error('Integrity verification failed: SHA-256 checksum mismatch.');
  }
  return plaintext;
}

/**
 * Re-wraps an encrypted envelope's DEK under a new master key (rotation without touching plaintext data at rest).
 */
export function rotateEnvelopeKey(
  envelope: EnvelopePayload,
  oldSecret: string,
  newSecret: string,
  newVersion: string,
): EnvelopePayload {
  const oldKek = deriveKeyFromSecret(oldSecret, envelope.keyVersion);
  const newKek = deriveKeyFromSecret(newSecret, newVersion);

  const unwrap = createDecipheriv(
    'aes-256-gcm',
    oldKek,
    Buffer.from(envelope.wrappedDekIvBase64, 'base64'),
  );
  unwrap.setAuthTag(Buffer.from(envelope.wrappedDekTagBase64, 'base64'));
  const dek = Buffer.concat([
    unwrap.update(Buffer.from(envelope.wrappedDekBase64, 'base64')),
    unwrap.final(),
  ]);

  const wrapIv = randomBytes(12);
  const rewrap = createCipheriv('aes-256-gcm', newKek, wrapIv);
  const wrappedDek = Buffer.concat([rewrap.update(dek), rewrap.final()]);
  const wrapTag = rewrap.getAuthTag();

  return {
    ...envelope,
    wrappedDekBase64: wrappedDek.toString('base64'),
    wrappedDekIvBase64: wrapIv.toString('base64'),
    wrappedDekTagBase64: wrapTag.toString('base64'),
    keyVersion: newVersion,
  };
}


export function computeBytesSha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Encrypts raw binary file bytes (image, PDF, video, audio, doc) using AES-256-GCM envelope encryption.
 * Each file/chunk gets a unique 256-bit DEK and random 12-byte IV, wrapped with the server KEK.
 */
export function encryptBytesEnvelope(
  rawBytes: Buffer,
  overrideSecret?: string,
  overrideVersion?: string,
): EnvelopePayload {
  const kek = overrideSecret
    ? { key: deriveKeyFromSecret(overrideSecret, overrideVersion || 'custom-v1'), version: overrideVersion || 'custom-v1' }
    : getKeyEncryptionKey();

  const dek = randomBytes(32);
  const dataIv = randomBytes(12);
  const dataCipher = createCipheriv('aes-256-gcm', dek, dataIv);
  const ciphertext = Buffer.concat([dataCipher.update(rawBytes), dataCipher.final()]);
  const dataTag = dataCipher.getAuthTag();

  const wrapIv = randomBytes(12);
  const wrapCipher = createCipheriv('aes-256-gcm', kek.key, wrapIv);
  const wrappedDek = Buffer.concat([wrapCipher.update(dek), wrapCipher.final()]);
  const wrapTag = wrapCipher.getAuthTag();

  return {
    ciphertextBase64: ciphertext.toString('base64'),
    ivBase64: dataIv.toString('base64'),
    authTagBase64: dataTag.toString('base64'),
    wrappedDekBase64: wrappedDek.toString('base64'),
    wrappedDekIvBase64: wrapIv.toString('base64'),
    wrappedDekTagBase64: wrapTag.toString('base64'),
    keyVersion: kek.version,
    sha256Hash: computeBytesSha256(rawBytes),
    algorithm: 'AES-256-GCM',
  };
}

/**
 * Decrypts and integrity-checks raw binary bytes from an AES-256-GCM envelope.
 */
export function decryptBytesEnvelope(
  envelope: EnvelopePayload,
  overrideSecret?: string,
): Buffer {
  const kek = overrideSecret
    ? { key: deriveKeyFromSecret(overrideSecret, envelope.keyVersion), version: envelope.keyVersion }
    : getKeyEncryptionKey(envelope.keyVersion);

  const wrapDecipher = createDecipheriv(
    'aes-256-gcm',
    kek.key,
    Buffer.from(envelope.wrappedDekIvBase64, 'base64'),
  );
  wrapDecipher.setAuthTag(Buffer.from(envelope.wrappedDekTagBase64, 'base64'));
  const dek = Buffer.concat([
    wrapDecipher.update(Buffer.from(envelope.wrappedDekBase64, 'base64')),
    wrapDecipher.final(),
  ]);

  const dataDecipher = createDecipheriv(
    'aes-256-gcm',
    dek,
    Buffer.from(envelope.ivBase64, 'base64'),
  );
  dataDecipher.setAuthTag(Buffer.from(envelope.authTagBase64, 'base64'));
  const plainBytes = Buffer.concat([
    dataDecipher.update(Buffer.from(envelope.ciphertextBase64, 'base64')),
    dataDecipher.final(),
  ]);

  const actualHash = computeBytesSha256(plainBytes);
  if (actualHash !== envelope.sha256Hash) {
    throw new Error('Integrity verification failed: binary SHA-256 checksum mismatch.');
  }
  return plainBytes;
}

export interface SignedStorageTokenClaims {
  fileKey: string;
  userId: number;
  orgId: number | null;
  action: 'upload' | 'download';
  version?: number;
  exp: number; // unix epoch ms
}

function getSigningKey(): Buffer {
  const kek = getKeyEncryptionKey();
  return createHmac('sha256', kek.key).update('shadow-legion-storage-url-signing').digest();
}

/**
 * Generates a short-lived HMAC-SHA256 signed URL token (default TTL: 5 minutes)
 * scoped strictly to one fileKey, userId, orgId, action, and optional upload version.
 */
export function signStorageToken(
  claims: Omit<SignedStorageTokenClaims, 'exp'>,
  ttlMs = 5 * 60 * 1000,
): string {
  const payload: SignedStorageTokenClaims = {
    ...claims,
    exp: Date.now() + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', getSigningKey()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyStorageToken(
  token: string,
  expected: { fileKey: string; action: 'upload' | 'download' },
): SignedStorageTokenClaims | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = createHmac('sha256', getSigningKey()).update(encoded).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedStorageTokenClaims;
    if (parsed.exp < Date.now()) return null;
    if (parsed.fileKey !== expected.fileKey || parsed.action !== expected.action) return null;
    return parsed;
  } catch (err) {
    if (isEncryptionKeyError(err)) throw err;
    return null;
  }
}

