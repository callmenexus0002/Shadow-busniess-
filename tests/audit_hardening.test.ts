import assert from 'node:assert/strict';
import test from 'node:test';
import { validateUploadMetadata } from '../src/lib/uploadValidation.ts';
import { isAllowedProxyPort, isPrivateIp } from '../src/lib/downloadProxy.ts';
import { formatGeminiError } from '../src/lib/gemini.ts';
import { computeBusinessIntelligence } from '../src/lib/analyticsEngine.ts';
import {
  canChangeOrgMemberRole,
  canUploadOrgFile,
  safeDate,
  safeInt,
} from '../src/lib/validation.ts';
import { inferMimeFromFilename } from '../src/lib/fileStorage.ts';
import type { EnterpriseWorkspaceData } from '../src/types/enterprise.ts';

function emptyWorkspace(): EnterpriseWorkspaceData {
  return {
    customers: [],
    products: [],
    inventoryMovements: [],
    orders: [],
    shipments: [],
    returns: [],
    expenses: [],
    suppliers: [],
    purchaseOrders: [],
    employees: [],
    tasks: [],
    projects: [],
    warehouses: [],
    departments: [],
    notifications: [],
    invitations: [],
    backups: [],
    imports: [],
    knowledgeDocs: [],
    integrations: [],
    automationRules: [],
    automationExecutions: [],
    auditLogs: [],
    aiJobs: [],
  };
}

test('uploadValidation allows Office/document/media types up to 100 MB and still blocks executables', () => {
  const validFiles = [
    { filename: 'report.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
    { filename: 'deck.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
    { filename: 'audio.flac', mimeType: 'audio/flac' },
    { filename: 'clip.mkv', mimeType: 'video/x-matroska' },
    { filename: 'notes.rtf', mimeType: 'application/rtf' },
    { filename: 'config.yaml', mimeType: 'text/yaml' },
    { filename: 'photo.avif', mimeType: 'image/avif' },
    { filename: 'archive.zip', mimeType: 'application/zip' },
  ];
  for (const f of validFiles) {
    const res = validateUploadMetadata({ ...f, sizeBytes: 95 * 1024 * 1024 });
    assert.equal(res.ok, true, `${f.filename} should be accepted under 100 MB`);
  }

  // Over 100 MB rejected
  const oversized = validateUploadMetadata({
    filename: 'big.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 101 * 1024 * 1024,
  });
  assert.equal(oversized.ok, false);

  // Executables still blocked
  for (const bad of ['payload.exe', 'script.sh', 'app.apk', 'dropper.js']) {
    const res = validateUploadMetadata({ filename: bad, sizeBytes: 1024 });
    assert.equal(res.ok, false, `${bad} must remain blocked`);
  }

  // Path traversal sanitized
  const trav = validateUploadMetadata({
    filename: '../../secret/notes.txt',
    mimeType: 'text/plain',
    sizeBytes: 256,
  });
  assert.equal(trav.ok, true);
  assert.equal(trav.safeName, 'notes.txt');
});

test('inferMimeFromFilename handles extended document and media types for Android browsers', () => {
  assert.equal(inferMimeFromFilename('slides.pptx'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  assert.equal(inferMimeFromFilename('track.flac'), 'audio/flac');
  assert.equal(inferMimeFromFilename('movie.mkv'), 'video/x-matroska');
  assert.equal(inferMimeFromFilename('settings.yml'), 'text/yaml');
  assert.equal(inferMimeFromFilename('cover.avif'), 'image/avif');
});

test('downloadProxy restricts non-web ports and private IP addresses', () => {
  assert.equal(isAllowedProxyPort(80), true);
  assert.equal(isAllowedProxyPort(443), true);
  assert.equal(isAllowedProxyPort(8080), true);
  assert.equal(isAllowedProxyPort(8443), true);
  for (const port of [22, 25, 3306, 5432, 6379, 27017, 3000, 0, -1]) {
    assert.equal(isAllowedProxyPort(port), false, `port ${port} should be blocked`);
  }

  assert.equal(isPrivateIp('127.0.0.1'), true);
  assert.equal(isPrivateIp('10.0.0.5'), true);
  assert.equal(isPrivateIp('169.254.169.254'), true);
  assert.equal(isPrivateIp('192.168.1.10'), true);
  assert.equal(isPrivateIp('::1'), true);
  assert.equal(isPrivateIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateIp('93.184.216.34'), false);
});

test('safeInt and safeDate prevent NaN, Infinity, overflow, and invalid Date crashes', () => {
  assert.equal(safeInt('abc', 0, 1000, 7), 7);
  assert.equal(safeInt(NaN, 0, 1000, 0), 0);
  assert.equal(safeInt(Infinity, 0, 1000, 0), 0);
  assert.equal(safeInt(-50, 0, 1000, 0), 0);
  assert.equal(safeInt(99999, 0, 1000, 0), 1000);
  assert.equal(safeInt(42.7, 0, 1000, 0), 43);

  assert.equal(safeDate(null), null);
  assert.equal(safeDate(''), null);
  assert.equal(safeDate('not-a-date'), null);
  assert.ok(safeDate('2026-12-01T10:00:00.000Z') instanceof Date);
});

test('org authorization helpers block admin demoting owner, last owner demotion, and read-only uploads', () => {
  assert.equal(
    canChangeOrgMemberRole({
      actorRole: 'admin',
      existingTargetRole: 'owner',
      nextRole: 'viewer',
      activeOwnerCount: 1,
    }).allowed,
    false,
  );
  assert.equal(
    canChangeOrgMemberRole({
      actorRole: 'owner',
      existingTargetRole: 'owner',
      nextRole: 'admin',
      activeOwnerCount: 1,
    }).allowed,
    false,
  );
  assert.equal(
    canChangeOrgMemberRole({
      actorRole: 'owner',
      existingTargetRole: 'owner',
      nextRole: 'admin',
      activeOwnerCount: 2,
    }).allowed,
    true,
  );
  assert.equal(
    canChangeOrgMemberRole({
      actorRole: 'admin',
      existingTargetRole: 'employee',
      nextRole: 'viewer',
      activeOwnerCount: 1,
    }).allowed,
    true,
  );

  assert.equal(canUploadOrgFile('viewer'), false);
  assert.equal(canUploadOrgFile('analyst'), false);
  assert.equal(canUploadOrgFile('owner'), true);
  assert.equal(canUploadOrgFile('admin'), true);
  assert.equal(canUploadOrgFile('employee'), true);
});

test('analyticsEngine prevents refund double-counting, uses custom range days, and excludes cancelled orders from completed', () => {
  const ws = emptyWorkspace();
  ws.products.push({
    id: 'prod-1',
    sku: 'SKU-1',
    name: 'Widget',
    category: 'Hardware',
    variantLabel: 'Default',
    warehouseName: 'Main',
    priceCents: 10000,
    costCents: 4000,
    stockQty: 20,
    reservedQty: 0,
    damagedQty: 0,
    incomingQty: 0,
    lowStockThreshold: 5,
    reorderQty: 10,
    isSample: false,
    updatedAt: '2026-12-10T00:00:00Z',
  });
  ws.orders.push(
    {
      id: 'ord-1',
      orderNumber: 'INV-1',
      customerName: 'A',
      source: 'Direct',
      items: [{ productId: 'prod-1', productName: 'Widget', qty: 10, unitPriceCents: 10000, unitCostCents: 4000 }],
      subtotalCents: 100000,
      taxCents: 0,
      refundCents: 20000, // explicit refund on order
      totalCents: 100000,
      paymentStatus: 'paid',
      fulfilmentStatus: 'delivered',
      status: 'fulfilled',
      fulfilledAt: '2026-12-05T00:00:00Z',
      isSample: false,
      createdAt: '2026-12-04T00:00:00Z',
      updatedAt: '2026-12-05T00:00:00Z',
    },
    {
      id: 'ord-2',
      orderNumber: 'INV-2',
      customerName: 'B',
      source: 'Direct',
      items: [{ productId: 'prod-1', productName: 'Widget', qty: 1, unitPriceCents: 10000, unitCostCents: 4000 }],
      subtotalCents: 10000,
      taxCents: 0,
      refundCents: 0,
      totalCents: 10000,
      paymentStatus: 'refunded',
      fulfilmentStatus: 'delivered', // stale delivered status on cancelled order
      status: 'cancelled',
      isSample: false,
      createdAt: '2026-12-06T00:00:00Z',
      updatedAt: '2026-12-06T00:00:00Z',
    },
    {
      id: 'ord-3',
      orderNumber: 'INV-3',
      customerName: 'C',
      source: 'Direct',
      items: [{ productId: 'prod-1', productName: 'Widget', qty: 1, unitPriceCents: 10000, unitCostCents: 4000 }],
      subtotalCents: 10000,
      taxCents: 0,
      refundCents: 0,
      totalCents: 10000,
      paymentStatus: 'paid',
      fulfilmentStatus: 'delivered',
      status: 'fulfilled',
      isSample: false,
      createdAt: '2026-12-06T00:00:00Z',
      updatedAt: '2026-12-06T00:00:00Z',
    },
  );
  ws.returns.push(
    {
      id: 'ret-1',
      orderId: 'ord-1', // SAME order that already has refundCents=20000 — must NOT double-count
      orderNumber: 'INV-1',
      productName: 'Widget',
      qty: 2,
      refundCents: 20000,
      reason: 'Damaged',
      status: 'approved',
      createdAt: '2026-12-06T00:00:00Z',
    },
    {
      id: 'ret-2',
      orderId: 'ord-3', // order has refundCents=0 — return refund SHOULD count
      orderNumber: 'INV-3',
      productName: 'Widget',
      qty: 1,
      refundCents: 5000,
      reason: 'Partial refund',
      status: 'received',
      createdAt: '2026-12-07T00:00:00Z',
    },
  );

  const bi = computeBusinessIntelligence(ws, {
    preset: 'custom',
    startDate: '2026-12-01',
    endDate: '2026-12-10',
  });

  // Refund must be 20000 + 5000 = 25000 (NOT 45000)
  assert.equal(bi.executive.refundsCents, 25000);
  // Completed orders must be 2 (ord-1, ord-3), excluding cancelled ord-2
  assert.equal(bi.executive.ordersCompleted, 2);
  // Custom range is 10 days; 11 units sold => 1.1/day; stock 20 => ~18 days shortage forecast
  const prod = bi.products.find((p) => p.id === 'prod-1');
  assert.ok(prod);
  assert.equal(prod.unitsSold, 11);
  assert.equal(prod.shortageForecastDays, 18);
});

test('formatGeminiError maps provider statuses accurately and hides internal errors on 500', () => {
  const err403 = formatGeminiError(new Error('PERMISSION_DENIED: invalid key abc'));
  assert.equal(err403.status, 403);

  const err429 = formatGeminiError(new Error('429 RESOURCE_EXHAUSTED'));
  assert.equal(err429.status, 429);

  const err503 = formatGeminiError(new Error('503 Service UNAVAILABLE overloaded'));
  assert.equal(err503.status, 503);

  const errTimeout = formatGeminiError(new Error('AI provider request timeout'));
  assert.equal(errTimeout.status, 504);

  const err500 = formatGeminiError(new Error('Internal stack trace: /srv/secret/path boom'));
  assert.equal(err500.status, 500);
  assert.ok(!err500.message.includes('/srv/secret/path'), 'Must not leak internal error details');
});
