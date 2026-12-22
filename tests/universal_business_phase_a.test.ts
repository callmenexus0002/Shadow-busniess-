import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeApprovalPayloadHash,
  isApprovalExpired,
  verifyApprovalPayloadBinding,
} from '../src/lib/approvalSecurity.ts';
import {
  canonicalizeJson,
  computeFinancialSeparation,
  computeMarketingMetrics,
  validateJournalEntryBalance,
} from '../src/lib/businessDomain.ts';
import {
  getDefaultModulesForType,
  getIndustryTemplate,
  hasPermission,
  INDUSTRY_TEMPLATES,
} from '../src/lib/rbac.ts';

test('industry templates cover all required sectors including healthcare privacy safeguards', () => {
  const required = [
    'retail',
    'ecommerce',
    'wholesale',
    'manufacturing',
    'restaurant',
    'clothing_footwear',
    'electronics',
    'services',
    'logistics',
    'education',
    'real_estate',
    'healthcare',
    'custom',
  ] as const;

  const ids = new Set(INDUSTRY_TEMPLATES.map((t) => t.id));
  for (const r of required) {
    assert.ok(ids.has(r), `Missing required industry template: ${r}`);
    const tpl = getIndustryTemplate(r);
    assert.ok(tpl.defaultModules.length > 0);
    assert.ok(tpl.defaultFields.length > 0);
    assert.ok(tpl.recommendedWorkflows.length > 0);
    assert.ok(tpl.dashboardKpis.length > 0);
  }

  const healthcare = getIndustryTemplate('healthcare');
  assert.ok(healthcare.privacyNotice && healthcare.privacyNotice.toLowerCase().includes('privacy'));
  assert.ok(getDefaultModulesForType('clothing_footwear').includes('pos'));
  assert.ok(getDefaultModulesForType('ecommerce').includes('marketing'));
});

test('RBAC enforces marketing_manager and new accounting/POS/delegation permissions', () => {
  assert.equal(hasPermission('owner', 'accounting:write'), true);
  assert.equal(hasPermission('owner', 'approvals:delegate'), true);
  assert.equal(hasPermission('finance_manager', 'accounting:write'), true);
  assert.equal(hasPermission('finance_manager', 'marketing:write'), false);
  assert.equal(hasPermission('marketing_manager', 'marketing:write'), true);
  assert.equal(hasPermission('marketing_manager', 'customers:write'), true);
  assert.equal(hasPermission('marketing_manager', 'accounting:write'), false);
  assert.equal(hasPermission('marketing_manager', 'automation:approve'), false);
  assert.equal(hasPermission('sales_manager', 'pos:write'), true);
  assert.equal(hasPermission('analyst', 'accounting:read'), true);
  assert.equal(hasPermission('analyst', 'accounting:write'), false);
  assert.equal(hasPermission('viewer', 'pos:write'), false);
});

test('double-entry journal validation rejects unbalanced, negative, dual-sided, and single-line entries', () => {
  const balanced = validateJournalEntryBalance([
    { accountCode: '1000', debitCents: 150000, creditCents: 0 },
    { accountCode: '4000', debitCents: 0, creditCents: 150000 },
  ]);
  assert.equal(balanced.valid, true);
  assert.equal(balanced.imbalanceCents, 0);
  assert.equal(balanced.totalDebitCents, 150000);
  assert.equal(balanced.totalCreditCents, 150000);

  const unbalanced = validateJournalEntryBalance([
    { accountCode: '1000', debitCents: 150000, creditCents: 0 },
    { accountCode: '4000', debitCents: 0, creditCents: 149999 },
  ]);
  assert.equal(unbalanced.valid, false);
  assert.equal(unbalanced.imbalanceCents, 1);

  const singleLine = validateJournalEntryBalance([
    { accountCode: '1000', debitCents: 1000, creditCents: 0 },
  ]);
  assert.equal(singleLine.valid, false);

  const dualSided = validateJournalEntryBalance([
    { accountCode: '1000', debitCents: 500, creditCents: 500 },
    { accountCode: '4000', debitCents: 0, creditCents: 500 },
  ]);
  assert.equal(dualSided.valid, false);

  const negative = validateJournalEntryBalance([
    { accountCode: '1000', debitCents: -100, creditCents: 0 },
    { accountCode: '4000', debitCents: 0, creditCents: -100 },
  ]);
  assert.equal(negative.valid, false);
});

test('approval payload hash binding detects tampering and honors canonical key order & expiration', () => {
  const payloadA = { actionType: 'create_purchase_order', qty: 20, unitCostCents: 5000 };
  const payloadB = { unitCostCents: 5000, actionType: 'create_purchase_order', qty: 20 };

  assert.equal(canonicalizeJson(payloadA), canonicalizeJson(payloadB));
  const hashA = computeApprovalPayloadHash(payloadA);
  assert.equal(verifyApprovalPayloadBinding(hashA, payloadB), true);

  // Tampered quantity MUST invalidate the approval hash
  const tampered = { ...payloadA, qty: 200 };
  assert.equal(verifyApprovalPayloadBinding(hashA, tampered), false);
  assert.equal(verifyApprovalPayloadBinding('not-a-hash', payloadA), false);

  const past = new Date(Date.now() - 60_000);
  const future = new Date(Date.now() + 60_000);
  assert.equal(isApprovalExpired(past), true);
  assert.equal(isApprovalExpired(future), false);
  assert.equal(isApprovalExpired(null), false);
});

test('marketing metrics and financial separation never fabricate missing values', () => {
  const complete = computeMarketingMetrics({
    adSpendCents: 50000,
    leadsCount: 100,
    conversionsCount: 10,
    attributedRevenueCents: 200000,
    productCostCents: 80000,
    discountsCents: 10000,
    taxesCents: 18000,
    returnsCents: 5000,
    shippingCents: 7000,
  });
  assert.equal(complete.costPerLeadCents, 500);
  assert.equal(complete.costPerAcquisitionCents, 5000);
  assert.equal(complete.roas, 4);
  assert.equal(complete.offerProfitCents, 30000);
  assert.equal(complete.missingDataWarnings.length, 0);

  const partial = computeMarketingMetrics({
    adSpendCents: 50000,
    leadsCount: 50,
  });
  assert.equal(partial.costPerLeadCents, 1000);
  assert.equal(partial.costPerAcquisitionCents, null);
  assert.equal(partial.roas, null);
  assert.equal(partial.offerProfitCents, null);
  assert.ok(partial.missingDataWarnings.length >= 2);

  const fin = computeFinancialSeparation({
    revenueCents: 500000,
    refundsCents: 20000,
    cogsCents: 280000,
    operatingExpensesCents: 75000,
  });
  assert.deepEqual(fin, {
    netRevenueCents: 480000,
    grossProfitCents: 200000,
    netProfitCents: 125000,
  });
});
