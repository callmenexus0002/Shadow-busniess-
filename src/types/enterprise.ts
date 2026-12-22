export type OrgRoleKey =
  | 'owner'
  | 'admin'
  | 'operations_manager'
  | 'finance_manager'
  | 'sales_manager'
  | 'inventory_manager'
  | 'marketing_manager'
  | 'analyst'
  | 'employee'
  | 'viewer';

export type BusinessType =
  | 'retail'
  | 'ecommerce'
  | 'wholesale'
  | 'manufacturing'
  | 'distribution'
  | 'restaurant'
  | 'clothing_footwear'
  | 'electronics'
  | 'digital_agency'
  | 'services'
  | 'logistics'
  | 'education'
  | 'real_estate'
  | 'healthcare'
  | 'small_business'
  | 'custom';

export type BizModuleId =
  | 'overview'
  | 'products'
  | 'orders'
  | 'pos'
  | 'customers'
  | 'inventory'
  | 'finance'
  | 'accounting'
  | 'marketing'
  | 'logistics'
  | 'workforce'
  | 'data_hub'
  | 'automation'
  | 'approvals'
  | 'ai_agents'
  | 'knowledge'
  | 'integrations'
  | 'audit'
  | 'settings';

export type WorkMode = 'manual' | 'ai_assisted';

export interface OrganizationSummary {
  id: number;
  slug: string;
  name: string;
  brandName?: string;
  roleKey: OrgRoleKey;
  roleLabel: string;
  permissions: string[];
  onboardingCompleted: boolean;
  businessType: BusinessType;
  businessModel?: string;
  industry?: string;
  country?: string;
  countryCode?: string;
  locale?: string;
  financialYearStart?: string;
  logoUrl?: string;
  archivedAt?: string | null;
  deletedAt?: string | null;
  scheduledPurgeAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  currency: string;
}

export interface CompanyProfile {
  companyName: string;
  brandName: string;
  logoUrl?: string;
  businessType: BusinessType;
  industry: string;
  description: string;
  productsServices: string;
  website: string;
  country: string;
  countryCode?: string;
  location: string;
  currency: string;
  locale?: string;
  timeZone: string;
  taxName: string;
  taxRatePercent: number;
  taxRegime?: string;
  gstNumber?: string;
  financialYearStart?: string;
  fxSource?: string;
  operatingHours: string;
  teamSize: string;
  salesChannels: string[];
  existingSystems: string[];
  enabledModules: BizModuleId[];
  onboardingCompleted: boolean;
  onboardingStep: number;
  updatedAt?: string;
}

export interface OrgMember {
  id: number;
  userId: number;
  email: string;
  displayName: string;
  roleKey: OrgRoleKey;
  status: 'active' | 'invited' | 'disabled';
  createdAt: string;
}

export interface OrgWarehouse {
  id: string;
  name: string;
  code: string;
  location: string;
  capacityUnits: number;
  managerName: string;
  status: 'active' | 'inactive';
  createdAt: string;
}

export interface OrgDepartment {
  id: string;
  name: string;
  leadName: string;
  headcount: number;
  budgetCents: number;
  notes: string;
  createdAt: string;
}

export interface OrgNotification {
  id: string;
  category: 'inventory' | 'order' | 'logistics' | 'finance' | 'automation' | 'security' | 'system';
  severity: 'info' | 'warning' | 'critical';
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
}

export interface OrgInvitation {
  id: string;
  email: string;
  roleKey: OrgRoleKey;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  expiresAt: string;
  createdByEmail: string;
  createdAt: string;
}

export interface OrgCustomer {
  id: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  segment: string;
  preferences: string;
  feedback: string;
  notes: string;
  isSample?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OrgProduct {
  id: string;
  sku: string;
  name: string;
  category: string;
  variantLabel: string;
  warehouseName: string;
  priceCents: number;
  costCents: number;
  stockQty: number;
  reservedQty: number;
  damagedQty: number;
  incomingQty: number;
  lowStockThreshold: number;
  reorderQty: number;
  isSample?: boolean;
  updatedAt: string;
}

export interface OrgInventoryMovement {
  id: string;
  productId: string;
  productName: string;
  movementType: 'in' | 'out' | 'damaged' | 'reserved' | 'adjustment';
  delta: number;
  reason: string;
  warehouseName: string;
  createdAt: string;
}

export interface OrgOrderLine {
  productId: string;
  productName: string;
  qty: number;
  unitPriceCents: number;
  unitCostCents?: number;
}

export interface OrgOrder {
  id: string;
  orderNumber: string;
  customerId?: string;
  customerName: string;
  source: string;
  items: OrgOrderLine[];
  subtotalCents: number;
  taxCents: number;
  refundCents: number;
  totalCents: number;
  paymentStatus: 'unpaid' | 'partial' | 'paid' | 'refunded';
  fulfilmentStatus: 'pending' | 'processed' | 'shipped' | 'delivered' | 'cancelled' | 'returned';
  status: 'draft' | 'pending' | 'paid' | 'fulfilled' | 'cancelled';
  currencyCode?: string | null;
  fxRateUsed?: string | null;
  convertedReportingMinor?: number | null;
  originalAmountMinor?: number | null;
  fulfilledAt?: string | null;
  isSample?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OrgShipment {
  id: string;
  orderId: string;
  orderNumber: string;
  carrier: string;
  trackingRef: string;
  dispatchDate: string;
  expectedDelivery: string;
  actualDelivery: string;
  status: 'preparing' | 'dispatched' | 'in_transit' | 'delivered' | 'delayed' | 'failed';
  failedAttempts: number;
  notes: string;
  createdAt: string;
}

export interface OrgReturnRecord {
  id: string;
  orderId: string;
  orderNumber: string;
  productName: string;
  qty: number;
  refundCents: number;
  reason: string;
  status: 'requested' | 'approved' | 'received' | 'rejected';
  createdAt: string;
}

export interface OrgExpense {
  id: string;
  title: string;
  category: string;
  amountCents: number;
  taxCents: number;
  expenseDate: string;
  notes: string;
  currencyCode?: string | null;
  fxRateUsed?: string | null;
  convertedReportingMinor?: number | null;
  originalAmountMinor?: number | null;
  isSample?: boolean;
  createdAt: string;
}

export interface OrgSupplier {
  id: string;
  name: string;
  email: string;
  phone: string;
  leadTimeDays: number;
  notes: string;
  createdAt: string;
}

export interface OrgPurchaseOrder {
  id: string;
  poNumber: string;
  supplierName: string;
  productId: string;
  productName: string;
  qty: number;
  unitCostCents: number;
  totalCents: number;
  status: 'proposed' | 'approved' | 'ordered' | 'received' | 'cancelled';
  createdByAgent?: string;
  createdAt: string;
}

export interface OrgEmployee {
  id: string;
  name: string;
  role: string;
  email: string;
  department: string;
  responsibilities: string;
  status: 'active' | 'on_leave' | 'inactive';
  isSample?: boolean;
  createdAt: string;
}

export interface OrgTask {
  id: string;
  title: string;
  assigneeName: string;
  department: string;
  priority: 'low' | 'medium' | 'high';
  status: 'todo' | 'in_progress' | 'done';
  dueDate: string;
  notes: string;
  isSample?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OrgProject {
  id: string;
  name: string;
  ownerName: string;
  status: 'planned' | 'active' | 'on_hold' | 'completed';
  dueDate: string;
  budgetCents: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrgBackupMeta {
  id: number;
  clientKey: string;
  createdByEmail: string;
  backupType: 'manual' | 'pre_delete' | 'scheduled';
  keyVersion: string;
  sha256Hash: string;
  sizeBytes: number;
  retentionDays: number;
  verifiedAt: string | null;
  createdAt: string;
  isEphemeralKey?: boolean;
}

export interface OrgDataImport {
  id: string;
  sourceName: string;
  sourceType: 'csv' | 'xlsx' | 'pdf' | 'invoice' | 'manual' | 'api';
  targetEntity: string;
  rowCount: number;
  importedCount: number;
  duplicateCount: number;
  errorCount: number;
  errorsSample: string[];
  status: 'preview' | 'completed' | 'partial' | 'failed';
  createdAt: string;
}

export interface OrgKnowledgeDoc {
  id: string;
  title: string;
  category: 'policy' | 'sop' | 'product' | 'service' | 'decision' | 'report' | 'spreadsheet';
  content: string;
  sourceRef: string;
  updatedBy: string;
  updatedAt: string;
}

export interface OrgIntegration {
  id: string;
  providerKey: string;
  category:
    | 'ecommerce'
    | 'payments'
    | 'accounting'
    | 'crm'
    | 'shipping'
    | 'email'
    | 'calendar'
    | 'storage'
    | 'communication';
  displayName: string;
  status: 'not_configured' | 'connected' | 'pending_oauth' | 'error';
  lastSyncAt?: string | null;
  note: string;
}

export interface OrgAutomationRule {
  id: string;
  templateKey:
    | 'low_inventory_reorder'
    | 'order_validation'
    | 'delivery_delay_alerts'
    | 'daily_business_report'
    | 'weekly_business_report'
    | 'task_assignment_proposals'
    | 'invoice_reminders'
    | 'customer_feedback_triage'
    | 'custom';
  name: string;
  description: string;
  triggerType: string;
  conditionSummary: string;
  proposedActionType:
    | 'create_purchase_order'
    | 'create_fulfilment_tasks'
    | 'flag_delayed_shipments'
    | 'generate_daily_report'
    | 'generate_weekly_report'
    | 'propose_task_assignments'
    | 'draft_invoice_reminders'
    | 'draft_feedback_response';
  enabled: boolean;
  requireApproval: boolean;
  maxRetries: number;
  lastRunAt?: string | null;
  updatedAt: string;
}

export interface OrgAutomationExecution {
  id: string;
  ruleId: string;
  ruleName: string;
  status: 'awaiting_approval' | 'approved_executed' | 'rejected' | 'completed' | 'failed';
  analysisSummary: string;
  proposedPayload: Record<string, unknown>;
  errorText?: string | null;
  retryCount: number;
  createdAt: string;
  resolvedAt?: string | null;
}

export interface OrgAuditLog {
  id: number;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
}

export type SpecialistAgentId =
  | 'business_analyst'
  | 'finance_analyst'
  | 'inventory'
  | 'sales'
  | 'customer_intel'
  | 'operations'
  | 'logistics_analyst'
  | 'research'
  | 'data_analyst'
  | 'report'
  | 'quality_verifier';

export interface AgentResult {
  agentId: SpecialistAgentId;
  agentName: string;
  status: 'completed' | 'failed' | 'skipped';
  durationMs: number;
  modelUsed: string;
  sources: string[];
  findings: string[];
  recommendations: string[];
  confidenceNote: string;
  summary: string;
  error?: string;
}

export interface ConflictAlert {
  id: string;
  severity: 'info' | 'warning';
  agents: string[];
  summary: string;
  resolutionHint: string;
}

export interface OrchestrationJob {
  id: string;
  goal: string;
  status: 'completed' | 'partial' | 'failed';
  preferredModel?: 'gemini-helium' | 'gemini-3.5-flash-lite';
  agentsUsed: AgentResult[];
  consolidatedReport: string;
  verificationChecks: Array<{ label: string; passed: boolean; detail: string }>;
  conflictAlerts?: ConflictAlert[];
  limitations: string[];
  createdAt: string;
}

export interface EnterpriseWorkspaceData {
  customers: OrgCustomer[];
  products: OrgProduct[];
  inventoryMovements: OrgInventoryMovement[];
  orders: OrgOrder[];
  shipments: OrgShipment[];
  returns: OrgReturnRecord[];
  expenses: OrgExpense[];
  suppliers: OrgSupplier[];
  purchaseOrders: OrgPurchaseOrder[];
  employees: OrgEmployee[];
  tasks: OrgTask[];
  projects?: OrgProject[];
  warehouses?: OrgWarehouse[];
  departments?: OrgDepartment[];
  notifications?: OrgNotification[];
  invitations?: OrgInvitation[];
  backups?: OrgBackupMeta[];
  imports: OrgDataImport[];
  knowledgeDocs: OrgKnowledgeDoc[];
  integrations: OrgIntegration[];
  automationRules: OrgAutomationRule[];
  automationExecutions: OrgAutomationExecution[];
  auditLogs: OrgAuditLog[];
  aiJobs: OrchestrationJob[];
}

export interface DateRangeFilter {
  preset: 'today' | 'week' | 'month' | 'quarter' | 'year' | 'all' | 'custom';
  startDate?: string;
  endDate?: string;
  productId?: string;
  category?: string;
  warehouseName?: string;
  source?: string;
}

export interface IndustryTemplateConfig {
  id: BusinessType;
  label: string;
  description: string;
  defaultModules: BizModuleId[];
  defaultFields: string[];
  recommendedWorkflows: string[];
  dashboardKpis: string[];
  privacyNotice?: string;
}

export type AccountCategory = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';

export interface JournalLineInput {
  accountCode: string;
  accountName?: string;
  category?: AccountCategory;
  debitCents: number;
  creditCents: number;
  memo?: string;
}

export interface JournalValidationResult {
  valid: boolean;
  totalDebitCents: number;
  totalCreditCents: number;
  imbalanceCents: number;
  errors: string[];
}

export interface MarketingCampaignInput {
  budgetCents?: number | null;
  adSpendCents?: number | null;
  leadsCount?: number | null;
  conversionsCount?: number | null;
  attributedRevenueCents?: number | null;
  productCostCents?: number | null;
  discountsCents?: number | null;
  taxesCents?: number | null;
  returnsCents?: number | null;
  shippingCents?: number | null;
}

export interface MarketingCampaignMetrics {
  costPerLeadCents: number | null;
  costPerAcquisitionCents: number | null;
  roas: number | null;
  offerProfitCents: number | null;
  missingDataWarnings: string[];
}

export interface ProfileFieldDiff {
  field: string;
  before: unknown;
  after: unknown;
}

export interface FxRateEntry {
  id: number;
  fromCurrency: string;
  toCurrency: string;
  rateText: string;
  source: 'manual_owner' | 'configured_provider' | 'historical_import';
  providerName?: string | null;
  effectiveAt: string;
  createdByEmail?: string | null;
  createdAt: string;
}

export interface OrgCurrencyChangeWarning {
  code: 'CURRENCY_CHANGE_REQUIRES_CONFIRMATION';
  transactionCount: number;
  previousCurrency: string;
  nextCurrency: string;
  message: string;
}

export interface DeletionPreview {
  orgId: number;
  orgName: string;
  brandName: string;
  currency: string;
  archivedAt: string | null;
  deletedAt: string | null;
  scheduledPurgeAt: string | null;
  hasVerifiedBackup: boolean;
  latestBackupAt: string | null;
  retentionDays: number;
  counts: {
    products: number;
    customers: number;
    orders: number;
    inventoryMovements: number;
    expenses: number;
    employees: number;
    suppliers: number;
    purchaseOrders: number;
    tasks: number;
    projects: number;
    backups: number;
    storedFiles: number;
    totalRecords: number;
  };
}
