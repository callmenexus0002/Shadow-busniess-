/**
 * Browser-native WebCrypto encryption helpers for user-initiated encrypted backups/exports.
 * Passphrases stay strictly in memory and are never persisted or transmitted.
 */
export interface ClientEncryptedExport {
  format: 'shadow-legion-encrypted-export-v1';
  algorithm: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltBase64: string;
  ivBase64: string;
  ciphertextBase64: string;
  sha256Hash: string;
  createdAt: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function encryptExportWithPassphrase(
  plaintextJson: string,
  passphrase: string,
): Promise<ClientEncryptedExport> {
  if (passphrase.length < 8) {
    throw new Error('Use a backup passphrase of at least 8 characters.');
  }
  const iterations = 150000;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plaintextJson),
  );
  return {
    format: 'shadow-legion-encrypted-export-v1',
    algorithm: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations,
    saltBase64: bytesToBase64(salt),
    ivBase64: bytesToBase64(iv),
    ciphertextBase64: bytesToBase64(new Uint8Array(encrypted)),
    sha256Hash: await sha256Hex(plaintextJson),
    createdAt: new Date().toISOString(),
  };
}

export async function decryptExportWithPassphrase(
  pkg: ClientEncryptedExport,
  passphrase: string,
): Promise<string> {
  const salt = base64ToBytes(pkg.saltBase64);
  const iv = base64ToBytes(pkg.ivBase64);
  const ciphertext = base64ToBytes(pkg.ciphertextBase64);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: pkg.iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ciphertext as BufferSource,
  );
  const plaintext = new TextDecoder().decode(decrypted);
  const digest = await sha256Hex(plaintext);
  if (digest !== pkg.sha256Hash) {
    throw new Error('Backup integrity check failed: checksum mismatch.');
  }
  return plaintext;
}
