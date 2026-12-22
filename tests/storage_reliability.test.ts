import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyStorageError,
  StorageError,
} from '../src/lib/idb.ts';
import {
  classifyFileNodeType,
  computeBlobSha256,
  dataUrlToBlob,
  detectDuplicateFile,
  isFileProtectedAsWallpaper,
  isTemporaryObjectUrl,
  mergeCloudAndLocalFiles,
} from '../src/lib/fileStorage.ts';
import {
  clampTrimWindow,
  MAX_WALLPAPER_DURATION_SEC,
} from '../src/lib/wallpaperVideo.ts';
import {
  computeBytesSha256,
  decryptBytesEnvelope,
  encryptBytesEnvelope,
  signStorageToken,
  verifyStorageToken,
} from '../src/lib/encryption.ts';
import type { CustomWallpaperConfig, OSFileNode } from '../src/types/os.ts';

function makeNode(overrides: Partial<OSFileNode> & { id: string; name: string }): OSFileNode {
  return {
    parentId: null,
    type: 'text',
    sizeBytes: 0,
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
    storageLocation: 'local_idb',
    ...overrides,
  };
}

test('classifyFileNodeType accurately maps images, PDFs, Office docs, audio, video, text, and binary', () => {
  assert.equal(classifyFileNodeType('photo.jpg', 'image/jpeg'), 'image');
  assert.equal(classifyFileNodeType('scan.webp', ''), 'image');
  assert.equal(classifyFileNodeType('invoice.pdf', 'application/pdf'), 'pdf');
  assert.equal(classifyFileNodeType('report.docx', ''), 'document');
  assert.equal(classifyFileNodeType('clip.mp4', 'video/mp4'), 'video');
  assert.equal(classifyFileNodeType('song.mp3', 'audio/mpeg'), 'audio');
  assert.equal(classifyFileNodeType('notes.md', 'text/markdown'), 'text');
  assert.equal(classifyFileNodeType('archive.bin', 'application/octet-stream'), 'binary');
});

test('isTemporaryObjectUrl catches dead blob: strings while allowing real paths/data URLs', () => {
  assert.equal(isTemporaryObjectUrl('blob:https://example.com/1234-5678'), true);
  assert.equal(isTemporaryObjectUrl('data:image/png;base64,iVBOR'), false);
  assert.equal(isTemporaryObjectUrl('/src/assets/wall.jpg'), false);
  assert.equal(isTemporaryObjectUrl(undefined), false);
});

test('computeBlobSha256 and dataUrlToBlob preserve binary integrity across round-trip', async () => {
  const original = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x00, 0xff]);
  const blob = new Blob([original], { type: 'application/pdf' });
  const hash1 = await computeBlobSha256(blob);
  const hash2 = await computeBlobSha256(new Blob([original.slice()], { type: 'application/pdf' }));
  assert.equal(hash1, hash2);
  assert.equal(hash1.length, 64);

  const b64 = Buffer.from(original).toString('base64');
  const restored = dataUrlToBlob(`data:application/pdf;base64,${b64}`);
  const restoredBytes = new Uint8Array(await restored.arrayBuffer());
  assert.deepEqual(restoredBytes, original);
  assert.equal(await computeBlobSha256(restored), hash1);
});

test('mergeCloudAndLocalFiles is non-destructive when cloud returns empty or partial list', () => {
  const localVideo = makeNode({
    id: 'vid-1',
    name: 'wallpaper.mp4',
    type: 'video',
    mimeType: 'video/mp4',
    sizeBytes: 12_000_000,
    hasBlob: true,
    blobStatus: 'ok',
    checksumSha256: 'abc123',
    updatedAt: '2026-12-20T12:00:00.000Z',
  });
  const localPdf = makeNode({
    id: 'pdf-1',
    name: 'contract.pdf',
    type: 'pdf',
    sizeBytes: 420_000,
    hasBlob: true,
    blobStatus: 'ok',
    updatedAt: '2026-12-20T11:00:00.000Z',
  });

  // Cloud returns empty list -> MUST preserve all local files
  const mergedEmpty = mergeCloudAndLocalFiles([localVideo, localPdf], []);
  assert.equal(mergedEmpty.length, 2);
  assert.equal(mergedEmpty.find((f) => f.id === 'vid-1')?.hasBlob, true);
  assert.equal(mergedEmpty.find((f) => f.id === 'pdf-1')?.hasBlob, true);

  // Cloud returns newer metadata for a doc AND a new cloud-only file -> keeps local video + updates doc + adds cloud file
  const cloudDoc = makeNode({
    id: 'doc-1',
    name: 'roadmap.md',
    type: 'text',
    content: 'Updated from laptop',
    sizeBytes: 19,
    updatedAt: '2026-12-20T13:00:00.000Z',
  });
  const localDoc = makeNode({
    id: 'doc-1',
    name: 'roadmap.md',
    type: 'text',
    content: 'Old local draft',
    sizeBytes: 15,
    updatedAt: '2026-12-20T09:00:00.000Z',
  });
  const merged = mergeCloudAndLocalFiles([localVideo, localDoc], [cloudDoc]);
  assert.equal(merged.length, 2);
  assert.equal(merged.find((f) => f.id === 'vid-1')?.hasBlob, true);
  // Existing local video stays intact even if cloud omitted it
  assert.equal(merged.find((f) => f.id === 'vid-1')?.checksumSha256, 'abc123');
  assert.equal(merged.find((f) => f.id === 'doc-1')?.cloudStatus, 'synced');

  // Local blob pointer stays intact even if cloud metadata reports no content
  const cloudStub = makeNode({
    id: 'vid-1',
    name: 'wallpaper-renamed.mp4',
    type: 'video',
    sizeBytes: 12_000_000,
    updatedAt: '2026-12-20T14:00:00.000Z',
    cloudFileKey: 'vid-1',
  });
  const mergedRenamed = mergeCloudAndLocalFiles([localVideo], [cloudStub]);
  assert.equal(mergedRenamed[0].name, 'wallpaper-renamed.mp4');
  assert.equal(mergedRenamed[0].hasBlob, true);
  assert.equal(mergedRenamed[0].checksumSha256, 'abc123');
  assert.equal(mergedRenamed[0].storageLocation, 'hybrid');
});

test('detectDuplicateFile matches by SHA-256 checksum or filename + size', () => {
  const existing = [
    makeNode({
      id: 'f1',
      name: 'logo.png',
      type: 'image',
      sizeBytes: 2048,
      checksumSha256: 'deadbeef',
    }),
  ];
  assert.equal(
    detectDuplicateFile(existing, { name: 'logo-copy.png', sizeBytes: 2048, checksumSha256: 'deadbeef' })?.id,
    'f1',
  );
  assert.equal(
    detectDuplicateFile(existing, { name: 'LOGO.PNG', sizeBytes: 2048 })?.id,
    'f1',
  );
  assert.equal(
    detectDuplicateFile(existing, { name: 'other.png', sizeBytes: 4096, checksumSha256: 'cafebabe' }),
    null,
  );
});

test('isFileProtectedAsWallpaper protects active wallpaper, derived fileId, and original video', () => {
  const wp: CustomWallpaperConfig = {
    id: 'wp-trimmed-1',
    fileId: 'file-trimmed-1',
    originalFileId: 'file-original-long-video',
    kind: 'video',
    name: 'mountain-trimmed.webm',
    mimeType: 'video/webm',
    sizeBytes: 5_000_000,
    fit: 'cover',
    muted: true,
    loop: true,
    performanceMode: 'auto',
    durationSec: 420,
    trimStartSec: 10,
    trimEndSec: 190,
    updatedAt: '2026-12-20T12:00:00.000Z',
  };
  assert.equal(isFileProtectedAsWallpaper('wp-trimmed-1', wp), true);
  assert.equal(isFileProtectedAsWallpaper('file-trimmed-1', wp), true);
  assert.equal(isFileProtectedAsWallpaper('file-original-long-video', wp), true);
  assert.equal(isFileProtectedAsWallpaper('unrelated-file', wp), false);
  assert.equal(isFileProtectedAsWallpaper('file-trimmed-1', null), false);
});

test('long video (>180s) trim clamping enforces 3-minute max while keeping valid bounds', () => {
  const window1 = clampTrimWindow(0, 600, 600);
  assert.equal(window1.startSec, 0);
  assert.equal(window1.endSec, MAX_WALLPAPER_DURATION_SEC);
  assert.equal(window1.durationSec, MAX_WALLPAPER_DURATION_SEC);

  const window2 = clampTrimWindow(120, 400, 420);
  assert.equal(window2.startSec, 120);
  assert.equal(window2.endSec, 300);
  assert.equal(window2.durationSec, 180);
});

test('classifyStorageError never reports silent success on QuotaExceededError or AbortError', () => {
  const quotaErr = classifyStorageError(Object.assign(new Error('Storage full'), { name: 'QuotaExceededError' }));
  assert.ok(quotaErr instanceof StorageError);
  assert.equal(quotaErr.code, 'QUOTA_EXCEEDED');

  const abortErr = classifyStorageError(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
  assert.equal(abortErr.code, 'ABORTED');

  const secErr = classifyStorageError(Object.assign(new Error('blocked'), { name: 'SecurityError' }));
  assert.equal(secErr.code, 'UNAVAILABLE');
});

test('encryptBytesEnvelope / decryptBytesEnvelope round-trip binary bytes and reject tampering', () => {
  const secret = 'test-master-secret-at-least-32-bytes-long!';
  const pdfMagic = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x00, 0x80, 0xfe, 0xff]);
  const env = encryptBytesEnvelope(pdfMagic, secret, 'test-v1');
  assert.equal(env.algorithm, 'AES-256-GCM');
  assert.equal(env.sha256Hash, computeBytesSha256(pdfMagic));

  const decrypted = decryptBytesEnvelope(env, secret);
  assert.deepEqual(decrypted, pdfMagic);

  // Tamper ciphertext -> MUST throw
  const tampered = Buffer.from(env.ciphertextBase64, 'base64');
  tampered[0] ^= 0xff;
  assert.throws(() =>
    decryptBytesEnvelope({ ...env, ciphertextBase64: tampered.toString('base64') }, secret),
  );

  // Wrong master key -> MUST throw
  assert.throws(() => decryptBytesEnvelope(env, 'wrong-secret-value-1234567890'));
});

test('signStorageToken / verifyStorageToken enforce expiration, scope, action, and signature integrity', () => {
  const token = signStorageToken({
    fileKey: 'imp-123',
    userId: 7,
    orgId: 42,
    action: 'download',
  }, 60_000);

  const claims = verifyStorageToken(token, { fileKey: 'imp-123', action: 'download' });
  assert.ok(claims);
  assert.equal(claims.userId, 7);
  assert.equal(claims.orgId, 42);

  // Wrong fileKey or wrong action rejected
  assert.equal(verifyStorageToken(token, { fileKey: 'other-file', action: 'download' }), null);
  assert.equal(verifyStorageToken(token, { fileKey: 'imp-123', action: 'upload' }), null);

  // Tampered token rejected
  assert.equal(verifyStorageToken(`${token}tampered`, { fileKey: 'imp-123', action: 'download' }), null);

  // Expired token rejected
  const expired = signStorageToken({
    fileKey: 'imp-123',
    userId: 7,
    orgId: null,
    action: 'upload',
  }, -1000);
  assert.equal(verifyStorageToken(expired, { fileKey: 'imp-123', action: 'upload' }), null);
});
