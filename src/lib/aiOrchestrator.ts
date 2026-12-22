import { getGeminiClient } from './gemini.ts';
import { computeBusinessIntelligence } from './analyticsEngine.ts';
import type {
  AgentResult,
  CompanyProfile,
  ConflictAlert,
  EnterpriseWorkspaceData,
  OrchestrationJob,
  SpecialistAgentId,
} from '../types/enterprise.ts';

interface AgentSpec {
  id: SpecialistAgentId;
  name: string;
  model: 'gemini-helium' | 'gemini-3.5-flash-lite';
  focus: string;
}

const AGENT_SPECS: Record<SpecialistAgentId, AgentSpec> = {
  business_analyst: {
    id: 'business_analyst',
    name: 'Business Analyst Agent',
    model: 'gemini-helium',
    focus: 'Evaluate overall revenue, growth trends, and strategic priorities.',
  },
  finance_analyst: {
    id: 'finance_analyst',
    name: 'Finance Analyst Agent',
    model: 'gemini-helium',
    focus: 'Analyze COGS, gross margin, net profit, cash flow, receivables, and expense categories.',
  },
  inventory: {
    id: 'inventory',
    name: 'Inventory Agent',
    model: 'gemini-3.5-flash-lite',
    focus: 'Analyze stock availability, low-stock alerts, shortage forecasts, and reorder priorities.',
  },
  sales: {
    id: 'sales',
    name: 'Sales Agent',
    model: 'gemini-3.5-flash-lite',
    focus: 'Analyze order funnel, average order value, best-selling products, and order sources.',
  },
  customer_intel: {
    id: 'customer_intel',
    name: 'Customer Intelligence Agent',
    model: 'gemini-3.5-flash-lite',
    focus: 'Analyze repeat buyers, customer lifetime spend, and feedback themes without inferring sensitive traits.',
  },
  operations: {
    id: 'operations',
    name: 'Operations Agent',
    model: 'gemini-3.5-flash-lite',
    focus: 'Analyze open tasks, workload bottlenecks, and fulfilment timing.',
  },
  logistics_analyst: {
    id: 'logistics_analyst',
    name: 'Logistics Analyst Agent',
    model: 'gemini-3.5-flash-lite',
    focus: 'Analyze carriers, shipment delays, failed delivery attempts, warehouse capacity, and on-time delivery rate.',
  },
  research: {
    id: 'research',
    name: 'Research Agent',
    model: 'gemini-helium',
    focus: 'Synthesize company knowledge base policies, SOPs, and industry operating best practices.',
  },
  data_analyst: {
    id: 'data_analyst',
    name: 'Data Analyst Agent',
    model: 'gemini-3.5-flash-lite',
    focus: 'Evaluate data completeness, import quality, duplicates, and missing cost/tracking fields.',
  },
  report: {
    id: 'report',
    name: 'Report Agent',
    model: 'gemini-helium',
    focus: 'Consolidate findings from all specialist agents into one clear executive briefing.',
  },
  quality_verifier: {
    id: 'quality_verifier',
    name: 'Quality Verification Agent',
    model: 'gemini-3.5-flash-lite',
    focus: 'Deterministically verify calculations, sample-data warnings, and conflicting assumptions.',
  },
};

function selectAgentsForGoal(goal: string, requested?: SpecialistAgentId[]): SpecialistAgentId[] {
  if (requested && requested.length > 0) {
    return requested.filter((id) => id !== 'report' && id !== 'quality_verifier');
  }
  const g = goal.toLowerCase();
  if (/entire|all|full|overall|complete|audit|business/.test(g)) {
    return [
      'business_analyst',
      'finance_analyst',
      'inventory',
      'sales',
      'customer_intel',
      'operations',
      'logistics_analyst',
      'data_analyst',
    ];
  }
  const picked: SpecialistAgentId[] = [];
  if (/profit|margin|expense|cash|finance|tax|invoice|revenue/.test(g)) picked.push('finance_analyst');
  if (/stock|inventory|reorder|warehouse|shortage|sku/.test(g)) picked.push('inventory');
  if (/order|sale|product|selling/.test(g)) picked.push('sales');
  if (/customer|repeat|feedback|buyer|churn/.test(g)) picked.push('customer_intel');
  if (/task|team|employee|operat|workflow/.test(g)) picked.push('operations');
  if (/deliver|ship|delay|carrier|transit|logistic|track|warehouse/.test(g)) picked.push('logistics_analyst');
  if (/excel|csv|sheet|data|import|duplicate/.test(g)) picked.push('data_analyst');
  if (/policy|sop|knowledge|industry|research/.test(g)) picked.push('research');
  if (picked.length === 0) {
    return ['business_analyst', 'finance_analyst', 'inventory', 'operations', 'logistics_analyst'];
  }
  return Array.from(new Set(picked));
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runSingleAgentWithRetry(
  spec: AgentSpec,
  goal: string,
  contextPayload: string,
  sources: string[],
  preferredModel?: 'gemini-helium' | 'gemini-3.5-flash-lite',
): Promise<AgentResult> {
  const started = Date.now();
  const primaryModel = preferredModel ?? spec.model;
  const modelsToTry: Array<'gemini-helium' | 'gemini-3.5-flash-lite'> =
    primaryModel === 'gemini-helium'
      ? ['gemini-helium', 'gemini-3.5-flash-lite']
      : ['gemini-3.5-flash-lite', 'gemini-helium'];

  let lastErr: unknown;
  for (let attempt = 0; attempt < modelsToTry.length; attempt++) {
    const model = modelsToTry[attempt];
    try {
      const ai = getGeminiClient();
      const prompt = [
        `Goal: ${goal}`,
        `Authorized Company Snapshot (use ONLY these verified facts; do NOT invent numbers):`,
        contextPayload,
        ``,
        `Return a strict JSON object with keys:`,
        `{ "summary": string, "findings": string[], "recommendations": string[], "confidenceNote": string }`,
      ].join('\n');

      const interaction = await withTimeout(
        ai.interactions.create({
          model,
          input: prompt,
          system_instruction: `You are the ${spec.name} inside SHADOW LEGION OS. Role: ${spec.focus}. Never expose chain-of-thought. Never fabricate numbers not present in the snapshot. Keep output concise, factual, and strictly JSON.`,
          ...(model === 'gemini-3.5-flash-lite'
            ? { generation_config: { thinking_level: 'minimal' } }
            : {}),
          store: false,
        }),
        18_000,
        spec.name,
      );

      const raw = (interaction.output_text ?? '').trim();
      const jsonMatch = /\{[\s\S]*\}/.exec(raw);
      let parsed: {
        summary?: string;
        findings?: string[];
        recommendations?: string[];
        confidenceNote?: string;
      } = {};
      if (jsonMatch) {
        try {
          parsed = JSON.parse(jsonMatch[0]);
        } catch {
          parsed = { summary: raw.slice(0, 500), findings: [], recommendations: [] };
        }
      } else {
        parsed = { summary: raw.slice(0, 500), findings: [], recommendations: [] };
      }

      return {
        agentId: spec.id,
        agentName: spec.name,
        status: 'completed',
        durationMs: Date.now() - started,
        modelUsed: model,
        sources,
        findings: Array.isArray(parsed.findings) ? parsed.findings.slice(0, 5).map(String) : [],
        recommendations: Array.isArray(parsed.recommendations)
          ? parsed.recommendations.slice(0, 5).map(String)
          : [],
        confidenceNote:
          typeof parsed.confidenceNote === 'string' && parsed.confidenceNote.trim()
            ? parsed.confidenceNote.trim()
            : 'Based solely on authorized workspace records.',
        summary:
          typeof parsed.summary === 'string' && parsed.summary.trim()
            ? parsed.summary.trim()
            : raw.slice(0, 400),
      };
    } catch (err) {
      lastErr = err;
    }
  }

  return {
    agentId: spec.id,
    agentName: spec.name,
    status: 'failed',
    durationMs: Date.now() - started,
    modelUsed: spec.model,
    sources,
    findings: [],
    recommendations: [],
    confidenceNote: 'Agent execution failed; retry or verify server API key.',
    summary: 'Unavailable due to upstream error or timeout.',
    error: lastErr instanceof Error ? lastErr.message : 'Execution failed',
  };
}

/**
 * Deterministic verification checks run by the Quality Verification Agent
 * so financial math is NEVER left solely to LLM reasoning.
 */
export function runDeterministicVerification(
  data: EnterpriseWorkspaceData,
): Array<{ label: string; passed: boolean; detail: string }> {
  const bi = computeBusinessIntelligence(data, { preset: 'all' });
  const checks: Array<{ label: string; passed: boolean; detail: string }> = [];

  const orderLinesOk = data.orders.every((o) => {
    const lineSum = o.items.reduce((s, l) => s + l.qty * l.unitPriceCents, 0);
    return Math.abs(lineSum - o.subtotalCents) <= 1;
  });
  checks.push({
    label: 'Order subtotal reconciliation',
    passed: orderLinesOk,
    detail: orderLinesOk
      ? `All ${data.orders.length} order(s) reconcile with line-item sums.`
      : 'One or more imported orders have a subtotal mismatch.',
  });

  const hasProductCosts =
    data.products.length === 0 || data.products.some((p) => p.costCents > 0);
  checks.push({
    label: 'COGS cost basis present',
    passed: hasProductCosts,
    detail: hasProductCosts
      ? 'Product cost records are available for gross margin calculation.'
      : 'No unit costs recorded — gross margin may be overstated.',
  });

  checks.push({
    label: 'Sample data separation check',
    passed: !bi.sampleDataDetected,
    detail: bi.sampleDataDetected
      ? 'Sample/demo records detected; metrics include demo rows.'
      : 'No sample/demo records detected in workspace.',
  });

  const stockIntegrity = data.products.every(
    (p) => p.stockQty >= 0 && p.reservedQty >= 0 && p.damagedQty >= 0,
  );
  checks.push({
    label: 'Inventory quantity integrity',
    passed: stockIntegrity,
    detail: stockIntegrity
      ? `All ${data.products.length} product(s) have valid non-negative quantities.`
      : 'Negative stock quantity detected — review inventory movements.',
  });

  return checks;
}

export function detectAgentConflicts(data: EnterpriseWorkspaceData): ConflictAlert[] {
  const bi = computeBusinessIntelligence(data, { preset: 'all' });
  const alerts: ConflictAlert[] = [];

  if (bi.executive.totalRevenueCents > 0 && bi.executive.netProfitCents < 0) {
    alerts.push({
      id: 'conflict-rev-profit',
      severity: 'warning',
      agents: ['Sales Agent', 'Finance Analyst Agent'],
      summary: 'Strong sales volume coexists with negative net profit.',
      resolutionHint: 'Check operating expenses, unit COGS, and refund totals before increasing marketing spend.',
    });
  }

  if (bi.executive.lowStockCount > 0 && bi.executive.ordersPending > 0) {
    alerts.push({
      id: 'conflict-stock-orders',
      severity: 'warning',
      agents: ['Inventory Agent', 'Operations Agent'],
      summary: `${bi.executive.ordersPending} pending order(s) overlap with ${bi.executive.lowStockCount} low-stock product(s).`,
      resolutionHint: 'Confirm available stock before promising dispatch dates or approving sales promotions.',
    });
  }

  if (
    bi.executive.delayedShipments > 0 &&
    bi.executive.deliveryOnTimeRatePct !== null &&
    bi.executive.deliveryOnTimeRatePct >= 90
  ) {
    alerts.push({
      id: 'conflict-delivery-rate',
      severity: 'info',
      agents: ['Logistics Analyst Agent', 'Customer Intelligence Agent'],
      summary: `Historical on-time rate looks healthy (${bi.executive.deliveryOnTimeRatePct}%), but ${bi.executive.delayedShipments} active shipment(s) are currently delayed or failed.`,
      resolutionHint: 'Investigate active carrier delays proactively before customer feedback degrades.',
    });
  }

  if (bi.executive.outstandingInvoicesCents > bi.executive.cashFlowCents && bi.executive.outstandingInvoicesCents > 0) {
    alerts.push({
      id: 'conflict-receivables-cash',
      severity: 'warning',
      agents: ['Finance Analyst Agent', 'Business Analyst Agent'],
      summary: 'Uncollected receivables exceed net cash flow.',
      resolutionHint: 'Prioritize invoice payment reminders to protect working capital.',
    });
  }

  return alerts;
}

/**
 * Dependency-aware Multi-Agent Orchestrator:
 * Stage 1: Independent specialist agents execute concurrently (bounded pool).
 * Stage 2: Deterministic Quality Verification Agent cross-checks math, data & conflicts.
 * Stage 3: Report Agent consolidates verified findings into one briefing.
 */
export async function runMultiAgentOrchestration(options: {
  goal: string;
  profile: Partial<CompanyProfile> | null;
  data: EnterpriseWorkspaceData;
  requestedAgents?: SpecialistAgentId[];
  preferredModel?: 'gemini-helium' | 'gemini-3.5-flash-lite';
}): Promise<OrchestrationJob> {
  const bi = computeBusinessIntelligence(options.data, { preset: 'all' });
  const currency = options.profile?.currency || 'USD';
  const fmt = (cents: number) => `${currency} ${(cents / 100).toFixed(2)}`;

  const contextPayload = JSON.stringify({
    company: options.profile
      ? {
          name: options.profile.companyName,
          type: options.profile.businessType,
          industry: options.profile.industry,
          currency,
        }
      : { name: 'Workspace', currency },
    executive: {
      revenue: fmt(bi.executive.totalRevenueCents),
      expenses: fmt(bi.executive.totalExpensesCents),
      cogs: fmt(bi.executive.cogsCents),
      grossProfit: fmt(bi.executive.grossProfitCents),
      grossMarginPct: bi.executive.grossMarginPct,
      netProfit: fmt(bi.executive.netProfitCents),
      cashFlow: fmt(bi.executive.cashFlowCents),
      outstandingInvoices: fmt(bi.executive.outstandingInvoicesCents),
      ordersReceived: bi.executive.ordersReceived,
      ordersCompleted: bi.executive.ordersCompleted,
      ordersPending: bi.executive.ordersPending,
      ordersCancelled: bi.executive.ordersCancelled,
      delayedShipments: bi.executive.delayedShipments,
      lowStockCount: bi.executive.lowStockCount,
      inventoryValue: fmt(bi.executive.inventoryValueCents),
      openTasks: bi.executive.openTasksCount,
    },
    topProducts: bi.products.slice(0, 8),
    topCustomers: bi.customers.slice(0, 8),
    expensesByCategory: bi.expensesByCategory.slice(0, 6),
    knowledgeDocs: options.data.knowledgeDocs.slice(0, 5).map((d) => ({
      title: d.title,
      category: d.category,
      updatedAt: d.updatedAt,
      excerpt: d.content.slice(0, 260),
    })),
    dataImports: options.data.imports.slice(0, 5),
    sampleDataDetected: bi.sampleDataDetected,
    warnings: bi.warnings,
  });

  const baseSources = [
    `${options.data.orders.length} order(s)`,
    `${options.data.products.length} product(s)`,
    `${options.data.customers.length} customer(s)`,
    `${options.data.expenses.length} expense(s)`,
    `${options.data.shipments.length} shipment(s)`,
    `${options.data.knowledgeDocs.length} knowledge doc(s)`,
  ];

  const selectedIds = selectAgentsForGoal(options.goal, options.requestedAgents);
  // Concurrency cap of 4 parallel agents at a time
  const agentResults: AgentResult[] = [];
  for (let i = 0; i < selectedIds.length; i += 4) {
    const batch = selectedIds.slice(i, i + 4);
    const settled = await Promise.all(
      batch.map((id) =>
        runSingleAgentWithRetry(
          AGENT_SPECS[id],
          options.goal,
          contextPayload,
          baseSources,
          options.preferredModel,
        ),
      ),
    );
    agentResults.push(...settled);
  }

  // Stage 2: Deterministic Quality Verification & Conflict Detection
  const verStart = Date.now();
  const verificationChecks = runDeterministicVerification(options.data);
  const conflictAlerts = detectAgentConflicts(options.data);
  const failedChecks = verificationChecks.filter((c) => !c.passed);
  agentResults.push({
    agentId: 'quality_verifier',
    agentName: 'Quality Verification Agent',
    status: 'completed',
    durationMs: Date.now() - verStart,
    modelUsed: 'deterministic-verifier',
    sources: ['Deterministic SQL/TypeScript ledger checks'],
    findings: verificationChecks.map((c) => `${c.passed ? 'PASS' : 'WARN'}: ${c.label} — ${c.detail}`),
    recommendations: failedChecks.map((c) => `Review: ${c.label} (${c.detail})`),
    confidenceNote: 'Exact deterministic calculation — not model-estimated.',
    summary:
      failedChecks.length === 0
        ? 'All deterministic data integrity checks passed.'
        : `${failedChecks.length} check(s) flagged for review.`,
  });

  // Stage 3: Consolidated Report Agent
  const completedAgents = agentResults.filter(
    (a) => a.status === 'completed' && a.agentId !== 'quality_verifier',
  );
  let consolidatedReport = '';
  const repStart = Date.now();
  if (completedAgents.length > 0) {
    try {
      const ai = getGeminiClient();
      const synthPrompt = [
        `Consolidate these verified specialist agent findings into ONE concise executive report for goal: "${options.goal}".`,
        `Never invent numbers not present below. Cite warnings clearly.`,
        JSON.stringify({
          agentOutputs: completedAgents.map((a) => ({
            agent: a.agentName,
            summary: a.summary,
            findings: a.findings,
            recommendations: a.recommendations,
          })),
          verification: verificationChecks,
        }),
      ].join('\n');

      const synth = await withTimeout(
        ai.interactions.create({
          model: 'gemini-helium',
          input: synthPrompt,
          system_instruction:
            'You are the Executive Report Agent inside SHADOW LEGION OS. Produce a crisp, structured report with headings: Executive Summary, Key Findings, Priority Actions, Data Limitations. Do not expose chain-of-thought.',
          store: false,
        }),
        20_000,
        'Report Agent',
      );
      consolidatedReport = synth.output_text?.trim() ?? '';
    } catch {
      consolidatedReport = completedAgents
        .map((a) => `### ${a.agentName}\n${a.summary}\n${a.recommendations.map((r) => `- ${r}`).join('\n')}`)
        .join('\n\n');
    }
  } else {
    consolidatedReport =
      `Deterministic snapshot (AI agents unavailable right now):\n` +
      `- Revenue: ${fmt(bi.executive.totalRevenueCents)}\n` +
      `- Expenses: ${fmt(bi.executive.totalExpensesCents)}\n` +
      `- Gross Profit: ${fmt(bi.executive.grossProfitCents)} (${bi.executive.grossMarginPct}%)\n` +
      `- Net Profit: ${fmt(bi.executive.netProfitCents)}\n` +
      `- Orders: ${bi.executive.ordersReceived} | Low Stock: ${bi.executive.lowStockCount} | Open Tasks: ${bi.executive.openTasksCount}`;
  }

  agentResults.push({
    agentId: 'report',
    agentName: 'Report Agent',
    status: 'completed',
    durationMs: Date.now() - repStart,
    modelUsed: completedAgents.length > 0 ? 'gemini-helium' : 'deterministic-fallback',
    sources: agentResults.map((a) => a.agentName),
    findings: [],
    recommendations: [],
    confidenceNote: 'Synthesizes completed specialist outputs and deterministic checks.',
    summary: 'Consolidated executive briefing ready.',
  });

  const limitations = [
    ...bi.warnings,
    'Recommendations require human review before executing financial, purchase, or external communication actions.',
  ];

  const anyCompleted = completedAgents.length > 0;
  const anyFailed = agentResults.some((a) => a.status === 'failed');

  return {
    id: `aijob-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    goal: options.goal,
    status: !anyCompleted && anyFailed ? 'failed' : anyFailed ? 'partial' : 'completed',
    preferredModel: options.preferredModel,
    agentsUsed: agentResults,
    consolidatedReport,
    verificationChecks,
    conflictAlerts,
    limitations,
    createdAt: new Date().toISOString(),
  };
}

export const ALL_SPECIALIST_AGENTS = Object.values(AGENT_SPECS);
