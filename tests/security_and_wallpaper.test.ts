import test from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateIp } from '../src/lib/downloadProxy.ts';
import {
  hasBlockedExtension,
  sanitizeFilename,
  validateUploadMetadata,
} from '../src/lib/uploadValidation.ts';
import { createRateLimiter } from '../src/middleware/security.ts';
import {
  clampTrimWindow,
  MAX_WALLPAPER_DURATION_SEC,
} from '../src/lib/wallpaperVideo.ts';
import { evaluateSafeFormula } from '../src/lib/spreadsheet.ts';
import { AUTOMATION_TEMPLATES, evaluateAutomationRule } from '../src/lib/automationEngine.ts';
import { ALL_SPECIALIST_AGENTS, detectAgentConflicts } from '../src/lib/aiOrchestrator.ts';
import { computeBusinessIntelligence } from '../src/lib/analyticsEngine.ts';
import type { EnterpriseWorkspaceData } from '../src/types/enterprise.ts';

function makeSampleWorkspace(): EnterpriseWorkspaceData {
  const now = new Date().toISOString();
  return {
    customers: [
      { id: 'c1', name: 'Asha Traders', email: 'asha@example.com', phone: '', company: 'Asha', segment: 'VIP', preferences: '', feedback: 'Delivery was late by two days', notes: '', isSample: false, createdAt: now, updatedAt: now },
    ],
    products: [
      { id: 'p1', sku: 'SKU-1', name: 'Sensor Pack', category: 'Hardware', variantLabel: 'Std', warehouseName: 'Mumbai Hub', priceCents: 10000, costCents: 4000, stockQty: 2, reservedQty: 0, damagedQty: 0, incomingQty: 0, lowStockThreshold: 5, reorderQty: 20, isSample: false, updatedAt: now },
      { id: 'p2', sku: 'SKU-2', name: 'Cable Kit', category: 'Accessories', variantLabel: 'Std', warehouseName: 'Delhi Hub', priceCents: 2000, costCents: 1000, stockQty: 50, reservedQty: 0, damagedQty: 0, incomingQty: 0, lowStockThreshold: 5, reorderQty: 20, isSample: false, updatedAt: now },
    ],
    inventoryMovements: [],
    orders: [
      { id: 'o1', orderNumber: 'INV-101', customerId: 'c1', customerName: 'Asha Traders', source: 'Web Store', items: [{ productId: 'p1', productName: 'Sensor Pack', qty: 2, unitPriceCents: 10000, unitCostCents: 4000 }], subtotalCents: 20000, taxCents: 0, refundCents: 0, totalCents: 20000, paymentStatus: 'unpaid', fulfilmentStatus: 'pending', status: 'pending', isSample: false, createdAt: now, updatedAt: now },
    ],
    shipments: [
      { id: 's1', orderId: 'o1', orderNumber: 'INV-101', carrier: 'BlueDart', trackingRef: 'TRK1', dispatchDate: now.slice(0, 10), expectedDelivery: now.slice(0, 10), actualDelivery: '', status: 'delayed', failedAttempts: 1, notes: '', createdAt: now },
    ],
    returns: [],
    expenses: [
      { id: 'e1', title: 'Warehouse Rent', category: 'Rent', amountCents: 30000, taxCents: 0, expenseDate: now.slice(0, 10), notes: '', isSample: false, createdAt: now },
    ],
    suppliers: [],
    purchaseOrders: [],
    employees: [
      { id: 'emp1', name: 'Riya Sharma', role: 'Ops', email: 'riya@example.com', department: 'Operations', responsibilities: '', status: 'active', isSample: false, createdAt: now },
    ],
    tasks: [
      { id: 't1', title: 'Verify courier pickup', assigneeName: '', department: 'Operations', priority: 'high', status: 'todo', dueDate: now.slice(0, 10), notes: '', isSample: false, createdAt: now, updatedAt: now },
    ],
    imports: [],
    knowledgeDocs: [],
    integrations: [],
    automationRules: AUTOMATION_TEMPLATES.map((t, i) => ({ ...t, id: `r-${i}`, updatedAt: now })),
    automationExecutions: [],
    auditLogs: [],
    aiJobs: [],
  };
}

test('upload validation rejects executable extensions, traversal, and invalid MIME', () => {
  assert.equal(hasBlockedExtension('malware.exe'), true);
  assert.equal(hasBlockedExtension('script.sh'), true);
  assert.equal(hasBlockedExtension('report.pdf'), false);
  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
  assert.equal(validateUploadMetadata({ filename: 'hack.bat', mimeType: 'text/plain', sizeBytes: 120 }).ok, false);
  assert.equal(validateUploadMetadata({ filename: 'huge.txt', mimeType: 'text/plain', sizeBytes: 101 * 1024 * 1024 }).ok, false);
  assert.equal(validateUploadMetadata({ filename: 'notes.md', mimeType: 'text/markdown', sizeBytes: 240 }).ok, true);
});

test('download proxy IP filter blocks loopback, private, metadata, and mapped IPv6', () => {
  assert.equal(isPrivateIp('127.0.0.1'), true);
  assert.equal(isPrivateIp('10.0.0.5'), true);
  assert.equal(isPrivateIp('172.16.0.1'), true);
  assert.equal(isPrivateIp('192.168.1.10'), true);
  assert.equal(isPrivateIp('169.254.169.254'), true);
  assert.equal(isPrivateIp('::1'), true);
  assert.equal(isPrivateIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateIp('93.184.216.34'), false);
});

test('rate limiter returns 429 cleanly after exceeding threshold', () => {
  const limiter = createRateLimiter({
    name: 'unit-test-limit',
    windowMs: 60_000,
    maxRequests: 2,
    useDatabase: false,
    keyFn: () => 'tester',
  });

  const invoke = () => {
    let statusCode = 200;
    let nextCalled = false;
    const req = { headers: {}, socket: { remoteAddress: '127.0.0.1' } } as any;
    const res = {
      setHeader() {},
      status(code: number) {
        statusCode = code;
        return this;
      },
      json() {
        return this;
      },
    } as any;
    limiter(req, res, () => {
      nextCalled = true;
    });
    return { statusCode, nextCalled };
  };

  assert.equal(invoke().nextCalled, true);
  assert.equal(invoke().nextCalled, true);
  const blocked = invoke();
  assert.equal(blocked.nextCalled, false);
  assert.equal(blocked.statusCode, 429);
});

test('custom wallpaper trim window enforces max 180 seconds and safe bounds', () => {
  const longClip = clampTrimWindow(0, 600, 600);
  assert.equal(longClip.startSec, 0);
  assert.equal(longClip.endSec, MAX_WALLPAPER_DURATION_SEC);
  assert.equal(longClip.durationSec, MAX_WALLPAPER_DURATION_SEC);

  const midClip = clampTrimWindow(120, 500, 600);
  assert.equal(midClip.startSec, 120);
  assert.equal(midClip.endSec, 300);
  assert.equal(midClip.durationSec, 180);

  const negClip = clampTrimWindow(-50, 999, 90);
  assert.equal(negClip.startSec, 0);
  assert.equal(negClip.endSec, 90);
});

test('safe spreadsheet formula evaluator supports aggregates and blocks arbitrary input', () => {
  const headers = ['Product', 'Amount'];
  const rows = [
    { Product: 'A', Amount: '10' },
    { Product: 'B', Amount: '20' },
    { Product: 'C', Amount: '30' },
  ];
  assert.equal(evaluateSafeFormula('=SUM(Amount)', headers, rows).value, 60);
  assert.equal(evaluateSafeFormula('=AVG(Amount)', headers, rows).value, 20);
  assert.equal(evaluateSafeFormula('=MIN(Amount)', headers, rows).value, 10);
  assert.equal(evaluateSafeFormula('=MAX(Amount)', headers, rows).value, 30);
  assert.equal(evaluateSafeFormula('=COUNT(Product)', headers, rows).value, 3);
  assert.equal(evaluateSafeFormula('=process.exit(1)', headers, rows).ok, false);
});

test('orchestrator registers 11 specialist agents including logistics_analyst and detects conflicts', () => {
  assert.equal(ALL_SPECIALIST_AGENTS.length, 11);
  assert.ok(ALL_SPECIALIST_AGENTS.some((a) => a.id === 'logistics_analyst'));
  const ws = makeSampleWorkspace();
  const conflicts = detectAgentConflicts(ws);
  assert.ok(conflicts.length >= 2);
});

test('all 8 automation templates enforce human approval and generate valid proposals', () => {
  assert.equal(AUTOMATION_TEMPLATES.length, 8);
  assert.ok(AUTOMATION_TEMPLATES.every((t) => t.requireApproval === true));
  const ws = makeSampleWorkspace();
  for (const rule of ws.automationRules) {
    const proposals = evaluateAutomationRule(rule, ws);
    assert.ok(proposals.length >= 1, `Expected proposal from rule ${rule.templateKey}`);
    assert.ok(proposals.every((p) => p.status === 'awaiting_approval'));
  }
});

test('multi-dimensional BI filters and data classifications work accurately', () => {
  const ws = makeSampleWorkspace();
  const filtered = computeBusinessIntelligence(ws, { preset: 'all', warehouseName: 'Mumbai Hub' });
  assert.equal(filtered.products.length, 1);
  assert.equal(filtered.products[0].sku, 'SKU-1');
  assert.equal(filtered.dataClassifications.revenue, 'confirmed');
  assert.equal(filtered.filterOptions.warehouses.includes('Mumbai Hub'), true);
});
