import type {
  BizModuleId,
  BusinessType,
  IndustryTemplateConfig,
  OrgRoleKey,
} from '../types/enterprise.ts';

export type OrgPermission =
  | 'org:read'
  | 'org:manage'
  | 'members:manage'
  | 'audit:read'
  | 'products:write'
  | 'inventory:write'
  | 'orders:write'
  | 'pos:write'
  | 'customers:write'
  | 'finance:read'
  | 'finance:write'
  | 'accounting:read'
  | 'accounting:write'
  | 'marketing:write'
  | 'logistics:write'
  | 'workforce:write'
  | 'data:import'
  | 'automation:manage'
  | 'automation:approve'
  | 'approvals:delegate'
  | 'ai:run'
  | 'knowledge:write'
  | 'integrations:manage';

export const ROLE_DEFINITIONS: Record<
  OrgRoleKey,
  { label: string; description: string; permissions: OrgPermission[] }
> = {
  owner: {
    label: 'Company Owner',
    description: 'Full access to all company modules, members, billing, accounting, and approvals.',
    permissions: [
      'org:read',
      'org:manage',
      'members:manage',
      'audit:read',
      'products:write',
      'inventory:write',
      'orders:write',
      'pos:write',
      'customers:write',
      'finance:read',
      'finance:write',
      'accounting:read',
      'accounting:write',
      'marketing:write',
      'logistics:write',
      'workforce:write',
      'data:import',
      'automation:manage',
      'automation:approve',
      'approvals:delegate',
      'ai:run',
      'knowledge:write',
      'integrations:manage',
    ],
  },
  admin: {
    label: 'Company Admin',
    description: 'Administrative control over workspace operations, finance, and members.',
    permissions: [
      'org:read',
      'org:manage',
      'members:manage',
      'audit:read',
      'products:write',
      'inventory:write',
      'orders:write',
      'pos:write',
      'customers:write',
      'finance:read',
      'finance:write',
      'accounting:read',
      'accounting:write',
      'marketing:write',
      'logistics:write',
      'workforce:write',
      'data:import',
      'automation:manage',
      'automation:approve',
      'approvals:delegate',
      'ai:run',
      'knowledge:write',
      'integrations:manage',
    ],
  },
  operations_manager: {
    label: 'Operations Manager',
    description: 'Manages orders, POS, logistics, workforce tasks, inventory, and workflow approvals.',
    permissions: [
      'org:read',
      'audit:read',
      'inventory:write',
      'orders:write',
      'pos:write',
      'logistics:write',
      'workforce:write',
      'data:import',
      'automation:manage',
      'automation:approve',
      'ai:run',
      'knowledge:write',
    ],
  },
  finance_manager: {
    label: 'Finance Manager',
    description: 'Manages double-entry accounting, expenses, invoices, refunds, and PO approvals.',
    permissions: [
      'org:read',
      'audit:read',
      'finance:read',
      'finance:write',
      'accounting:read',
      'accounting:write',
      'data:import',
      'automation:approve',
      'ai:run',
      'knowledge:write',
    ],
  },
  sales_manager: {
    label: 'Sales Manager',
    description: 'Manages customers, online orders, showroom POS, returns, and sales analytics.',
    permissions: [
      'org:read',
      'orders:write',
      'pos:write',
      'customers:write',
      'data:import',
      'ai:run',
      'knowledge:write',
    ],
  },
  inventory_manager: {
    label: 'Inventory Manager',
    description: 'Manages products, warehouses, stock movements, transfers, and reorder requests.',
    permissions: [
      'org:read',
      'products:write',
      'inventory:write',
      'logistics:write',
      'data:import',
      'automation:approve',
      'ai:run',
      'knowledge:write',
    ],
  },
  marketing_manager: {
    label: 'Marketing Manager',
    description: 'Manages campaigns, UTM attribution, ad budgets, creative assets, and CRM segmentation.',
    permissions: [
      'org:read',
      'customers:write',
      'marketing:write',
      'data:import',
      'ai:run',
      'knowledge:write',
    ],
  },
  analyst: {
    label: 'Analyst',
    description: 'Read-only access to operational & financial data with full analytics, spreadsheets, and AI agents.',
    permissions: ['org:read', 'finance:read', 'accounting:read', 'audit:read', 'data:import', 'ai:run'],
  },
  employee: {
    label: 'Employee',
    description: 'Updates assigned tasks, views knowledge base, and runs basic workspace tools.',
    permissions: ['org:read', 'workforce:write', 'ai:run'],
  },
  viewer: {
    label: 'Read-only Viewer',
    description: 'Read-only visibility into authorized dashboards and reports.',
    permissions: ['org:read'],
  },
};

export function hasPermission(roleKey: OrgRoleKey, permission: OrgPermission): boolean {
  const def = ROLE_DEFINITIONS[roleKey];
  if (!def) return false;
  return def.permissions.includes(permission);
}

export const INDUSTRY_TEMPLATES: IndustryTemplateConfig[] = [
  {
    id: 'retail',
    label: 'Retail',
    description: 'Storefront POS sales, SKU/barcode stock tracking, walk-in customers, and daily cash book.',
    defaultModules: ['overview', 'products', 'inventory', 'orders', 'pos', 'customers', 'finance', 'accounting', 'marketing', 'workforce', 'data_hub', 'automation', 'approvals', 'ai_agents', 'knowledge', 'integrations', 'audit', 'settings'],
    defaultFields: ['sku', 'barcode', 'mrp', 'gstRate', 'branchName'],
    recommendedWorkflows: ['low_inventory_reorder', 'daily_business_report', 'invoice_reminders'],
    dashboardKpis: ['Revenue', 'Gross Profit', 'Offline POS Sales', 'Low-Stock SKUs', 'Average Order Value'],
  },
  {
    id: 'ecommerce',
    label: 'E-commerce',
    description: 'Online orders, fulfilment, shipping carriers, returns, refunds, and campaign attribution.',
    defaultModules: ['overview', 'products', 'inventory', 'orders', 'customers', 'logistics', 'finance', 'accounting', 'marketing', 'data_hub', 'automation', 'approvals', 'ai_agents', 'knowledge', 'integrations', 'audit', 'settings'],
    defaultFields: ['sku', 'weightGrams', 'utmSource', 'trackingRef', 'returnWindowDays'],
    recommendedWorkflows: ['order_validation', 'delivery_delay_alerts', 'low_inventory_reorder', 'customer_feedback_triage'],
    dashboardKpis: ['Online Revenue', 'Net Profit', 'Return Rate', 'ROAS', 'Delivered Orders'],
  },
  {
    id: 'wholesale',
    label: 'Wholesale & Distribution',
    description: 'Bulk B2B orders, multi-warehouse transfers, supplier POs, credit notes, and payables.',
    defaultModules: ['overview', 'products', 'inventory', 'orders', 'customers', 'logistics', 'finance', 'accounting', 'workforce', 'data_hub', 'automation', 'approvals', 'ai_agents', 'knowledge', 'integrations', 'audit', 'settings'],
    defaultFields: ['sku', 'moq', 'tierPrice', 'gstin', 'creditDays', 'warehouseCode'],
    recommendedWorkflows: ['low_inventory_reorder', 'invoice_reminders', 'delivery_delay_alerts'],
    dashboardKpis: ['B2B Revenue', 'Accounts Receivable', 'Warehouse Valuation', 'Overdue Invoices', 'Pending POs'],
  },
  {
    id: 'manufacturing',
    label: 'Manufacturing',
    description: 'Raw material inventory, batch tracking, production cost centers, suppliers, and dispatch.',
    defaultModules: ['overview', 'products', 'inventory', 'orders', 'logistics', 'finance', 'accounting', 'workforce', 'data_hub', 'automation', 'approvals', 'ai_agents', 'knowledge', 'audit', 'settings'],
    defaultFields: ['batchNumber', 'bomRef', 'rawMaterialCost', 'leadTimeDays', 'qcStatus'],
    recommendedWorkflows: ['low_inventory_reorder', 'daily_business_report', 'task_assignment_proposals'],
    dashboardKpis: ['Unit Cost', 'Gross Margin', 'Raw Material Stock', 'Pending Work Orders', 'Operating Expenses'],
  },
  {
    id: 'distribution',
    label: 'Distribution Network',
    description: 'Regional hubs, stock transfers, carrier tracking, delivery exceptions, and reconciliation.',
    defaultModules: ['overview', 'inventory', 'orders', 'logistics', 'customers', 'finance', 'accounting', 'workforce', 'data_hub', 'automation', 'approvals', 'ai_agents', 'integrations', 'audit', 'settings'],
    defaultFields: ['hubCode', 'routeId', 'carrierName', 'dispatchDate', 'codAmount'],
    recommendedWorkflows: ['delivery_delay_alerts', 'low_inventory_reorder', 'daily_business_report'],
    dashboardKpis: ['On-Time Delivery %', 'Delayed Shipments', 'Hub Stock Value', 'Net Cash Flow', 'Pending Returns'],
  },
  {
    id: 'restaurant',
    label: 'Restaurant & Food',
    description: 'Menu items, table/takeaway POS, ingredient expiry alerts, staff shifts, and daily expenses.',
    defaultModules: ['overview', 'products', 'inventory', 'orders', 'pos', 'customers', 'finance', 'accounting', 'marketing', 'workforce', 'automation', 'approvals', 'ai_agents', 'knowledge', 'audit', 'settings'],
    defaultFields: ['prepTimeMins', 'expiryDate', 'batchNumber', 'allergens', 'branchName'],
    recommendedWorkflows: ['low_inventory_reorder', 'daily_business_report', 'customer_feedback_triage'],
    dashboardKpis: ['Daily Sales', 'Food Cost %', 'Expiring Ingredients', 'Average Ticket Size', 'Net Profit'],
  },
  {
    id: 'clothing_footwear',
    label: 'Clothing & Footwear',
    description: 'Size/color variant matrices, seasonal dead-stock tracking, showroom exchanges, and offers.',
    defaultModules: ['overview', 'products', 'inventory', 'orders', 'pos', 'customers', 'finance', 'accounting', 'marketing', 'workforce', 'data_hub', 'automation', 'approvals', 'ai_agents', 'knowledge', 'integrations', 'audit', 'settings'],
    defaultFields: ['size', 'color', 'season', 'fabric', 'styleCode', 'barcode'],
    recommendedWorkflows: ['low_inventory_reorder', 'daily_business_report', 'customer_feedback_triage'],
    dashboardKpis: ['Sell-Through Rate', 'Dead-Stock Value', 'Online vs Showroom', 'Exchange Rate', 'Offer Profitability'],
  },
  {
    id: 'electronics',
    label: 'Electronics',
    description: 'Serial number & warranty tracking, high-value inventory security, service claims, and omni-channel billing.',
    defaultModules: ['overview', 'products', 'inventory', 'orders', 'pos', 'customers', 'logistics', 'finance', 'accounting', 'marketing', 'workforce', 'data_hub', 'automation', 'approvals', 'ai_agents', 'knowledge', 'integrations', 'audit', 'settings'],
    defaultFields: ['serialNumber', 'imei', 'modelNumber', 'warrantyMonths', 'hsnCode'],
    recommendedWorkflows: ['low_inventory_reorder', 'order_validation', 'delivery_delay_alerts'],
    dashboardKpis: ['Revenue', 'Gross Margin', 'Serial-Tracked Stock', 'Warranty Returns', 'Stock Valuation'],
  },
  {
    id: 'digital_agency',
    label: 'Digital & Marketing Agency',
    description: 'Client retainers, ad spend & ROAS tracking, projects, deliverables, invoices, and SOPs.',
    defaultModules: ['overview', 'customers', 'orders', 'finance', 'accounting', 'marketing', 'workforce', 'data_hub', 'automation', 'approvals', 'ai_agents', 'knowledge', 'integrations', 'audit', 'settings'],
    defaultFields: ['retainerAmount', 'projectMilestone', 'utmCampaign', 'billingCycle'],
    recommendedWorkflows: ['invoice_reminders', 'task_assignment_proposals', 'weekly_business_report'],
    dashboardKpis: ['Monthly Recurring Revenue', 'Active Projects', 'ROAS', 'Receivables', 'Net Profit'],
  },
  {
    id: 'services',
    label: 'Service Agencies',
    description: 'Client bookings, proposals, team scheduling, recurring billing, and service quality feedback.',
    defaultModules: ['overview', 'customers', 'orders', 'finance', 'accounting', 'marketing', 'workforce', 'data_hub', 'automation', 'approvals', 'ai_agents', 'knowledge', 'audit', 'settings'],
    defaultFields: ['serviceTier', 'slaHours', 'assignedSpecialist', 'contractEnd'],
    recommendedWorkflows: ['invoice_reminders', 'task_assignment_proposals', 'customer_feedback_triage'],
    dashboardKpis: ['Revenue', 'Open Service Tasks', 'Client Retention', 'Overdue Invoices', 'Net Profit'],
  },
  {
    id: 'logistics',
    label: 'Logistics & Fleet',
    description: 'Shipment tracking, dispatch queues, carrier SLAs, route expenses, and SLA exception alerts.',
    defaultModules: ['overview', 'logistics', 'orders', 'customers', 'finance', 'accounting', 'workforce', 'data_hub', 'automation', 'approvals', 'ai_agents', 'integrations', 'audit', 'settings'],
    defaultFields: ['trackingRef', 'carrier', 'originHub', 'destinationHub', 'freightCost'],
    recommendedWorkflows: ['delivery_delay_alerts', 'daily_business_report', 'invoice_reminders'],
    dashboardKpis: ['Shipments Delivered', 'Delayed / Failed', 'Cost per Shipment', 'Revenue', 'Fleet Expenses'],
  },
  {
    id: 'education',
    label: 'Education & Coaching',
    description: 'Student/learner CRM, course enrollments, fee vouchers, batch schedules, and marketing funnels.',
    defaultModules: ['overview', 'customers', 'orders', 'finance', 'accounting', 'marketing', 'workforce', 'data_hub', 'automation', 'approvals', 'ai_agents', 'knowledge', 'audit', 'settings'],
    defaultFields: ['cohortBatch', 'enrollmentStatus', 'guardianContact', 'feeInstallment'],
    recommendedWorkflows: ['invoice_reminders', 'weekly_business_report', 'customer_feedback_triage'],
    dashboardKpis: ['Enrollments', 'Fee Collections', 'Pending Fees', 'Cost per Lead', 'Retention Rate'],
  },
  {
    id: 'real_estate',
    label: 'Real Estate',
    description: 'Property leads, site-visit pipelines, commission ledgers, marketing attribution, and document vaults.',
    defaultModules: ['overview', 'customers', 'orders', 'finance', 'accounting', 'marketing', 'workforce', 'data_hub', 'automation', 'approvals', 'ai_agents', 'knowledge', 'audit', 'settings'],
    defaultFields: ['propertyCode', 'unitAreaSqFt', 'leadSource', 'commissionRate', 'possessionDate'],
    recommendedWorkflows: ['task_assignment_proposals', 'invoice_reminders', 'weekly_business_report'],
    dashboardKpis: ['Pipeline Value', 'Deals Closed', 'Cost per Lead', 'Commissions Payable', 'Marketing ROAS'],
  },
  {
    id: 'healthcare',
    label: 'Healthcare & Wellness',
    description: 'Clinic operations, pharmacy batch/expiry stock, billing, and privacy-guarded patient records.',
    defaultModules: ['overview', 'products', 'inventory', 'orders', 'pos', 'customers', 'finance', 'accounting', 'workforce', 'automation', 'approvals', 'ai_agents', 'knowledge', 'audit', 'settings'],
    defaultFields: ['batchNumber', 'expiryDate', 'consentRecorded', 'prescriptionRef'],
    recommendedWorkflows: ['low_inventory_reorder', 'daily_business_report', 'invoice_reminders'],
    dashboardKpis: ['Collections', 'Expiring Stock', 'Pending Reorders', 'Operating Expenses', 'Compliance Checks'],
    privacyNotice:
      'Healthcare Privacy Safeguard: Collect only minimum operational fields. Do not store sensitive diagnoses or unencrypted medical histories inside notes or AI prompts.',
  },
  {
    id: 'small_business',
    label: 'Small Business',
    description: 'Balanced universal workspace covering sales, CRM, inventory, accounting, and LISA intelligence.',
    defaultModules: ['overview', 'products', 'inventory', 'orders', 'pos', 'customers', 'finance', 'accounting', 'marketing', 'workforce', 'data_hub', 'automation', 'approvals', 'ai_agents', 'knowledge', 'integrations', 'audit', 'settings'],
    defaultFields: ['sku', 'category', 'gstRate', 'branchName'],
    recommendedWorkflows: ['low_inventory_reorder', 'daily_business_report', 'invoice_reminders'],
    dashboardKpis: ['Revenue', 'Net Profit', 'Pending Orders', 'Low-Stock Items', 'Operating Expenses'],
  },
  {
    id: 'custom',
    label: 'Custom Industry',
    description: 'Configure your own modules, custom fields, workflows, and tax rules.',
    defaultModules: ['overview', 'customers', 'orders', 'pos', 'products', 'inventory', 'finance', 'accounting', 'marketing', 'logistics', 'workforce', 'data_hub', 'automation', 'approvals', 'ai_agents', 'knowledge', 'integrations', 'audit', 'settings'],
    defaultFields: ['customCode', 'category', 'notes'],
    recommendedWorkflows: ['daily_business_report', 'task_assignment_proposals'],
    dashboardKpis: ['Revenue', 'Net Profit', 'Orders', 'Expenses', 'Active Tasks'],
  },
];

// Backward-compatible export used by existing components & tests
export const BUSINESS_TYPE_OPTIONS: Array<{
  id: BusinessType;
  label: string;
  description: string;
  defaultModules: BizModuleId[];
}> = INDUSTRY_TEMPLATES.map((t) => ({
  id: t.id,
  label: t.label,
  description: t.description,
  defaultModules: t.defaultModules,
}));

export function getIndustryTemplate(type: BusinessType): IndustryTemplateConfig {
  return (
    INDUSTRY_TEMPLATES.find((t) => t.id === type) ??
    INDUSTRY_TEMPLATES[INDUSTRY_TEMPLATES.length - 1]
  );
}

export function getDefaultModulesForType(type: BusinessType): BizModuleId[] {
  return getIndustryTemplate(type).defaultModules;
}
