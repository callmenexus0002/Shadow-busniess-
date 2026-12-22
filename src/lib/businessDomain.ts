import type {
  JournalLineInput,
  JournalValidationResult,
  MarketingCampaignInput,
  MarketingCampaignMetrics,
} from '../types/enterprise.ts';

/**
 * Deterministic canonical JSON serializer (sorted object keys recursively).
 * Used to bind owner approvals to the exact action payload regardless of property order.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort();
    return `{${sortedKeys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(record[k])}`).join(',')}}`;
  }
  return JSON.stringify(String(value));
}

/**
 * Strictly validates a double-entry bookkeeping journal entry before posting:
 * - Minimum 2 lines
 * - Integer non-negative cents only
 * - No single line carrying both debit and credit
 * - Total debit MUST equal total credit and be > 0
 */
export function validateJournalEntryBalance(lines: JournalLineInput[]): JournalValidationResult {
  const errors: string[] = [];
  if (!Array.isArray(lines) || lines.length < 2) {
    errors.push('A posted journal entry must contain at least 2 lines.');
  }

  let totalDebitCents = 0;
  let totalCreditCents = 0;

  for (let i = 0; i < (lines?.length ?? 0); i++) {
    const line = lines[i];
    if (!line.accountCode || !line.accountCode.trim()) {
      errors.push(`Line ${i + 1}: accountCode is required.`);
    }
    if (!Number.isInteger(line.debitCents) || line.debitCents < 0) {
      errors.push(`Line ${i + 1}: debitCents must be a non-negative integer.`);
    }
    if (!Number.isInteger(line.creditCents) || line.creditCents < 0) {
      errors.push(`Line ${i + 1}: creditCents must be a non-negative integer.`);
    }
    if (line.debitCents > 0 && line.creditCents > 0) {
      errors.push(`Line ${i + 1}: cannot have both debit and credit on the same line.`);
    }
    if (line.debitCents === 0 && line.creditCents === 0) {
      errors.push(`Line ${i + 1}: debit or credit must be greater than zero.`);
    }
    totalDebitCents += Number.isFinite(line.debitCents) ? line.debitCents : 0;
    totalCreditCents += Number.isFinite(line.creditCents) ? line.creditCents : 0;
  }

  const imbalanceCents = totalDebitCents - totalCreditCents;
  if (totalDebitCents === 0 && totalCreditCents === 0) {
    errors.push('Journal entry total must be greater than zero.');
  } else if (imbalanceCents !== 0) {
    errors.push(`Journal entry is unbalanced by ${Math.abs(imbalanceCents)} cents.`);
  }

  return {
    valid: errors.length === 0,
    totalDebitCents,
    totalCreditCents,
    imbalanceCents,
    errors,
  };
}

/**
 * Computes transparent marketing metrics and offer profitability.
 * NEVER fabricates missing inputs as 0 — returns null with explicit warnings instead.
 */
export function computeMarketingMetrics(input: MarketingCampaignInput): MarketingCampaignMetrics {
  const missingDataWarnings: string[] = [];

  const adSpend = typeof input.adSpendCents === 'number' && input.adSpendCents >= 0 ? input.adSpendCents : null;
  const leads = typeof input.leadsCount === 'number' && input.leadsCount >= 0 ? input.leadsCount : null;
  const conversions =
    typeof input.conversionsCount === 'number' && input.conversionsCount >= 0 ? input.conversionsCount : null;
  const revenue =
    typeof input.attributedRevenueCents === 'number' && input.attributedRevenueCents >= 0
      ? input.attributedRevenueCents
      : null;

  if (adSpend === null) missingDataWarnings.push('Ad spend is missing.');
  if (leads === null) missingDataWarnings.push('Lead count is missing.');
  if (conversions === null) missingDataWarnings.push('Conversion count is missing.');
  if (revenue === null) missingDataWarnings.push('Attributed revenue is missing.');

  const costPerLeadCents = adSpend !== null && leads !== null && leads > 0 ? Math.round(adSpend / leads) : null;
  const costPerAcquisitionCents =
    adSpend !== null && conversions !== null && conversions > 0 ? Math.round(adSpend / conversions) : null;
  const roas = adSpend !== null && adSpend > 0 && revenue !== null ? Number((revenue / adSpend).toFixed(2)) : null;

  const hasAllProfitInputs =
    revenue !== null &&
    typeof input.productCostCents === 'number' &&
    typeof input.discountsCents === 'number' &&
    typeof input.taxesCents === 'number' &&
    typeof input.returnsCents === 'number' &&
    typeof input.shippingCents === 'number' &&
    adSpend !== null;

  let offerProfitCents: number | null = null;
  if (hasAllProfitInputs) {
    offerProfitCents =
      revenue! -
      input.productCostCents! -
      input.discountsCents! -
      input.taxesCents! -
      input.returnsCents! -
      input.shippingCents! -
      adSpend!;
  } else {
    missingDataWarnings.push(
      'Offer profitability requires revenue, product cost, discounts, taxes, returns, shipping, and ad spend.',
    );
  }

  return {
    costPerLeadCents,
    costPerAcquisitionCents,
    roas,
    offerProfitCents,
    missingDataWarnings,
  };
}

/**
 * Computes unambiguous revenue vs gross profit vs net profit figures in integer cents.
 */
export function computeFinancialSeparation(params: {
  revenueCents: number;
  refundsCents: number;
  cogsCents: number;
  operatingExpensesCents: number;
}): {
  netRevenueCents: number;
  grossProfitCents: number;
  netProfitCents: number;
} {
  const netRevenueCents = params.revenueCents - params.refundsCents;
  const grossProfitCents = netRevenueCents - params.cogsCents;
  const netProfitCents = grossProfitCents - params.operatingExpensesCents;
  return { netRevenueCents, grossProfitCents, netProfitCents };
}
