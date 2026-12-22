import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampBoundsToViewport,
  computeResizedBounds,
  computeSnapBounds,
  detectSnapZone,
  detectWorkspaceConflict,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  sanitizeWorkspaceSnapshot,
} from '../src/lib/windowGeometry.ts';
import {
  computeSha256,
  decryptEnvelope,
  encryptEnvelope,
  rotateEnvelopeKey,
} from '../src/lib/encryption.ts';

test('8-way snap zone detection covers halves, all 4 corners, maximize, and center', () => {
  const vw = 1440;
  const vh = 900;
  assert.equal(detectSnapZone(4, 400, vw, vh), 'left');
  assert.equal(detectSnapZone(vw - 4, 400, vw, vh), 'right');
  assert.equal(detectSnapZone(700, 4, vw, vh), 'maximize');
  assert.equal(detectSnapZone(4, 4, vw, vh), 'top_left');
  assert.equal(detectSnapZone(vw - 4, 4, vw, vh), 'top_right');
  assert.equal(detectSnapZone(4, vh - 56, vw, vh), 'bottom_left');
  assert.equal(detectSnapZone(vw - 4, vh - 56, vw, vh), 'bottom_right');
  assert.equal(detectSnapZone(720, 400, vw, vh), null);
});

test('computeSnapBounds tiles halves and quarters accurately within usable viewport', () => {
  const vw = 1200;
  const vh = 852; // 800 usable with 52px taskbar
  assert.deepEqual(computeSnapBounds('maximize', vw, vh), { x: 0, y: 0, width: 1200, height: 800 });
  assert.deepEqual(computeSnapBounds('left', vw, vh), { x: 0, y: 0, width: 600, height: 800 });
  assert.deepEqual(computeSnapBounds('right', vw, vh), { x: 600, y: 0, width: 600, height: 800 });
  assert.deepEqual(computeSnapBounds('top_left', vw, vh), { x: 0, y: 0, width: 600, height: 400 });
  assert.deepEqual(computeSnapBounds('top_right', vw, vh), { x: 600, y: 0, width: 600, height: 400 });
  assert.deepEqual(computeSnapBounds('bottom_left', vw, vh), { x: 0, y: 400, width: 600, height: 400 });
  assert.deepEqual(computeSnapBounds('bottom_right', vw, vh), { x: 600, y: 400, width: 600, height: 400 });
});

test('8-handle resizing enforces minimum size and adjusts position for N/W edges', () => {
  const origin = { x: 200, y: 150, width: 500, height: 400 };
  const se = computeResizedBounds(origin, 'se', 100, 50, 1280, 800);
  assert.equal(se.width, 600);
  assert.equal(se.height, 450);

  const nw = computeResizedBounds(origin, 'nw', -60, -40, 1280, 800);
  assert.equal(nw.x, 140);
  assert.equal(nw.y, 110);
  assert.equal(nw.width, 560);
  assert.equal(nw.height, 440);

  // Shrink below minimum clamps safely
  const tiny = computeResizedBounds(origin, 'e', -999, 0, 1280, 800);
  assert.equal(tiny.width, MIN_WINDOW_WIDTH);
  const tinyS = computeResizedBounds(origin, 's', 0, -999, 1280, 800);
  assert.equal(tinyS.height, MIN_WINDOW_HEIGHT);
});

test('clampBoundsToViewport keeps windows reachable after screen shrink', () => {
  const clamped = clampBoundsToViewport({ x: 3000, y: 2000, width: 900, height: 700 }, 1024, 700);
  assert.ok(clamped.x < 1024);
  assert.ok(clamped.y <= 700 - 52 - 44);
  assert.ok(clamped.width <= 1024);
  assert.ok(clamped.height <= 700 - 52);
});

test('workspace snapshot validator recovers corrupted entries and migrates v1 top snap', () => {
  const dirty = {
    schemaVersion: 1,
    version: 3,
    updatedAt: '2026-12-20T10:00:00.000Z',
    windows: [
      { id: 'w1', appId: 'business', title: 'Business Center', x: 50, y: 40, width: 900, height: 600, zIndex: 12, snapEdge: 'top', isMaximized: false },
      { id: 'bad', appId: 'nonexistent_app', title: 'Invalid' },
      { id: 'dup', appId: 'business', title: 'Duplicate appId' },
      null,
    ],
    activeWindowId: 'missing-id',
    desktopIconPositions: { files: { x: 24, y: 24 }, badApp: { x: 1, y: 2 } },
    taskbarPrefs: { compact: true, pinnedApps: ['files', 'bogus'] },
  };
  const clean = sanitizeWorkspaceSnapshot(dirty, 1280, 800);
  assert.equal(clean.schemaVersion, 2);
  assert.equal(clean.version, 3);
  assert.equal(clean.windows.length, 1);
  assert.equal(clean.windows[0].snapEdge, 'maximize');
  assert.equal(clean.windows[0].isMaximized, true);
  assert.equal(clean.activeWindowId, 'w1');
  assert.deepEqual(Object.keys(clean.desktopIconPositions), ['files']);
  assert.equal(clean.taskbarPrefs.compact, true);
  assert.deepEqual(clean.taskbarPrefs.pinnedApps, ['files']);
});

test('detectWorkspaceConflict flags stale local writes against newer server versions', () => {
  assert.equal(detectWorkspaceConflict(2, 3, '2026-12-20T10:00:00Z', '2026-12-20T10:01:00Z'), true);
  assert.equal(detectWorkspaceConflict(0, 3, '2026-12-20T10:00:00Z', '2026-12-20T10:01:00Z'), false);
  assert.equal(detectWorkspaceConflict(4, 4, '2026-12-20T10:00:00Z', '2026-12-20T10:00:01Z'), false);
  assert.equal(detectWorkspaceConflict(4, 4, '2026-12-20T10:00:00Z', '2026-12-20T10:05:00Z'), true);
});

test('AES-256-GCM envelope encryption round-trip, tamper rejection, and key rotation', () => {
  const payload = JSON.stringify({ orgId: 42, customers: [{ id: 'c1', name: 'Real Client' }], isSample: false });
  const keyV1 = 'test-master-secret-v1-min-16-chars';
  const keyV2 = 'test-master-secret-v2-rotated-key';

  const env1 = encryptEnvelope(payload, keyV1, 'test-v1');
  const env2 = encryptEnvelope(payload, keyV1, 'test-v1');
  // Unique random DEK and IV every single encryption
  assert.notEqual(env1.ciphertextBase64, env2.ciphertextBase64);
  assert.notEqual(env1.ivBase64, env2.ivBase64);
  assert.equal(env1.sha256Hash, computeSha256(payload));

  const decrypted = decryptEnvelope(env1, keyV1);
  assert.equal(decrypted, payload);

  // Tampering with ciphertext must fail GCM authentication
  const tampered = {
    ...env1,
    ciphertextBase64: Buffer.from('corrupted-bytes').toString('base64'),
  };
  assert.throws(() => decryptEnvelope(tampered, keyV1));

  // Wrong master key must fail unwrap
  assert.throws(() => decryptEnvelope(env1, keyV2));

  // Key rotation re-wraps DEK cleanly without altering plaintext
  const rotated = rotateEnvelopeKey(env1, keyV1, keyV2, 'test-v2');
  assert.equal(rotated.keyVersion, 'test-v2');
  assert.equal(rotated.sha256Hash, env1.sha256Hash);
  assert.equal(decryptEnvelope(rotated, keyV2), payload);
  assert.throws(() => decryptEnvelope(rotated, keyV1));
});
