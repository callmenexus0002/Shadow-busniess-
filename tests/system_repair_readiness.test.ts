import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildDatabaseConfigItem,
  buildEncryptionConfigItem,
  buildGeminiConfigItem,
  buildSystemConfigReport,
} from '../src/lib/configValidation.ts';
import { getGeminiClient, hasGeminiApiKey } from '../src/lib/gemini.ts';
import {
  getSearchProvider,
  getSearchProviderStatus,
  resetSearchValidationCache,
} from '../src/lib/searchProvider.ts';
import {
  RESTRICTED_AUTOMATION_ACTIONS,
  evaluateAutomationRule,
} from '../src/lib/automationEngine.ts';
import {
  formatMinorUnits,
  majorToMinorUnits,
  minorToMajorUnits,
} from '../src/lib/internationalCurrency.ts';
import {
  formatDocSize,
  hasValidDocMagicBytes,
  resolveSupportedDocMime,
} from '../src/lib/docAnalysis.ts';
import type { EnterpriseWorkspaceData, OrgAutomationRule } from '../src/types/enterprise.ts';

function snapshotEnv(keys: string[]): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const k of keys) out[k] = process.env[k];
  return out;
}

function restoreEnv(saved: Record<string, string | undefined>): void {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

const TOUCHED_ENV_KEYS = [
  'NODE_ENV',
  'SQL_HOST',
  'SQL_DB_NAME',
  'SQL_USER',
  'SQL_PASSWORD',
  'GEMINI_API_KEY',
  'WORKSPACE_MASTER_KEY',
  'SEARCH_PROVIDER',
  'GOOGLE_SEARCH_API_KEY',
  'GOOGLE_SEARCH_CX',
  'BRAVE_SEARCH_API_KEY',
  'SERPER_API_KEY',
];

function makeMinimalWorkspaceData(): EnterpriseWorkspaceData {
  const now = '2026-12-22T00:00:00.000Z';
  return {
    customers: [],
    products: [
      {
        id: 'prod-1',
        sku: 'SKU-001',
        name: 'Thermal Printer',
        category: 'Hardware',
        variantLabel: 'Standard',
        warehouseName: 'Main',
        priceCents: 15000,
        costCents: 8000,
        stockQty: 1,
        reservedQty: 0,
        damagedQty: 0,
        incomingQty: 0,
        lowStockThreshold: 5,
        reorderQty: 10,
        updatedAt: now,
      },
    ],
    inventoryMovements: [],
    orders: [
      {
        id: 'ord-1',
        orderNumber: 'ORD-1001',
        customerName: 'Asha Traders',
        source: 'direct',
        items: [],
        subtotalCents: 12500,
        taxCents: 0,
        refundCents: 0,
        totalCents: 12500,
        paymentStatus: 'unpaid',
        fulfilmentStatus: 'pending',
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      },
    ],
    shipments: [],
    returns: [],
    expenses: [],
    suppliers: [
      {
        id: 'sup-1',
        name: 'Global Tech Supply',
        email: 'supply@example.com',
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
    automationRules: [],
    automationExecutions: [],
    auditLogs: [],
    aiJobs: [],
  };
}

describe('System repair & production readiness', () => {
  const baseEnv = snapshotEnv(TOUCHED_ENV_KEYS);

  afterEach(() => {
    restoreEnv(baseEnv);
    resetSearchValidationCache();
  });

  it('never leaks secret values inside buildSystemConfigReport()', () => {
    const fakeGemini = 'super-secret-gemini-value-99887766';
    const fakeMaster = 'super-secret-master-key-112233445566';
    const fakeBrave = 'super-secret-brave-token-445566';
    const fakeSqlPass = 'ultra-secret-sql-pass-7788';

    process.env['GEMINI_API_KEY'] = fakeGemini;
    process.env['WORKSPACE_MASTER_KEY'] = fakeMaster;
    process.env['BRAVE_SEARCH_API_KEY'] = fakeBrave;
    process.env['SQL_HOST'] = '/cloudsql/test-proj:us-central1:inst';
    process.env['SQL_DB_NAME'] = 'shadow_db';
    process.env['SQL_USER'] = 'app_user';
    process.env['SQL_PASSWORD'] = fakeSqlPass;
    process.env['NODE_ENV'] = 'production';

    const report = buildSystemConfigReport({ dbCheck: { ok: true } });
    const serialized = JSON.stringify(report);

    assert.equal(serialized.includes(fakeGemini), false);
    assert.equal(serialized.includes(fakeMaster), false);
    assert.equal(serialized.includes(fakeBrave), false);
    assert.equal(serialized.includes(fakeSqlPass), false);
  });

  it('detects missing Cloud SQL config, short master key, and placeholder Gemini key', () => {
    delete process.env['SQL_HOST'];
    delete process.env['SQL_DB_NAME'];
    delete process.env['SQL_USER'];
    process.env['WORKSPACE_MASTER_KEY'] = 'short';
    process.env['GEMINI_API_KEY'] = 'MY_GEMINI_API_KEY';
    process.env['NODE_ENV'] = 'production';

    const dbItem = buildDatabaseConfigItem();
    assert.equal(dbItem.status, 'missing');
    assert.equal(dbItem.configured, false);

    const encItem = buildEncryptionConfigItem();
    assert.equal(encItem.status, 'invalid');
    assert.equal(encItem.configured, false);

    const geminiItem = buildGeminiConfigItem();
    assert.equal(geminiItem.status, 'missing');
    assert.equal(geminiItem.configured, false);
  });

  it('validates GEMINI_API_KEY placeholders and quoted values cleanly', () => {
    delete process.env['GEMINI_API_KEY'];
    assert.equal(hasGeminiApiKey(), false);
    assert.throws(() => getGeminiClient(), /not configured/i);

    process.env['GEMINI_API_KEY'] = '"YOUR_API_KEY_HERE"';
    assert.equal(hasGeminiApiKey(), false);

    process.env['GEMINI_API_KEY'] = "'PLACEHOLDER_KEY'";
    assert.equal(hasGeminiApiKey(), false);

    process.env['GEMINI_API_KEY'] = 'AIzaSyFakeUnitTestKey1234567890';
    assert.equal(hasGeminiApiKey(), true);
  });

  it('enforces consistent google -> brave -> serper priority in auto search mode', () => {
    process.env['SEARCH_PROVIDER'] = 'auto';
    process.env['GOOGLE_SEARCH_API_KEY'] = 'g-key';
    process.env['GOOGLE_SEARCH_CX'] = 'g-cx';
    process.env['BRAVE_SEARCH_API_KEY'] = 'b-key';
    process.env['SERPER_API_KEY'] = 's-key';
    assert.equal(getSearchProvider().id, 'google');

    delete process.env['GOOGLE_SEARCH_CX'];
    // Google is incomplete, so Brave takes priority over Serper
    assert.equal(getSearchProvider().id, 'brave');

    delete process.env['BRAVE_SEARCH_API_KEY'];
    assert.equal(getSearchProvider().id, 'serper');

    delete process.env['SERPER_API_KEY'];
    const partialStatus = getSearchProviderStatus();
    assert.equal(partialStatus.configured, false);
    assert.equal(partialStatus.provider, 'none');
    assert.ok(partialStatus.missingEnvVars?.includes('GOOGLE_SEARCH_CX'));
  });

  it('formats JPY, INR, and KWD accurately in automation engine and keeps restricted rules approval-gated', () => {
    assert.equal(RESTRICTED_AUTOMATION_ACTIONS.has('create_purchase_order'), true);
    assert.equal(RESTRICTED_AUTOMATION_ACTIONS.has('draft_invoice_reminders'), true);

    const data = makeMinimalWorkspaceData();
    const now = '2026-12-22T00:00:00.000Z';

    const poRule: OrgAutomationRule = {
      id: 'rule-po',
      templateKey: 'low_inventory_reorder',
      name: 'Low Stock PO',
      description: 'Proposes POs',
      triggerType: 'inventory.low_stock',
      conditionSummary: 'stock <= reorder',
      proposedActionType: 'create_purchase_order',
      enabled: true,
      requireApproval: false, // Even if forced false, restricted PO must stay awaiting_approval
      maxRetries: 1,
      updatedAt: now,
    };

    const jpyExecs = evaluateAutomationRule(poRule, data, 'JPY');
    assert.equal(jpyExecs.length, 1);
    assert.equal(jpyExecs[0].status, 'awaiting_approval');
    assert.equal(jpyExecs[0].proposedPayload['currencyCode'], 'JPY');
    assert.equal(jpyExecs[0].analysisSummary.includes('$'), false);
    assert.equal(jpyExecs[0].analysisSummary.includes(formatMinorUnits(
      Number(jpyExecs[0].proposedPayload['qty']) * 8000,
      'JPY',
    )), true);

    const reportRule: OrgAutomationRule = {
      id: 'rule-rep',
      templateKey: 'daily_business_report',
      name: 'Daily Report',
      description: 'Summary',
      triggerType: 'schedule.daily',
      conditionSummary: 'daily',
      proposedActionType: 'generate_daily_report',
      enabled: true,
      requireApproval: true,
      maxRetries: 1,
      updatedAt: now,
    };

    const kwdExecs = evaluateAutomationRule(reportRule, data, 'KWD');
    assert.equal(kwdExecs.length, 1);
    assert.equal(kwdExecs[0].analysisSummary.includes('$'), false);
    assert.equal(kwdExecs[0].analysisSummary.includes(formatMinorUnits(12500, 'KWD')), true);
  });

  it('preserves historical ISO 4217 minor-unit precision across 0, 2, and 3 decimals', () => {
    assert.equal(majorToMinorUnits(5000, 'JPY'), 5000);
    assert.equal(minorToMajorUnits(5000, 'JPY'), 5000);
    assert.equal(majorToMinorUnits(123.45, 'INR'), 12345);
    assert.equal(minorToMajorUnits(12345, 'INR'), 123.45);
    assert.equal(majorToMinorUnits(12.345, 'KWD'), 12345);
    assert.equal(minorToMajorUnits(12345, 'KWD'), 12.345);
  });

  it('resolves PDF, DOCX, XLSX, PPTX MIME types and validates binary magic headers', () => {
    assert.equal(resolveSupportedDocMime('report.pdf'), 'application/pdf');
    assert.equal(
      resolveSupportedDocMime('proposal.docx'),
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    assert.equal(
      resolveSupportedDocMime('ledger.xlsx'),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    assert.equal(
      resolveSupportedDocMime('deck.pptx'),
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    );
    assert.equal(resolveSupportedDocMime('malware.exe', 'application/octet-stream'), null);

    const pdfMagic = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    assert.equal(hasValidDocMagicBytes(pdfMagic, 'application/pdf'), true);
    assert.equal(hasValidDocMagicBytes(new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04]), 'application/pdf'), false);

    const zipMagic = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    assert.equal(
      hasValidDocMagicBytes(zipMagic, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
      true,
    );
    assert.equal(
      hasValidDocMagicBytes(pdfMagic, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
      false,
    );
    assert.equal(formatDocSize(1536), '1.5 KB');
  });
});
