import type {
  EnterpriseWorkspaceData,
  OrgAutomationExecution,
  OrgAutomationRule,
} from '../types/enterprise.ts';
import { computeBusinessIntelligence } from './analyticsEngine.ts';
import { formatMinorUnits } from './internationalCurrency.ts';

export const RESTRICTED_AUTOMATION_ACTIONS = new Set([
  'create_purchase_order',
  'draft_invoice_reminders',
  'draft_feedback_response',
  'propose_task_assignments',
]);

export const AUTOMATION_TEMPLATES: Omit<OrgAutomationRule, 'id' | 'updatedAt'>[] = [
  {
    templateKey: 'low_inventory_reorder',
    name: 'Low Inventory Reorder Proposal',
    description:
      'Detects SKUs below reorder threshold, checks sales velocity and incoming POs, and prepares a purchase order proposal for manager approval.',
    triggerType: 'inventory.low_stock',
    conditionSummary: 'Available stock <= reorder threshold',
    proposedActionType: 'create_purchase_order',
    enabled: true,
    requireApproval: true,
    maxRetries: 2,
    lastRunAt: null,
  },
  {
    templateKey: 'order_validation',
    name: 'Order Validation & Fulfilment Prep',
    description:
      'Audits open orders for missing customer/stock data and proposes fulfilment tasks for the operations team.',
    triggerType: 'order.imported_or_pending',
    conditionSummary: 'Pending/unfulfilled orders require review',
    proposedActionType: 'create_fulfilment_tasks',
    enabled: true,
    requireApproval: true,
    maxRetries: 2,
    lastRunAt: null,
  },
  {
    templateKey: 'daily_business_report',
    name: 'Daily Executive Summary Report',
    description:
      'Compiles revenue, expenses, order funnel, delayed shipments, low-stock alerts, and open tasks into a Knowledge Base report.',
    triggerType: 'schedule.daily',
    conditionSummary: 'On demand or scheduled daily briefing',
    proposedActionType: 'generate_daily_report',
    enabled: true,
    requireApproval: true,
    maxRetries: 2,
    lastRunAt: null,
  },
  {
    templateKey: 'customer_feedback_triage',
    name: 'Customer Feedback Issue Triage',
    description:
      'Scans customer feedback notes to categorize issues and prepare suggested draft responses (always requires human approval before sending).',
    triggerType: 'customer.feedback_added',
    conditionSummary: 'Customer has non-empty feedback note',
    proposedActionType: 'draft_feedback_response',
    enabled: true,
    requireApproval: true,
    maxRetries: 2,
    lastRunAt: null,
  },
  {
    templateKey: 'delivery_delay_alerts',
    name: 'Delivery Delay & Exception Alerts',
    description:
      'Detects shipments marked delayed or failed and prepares operations alerts plus follow-up task proposals.',
    triggerType: 'logistics.delayed_or_failed',
    conditionSummary: 'Shipment status is delayed or failed',
    proposedActionType: 'flag_delayed_shipments',
    enabled: true,
    requireApproval: true,
    maxRetries: 2,
    lastRunAt: null,
  },
  {
    templateKey: 'task_assignment_proposals',
    name: 'Task Assignment Balancing Proposals',
    description:
      'Identifies unassigned open tasks and proposes assignment to active team members for manager review.',
    triggerType: 'workforce.unassigned_tasks',
    conditionSummary: 'Open task has no assignee',
    proposedActionType: 'propose_task_assignments',
    enabled: true,
    requireApproval: true,
    maxRetries: 2,
    lastRunAt: null,
  },
  {
    templateKey: 'invoice_reminders',
    name: 'Unpaid Invoice Reminder Drafts',
    description:
      'Finds unpaid or partial orders and drafts polite payment reminder messages (never sends external communication automatically).',
    triggerType: 'finance.unpaid_invoice',
    conditionSummary: 'Order payment status is unpaid or partial',
    proposedActionType: 'draft_invoice_reminders',
    enabled: true,
    requireApproval: true,
    maxRetries: 2,
    lastRunAt: null,
  },
  {
    templateKey: 'weekly_business_report',
    name: 'Weekly Executive Operations Report',
    description:
      'Compiles a 7-day summary of sales, expenses, shipments, returns, and team workload into a Knowledge Base report.',
    triggerType: 'schedule.weekly',
    conditionSummary: 'Last 7 days performance summary',
    proposedActionType: 'generate_weekly_report',
    enabled: true,
    requireApproval: true,
    maxRetries: 2,
    lastRunAt: null,
  },
];

function makeExecId(): string {
  return `exec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Evaluates a rule deterministically against current organization data.
 * Never spends money, sends external messages, or deletes data without approval.
 * Always formats monetary amounts using the active currency's exact ISO 4217 minor-unit precision.
 */
export function evaluateAutomationRule(
  rule: OrgAutomationRule,
  data: EnterpriseWorkspaceData,
  currencyCode = 'USD',
): OrgAutomationExecution[] {
  if (!rule.enabled) return [];
  const bi = computeBusinessIntelligence(data, { preset: 'all' });
  const now = new Date().toISOString();
  const out: OrgAutomationExecution[] = [];
  const fmt = (minor: number, code = currencyCode) => formatMinorUnits(minor, code);

  if (rule.proposedActionType === 'create_purchase_order') {
    const lowProducts = bi.products.filter((p) => p.suggestedReorderQty > 0);
    for (const p of lowProducts.slice(0, 8)) {
      const fullProd = data.products.find((item) => item.id === p.id);
      const unitCostCents = fullProd?.costCents ?? 0;
      const existingPendingPo = data.purchaseOrders.some(
        (po) => po.productId === p.id && (po.status === 'proposed' || po.status === 'ordered'),
      );
      if (existingPendingPo) continue;
      out.push({
        id: makeExecId(),
        ruleId: rule.id,
        ruleName: rule.name,
        status: 'awaiting_approval',
        analysisSummary: `${p.name} has ${p.availableQty} available (+${p.incomingQty} incoming), sold ${p.unitsSold} units. Proposed reorder: ${p.suggestedReorderQty} units (~${fmt(p.suggestedReorderQty * unitCostCents)} est. cost).`,
        proposedPayload: {
          actionType: 'create_purchase_order',
          productId: p.id,
          productName: p.name,
          qty: p.suggestedReorderQty,
          unitCostCents,
          currencyCode,
          supplierName: data.suppliers[0]?.name ?? 'Primary Supplier',
        },
        retryCount: 0,
        createdAt: now,
      });
    }
  } else if (rule.proposedActionType === 'create_fulfilment_tasks') {
    const pendingOrders = data.orders.filter(
      (o) => o.status === 'pending' || o.fulfilmentStatus === 'pending',
    );
    if (pendingOrders.length > 0) {
      out.push({
        id: makeExecId(),
        ruleId: rule.id,
        ruleName: rule.name,
        status: 'awaiting_approval',
        analysisSummary: `Found ${pendingOrders.length} pending order(s) totalling ${fmt(
          pendingOrders.reduce((s, o) => s + o.totalCents, 0),
        )}. Proposing fulfilment review task(s).`,
        proposedPayload: {
          actionType: 'create_fulfilment_tasks',
          orderNumbers: pendingOrders.slice(0, 10).map((o) => o.orderNumber),
          taskTitle: `Review & fulfil ${pendingOrders.length} pending order(s)`,
        },
        retryCount: 0,
        createdAt: now,
      });
    }
  } else if (rule.proposedActionType === 'generate_daily_report') {
    const summary = [
      `Revenue: ${fmt(bi.executive.totalRevenueCents)}`,
      `Expenses: ${fmt(bi.executive.totalExpensesCents)}`,
      `Net Profit: ${fmt(bi.executive.netProfitCents)}`,
      `Orders: ${bi.executive.ordersReceived} total (${bi.executive.ordersPending} pending)`,
      `Low-stock items: ${bi.executive.lowStockCount}`,
      `Delayed/failed shipments: ${bi.executive.delayedShipments}`,
      `Open tasks: ${bi.executive.openTasksCount}`,
    ].join(' | ');
    out.push({
      id: makeExecId(),
      ruleId: rule.id,
      ruleName: rule.name,
      status: rule.requireApproval ? 'awaiting_approval' : 'completed',
      analysisSummary: summary,
      proposedPayload: {
        actionType: 'generate_daily_report',
        reportTitle: `Daily Business Report (${now.slice(0, 10)})`,
        reportContent: `# Daily Business Report — ${now.slice(0, 10)}\n\n- Currency: ${currencyCode}\n- Total Revenue: ${fmt(bi.executive.totalRevenueCents)}\n- Total Expenses: ${fmt(bi.executive.totalExpensesCents)}\n- Gross Profit: ${fmt(bi.executive.grossProfitCents)} (${bi.executive.grossMarginPct}%)\n- Net Profit: ${fmt(bi.executive.netProfitCents)}\n- Orders Received: ${bi.executive.ordersReceived} (${bi.executive.ordersCompleted} completed, ${bi.executive.ordersPending} pending, ${bi.executive.ordersCancelled} cancelled)\n- Low-Stock Products: ${bi.executive.lowStockCount}\n- Delayed Shipments: ${bi.executive.delayedShipments}\n- Open Tasks: ${bi.executive.openTasksCount}\n${bi.sampleDataDetected ? '\n*Note: Includes clearly labeled sample/demo records.*' : ''}`,
      },
      retryCount: 0,
      createdAt: now,
      resolvedAt: rule.requireApproval ? null : now,
    });
  } else if (rule.proposedActionType === 'draft_feedback_response') {
    const withFeedback = data.customers.filter((c) => c.feedback && c.feedback.trim().length > 0);
    for (const c of withFeedback.slice(0, 5)) {
      const lower = c.feedback.toLowerCase();
      const category = /delay|late|ship|deliver/.test(lower)
        ? 'Delivery'
        : /price|cost|refund|bill/.test(lower)
          ? 'Billing / Refund'
          : /broken|defect|quality|damage/.test(lower)
            ? 'Product Quality'
            : 'General';
      out.push({
        id: makeExecId(),
        ruleId: rule.id,
        ruleName: rule.name,
        status: 'awaiting_approval',
        analysisSummary: `Customer "${c.name}" feedback categorized as [${category}]. Suggested draft prepared for human review (never sent automatically).`,
        proposedPayload: {
          actionType: 'draft_feedback_response',
          customerId: c.id,
          customerName: c.name,
          category,
          draftReply: `Hi ${c.name}, thank you for sharing your feedback regarding ${category.toLowerCase()}. Our team has logged your note and is reviewing the next steps. We appreciate your patience and will follow up shortly.`,
        },
        retryCount: 0,
        createdAt: now,
      });
    }
  } else if (rule.proposedActionType === 'flag_delayed_shipments') {
    const delayed = data.shipments.filter(
      (s) => s.status === 'delayed' || s.status === 'failed',
    );
    if (delayed.length > 0) {
      out.push({
        id: makeExecId(),
        ruleId: rule.id,
        ruleName: rule.name,
        status: 'awaiting_approval',
        analysisSummary: `Detected ${delayed.length} delayed/failed shipment(s) (${delayed
          .slice(0, 4)
          .map((s) => s.orderNumber)
          .join(', ')}). Proposing carrier follow-up task.`,
        proposedPayload: {
          actionType: 'flag_delayed_shipments',
          shipmentIds: delayed.slice(0, 10).map((s) => s.id),
          taskTitle: `Follow up on ${delayed.length} delayed/failed shipment(s)`,
        },
        retryCount: 0,
        createdAt: now,
      });
    }
  } else if (rule.proposedActionType === 'propose_task_assignments') {
    const unassigned = data.tasks.filter(
      (t) => t.status !== 'done' && (!t.assigneeName || !t.assigneeName.trim()),
    );
    const activeStaff = data.employees.filter((e) => e.status === 'active');
    if (unassigned.length > 0 && activeStaff.length > 0) {
      const suggestions = unassigned.slice(0, 5).map((task, idx) => ({
        taskId: task.id,
        taskTitle: task.title,
        suggestedAssignee: activeStaff[idx % activeStaff.length].name,
      }));
      out.push({
        id: makeExecId(),
        ruleId: rule.id,
        ruleName: rule.name,
        status: 'awaiting_approval',
        analysisSummary: `${unassigned.length} open task(s) lack an assignee. Prepared balanced suggestions across ${activeStaff.length} active team member(s).`,
        proposedPayload: {
          actionType: 'propose_task_assignments',
          suggestions,
        },
        retryCount: 0,
        createdAt: now,
      });
    }
  } else if (rule.proposedActionType === 'draft_invoice_reminders') {
    const unpaid = data.orders.filter(
      (o) => o.status !== 'cancelled' && (o.paymentStatus === 'unpaid' || o.paymentStatus === 'partial'),
    );
    for (const o of unpaid.slice(0, 6)) {
      const ordCurrency = o.currencyCode || currencyCode;
      out.push({
        id: makeExecId(),
        ruleId: rule.id,
        ruleName: rule.name,
        status: 'awaiting_approval',
        analysisSummary: `Order ${o.orderNumber} (${o.customerName}) has balance ${fmt(o.totalCents, ordCurrency)} marked ${o.paymentStatus}. Draft reminder ready for review (never sent automatically).`,
        proposedPayload: {
          actionType: 'draft_invoice_reminders',
          orderId: o.id,
          orderNumber: o.orderNumber,
          customerName: o.customerName,
          amountCents: o.totalCents,
          currencyCode: ordCurrency,
          draftMessage: `Hi ${o.customerName}, this is a friendly reminder regarding order ${o.orderNumber} (${fmt(o.totalCents, ordCurrency)}). Please let us know if you need an updated copy of the invoice or have any questions.`,
        },
        retryCount: 0,
        createdAt: now,
      });
    }
  } else if (rule.proposedActionType === 'generate_weekly_report') {
    const weekly = computeBusinessIntelligence(data, { preset: 'week' });
    out.push({
      id: makeExecId(),
      ruleId: rule.id,
      ruleName: rule.name,
      status: rule.requireApproval ? 'awaiting_approval' : 'completed',
      analysisSummary: `7-day summary: Rev ${fmt(weekly.executive.totalRevenueCents)} | Exp ${fmt(weekly.executive.totalExpensesCents)} | Net ${fmt(weekly.executive.netProfitCents)} | Orders ${weekly.executive.ordersReceived}`,
      proposedPayload: {
        actionType: 'generate_weekly_report',
        reportTitle: `Weekly Business Report (${now.slice(0, 10)})`,
        reportContent: `# Weekly Business Report — Ending ${now.slice(0, 10)}\n\n- Currency: ${currencyCode}\n- 7-Day Revenue: ${fmt(weekly.executive.totalRevenueCents)}\n- 7-Day Expenses: ${fmt(weekly.executive.totalExpensesCents)}\n- 7-Day Gross Profit: ${fmt(weekly.executive.grossProfitCents)} (${weekly.executive.grossMarginPct}%)\n- 7-Day Net Profit: ${fmt(weekly.executive.netProfitCents)}\n- Orders Received: ${weekly.executive.ordersReceived}\n- Returns Logged: ${weekly.executive.ordersReturned}\n- Delayed Shipments: ${weekly.executive.delayedShipments}\n- Low Stock SKUs: ${weekly.executive.lowStockCount}\n${weekly.sampleDataDetected ? '\n*Note: Includes clearly labeled sample/demo records.*' : ''}`,
      },
      retryCount: 0,
      createdAt: now,
      resolvedAt: rule.requireApproval ? null : now,
    });
  }

  return out;
}

