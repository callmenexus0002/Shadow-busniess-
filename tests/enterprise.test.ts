import test from 'node:test';
import assert from 'node:assert/strict';
import { getDefaultModulesForType, hasPermission } from '../src/lib/rbac.ts';
import { computeBusinessIntelligence } from '../src/lib/analyticsEngine.ts';
import { AUTOMATION_TEMPLATES, evaluateAutomationRule } from '../src/lib/automationEngine.ts';
import {
  buildPivotSummary,
  parseCsvText,
  validateMappedRows,
} from '../src/lib/spreadsheet.ts';
import { runDeterministicVerification } from '../src/lib/aiOrchestrator.ts';
import type { EnterpriseWorkspaceData } from '../src/types/enterprise.ts';

function makeBaseWorkspace(): EnterpriseWorkspaceData {
  const now = new Date().toISOString();
  return {
    customers: [
      {
        id: 'cust-1',
        name: 'Asha Rao',
        email: 'asha@example.com',
        phone: '555-0100',
        company: 'Rao Retail',
        segment: 'VIP',
        preferences: '',
        feedback: 'Delivery was delayed by two days.',
        notes: '',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'cust-2',
        name: 'Ben Lin',
        email: 'ben@example.com',
        phone: '555-0101',
        company: 'Lin Studio',
        segment: 'Standard',
        preferences: '',
        feedback: '',
        notes: '',
        createdAt: now,
        updatedAt: now,
      },
    ],
    products: [
      {
        id: 'prod-1',
        sku: 'SKU-001',
        name: 'POS Thermal Printer',
        category: 'Hardware',
        variantLabel: 'USB',
        warehouseName: 'Main',
        priceCents: 10000,
        costCents: 4000,
        stockQty: 4,
        reservedQty: 1,
        damagedQty: 0,
        incomingQty: 0,
        lowStockThreshold: 5,
        reorderQty: 15,
        updatedAt: now,
      },
      {
        id: 'prod-2',
        sku: 'SKU-002',
        name: 'Barcode Label Roll',
        category: 'Supplies',
        variantLabel: '1000pc',
        warehouseName: 'Main',
        priceCents: 2000,
        costCents: 800,
        stockQty: 100,
        reservedQty: 0,
        damagedQty: 0,
        incomingQty: 20,
        lowStockThreshold: 10,
        reorderQty: 50,
        updatedAt: now,
      },
    ],
    inventoryMovements: [],
    orders: [
      {
        id: 'ord-1',
        orderNumber: 'INV-1001',
        customerId: 'cust-1',
        customerName: 'Asha Rao',
        source: 'Online Store',
        items: [
          {
            productId: 'prod-1',
            productName: 'POS Thermal Printer',
            qty: 2,
            unitPriceCents: 10000,
            unitCostCents: 4000,
          },
        ],
        subtotalCents: 20000,
        taxCents: 2000,
        refundCents: 0,
        totalCents: 22000,
        paymentStatus: 'paid',
        fulfilmentStatus: 'delivered',
        status: 'fulfilled',
        fulfilledAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'ord-2',
        orderNumber: 'INV-1002',
        customerId: 'cust-1',
        customerName: 'Asha Rao',
        source: 'Direct',
        items: [
          {
            productId: 'prod-1',
            productName: 'POS Thermal Printer',
            qty: 1,
            unitPriceCents: 10000,
            unitCostCents: 4000,
          },
        ],
        subtotalCents: 10000,
        taxCents: 1000,
        refundCents: 0,
        totalCents: 11000,
        paymentStatus: 'unpaid',
        fulfilmentStatus: 'pending',
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      },
    ],
    shipments: [
      {
        id: 'shp-1',
        orderId: 'ord-1',
        orderNumber: 'INV-1001',
        carrier: 'DHL',
        trackingRef: 'TRK-1',
        dispatchDate: '2026-12-01',
        expectedDelivery: '2026-12-05',
        actualDelivery: '2026-12-04',
        status: 'delivered',
        failedAttempts: 0,
        notes: '',
        createdAt: now,
      },
      {
        id: 'shp-2',
        orderId: 'ord-2',
        orderNumber: 'INV-1002',
        carrier: 'FedEx',
        trackingRef: 'TRK-2',
        dispatchDate: '2026-12-02',
        expectedDelivery: '2026-12-06',
        actualDelivery: '',
        status: 'delayed',
        failedAttempts: 1,
        notes: '',
        createdAt: now,
      },
    ],
    returns: [
      {
        id: 'ret-1',
        orderId: 'ord-1',
        orderNumber: 'INV-1001',
        productName: 'POS Thermal Printer',
        qty: 1,
        refundCents: 2000,
        reason: 'Damaged box',
        status: 'approved',
        createdAt: now,
      },
    ],
    expenses: [
      {
        id: 'exp-1',
        title: 'Warehouse Rent',
        category: 'Facilities',
        amountCents: 5000,
        taxCents: 0,
        expenseDate: now.slice(0, 10),
        notes: '',
        createdAt: now,
      },
    ],
    suppliers: [
      {
        id: 'sup-1',
        name: 'Global Hardware Supply',
        email: 'orders@supplier.example',
        phone: '',
        leadTimeDays: 7,
        notes: '',
        createdAt: now,
      },
    ],
    purchaseOrders: [],
    employees: [],
    tasks: [],
    imports: [],
    knowledgeDocs: [],
    integrations: [],
    automationRules: AUTOMATION_TEMPLATES.map((t, i) => ({
      ...t,
      id: `rule-${i + 1}`,
      updatedAt: now,
    })),
    automationExecutions: [],
    auditLogs: [],
    aiJobs: [],
  };
}

test('RBAC matrix enforces strict least-privilege across roles', () => {
  assert.equal(hasPermission('owner', 'members:manage'), true);
  assert.equal(hasPermission('owner', 'automation:approve'), true);
  assert.equal(hasPermission('viewer', 'org:read'), true);
  assert.equal(hasPermission('viewer', 'orders:write'), false);
  assert.equal(hasPermission('viewer', 'finance:write'), false);
  assert.equal(hasPermission('viewer', 'members:manage'), false);
  assert.equal(hasPermission('finance_manager', 'finance:write'), true);
  assert.equal(hasPermission('finance_manager', 'inventory:write'), false);
  assert.equal(hasPermission('finance_manager', 'members:manage'), false);
  assert.equal(hasPermission('sales_manager', 'orders:write'), true);
  assert.equal(hasPermission('sales_manager', 'automation:approve'), false);
  assert.equal(hasPermission('inventory_manager', 'inventory:write'), true);
  assert.equal(hasPermission('inventory_manager', 'finance:write'), false);
  assert.equal(hasPermission('analyst', 'ai:run'), true);
  assert.equal(hasPermission('analyst', 'orders:write'), false);
  assert.equal(hasPermission('employee', 'workforce:write'), true);
  assert.equal(hasPermission('employee', 'automation:manage'), false);
});

test('Industry presets dynamically tailor workspace modules', () => {
  const restaurant = getDefaultModulesForType('restaurant');
  const agency = getDefaultModulesForType('digital_agency');
  const ecom = getDefaultModulesForType('ecommerce');

  assert.equal(restaurant.includes('logistics'), false);
  assert.equal(agency.includes('inventory'), false);
  assert.equal(ecom.includes('logistics'), true);
  assert.equal(ecom.includes('inventory'), true);
});

test('BI analytics computes deterministic COGS, margin, cashflow, refunds, and repeat customers', () => {
  const ws = makeBaseWorkspace();
  const bi = computeBusinessIntelligence(ws, { preset: 'all' });

  // Revenue: 22000 + 11000 = 33000; tax: 3000; refunds: 2000; net rev = 28000
  // COGS: 3 * 4000 = 12000; gross profit = 16000; expenses = 5000; net profit = 11000
  assert.equal(bi.executive.totalRevenueCents, 33000);
  assert.equal(bi.executive.taxCollectedCents, 3000);
  assert.equal(bi.executive.refundsCents, 2000);
  assert.equal(bi.executive.cogsCents, 12000);
  assert.equal(bi.executive.grossProfitCents, 16000);
  assert.equal(bi.executive.netProfitCents, 11000);
  assert.equal(bi.executive.outstandingInvoicesCents, 11000);
  assert.equal(bi.executive.cashFlowCents, 22000 - 5000 - 2000);
  assert.equal(bi.executive.repeatCustomerCount, 1);
  assert.equal(bi.executive.delayedShipments, 1);
  assert.equal(bi.executive.deliveryOnTimeRatePct, 100);
  assert.equal(bi.executive.lowStockCount, 1);
  assert.equal(bi.sampleDataDetected, false);
});

test('BI analytics flags sample records explicitly when present', () => {
  const ws = makeBaseWorkspace();
  ws.orders[0].isSample = true;
  const bi = computeBusinessIntelligence(ws, { preset: 'all' });
  assert.equal(bi.sampleDataDetected, true);
  assert.ok(bi.warnings.some((w) => w.toLowerCase().includes('sample')));
});

test('Automation engine gates proposals behind human approval and skips duplicate POs', () => {
  const ws = makeBaseWorkspace();
  const poRule = ws.automationRules.find((r) => r.templateKey === 'low_inventory_reorder')!;
  const feedbackRule = ws.automationRules.find((r) => r.templateKey === 'customer_feedback_triage')!;

  const proposals = evaluateAutomationRule(poRule, ws);
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].status, 'awaiting_approval');
  assert.equal(proposals[0].proposedPayload['productId'], 'prod-1');

  // If a proposed PO already exists for prod-1, no duplicate should be created
  ws.purchaseOrders.push({
    id: 'po-existing',
    poNumber: 'PO-101',
    supplierName: 'Global Hardware Supply',
    productId: 'prod-1',
    productName: 'POS Thermal Printer',
    qty: 15,
    unitCostCents: 4000,
    totalCents: 60000,
    status: 'proposed',
    createdAt: new Date().toISOString(),
  });
  assert.equal(evaluateAutomationRule(poRule, ws).length, 0);

  const feedbackExecs = evaluateAutomationRule(feedbackRule, ws);
  assert.equal(feedbackExecs.length, 1);
  assert.equal(feedbackExecs[0].status, 'awaiting_approval');
  assert.equal(feedbackExecs[0].proposedPayload['category'], 'Delivery');
});

test('Spreadsheet CSV parser, validation, duplicate detection, and pivot summaries work accurately', () => {
  const csv = [
    'Item Name,SKU Code,Category,Amount',
    '"Thermal Printer, Pro",SKU-001,Hardware,120.50',
    'Receipt Paper,SKU-009,Supplies,25.00',
    'Receipt Paper Copy,SKU-009,Supplies,25.00',
    ',SKU-010,Supplies,10.00',
  ].join('\n');

  const parsed = parseCsvText(csv);
  assert.equal(parsed.headers.length, 4);
  assert.equal(parsed.rows.length, 4);
  assert.equal(parsed.rows[0]['Item Name'], 'Thermal Printer, Pro');

  const report = validateMappedRows(
    parsed.rows,
    { name: 'Item Name', sku: 'SKU Code', category: 'Category' },
    ['name'],
    'sku',
    new Set(['SKU-001']),
  );
  assert.equal(report.validRows.length, 1);
  assert.equal(report.duplicateCount, 2); // SKU-001 already exists, second SKU-009 duplicated
  assert.equal(report.errorCount, 1); // missing required name

  const pivot = buildPivotSummary(parsed.rows, 'Category', 'Amount');
  const supplies = pivot.find((p) => p.group === 'Supplies');
  assert.ok(supplies);
  assert.equal(supplies.sum, 60);
  assert.equal(supplies.count, 3);
});

test('AI deterministic verifier detects subtotal mismatches and negative stock', () => {
  const cleanWs = makeBaseWorkspace();
  const cleanChecks = runDeterministicVerification(cleanWs);
  assert.equal(cleanChecks.every((c) => c.passed), true);

  const badWs = makeBaseWorkspace();
  badWs.orders[0].subtotalCents = 99999;
  badWs.products[0].stockQty = -3;
  const badChecks = runDeterministicVerification(badWs);
  assert.equal(badChecks.find((c) => c.label === 'Order subtotal reconciliation')?.passed, false);
  assert.equal(badChecks.find((c) => c.label === 'Inventory quantity integrity')?.passed, false);
});
