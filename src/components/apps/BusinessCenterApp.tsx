import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Bot,
  Briefcase,
  Building2,
  CheckCircle2,
  Database,
  Download,
  History,
  LayoutDashboard,
  Link2,
  Loader2,
  Package,
  Plus,
  Printer,
  Receipt,
  Settings2,
  ShoppingBag,
  Sparkles,
  Trash2,
  TrendingUp,
  Truck,
  Users,
  Wallet,
  Workflow,
} from 'lucide-react';
import type {
  BizProduct,
  BizStockLog,
  BusinessDataset,
  DeviceMode,
} from '../../types/os.ts';
import type {
  BizModuleId,
  CompanyProfile,
  DateRangeFilter,
  EnterpriseWorkspaceData,
  OrchestrationJob,
  OrgAuditLog,
  OrgAutomationExecution,
  OrgAutomationRule,
  OrgCustomer,
  OrgDataImport,
  OrgEmployee,
  OrgExpense,
  OrgIntegration,
  OrgKnowledgeDoc,
  OrgMember,
  OrgOrder,
  OrgOrderLine,
  OrgProduct,
  OrgPurchaseOrder,
  OrgReturnRecord,
  OrgRoleKey,
  OrgShipment,
  OrgSupplier,
  OrgTask,
  OrganizationSummary,
} from '../../types/enterprise.ts';
import { authFetch } from '../../lib/firebase.ts';
import { computeBusinessIntelligence } from '../../lib/analyticsEngine.ts';
import { AUTOMATION_TEMPLATES, evaluateAutomationRule } from '../../lib/automationEngine.ts';
import { getDefaultModulesForType, hasPermission, ROLE_DEFINITIONS } from '../../lib/rbac.ts';
import { exportRowsToCsv } from '../../lib/spreadsheet.ts';
import { CompanySetupWizard, type CompanyWizardSavePayload } from './business/CompanySetupWizard.tsx';
import { DataHubSpreadsheetPanel } from './business/DataHubSpreadsheetPanel.tsx';
import {
  AutomationEnginePanel,
  MultiAgentOrchestratorPanel,
} from './business/AutomationAgentsPanel.tsx';
import {
  AuditLogsPanel,
  IntegrationsPanel,
  KnowledgeBasePanel,
  MembersRolesPanel,
} from './business/KnowledgeIntegrationsAuditPanel.tsx';
import {
  BackupsAndLifecyclePanel,
  ProjectsManagerPanel,
  WorkModeToggle,
} from './business/ReliabilityAndProjectsPanel.tsx';
import { StartupManagementPanel } from './business/StartupManagementPanel.tsx';
import {
  computeTaxMinorUnits,
  formatMinorUnits,
  getCurrencyDecimals,
  minorToMajorUnits,
} from '../../lib/internationalCurrency.ts';
import { filterActiveStartups } from '../../lib/startupLifecycle.ts';
import type { OrgProject, WorkMode } from '../../types/enterprise.ts';

export type BizCollectionKey =
  | 'customers'
  | 'products'
  | 'orders'
  | 'expenses'
  | 'employees'
  | 'tasks';

interface BusinessCenterAppProps {
  data: BusinessDataset;
  deviceMode: DeviceMode;
  isSignedIn: boolean;
  actorEmail?: string;
  initialSection?: BizModuleId;
  onSaveRecord: <K extends BizCollectionKey>(
    collection: K,
    record: BusinessDataset[K][number],
  ) => void;
  onDeleteRecord: (collection: BizCollectionKey, id: string) => void;
  onAddStockLog: (log: BizStockLog, updatedProduct: BizProduct) => void;
  onLoadSampleData: () => void;
  onSaveReportToFiles: (title: string, content: string) => void;
}

const MODULE_NAV: Array<{ id: BizModuleId; label: string; icon: React.ReactNode }> = [
  { id: 'overview', label: 'Executive Overview', icon: <LayoutDashboard size={15} /> },
  { id: 'products', label: 'Product Intelligence', icon: <ShoppingBag size={15} /> },
  { id: 'orders', label: 'Order Intelligence', icon: <Receipt size={15} /> },
  { id: 'customers', label: 'Customer Intelligence', icon: <Users size={15} /> },
  { id: 'inventory', label: 'Inventory & POs', icon: <Package size={15} /> },
  { id: 'finance', label: 'Financial Intelligence', icon: <TrendingUp size={15} /> },
  { id: 'logistics', label: 'Delivery & Logistics', icon: <Truck size={15} /> },
  { id: 'workforce', label: 'Workforce', icon: <Briefcase size={15} /> },
  { id: 'data_hub', label: 'Data Hub & Excel', icon: <Database size={15} /> },
  { id: 'automation', label: 'Automation', icon: <Workflow size={15} /> },
  { id: 'ai_agents', label: 'AI Agents', icon: <Bot size={15} /> },
  { id: 'knowledge', label: 'Knowledge Base', icon: <BookOpen size={15} /> },
  { id: 'integrations', label: 'Integrations', icon: <Link2 size={15} /> },
  { id: 'audit', label: 'Audit Logs', icon: <History size={15} /> },
  { id: 'settings', label: 'Members & Settings', icon: <Settings2 size={15} /> },
];

const DEFAULT_LOCAL_PROFILE: CompanyProfile = {
  companyName: 'Local Workspace',
  brandName: 'Local Workspace',
  businessType: 'small_business',
  industry: '',
  description: '',
  productsServices: '',
  website: '',
  country: '',
  location: '',
  currency: 'USD',
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  taxName: 'Tax',
  taxRatePercent: 0,
  operatingHours: '09:00 - 18:00',
  teamSize: '1-5',
  salesChannels: ['Direct / Walk-in'],
  existingSystems: [],
  enabledModules: getDefaultModulesForType('small_business'),
  onboardingCompleted: false,
  onboardingStep: 0,
};

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function formatMoney(minorUnits: number, currency = 'USD', locale?: string): string {
  return formatMinorUnits(minorUnits || 0, currency, locale);
}

function createInitialLocalRules(): OrgAutomationRule[] {
  const now = new Date().toISOString();
  return AUTOMATION_TEMPLATES.map((t, i) => ({
    ...t,
    id: `local-rule-${i + 1}`,
    updatedAt: now,
  }));
}

function mapLegacyToEnterprise(data: BusinessDataset): Pick<
  EnterpriseWorkspaceData,
  'customers' | 'products' | 'inventoryMovements' | 'orders' | 'expenses' | 'employees' | 'tasks'
> {
  return {
    customers: data.customers.map((c) => ({
      id: c.id,
      name: c.name,
      email: c.email,
      phone: c.phone,
      company: c.company,
      segment: 'Standard',
      preferences: '',
      feedback: '',
      notes: c.notes,
      isSample: c.isSample,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    })),
    products: data.products.map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      category: p.category,
      variantLabel: 'Default',
      warehouseName: 'Main Warehouse',
      priceCents: p.priceCents,
      costCents: p.costCents,
      stockQty: p.stockQty,
      reservedQty: 0,
      damagedQty: 0,
      incomingQty: 0,
      lowStockThreshold: p.lowStockThreshold,
      reorderQty: 20,
      isSample: p.isSample,
      updatedAt: p.updatedAt,
    })),
    inventoryMovements: data.stockLogs.map((l) => ({
      id: l.id,
      productId: l.productId,
      productName: l.productName,
      movementType: l.delta >= 0 ? 'in' : 'out',
      delta: l.delta,
      reason: l.reason,
      warehouseName: 'Main Warehouse',
      createdAt: l.createdAt,
    })),
    orders: data.orders.map((o) => ({
      id: o.id,
      orderNumber: o.orderNumber,
      customerId: o.customerId,
      customerName: o.customerName,
      source: 'Direct',
      items: o.items,
      subtotalCents: o.subtotalCents,
      taxCents: o.taxCents,
      refundCents: 0,
      totalCents: o.totalCents,
      paymentStatus: o.status === 'paid' || o.status === 'fulfilled' ? 'paid' : 'unpaid',
      fulfilmentStatus:
        o.status === 'fulfilled'
          ? 'delivered'
          : o.status === 'cancelled'
            ? 'cancelled'
            : 'pending',
      status: o.status,
      fulfilledAt: o.status === 'fulfilled' ? o.updatedAt : null,
      isSample: o.isSample,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
    })),
    expenses: data.expenses.map((e) => ({
      id: e.id,
      title: e.title,
      category: e.category,
      amountCents: e.amountCents,
      taxCents: 0,
      expenseDate: e.expenseDate,
      notes: e.notes,
      isSample: e.isSample,
      createdAt: e.createdAt,
    })),
    employees: data.employees.map((e) => ({
      id: e.id,
      name: e.name,
      role: e.role,
      email: e.email,
      department: e.department,
      responsibilities: '',
      status: e.status,
      isSample: e.isSample,
      createdAt: e.createdAt,
    })),
    tasks: data.tasks.map((t) => ({
      id: t.id,
      title: t.title,
      assigneeName: t.assigneeName,
      department: 'General',
      priority: t.priority,
      status: t.status,
      dueDate: t.dueDate,
      notes: t.notes,
      isSample: t.isSample,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    })),
  };
}

export const BusinessCenterApp: React.FC<BusinessCenterAppProps> = ({
  data,
  isSignedIn,
  actorEmail = 'local@workspace',
  initialSection = 'overview',
  onSaveRecord,
  onDeleteRecord,
  onAddStockLog,
  onLoadSampleData,
  onSaveReportToFiles,
}) => {
  const [section, setSection] = useState<BizModuleId>(initialSection);
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [newOrgOpen, setNewOrgOpen] = useState(false);
  const [newOrgName, setNewOrgName] = useState('');
  const [newOrgBrand, setNewOrgBrand] = useState('');
  const [newOrgIndustry, setNewOrgIndustry] = useState('');
  const [newOrgModel, setNewOrgModel] = useState('');
  const [newOrgCountry, setNewOrgCountry] = useState('');
  const [newOrgCurrency, setNewOrgCurrency] = useState('USD');
  const [newOrgDesc, setNewOrgDesc] = useState('');
  const [workMode, setWorkMode] = useState<WorkMode>('ai_assisted');

  // Multi-tenant cloud state
  const [cloudLoading, setCloudLoading] = useState(false);
  const [organizations, setOrganizations] = useState<OrganizationSummary[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<number | null>(null);
  const [activeRole, setActiveRole] = useState<OrgRoleKey>('owner');
  const [cloudProfile, setCloudProfile] = useState<CompanyProfile | null>(null);
  const [cloudWorkspace, setCloudWorkspace] = useState<EnterpriseWorkspaceData | null>(null);
  const [members, setMembers] = useState<OrgMember[]>([]);

  // Local preview extended state (used when signed out)
  const [localProfile, setLocalProfile] = useState<CompanyProfile>(DEFAULT_LOCAL_PROFILE);
  const [localShipments, setLocalShipments] = useState<OrgShipment[]>([]);
  const [localReturns, setLocalReturns] = useState<OrgReturnRecord[]>([]);
  const [localSuppliers, setLocalSuppliers] = useState<OrgSupplier[]>([]);
  const [localPOs, setLocalPOs] = useState<OrgPurchaseOrder[]>([]);
  const [localImports, setLocalImports] = useState<OrgDataImport[]>([]);
  const [localDocs, setLocalDocs] = useState<OrgKnowledgeDoc[]>([]);
  const [localIntegrations, setLocalIntegrations] = useState<OrgIntegration[]>([]);
  const [localRules, setLocalRules] = useState<OrgAutomationRule[]>(() => createInitialLocalRules());
  const [localExecutions, setLocalExecutions] = useState<OrgAutomationExecution[]>([]);
  const [localAuditLogs, setLocalAuditLogs] = useState<OrgAuditLog[]>([]);
  const [localAiJobs, setLocalAiJobs] = useState<OrchestrationJob[]>([]);

  // Date range filter
  const [dateFilter, setDateFilter] = useState<DateRangeFilter>({ preset: 'all' });

  // AI Orchestrator state
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiQuota, setAiQuota] = useState<{
    userUsed: number;
    userLimit: number;
    orgUsed: number;
    orgLimit: number;
  } | null>(null);

  // Forms
  const [custName, setCustName] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custCompany, setCustCompany] = useState('');
  const [custSegment, setCustSegment] = useState('Standard');
  const [custFeedback, setCustFeedback] = useState('');

  const [prodName, setProdName] = useState('');
  const [prodSku, setProdSku] = useState('');
  const [prodCategory, setProdCategory] = useState('General');
  const [prodPrice, setProdPrice] = useState('');
  const [prodCost, setProdCost] = useState('');
  const [prodStock, setProdStock] = useState('10');
  const [prodLow, setProdLow] = useState('5');
  const [prodIncoming, setProdIncoming] = useState('0');

  const [ordCustomerId, setOrdCustomerId] = useState('');
  const [ordSource, setOrdSource] = useState('Direct');
  const [ordTaxRate, setOrdTaxRate] = useState('');
  const [ordPayment, setOrdPayment] = useState<OrgOrder['paymentStatus']>('paid');
  const [ordFulfilment, setOrdFulfilment] = useState<OrgOrder['fulfilmentStatus']>('pending');
  const [ordLines, setOrdLines] = useState<OrgOrderLine[]>([]);
  const [lineProdId, setLineProdId] = useState('');
  const [lineCustomName, setLineCustomName] = useState('');
  const [linePrice, setLinePrice] = useState('');
  const [lineQty, setLineQty] = useState('1');
  const [invoiceOrder, setInvoiceOrder] = useState<OrgOrder | null>(null);

  const [expTitle, setExpTitle] = useState('');
  const [expCategory, setExpCategory] = useState('Operations');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(() => new Date().toISOString().slice(0, 10));

  const [supName, setSupName] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [supLeadDays, setSupLeadDays] = useState('7');

  const [shipOrderNumber, setShipOrderNumber] = useState('');
  const [shipCarrier, setShipCarrier] = useState('');
  const [shipTracking, setShipTracking] = useState('');
  const [shipExpected, setShipExpected] = useState('');
  const [shipStatus, setShipStatus] = useState<OrgShipment['status']>('preparing');

  const [retOrderNumber, setRetOrderNumber] = useState('');
  const [retProductName, setRetProductName] = useState('');
  const [retQty, setRetQty] = useState('1');
  const [retRefund, setRetRefund] = useState('');
  const [retReason, setRetReason] = useState('');

  const [empName, setEmpName] = useState('');
  const [empRole, setEmpRole] = useState('');
  const [empEmail, setEmpEmail] = useState('');
  const [empDept, setEmpDept] = useState('Operations');

  const [taskTitle, setTaskTitle] = useState('');
  const [taskAssignee, setTaskAssignee] = useState('');
  const [taskPriority, setTaskPriority] = useState<OrgTask['priority']>('medium');
  const [taskDue, setTaskDue] = useState(() => new Date().toISOString().slice(0, 10));

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const flash = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    setNotice({ text, tone });
    setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 3400);
  }, []);

  const appendLocalAudit = useCallback(
    (action: string, entityType: string, entityId: string, summary: string) => {
      setLocalAuditLogs((prev) => [
        {
          id: Date.now() + Math.floor(Math.random() * 1000),
          actorEmail,
          action,
          entityType,
          entityId,
          summary,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
    },
    [actorEmail],
  );

  // Cloud bootstrap when signed in
  const bootstrapCloud = useCallback(async () => {
    if (!isSignedIn) {
      setOrganizations([]);
      setActiveOrgId(null);
      setCloudProfile(null);
      setCloudWorkspace(null);
      setMembers([]);
      setActiveRole('owner');
      return;
    }
    setCloudLoading(true);
    try {
      const res = await authFetch('/api/orgs/bootstrap');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not load organization workspace.');
      const orgs: OrganizationSummary[] = json.organizations || [];
      setOrganizations(orgs);
      const nextOrgId = json.activeOrgId ?? orgs[0]?.id ?? null;
      setActiveOrgId(nextOrgId);
      const activeOrg = orgs.find((o) => o.id === nextOrgId);
      setActiveRole(activeOrg?.roleKey ?? 'owner');
      setCloudProfile(json.profile ?? null);
      setCloudWorkspace(json.workspace ?? null);
      setMembers(json.members ?? []);
      setAiQuota(json.quota ?? null);
      if (json.profile && !json.profile.onboardingCompleted) {
        setWizardOpen(true);
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Cloud sync unavailable; using local view.', 'err');
    } finally {
      setCloudLoading(false);
    }
  }, [isSignedIn, flash]);

  useEffect(() => {
    void bootstrapCloud();
  }, [bootstrapCloud]);

  const reloadActiveWorkspace = useCallback(
    async (orgId: number) => {
      setCloudLoading(true);
      try {
        const res = await authFetch(`/api/orgs/${orgId}/workspace`);
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load workspace.');
        setActiveOrgId(orgId);
        setActiveRole(json.roleKey ?? 'viewer');
        setCloudProfile(json.profile ?? null);
        setCloudWorkspace(json.workspace ?? null);
        setMembers(json.members ?? []);
      } catch (err) {
        flash(err instanceof Error ? err.message : 'Failed to switch organization.', 'err');
      } finally {
        setCloudLoading(false);
      }
    },
    [flash],
  );

  const isCloudActive = isSignedIn && Boolean(activeOrgId && cloudWorkspace);
  const profile = isCloudActive && cloudProfile ? cloudProfile : localProfile;
  const currency = profile.currency || 'USD';
  const locale = profile.locale || undefined;
  const money = useCallback(
    (minorUnits: number) => formatMoney(minorUnits, currency, locale),
    [currency, locale],
  );
  const activeOrganizations = useMemo(
    () => filterActiveStartups(organizations),
    [organizations],
  );

  const workspace: EnterpriseWorkspaceData = useMemo(() => {
    if (isCloudActive && cloudWorkspace) return cloudWorkspace;
    const mapped = mapLegacyToEnterprise(data);
    return {
      ...mapped,
      shipments: localShipments,
      returns: localReturns,
      suppliers: localSuppliers,
      purchaseOrders: localPOs,
      imports: localImports,
      knowledgeDocs: localDocs,
      integrations: localIntegrations,
      automationRules: localRules,
      automationExecutions: localExecutions,
      auditLogs: localAuditLogs,
      aiJobs: localAiJobs,
    };
  }, [
    isCloudActive,
    cloudWorkspace,
    data,
    localShipments,
    localReturns,
    localSuppliers,
    localPOs,
    localImports,
    localDocs,
    localIntegrations,
    localRules,
    localExecutions,
    localAuditLogs,
    localAiJobs,
  ]);

  const bi = useMemo(
    () => computeBusinessIntelligence(workspace, dateFilter),
    [workspace, dateFilter],
  );

  const visibleNav = useMemo(() => {
    const enabled = new Set<BizModuleId>(['overview', 'settings', ...(profile.enabledModules ?? [])]);
    return MODULE_NAV.filter((item) => enabled.has(item.id));
  }, [profile.enabledModules]);

  const can = useCallback(
    (perm: Parameters<typeof hasPermission>[1]) =>
      !isCloudActive || hasPermission(activeRole, perm),
    [isCloudActive, activeRole],
  );

  // Unified save / delete helpers for all collections
  const saveEntity = async (
    collection:
      | 'customers'
      | 'products'
      | 'orders'
      | 'shipments'
      | 'returns'
      | 'expenses'
      | 'suppliers'
      | 'purchaseOrders'
      | 'employees'
      | 'tasks'
      | 'knowledgeDocs'
      | 'integrations'
      | 'automationRules',
    record: Record<string, unknown> & { id: string },
  ) => {
    if (isCloudActive && activeOrgId) {
      const res = await authFetch(`/api/orgs/${activeOrgId}/records/${collection}`, {
        method: 'PUT',
        body: JSON.stringify(record),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        flash(json.error || 'Permission denied or save failed.', 'err');
        return;
      }
      await reloadActiveWorkspace(activeOrgId);
      return;
    }

    // Local preview persistence
    if (
      collection === 'customers' ||
      collection === 'products' ||
      collection === 'orders' ||
      collection === 'expenses' ||
      collection === 'employees' ||
      collection === 'tasks'
    ) {
      onSaveRecord(collection, record as unknown as BusinessDataset[typeof collection][number]);
    } else if (collection === 'shipments') {
      setLocalShipments((p) => [record as unknown as OrgShipment, ...p.filter((x) => x.id !== record.id)]);
    } else if (collection === 'returns') {
      setLocalReturns((p) => [record as unknown as OrgReturnRecord, ...p.filter((x) => x.id !== record.id)]);
    } else if (collection === 'suppliers') {
      setLocalSuppliers((p) => [record as unknown as OrgSupplier, ...p.filter((x) => x.id !== record.id)]);
    } else if (collection === 'purchaseOrders') {
      setLocalPOs((p) => [record as unknown as OrgPurchaseOrder, ...p.filter((x) => x.id !== record.id)]);
    } else if (collection === 'knowledgeDocs') {
      setLocalDocs((p) => [record as unknown as OrgKnowledgeDoc, ...p.filter((x) => x.id !== record.id)]);
    } else if (collection === 'integrations') {
      setLocalIntegrations((p) => [record as unknown as OrgIntegration, ...p.filter((x) => x.id !== record.id)]);
    } else if (collection === 'automationRules') {
      setLocalRules((p) => p.map((r) => (r.id === record.id ? (record as unknown as OrgAutomationRule) : r)));
    }
    appendLocalAudit(`${collection}.upsert`, collection, record.id, `Saved ${collection} record`);
  };

  const deleteEntity = async (
    collection:
      | 'customers'
      | 'products'
      | 'orders'
      | 'shipments'
      | 'returns'
      | 'expenses'
      | 'suppliers'
      | 'purchaseOrders'
      | 'employees'
      | 'tasks'
      | 'knowledgeDocs',
    id: string,
  ) => {
    if (isCloudActive && activeOrgId) {
      const res = await authFetch(
        `/api/orgs/${activeOrgId}/records/${collection}/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        flash(json.error || 'Delete denied or failed.', 'err');
        return;
      }
      await reloadActiveWorkspace(activeOrgId);
      flash('Record deleted.');
      return;
    }

    if (
      collection === 'customers' ||
      collection === 'products' ||
      collection === 'orders' ||
      collection === 'expenses' ||
      collection === 'employees' ||
      collection === 'tasks'
    ) {
      onDeleteRecord(collection, id);
    } else if (collection === 'shipments') {
      setLocalShipments((p) => p.filter((x) => x.id !== id));
    } else if (collection === 'returns') {
      setLocalReturns((p) => p.filter((x) => x.id !== id));
    } else if (collection === 'suppliers') {
      setLocalSuppliers((p) => p.filter((x) => x.id !== id));
    } else if (collection === 'purchaseOrders') {
      setLocalPOs((p) => p.filter((x) => x.id !== id));
    } else if (collection === 'knowledgeDocs') {
      setLocalDocs((p) => p.filter((x) => x.id !== id));
    }
    appendLocalAudit(`${collection}.delete`, collection, id, `Deleted ${collection} record`);
    flash('Record deleted.');
  };

  // Company profile / onboarding save
  const handleSaveProfile = async (next: CompanyWizardSavePayload, finish: boolean) => {
    if (isCloudActive && activeOrgId) {
      const res = await authFetch(`/api/orgs/${activeOrgId}/profile`, {
        method: 'PUT',
        body: JSON.stringify(next),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json.message || json.error || 'Could not update company profile.';
        flash(msg, 'err');
        throw new Error(msg);
      }
      setCloudProfile(json.profile);
      if (Array.isArray(json.organizations)) {
        setOrganizations(json.organizations);
      } else {
        setOrganizations((prev) =>
          prev.map((o) =>
            o.id === activeOrgId
              ? {
                  ...o,
                  name: json.profile.companyName || o.name,
                  brandName: json.profile.brandName || o.brandName,
                  logoUrl: json.profile.logoUrl ?? o.logoUrl,
                  country: json.profile.country || o.country,
                  countryCode: json.profile.countryCode || o.countryCode,
                  locale: json.profile.locale || o.locale,
                  financialYearStart: json.profile.financialYearStart || o.financialYearStart,
                  businessType: json.profile.businessType || o.businessType,
                  currency: json.profile.currency || o.currency,
                  onboardingCompleted: json.profile.onboardingCompleted,
                }
              : o,
          ),
        );
      }
      flash(finish ? 'Company profile saved.' : 'Draft saved.');
      return;
    }
    const { confirmCurrencyChange: _ignored, ...cleanNext } = next;
    setLocalProfile((prev) => ({ ...prev, ...cleanNext }));
    appendLocalAudit('profile.updated', 'company_profile', 'local', 'Updated local company profile');
    flash(finish ? 'Company setup saved locally.' : 'Draft saved locally.');
  };

  const handleCreateOrgViaWizard = async (payload: CompanyWizardSavePayload, finish: boolean) => {
    if (!isSignedIn) return;
    const res = await authFetch('/api/orgs', {
      method: 'POST',
      body: JSON.stringify({
        name: payload.companyName || 'New Startup',
        brandName: payload.brandName,
        logoUrl: payload.logoUrl,
        industry: payload.industry,
        description: payload.description,
        productsServices: payload.productsServices,
        country: payload.country,
        countryCode: payload.countryCode,
        locale: payload.locale,
        timeZone: payload.timeZone,
        taxName: payload.taxName,
        taxRatePercent: payload.taxRatePercent,
        taxRegime: payload.taxRegime,
        gstNumber: payload.gstNumber,
        financialYearStart: payload.financialYearStart,
        enabledModules: payload.enabledModules,
        onboardingCompleted: finish,
        businessType: payload.businessType,
        currency: payload.currency || 'USD',
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = json.error || 'Could not create startup.';
      flash(msg, 'err');
      throw new Error(msg);
    }
    setOrganizations(json.organizations || []);
    setActiveOrgId(json.createdOrgId);
    setActiveRole('owner');
    setCloudProfile(json.profile);
    setCloudWorkspace(json.workspace);
    setMembers(json.members || []);
    flash(`Created clean startup workspace "${payload.companyName || 'New Startup'}" with zero sample records.`);
  };

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOrgName.trim() || !isSignedIn) return;
    const res = await authFetch('/api/orgs', {
      method: 'POST',
      body: JSON.stringify({
        name: newOrgName.trim(),
        brandName: newOrgBrand.trim() || newOrgName.trim(),
        industry: newOrgIndustry.trim(),
        businessModel: newOrgModel.trim(),
        country: newOrgCountry.trim(),
        description: newOrgDesc.trim(),
        businessType: profile.businessType,
        currency: newOrgCurrency || profile.currency,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(json.error || 'Could not create organization.', 'err');
      return;
    }
    setOrganizations(json.organizations || []);
    setActiveOrgId(json.createdOrgId);
    setActiveRole('owner');
    setCloudProfile(json.profile);
    setCloudWorkspace(json.workspace);
    setMembers(json.members || []);
    setNewOrgName('');
    setNewOrgBrand('');
    setNewOrgIndustry('');
    setNewOrgModel('');
    setNewOrgCountry('');
    setNewOrgDesc('');
    setNewOrgOpen(false);
    setWizardOpen(true);
    flash(`Created clean startup workspace "${newOrgName.trim()}" with no sample data.`);
  };

  const handleRemoveSampleData = async () => {
    if (!isCloudActive || !activeOrgId) return;
    const res = await authFetch(`/api/orgs/${activeOrgId}/sample-data/remove`, {
      method: 'POST',
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(json.error || 'Could not remove sample records.', 'err');
      return;
    }
    if (json.workspace) setCloudWorkspace(json.workspace);
    flash(`Removed ${json.removed?.total ?? 0} sample record(s). Real business data preserved.`);
  };

  const handleSaveProject = async (project: OrgProject) => {
    if (isCloudActive && activeOrgId) {
      const res = await authFetch(`/api/orgs/${activeOrgId}/records/projects`, {
        method: 'PUT',
        body: JSON.stringify(project),
      });
      if (!res.ok) {
        flash('Could not save project.', 'err');
        return;
      }
      await reloadActiveWorkspace(activeOrgId);
      flash(`Saved project "${project.name}".`);
    }
  };

  const handleDeleteProject = async (id: string) => {
    if (isCloudActive && activeOrgId) {
      const res = await authFetch(`/api/orgs/${activeOrgId}/records/projects/${id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        flash('Could not delete project.', 'err');
        return;
      }
      await reloadActiveWorkspace(activeOrgId);
      flash('Project removed.');
    }
  };

  // Atomic stock adjustment
  const handleAdjustStock = async (
    prod: OrgProduct,
    delta: number,
    movementType: 'in' | 'out' | 'damaged' | 'reserved' | 'adjustment',
    reason: string,
  ) => {
    if (isCloudActive && activeOrgId) {
      const res = await authFetch(`/api/orgs/${activeOrgId}/inventory/adjust`, {
        method: 'POST',
        body: JSON.stringify({ productId: prod.id, delta, movementType, reason }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        flash(json.error || 'Stock adjustment failed.', 'err');
        return;
      }
      await reloadActiveWorkspace(activeOrgId);
      flash(`Updated ${prod.name} (${movementType}: ${delta})`);
      return;
    }
    const nextQty = Math.max(0, prod.stockQty + (movementType === 'in' || movementType === 'adjustment' ? delta : -Math.abs(delta)));
    onAddStockLog(
      {
        id: makeId('stk'),
        productId: prod.id,
        productName: prod.name,
        delta: nextQty - prod.stockQty,
        reason: `${movementType}: ${reason}`,
        createdAt: new Date().toISOString(),
      },
      {
        id: prod.id,
        sku: prod.sku,
        name: prod.name,
        category: prod.category,
        priceCents: prod.priceCents,
        costCents: prod.costCents,
        stockQty: nextQty,
        lowStockThreshold: prod.lowStockThreshold,
        isSample: prod.isSample,
        updatedAt: new Date().toISOString(),
      },
    );
    flash(`Updated ${prod.name} stock to ${nextQty}`);
  };

  // Automation handlers
  const handleToggleRule = async (rule: OrgAutomationRule) => {
    await saveEntity('automationRules', { ...rule, enabled: !rule.enabled } as unknown as Record<string, unknown> & { id: string });
    flash(`${rule.name} ${rule.enabled ? 'paused' : 'resumed'}.`);
  };

  const handleRunRule = async (rule: OrgAutomationRule) => {
    if (isCloudActive && activeOrgId) {
      const res = await authFetch(`/api/orgs/${activeOrgId}/automation/run/${encodeURIComponent(rule.id)}`, {
        method: 'POST',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        flash(json.error || 'Automation evaluation failed.', 'err');
        return;
      }
      await reloadActiveWorkspace(activeOrgId);
      flash(`Queued ${json.executions?.length ?? 0} proposal(s) for review.`);
      return;
    }
    const generated = evaluateAutomationRule(rule, workspace);
    setLocalExecutions((prev) => [...generated, ...prev]);
    appendLocalAudit('automation.evaluated', 'automation_rule', rule.id, `Evaluated "${rule.name}" -> ${generated.length} proposal(s)`);
    flash(`Queued ${generated.length} proposal(s) for approval.`);
  };

  const handleResolveExecution = async (execId: string, decision: 'approve' | 'reject') => {
    if (isCloudActive && activeOrgId) {
      const res = await authFetch(
        `/api/orgs/${activeOrgId}/automation/executions/${encodeURIComponent(execId)}/${decision}`,
        { method: 'POST' },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        flash(json.error || 'Approval action failed.', 'err');
        return;
      }
      if (json.workspace) setCloudWorkspace(json.workspace);
      flash(decision === 'approve' ? 'Approved & executed.' : 'Proposal rejected.');
      return;
    }
    const target = localExecutions.find((e) => e.id === execId);
    if (target && decision === 'approve') {
      const payload = target.proposedPayload;
      if (payload['actionType'] === 'create_purchase_order') {
        const qty = Number(payload['qty'] ?? 1);
        const unitCostCents = Number(payload['unitCostCents'] ?? 0);
        setLocalPOs((prev) => [
          {
            id: makeId('po'),
            poNumber: `PO-${Math.floor(1000 + Math.random() * 9000)}`,
            supplierName: String(payload['supplierName'] ?? 'Primary Supplier'),
            productId: String(payload['productId'] ?? ''),
            productName: String(payload['productName'] ?? 'Product'),
            qty,
            unitCostCents,
            totalCents: qty * unitCostCents,
            status: 'approved',
            createdByAgent: 'Automation Engine',
            createdAt: new Date().toISOString(),
          },
          ...prev,
        ]);
      } else if (payload['actionType'] === 'generate_daily_report') {
        const title = String(payload['reportTitle'] ?? 'Daily Business Report');
        const content = String(payload['reportContent'] ?? target.analysisSummary);
        setLocalDocs((prev) => [
          {
            id: makeId('doc'),
            title,
            category: 'report',
            content,
            sourceRef: 'Automation Engine',
            updatedBy: actorEmail,
            updatedAt: new Date().toISOString(),
          },
          ...prev,
        ]);
        onSaveReportToFiles(`${title}.md`, content);
      } else if (payload['actionType'] === 'create_fulfilment_tasks') {
        onSaveRecord('tasks', {
          id: makeId('tsk'),
          title: String(payload['taskTitle'] ?? 'Review pending orders'),
          assigneeName: actorEmail,
          priority: 'high',
          status: 'todo',
          dueDate: new Date().toISOString().slice(0, 10),
          notes: `Orders: ${Array.isArray(payload['orderNumbers']) ? payload['orderNumbers'].join(', ') : ''}`,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
    }
    setLocalExecutions((prev) =>
      prev.map((e) =>
        e.id === execId
          ? {
              ...e,
              status: decision === 'approve' ? 'approved_executed' : 'rejected',
              resolvedAt: new Date().toISOString(),
            }
          : e,
      ),
    );
    appendLocalAudit(`automation.${decision}`, 'automation_execution', execId, `${decision} proposal`);
    flash(decision === 'approve' ? 'Approved & executed locally.' : 'Rejected.');
  };

  // Spreadsheet bulk import handlers
  const recordImportLog = async (log: OrgDataImport) => {
    if (isCloudActive && activeOrgId) {
      await authFetch(`/api/orgs/${activeOrgId}/imports`, {
        method: 'POST',
        body: JSON.stringify(log),
      });
      await reloadActiveWorkspace(activeOrgId);
    } else {
      setLocalImports((prev) => [log, ...prev]);
    }
  };

  const handleImportProducts = async (rows: OrgProduct[], log: OrgDataImport) => {
    for (const r of rows) {
      await saveEntity('products', r as unknown as Record<string, unknown> & { id: string });
    }
    await recordImportLog(log);
  };

  const handleImportCustomers = async (rows: OrgCustomer[], log: OrgDataImport) => {
    for (const r of rows) {
      await saveEntity('customers', r as unknown as Record<string, unknown> & { id: string });
    }
    await recordImportLog(log);
  };

  const handleImportExpenses = async (rows: OrgExpense[], log: OrgDataImport) => {
    for (const r of rows) {
      await saveEntity('expenses', r as unknown as Record<string, unknown> & { id: string });
    }
    await recordImportLog(log);
  };

  // Multi-agent orchestrator
  const handleRunOrchestrator = async (
    goal: string,
    preferredModel: 'gemini-helium' | 'gemini-3.5-flash-lite' = 'gemini-helium',
  ) => {
    if (!isCloudActive || !activeOrgId) {
      setAiError('Sign in inside Settings to run multi-agent analysis against your isolated cloud workspace.');
      return;
    }
    setAiBusy(true);
    setAiError(null);
    try {
      const res = await authFetch(`/api/orgs/${activeOrgId}/ai/orchestrate`, {
        method: 'POST',
        body: JSON.stringify({ goal, preferredModel }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Multi-agent analysis failed.');
      if (json.quota) setAiQuota(json.quota);
      await reloadActiveWorkspace(activeOrgId);
      if (json.job && !isCloudActive) {
        setLocalAiJobs((prev) => [json.job, ...prev]);
      }
      flash('Multi-agent briefing generated.');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to run multi-agent orchestration.');
    } finally {
      setAiBusy(false);
    }
  };

  const handleAddMember = async (email: string, roleKey: Exclude<OrgRoleKey, 'owner'>) => {
    if (!isCloudActive || !activeOrgId) return;
    const res = await authFetch(`/api/orgs/${activeOrgId}/members`, {
      method: 'POST',
      body: JSON.stringify({ email, roleKey }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(json.error || 'Could not update member role.', 'err');
      return;
    }
    setMembers(json.members || []);
    flash(`Assigned ${ROLE_DEFINITIONS[roleKey].label} to ${email}.`);
  };

  const handleCreateInvitation = async (
    email: string,
    roleKey: Exclude<OrgRoleKey, 'owner'>,
  ): Promise<string | null> => {
    if (!isCloudActive || !activeOrgId) return null;
    const res = await authFetch(`/api/orgs/${activeOrgId}/invitations`, {
      method: 'POST',
      body: JSON.stringify({ email, roleKey }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(json.error || 'Could not create invitation.', 'err');
      return null;
    }
    await reloadActiveWorkspace(activeOrgId);
    flash(`Invitation created for ${email}.`);
    return String(json.inviteCode ?? '');
  };

  const handleRevokeInvitation = async (inviteId: string) => {
    if (!isCloudActive || !activeOrgId) return;
    const res = await authFetch(`/api/orgs/${activeOrgId}/invitations/${encodeURIComponent(inviteId)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      await reloadActiveWorkspace(activeOrgId);
      flash('Invitation revoked.');
    }
  };

  const handleAcceptInvitation = async (inviteCode: string) => {
    if (!isCloudActive) return;
    const res = await authFetch('/api/orgs/invitations/accept', {
      method: 'POST',
      body: JSON.stringify({ inviteCode }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(json.error || 'Could not accept invitation.', 'err');
      return;
    }
    await bootstrapCloud();
    flash('Joined organization workspace.');
  };

  const handleExportFinanceCsv = async () => {
    const res = await exportRowsToCsv(
      `shadow-finance-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Section', 'Reference', 'Category/Party', `Amount (${currency})`, 'Date/Status'],
      [
        ...workspace.orders.map((o) => {
          const ordCur = o.currencyCode || currency;
          const dp = getCurrencyDecimals(ordCur);
          return [
            'Order',
            o.orderNumber,
            o.customerName,
            minorToMajorUnits(o.totalCents, ordCur).toFixed(dp),
            `${o.createdAt.slice(0, 10)} (${o.paymentStatus} · ${ordCur})`,
          ];
        }),
        ...workspace.expenses.map((e) => {
          const expCur = e.currencyCode || currency;
          const dp = getCurrencyDecimals(expCur);
          return [
            'Expense',
            e.title,
            e.category,
            minorToMajorUnits(-e.amountCents, expCur).toFixed(dp),
            `${e.expenseDate} (${expCur})`,
          ];
        }),
      ],
    );
    flash(res.message);
  };

  const handleLoadSample = async () => {
    if (!isCloudActive || !activeOrgId) {
      onLoadSampleData();
      return;
    }
    const now = new Date().toISOString();
    await saveEntity('customers', {
      id: makeId('cust-sample'),
      name: 'Priya Patel',
      email: 'priya@example-demo.local',
      phone: '+1 555-0142',
      company: 'Horizon Retail (Sample)',
      segment: 'VIP',
      preferences: 'Prefers email invoices',
      feedback: 'Last delivery arrived 2 days late; please confirm courier ETA.',
      notes: 'Clearly marked sample record',
      isSample: true,
      createdAt: now,
      updatedAt: now,
    });
    const prodAId = makeId('prod-sample-a');
    await saveEntity('products', {
      id: prodAId,
      sku: 'DEMO-101',
      name: 'Wireless Barcode Scanner (Sample)',
      category: 'Hardware',
      variantLabel: 'USB-C',
      warehouseName: 'Main Warehouse',
      priceCents: 6500,
      costCents: 3200,
      stockQty: 3,
      reservedQty: 0,
      damagedQty: 0,
      incomingQty: 0,
      lowStockThreshold: 5,
      reorderQty: 20,
      isSample: true,
      updatedAt: now,
    });
    await saveEntity('orders', {
      id: makeId('ord-sample'),
      orderNumber: `INV-DEMO-${Math.floor(100 + Math.random() * 899)}`,
      customerName: 'Priya Patel',
      source: 'Online Store',
      items: [
        {
          productId: prodAId,
          productName: 'Wireless Barcode Scanner (Sample)',
          qty: 4,
          unitPriceCents: 6500,
          unitCostCents: 3200,
        },
      ],
      taxCents: 2600,
      refundCents: 0,
      paymentStatus: 'paid',
      fulfilmentStatus: 'pending',
      status: 'pending',
      isSample: true,
      createdAt: now,
      updatedAt: now,
    });
    await saveEntity('expenses', {
      id: makeId('exp-sample'),
      title: 'Warehouse Packaging Supplies (Sample)',
      category: 'Operations',
      amountCents: 8400,
      taxCents: 0,
      expenseDate: now.slice(0, 10),
      notes: 'Sample operating expense',
      isSample: true,
      createdAt: now,
    });
    flash('Loaded clearly labeled sample records into this workspace.');
  };

  useEffect(() => {
    if (!visibleNav.some((m) => m.id === section)) {
      setSection('overview');
    }
  }, [visibleNav, section]);

  const trendMax = Math.max(
    ...bi.salesTrend.map((t) => Math.max(t.revenueCents, t.expenseCents)),
    100,
  );
  const expCatMax = Math.max(...bi.expensesByCategory.map((c) => c.amountCents), 100);
  const hasAnyRecords =
    workspace.customers.length > 0 ||
    workspace.products.length > 0 ||
    workspace.orders.length > 0 ||
    workspace.expenses.length > 0;

  return (
    <div className="flex flex-col md:flex-row h-full bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Sidebar on desktop/tablet, scrollable tab strip on mobile */}
      <aside className="md:w-52 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-900/80 shrink-0 flex flex-col">
        <div className="hidden md:flex flex-col gap-2 px-3 py-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Building2 size={16} className="text-sky-500 shrink-0" />
            <span className="font-display text-xs font-bold tracking-wide truncate">
              {profile.companyName || 'BUSINESS CENTER'}
            </span>
          </div>
          {isSignedIn && organizations.length > 0 && (
            <div className="flex items-center gap-1">
              <select
                value={activeOrgId ?? ''}
                onChange={(e) => void reloadActiveWorkspace(Number(e.target.value))}
                aria-label="Switch organization"
                className="flex-1 min-w-0 h-7 px-2 rounded-md bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-[11px]"
              >
                {activeOrganizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name} ({org.currency})
                  </option>
                ))}
              </select>
              <button
                type="button"
                title="Create new company"
                onClick={() => setNewOrgOpen(true)}
                className="h-7 w-7 rounded-md border border-slate-300 dark:border-slate-700 flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-800"
              >
                <Plus size={12} />
              </button>
            </div>
          )}
          <div className="flex items-center justify-between text-[10px] text-slate-500">
            <span>{ROLE_DEFINITIONS[activeRole]?.label ?? activeRole}</span>
            <span>{currency}</span>
          </div>
        </div>

        <nav
          aria-label="Business Operating System modules"
          className="flex md:flex-col gap-1 p-2 overflow-x-auto md:overflow-y-auto no-scrollbar md:flex-1"
        >
          {visibleNav.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="hidden md:flex items-center justify-between px-3 py-2 border-t border-slate-200 dark:border-slate-800 text-[10px] text-slate-500">
          <span>{isCloudActive ? 'Cloud Multi-Tenant' : 'Local Preview'}</span>
          {cloudLoading && <Loader2 size={12} className="animate-spin text-sky-500" />}
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 overflow-y-auto os-scroll p-4 space-y-4">
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-semibold flex items-center gap-2">
              <span>{MODULE_NAV.find((m) => m.id === section)?.label}</span>
              {bi.sampleDataDetected && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                  Sample Data
                </span>
              )}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isCloudActive
                ? `Isolated organization workspace · ${profile.companyName} · Synced to PostgreSQL`
                : 'Local preview mode. Sign in via Settings for multi-tenant Cloud SQL sync, RBAC, and multi-agent orchestration.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <WorkModeToggle mode={workMode} onChange={setWorkMode} />
            {isSignedIn && (
              <select
                value={activeOrgId ?? ''}
                onChange={(e) => void reloadActiveWorkspace(Number(e.target.value))}
                className="md:hidden h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs"
              >
                {activeOrganizations.map((org) => (
                  <option key={org.id} value={org.id}>{org.name} ({org.currency})</option>
                ))}
              </select>
            )}
            {bi.sampleDataDetected && isCloudActive && can('org:manage') && (
              <button
                type="button"
                onClick={() => void handleRemoveSampleData()}
                className="h-9 px-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 text-xs font-medium inline-flex items-center gap-1.5"
              >
                <Trash2 size={13} />
                Remove Sample Data
              </button>
            )}
            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Building2 size={13} /> Company Setup
            </button>
            {!hasAnyRecords && (
              <button
                type="button"
                onClick={() => void handleLoadSample()}
                className="min-h-[34px] px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium"
              >
                Load sample data
              </button>
            )}
          </div>
        </div>

        {notice && (
          <div
            className={`px-3 py-2 rounded-lg border text-xs flex items-center gap-2 ${
              notice.tone === 'err'
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'
                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {notice.tone === 'err' ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
            <span>{notice.text}</span>
          </div>
        )}

        {/* EXECUTIVE OVERVIEW */}
        {section === 'overview' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {(['today', 'week', 'month', 'quarter', 'year', 'all', 'custom'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setDateFilter((prev) => ({ ...prev, preset }))}
                  className={`px-2.5 py-1.5 rounded-lg border capitalize ${
                    dateFilter.preset === preset
                      ? 'bg-sky-600 text-white border-sky-600'
                      : 'border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-900'
                  }`}
                >
                  {preset}
                </button>
              ))}
              {dateFilter.preset === 'custom' && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    value={dateFilter.startDate ?? ''}
                    onChange={(e) => setDateFilter((prev) => ({ ...prev, startDate: e.target.value }))}
                    className="h-8 px-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                  <span>to</span>
                  <input
                    type="date"
                    value={dateFilter.endDate ?? ''}
                    onChange={(e) => setDateFilter((prev) => ({ ...prev, endDate: e.target.value }))}
                    className="h-8 px-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
              )}
              {bi.filterOptions.categories.length > 0 && (
                <select
                  value={dateFilter.category ?? ''}
                  onChange={(e) =>
                    setDateFilter((prev) => ({ ...prev, category: e.target.value || undefined }))
                  }
                  className="h-8 px-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="">All Categories</option>
                  {bi.filterOptions.categories.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              )}
              {bi.filterOptions.warehouses.length > 0 && (
                <select
                  value={dateFilter.warehouseName ?? ''}
                  onChange={(e) =>
                    setDateFilter((prev) => ({ ...prev, warehouseName: e.target.value || undefined }))
                  }
                  className="h-8 px-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="">All Warehouses</option>
                  {bi.filterOptions.warehouses.map((w) => (
                    <option key={w} value={w}>{w}</option>
                  ))}
                </select>
              )}
              {bi.filterOptions.sources.length > 0 && (
                <select
                  value={dateFilter.source ?? ''}
                  onChange={(e) =>
                    setDateFilter((prev) => ({ ...prev, source: e.target.value || undefined }))
                  }
                  className="h-8 px-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="">All Channels</option>
                  {bi.filterOptions.sources.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              )}
            </div>

            {bi.warnings.length > 0 && (
              <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-xs space-y-1">
                {bi.warnings.map((w, i) => (
                  <div key={i} className="flex items-center gap-1.5">
                    <AlertTriangle size={13} className="shrink-0" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                { label: 'Total Revenue', tag: bi.dataClassifications.revenue, value: money(bi.executive.totalRevenueCents), cls: 'text-emerald-600 dark:text-emerald-400' },
                { label: 'Gross Margin', tag: bi.dataClassifications.grossProfit, value: `${bi.executive.grossMarginPct}%`, cls: 'text-sky-600 dark:text-sky-400' },
                { label: 'Net Profit', tag: bi.dataClassifications.grossProfit, value: money(bi.executive.netProfitCents), cls: bi.executive.netProfitCents >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500' },
                { label: 'Cash Flow', tag: bi.dataClassifications.revenue, value: money(bi.executive.cashFlowCents), cls: 'text-sky-600 dark:text-sky-400' },
                { label: 'Orders (Pending)', tag: bi.dataClassifications.revenue, value: `${bi.executive.ordersReceived} (${bi.executive.ordersPending})`, cls: '' },
                { label: 'Inventory Value', tag: bi.sampleDataDetected ? 'sample' : 'confirmed', value: money(bi.executive.inventoryValueCents), cls: '' },
                { label: 'Customers (Repeat)', tag: bi.sampleDataDetected ? 'sample' : 'confirmed', value: `${bi.executive.customerCount} (${bi.executive.repeatCustomerCount})`, cls: '' },
                {
                  label: 'On-Time Delivery',
                  tag: bi.dataClassifications.deliveryRate,
                  value: bi.executive.deliveryOnTimeRatePct === null ? 'No deliveries' : `${bi.executive.deliveryOnTimeRatePct}%`,
                  cls: '',
                },
              ].map((card) => (
                <div
                  key={card.label}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50"
                >
                  <div className="flex items-center justify-between gap-1 text-[11px] text-slate-500">
                    <span>{card.label}</span>
                    <span className="text-[9px] uppercase font-semibold tracking-wide text-slate-400">
                      {card.tag}
                    </span>
                  </div>
                  <div className={`font-display text-lg font-bold mt-1 tabular-nums ${card.cls}`}>
                    {card.value}
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold flex items-center gap-1.5">
                    <BarChart3 size={14} className="text-sky-500" /> Revenue vs Expenses Trend
                  </span>
                  <span className="text-[10px] text-slate-500">Green: Revenue · Rose: Expenses</span>
                </div>
                {bi.salesTrend.length === 0 ? (
                  <p className="text-xs text-slate-500 py-10 text-center">No period transactions yet.</p>
                ) : (
                  <svg viewBox="0 0 360 150" className="w-full h-40" role="img" aria-label="Monthly revenue versus expenses trend">
                    <line x1="20" y1="120" x2="345" y2="120" stroke="currentColor" strokeOpacity="0.2" />
                    {bi.salesTrend.map((pt, idx) => {
                      const slot = 320 / Math.max(bi.salesTrend.length, 1);
                      const baseX = 24 + idx * slot;
                      const revH = Math.max(3, Math.round((pt.revenueCents / trendMax) * 95));
                      const expH = Math.max(3, Math.round((pt.expenseCents / trendMax) * 95));
                      return (
                        <g key={pt.label}>
                          <rect x={baseX} y={120 - revH} width={Math.min(14, slot * 0.35)} height={revH} rx="3" className="fill-emerald-500" />
                          <rect x={baseX + Math.min(16, slot * 0.38)} y={120 - expH} width={Math.min(14, slot * 0.35)} height={expH} rx="3" className="fill-rose-500" />
                          <text x={baseX + Math.min(14, slot * 0.35)} y="138" textAnchor="middle" className="fill-current text-[9px] opacity-75">
                            {pt.label.slice(2)}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                )}
              </div>

              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 space-y-2.5 text-xs">
                <div className="font-semibold flex items-center gap-1.5">
                  <Sparkles size={14} className="text-sky-500" /> Operational Pulse
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-slate-500">Outstanding Invoices</div>
                    <div className="font-semibold mt-0.5 tabular-nums">{money(bi.executive.outstandingInvoicesCents)}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-slate-500">Low-Stock Alerts</div>
                    <div className="font-semibold mt-0.5 tabular-nums">{bi.executive.lowStockCount}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-slate-500">Delayed / Failed</div>
                    <div className="font-semibold mt-0.5 tabular-nums">{bi.executive.delayedShipments}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-slate-500">Open Team Tasks</div>
                    <div className="font-semibold mt-0.5 tabular-nums">{bi.executive.openTasksCount}</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setSection('automation')}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800"
                  >
                    Open Approvals ({workspace.automationExecutions.filter((e) => e.status === 'awaiting_approval').length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSection('ai_agents')}
                    className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white"
                  >
                    Run Multi-Agent AI
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* PRODUCT INTELLIGENCE */}
        {section === 'products' && (
          <div className="space-y-4 text-xs">
            {can('products:write') && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!prodName.trim()) return;
                  void saveEntity('products', {
                    id: makeId('prod'),
                    sku: prodSku.trim() || `SKU-${Math.floor(1000 + Math.random() * 9000)}`,
                    name: prodName.trim(),
                    category: prodCategory.trim() || 'General',
                    variantLabel: 'Default',
                    warehouseName: 'Main Warehouse',
                    priceCents: Math.max(0, Math.round((parseFloat(prodPrice) || 0) * 100)),
                    costCents: Math.max(0, Math.round((parseFloat(prodCost) || 0) * 100)),
                    stockQty: Math.max(0, Math.round(parseFloat(prodStock) || 0)),
                    reservedQty: 0,
                    damagedQty: 0,
                    incomingQty: Math.max(0, Math.round(parseFloat(prodIncoming) || 0)),
                    lowStockThreshold: Math.max(0, Math.round(parseFloat(prodLow) || 0)),
                    reorderQty: 20,
                    updatedAt: new Date().toISOString(),
                  });
                  setProdName('');
                  setProdSku('');
                  setProdPrice('');
                  setProdCost('');
                  setProdIncoming('0');
                  flash('Product saved.');
                }}
                className="grid grid-cols-2 lg:grid-cols-4 gap-2 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50"
              >
                <input value={prodName} onChange={(e) => setProdName(e.target.value)} placeholder="Product name *" required className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 col-span-2 lg:col-span-1" />
                <input value={prodSku} onChange={(e) => setProdSku(e.target.value)} placeholder="SKU" className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={prodCategory} onChange={(e) => setProdCategory(e.target.value)} placeholder="Category" className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={prodPrice} onChange={(e) => setProdPrice(e.target.value)} placeholder="Price" type="number" step="0.01" min="0" className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={prodCost} onChange={(e) => setProdCost(e.target.value)} placeholder="Cost" type="number" step="0.01" min="0" className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={prodStock} onChange={(e) => setProdStock(e.target.value)} placeholder="Stock" type="number" min="0" className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={prodIncoming} onChange={(e) => setProdIncoming(e.target.value)} placeholder="Incoming" type="number" min="0" className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={prodLow} onChange={(e) => setProdLow(e.target.value)} placeholder="Low alert" type="number" min="0" className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <button type="submit" className="min-h-[36px] px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium col-span-2 lg:col-span-4 inline-flex items-center justify-center gap-1.5">
                  <Plus size={14} /> Add Product
                </button>
              </form>
            )}

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead className="bg-slate-100 dark:bg-slate-900">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Product</th>
                    <th className="px-3 py-2 font-semibold">Tag</th>
                    <th className="px-3 py-2 font-semibold">Avail / Inc</th>
                    <th className="px-3 py-2 font-semibold">Sold</th>
                    <th className="px-3 py-2 font-semibold">Revenue</th>
                    <th className="px-3 py-2 font-semibold">Margin</th>
                    <th className="px-3 py-2 font-semibold">Return %</th>
                    <th className="px-3 py-2 font-semibold">Runway</th>
                    <th className="px-3 py-2 font-semibold"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {bi.products.length === 0 ? (
                    <tr><td colSpan={9} className="px-3 py-6 text-center text-slate-500">No products recorded yet.</td></tr>
                  ) : (
                    bi.products.map((p) => (
                      <tr key={p.id}>
                        <td className="px-3 py-2 font-medium whitespace-nowrap">
                          {p.name} <span className="text-slate-400 font-mono-num">({p.sku})</span>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">{p.demandTag}</td>
                        <td className="px-3 py-2 tabular-nums">{p.availableQty} / +{p.incomingQty}</td>
                        <td className="px-3 py-2 tabular-nums">{p.unitsSold}</td>
                        <td className="px-3 py-2 tabular-nums">{money(p.revenueCents)}</td>
                        <td className="px-3 py-2 tabular-nums">{p.marginPct}%</td>
                        <td className="px-3 py-2 tabular-nums">{p.returnRatePct}%</td>
                        <td className="px-3 py-2 tabular-nums">
                          {p.shortageForecastDays === null ? '—' : `${p.shortageForecastDays}d`}
                          {p.suggestedReorderQty > 0 && (
                            <span className="ml-1 text-amber-600 dark:text-amber-400">(+{p.suggestedReorderQty})</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {can('products:write') && (
                            <button type="button" onClick={() => void deleteEntity('products', p.id)} className="text-slate-400 hover:text-rose-500">
                              <Trash2 size={13} />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ORDER INTELLIGENCE */}
        {section === 'orders' && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                <div className="text-[11px] text-slate-500">Avg Order Value</div>
                <div className="font-display text-base font-bold mt-0.5 tabular-nums">{money(bi.orders.averageOrderValueCents)}</div>
              </div>
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                <div className="text-[11px] text-slate-500">Avg Fulfilment Time</div>
                <div className="font-display text-base font-bold mt-0.5 tabular-nums">
                  {bi.orders.averageFulfilmentHours === null ? '—' : `${bi.orders.averageFulfilmentHours}h`}
                </div>
              </div>
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                <div className="text-[11px] text-slate-500">Completed</div>
                <div className="font-display text-base font-bold mt-0.5 tabular-nums">{bi.executive.ordersCompleted}</div>
              </div>
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                <div className="text-[11px] text-slate-500">Cancelled / Returned</div>
                <div className="font-display text-base font-bold mt-0.5 tabular-nums">{bi.executive.ordersCancelled} / {bi.executive.ordersReturned}</div>
              </div>
            </div>

            {can('orders:write') && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (ordLines.length === 0) return;
                  const cust = workspace.customers.find((c) => c.id === ordCustomerId);
                  const subtotal = ordLines.reduce((s, l) => s + l.qty * l.unitPriceCents, 0);
                  const taxRate = ordTaxRate !== '' ? parseFloat(ordTaxRate) || 0 : profile.taxRatePercent || 0;
                  const taxCents = computeTaxMinorUnits(subtotal, Math.max(0, Math.min(50, taxRate)));
                  const now = new Date().toISOString();
                  const record: OrgOrder = {
                    id: makeId('ord'),
                    orderNumber: `INV-${workspace.orders.length + 1001}`,
                    customerId: cust?.id,
                    customerName: cust?.name || 'Walk-in Customer',
                    source: ordSource,
                    items: ordLines,
                    subtotalCents: subtotal,
                    taxCents,
                    refundCents: 0,
                    totalCents: subtotal + taxCents,
                    currencyCode: currency,
                    paymentStatus: ordPayment,
                    fulfilmentStatus: ordFulfilment,
                    status: ordFulfilment === 'delivered' ? 'fulfilled' : ordPayment === 'paid' ? 'paid' : 'pending',
                    fulfilledAt: ordFulfilment === 'delivered' ? now : null,
                    createdAt: now,
                    updatedAt: now,
                  };
                  void saveEntity('orders', record as unknown as Record<string, unknown> & { id: string });
                  setOrdLines([]);
                  setInvoiceOrder(record);
                  flash(`Created order ${record.orderNumber}`);
                }}
                className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2.5"
              >
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
                  <select value={ordCustomerId} onChange={(e) => setOrdCustomerId(e.target.value)} className="min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700">
                    <option value="">Walk-in Customer</option>
                    {workspace.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  <input value={ordSource} onChange={(e) => setOrdSource(e.target.value)} placeholder="Channel (Direct/Web)" className="min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                  <select value={ordPayment} onChange={(e) => setOrdPayment(e.target.value as OrgOrder['paymentStatus'])} className="min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700">
                    <option value="paid">Paid</option>
                    <option value="unpaid">Unpaid</option>
                    <option value="partial">Partial</option>
                  </select>
                  <select value={ordFulfilment} onChange={(e) => setOrdFulfilment(e.target.value as OrgOrder['fulfilmentStatus'])} className="min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700">
                    <option value="pending">Pending</option>
                    <option value="processed">Processed</option>
                    <option value="shipped">Shipped</option>
                    <option value="delivered">Delivered</option>
                  </select>
                  <input value={ordTaxRate} onChange={(e) => setOrdTaxRate(e.target.value)} placeholder={`Tax % (${profile.taxRatePercent}%)`} type="number" step="0.5" min="0" max="50" className="min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
                  <select value={lineProdId} onChange={(e) => setLineProdId(e.target.value)} className="min-h-[34px] px-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 col-span-2 lg:col-span-1">
                    <option value="">Custom item...</option>
                    {workspace.products.map((p) => <option key={p.id} value={p.id}>{p.name} ({money(p.priceCents)})</option>)}
                  </select>
                  {!lineProdId && (
                    <>
                      <input value={lineCustomName} onChange={(e) => setLineCustomName(e.target.value)} placeholder="Item name" className="min-h-[34px] px-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                      <input value={linePrice} onChange={(e) => setLinePrice(e.target.value)} placeholder="Unit price" type="number" step="0.01" min="0" className="min-h-[34px] px-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                    </>
                  )}
                  <input value={lineQty} onChange={(e) => setLineQty(e.target.value)} placeholder="Qty" type="number" min="1" className="min-h-[34px] px-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                  <button
                    type="button"
                    onClick={() => {
                      const qty = Math.max(1, Math.round(parseFloat(lineQty) || 1));
                      if (lineProdId) {
                        const prod = workspace.products.find((p) => p.id === lineProdId);
                        if (!prod) return;
                        setOrdLines((prev) => [
                          ...prev,
                          { productId: prod.id, productName: prod.name, qty, unitPriceCents: prod.priceCents, unitCostCents: prod.costCents },
                        ]);
                        setLineProdId('');
                      } else if (lineCustomName.trim()) {
                        setOrdLines((prev) => [
                          ...prev,
                          { productId: '', productName: lineCustomName.trim(), qty, unitPriceCents: Math.max(0, Math.round((parseFloat(linePrice) || 0) * 100)), unitCostCents: 0 },
                        ]);
                        setLineCustomName('');
                        setLinePrice('');
                      }
                      setLineQty('1');
                    }}
                    className="min-h-[34px] px-3 rounded-lg border border-sky-500/50 text-sky-600 dark:text-sky-400 hover:bg-sky-500/10 font-medium"
                  >
                    + Add Line
                  </button>
                </div>

                {ordLines.length > 0 && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                    {ordLines.map((l, idx) => (
                      <div key={idx} className="flex justify-between">
                        <span>{l.qty}× {l.productName}</span>
                        <span className="font-mono-num">{money(l.qty * l.unitPriceCents)}</span>
                      </div>
                    ))}
                    <button type="submit" className="mt-2 min-h-[36px] px-4 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium">
                      Create Order &amp; Invoice
                    </button>
                  </div>
                )}
              </form>
            )}

            {invoiceOrder && (
              <div className="p-4 rounded-xl border border-sky-500/40 bg-sky-50/40 dark:bg-slate-900 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-display font-bold text-sm">Invoice {invoiceOrder.orderNumber}</span>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => window.print()} className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1">
                      <Printer size={13} /> Print / PDF
                    </button>
                    <button type="button" onClick={() => setInvoiceOrder(null)} className="px-2 py-1 text-slate-500">Close</button>
                  </div>
                </div>
                <div>Customer: {invoiceOrder.customerName} · Source: {invoiceOrder.source}</div>
                <div className="border-t border-slate-200 dark:border-slate-800 pt-2 space-y-1">
                  {invoiceOrder.items.map((l, i) => (
                    <div key={i} className="flex justify-between">
                      <span>{l.qty}× {l.productName}</span>
                      <span className="font-mono-num">{money(l.qty * l.unitPriceCents)}</span>
                    </div>
                  ))}
                </div>
                <div className="border-t border-slate-200 dark:border-slate-800 pt-2 flex justify-between font-semibold">
                  <span>Total (incl. {money(invoiceOrder.taxCents)} {profile.taxName})</span>
                  <span className="font-mono-num">{money(invoiceOrder.totalCents)}</span>
                </div>
              </div>
            )}

            <div className="space-y-2">
              {workspace.orders.map((o) => (
                <div key={o.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold">
                      {o.orderNumber} · {o.customerName} <span className="font-normal text-slate-500">({o.source})</span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {money(o.totalCents)} · Payment: {o.paymentStatus} · Fulfilment: {o.fulfilmentStatus}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => setInvoiceOrder(o)} className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700">Invoice</button>
                    {can('orders:write') && (
                      <button type="button" onClick={() => void deleteEntity('orders', o.id)} className="p-1 text-slate-400 hover:text-rose-500">
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Returns & Refunds log */}
            {can('orders:write') && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!retOrderNumber.trim() || !retProductName.trim()) return;
                  void saveEntity('returns', {
                    id: makeId('ret'),
                    orderId: workspace.orders.find((o) => o.orderNumber === retOrderNumber)?.id ?? '',
                    orderNumber: retOrderNumber.trim(),
                    productName: retProductName.trim(),
                    qty: Math.max(1, Math.round(parseFloat(retQty) || 1)),
                    refundCents: Math.max(0, Math.round((parseFloat(retRefund) || 0) * 100)),
                    reason: retReason.trim(),
                    status: 'approved',
                    createdAt: new Date().toISOString(),
                  });
                  setRetOrderNumber('');
                  setRetProductName('');
                  setRetRefund('');
                  setRetReason('');
                  flash('Return & refund logged.');
                }}
                className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 grid grid-cols-2 lg:grid-cols-6 gap-2"
              >
                <div className="col-span-2 lg:col-span-6 font-semibold">Log Return / Refund</div>
                <input value={retOrderNumber} onChange={(e) => setRetOrderNumber(e.target.value)} placeholder="Order # *" required className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={retProductName} onChange={(e) => setRetProductName(e.target.value)} placeholder="Product name *" required className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={retQty} onChange={(e) => setRetQty(e.target.value)} placeholder="Qty" type="number" min="1" className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={retRefund} onChange={(e) => setRetRefund(e.target.value)} placeholder="Refund amt" type="number" step="0.01" min="0" className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={retReason} onChange={(e) => setRetReason(e.target.value)} placeholder="Reason" className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <button type="submit" className="min-h-[34px] px-3 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-medium">Log Return</button>
              </form>
            )}
          </div>
        )}

        {/* CUSTOMER INTELLIGENCE */}
        {section === 'customers' && (
          <div className="space-y-4 text-xs">
            {can('customers:write') && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!custName.trim()) return;
                  const now = new Date().toISOString();
                  void saveEntity('customers', {
                    id: makeId('cust'),
                    name: custName.trim(),
                    email: custEmail.trim(),
                    phone: custPhone.trim(),
                    company: custCompany.trim(),
                    segment: custSegment,
                    preferences: '',
                    feedback: custFeedback.trim(),
                    notes: '',
                    createdAt: now,
                    updatedAt: now,
                  });
                  setCustName('');
                  setCustEmail('');
                  setCustPhone('');
                  setCustCompany('');
                  setCustFeedback('');
                  flash('Customer added.');
                }}
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50"
              >
                <input value={custName} onChange={(e) => setCustName(e.target.value)} placeholder="Customer name *" required className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={custEmail} onChange={(e) => setCustEmail(e.target.value)} placeholder="Email" type="email" className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={custPhone} onChange={(e) => setCustPhone(e.target.value)} placeholder="Phone" className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={custCompany} onChange={(e) => setCustCompany(e.target.value)} placeholder="Company" className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <select value={custSegment} onChange={(e) => setCustSegment(e.target.value)} className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700">
                  <option value="Standard">Segment: Standard</option>
                  <option value="VIP">Segment: VIP</option>
                  <option value="Wholesale">Segment: Wholesale</option>
                  <option value="At Risk">Segment: At Risk</option>
                </select>
                <input value={custFeedback} onChange={(e) => setCustFeedback(e.target.value)} placeholder="Latest feedback (feeds triage automation)" className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <button type="submit" className="sm:col-span-2 lg:col-span-3 min-h-[36px] px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium">
                  + Add Customer
                </button>
              </form>
            )}

            <div className="space-y-2">
              {bi.customers.map((c) => {
                const raw = workspace.customers.find((x) => x.id === c.id);
                return (
                  <div key={c.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold flex items-center gap-2">
                        <span>{c.name}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded bg-sky-500/10 text-sky-600 dark:text-sky-400">{c.segment}</span>
                        {c.isRepeat && <span className="text-[10px] text-emerald-500 font-semibold">Repeat</span>}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {[c.company, c.email].filter(Boolean).join(' · ')} · Orders: {c.totalOrders} · Spent: {money(c.totalSpentCents)} · AOV: {money(c.avgOrderValueCents)}
                      </div>
                      {raw?.feedback && (
                        <div className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5">Feedback: {raw.feedback}</div>
                      )}
                    </div>
                    {can('customers:write') && (
                      <button type="button" onClick={() => void deleteEntity('customers', c.id)} className="p-1.5 text-slate-400 hover:text-rose-500">
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* INVENTORY & PURCHASE ORDERS */}
        {section === 'inventory' && (
          <div className="space-y-4 text-xs">
            <div className="space-y-2">
              <div className="font-semibold">Stock Control (Atomic Movements)</div>
              {workspace.products.map((p) => (
                <div key={p.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold">{p.name} <span className="text-slate-400 font-mono-num">({p.sku})</span></div>
                    <div className="text-[11px] text-slate-500">
                      On Hand: <strong>{p.stockQty}</strong> · Reserved: {p.reservedQty} · Damaged: {p.damagedQty} · Incoming: {p.incomingQty}
                    </div>
                  </div>
                  {can('inventory:write') && (
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" onClick={() => void handleAdjustStock(p, 10, 'in', 'Restock +10')} className="px-2 py-1 rounded border border-emerald-500/40 text-emerald-600 dark:text-emerald-400">+10 In</button>
                      <button type="button" onClick={() => void handleAdjustStock(p, -1, 'out', 'Manual dispatch')} className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700">-1 Out</button>
                      <button type="button" onClick={() => void handleAdjustStock(p, 1, 'reserved', 'Order hold')} className="px-2 py-1 rounded border border-sky-500/40 text-sky-600 dark:text-sky-400">Reserve 1</button>
                      <button type="button" onClick={() => void handleAdjustStock(p, 1, 'damaged', 'Damaged unit')} className="px-2 py-1 rounded border border-rose-500/40 text-rose-500">Damaged 1</button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {can('inventory:write') && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!supName.trim()) return;
                  void saveEntity('suppliers', {
                    id: makeId('sup'),
                    name: supName.trim(),
                    email: supEmail.trim(),
                    phone: '',
                    leadTimeDays: Math.max(1, parseInt(supLeadDays, 10) || 7),
                    notes: '',
                    createdAt: new Date().toISOString(),
                  });
                  setSupName('');
                  setSupEmail('');
                  flash('Supplier added.');
                }}
                className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 grid grid-cols-1 sm:grid-cols-4 gap-2"
              >
                <input value={supName} onChange={(e) => setSupName(e.target.value)} placeholder="Supplier name *" required className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={supEmail} onChange={(e) => setSupEmail(e.target.value)} placeholder="Supplier email" className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={supLeadDays} onChange={(e) => setSupLeadDays(e.target.value)} placeholder="Lead time (days)" type="number" min="1" className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <button type="submit" className="min-h-[34px] px-3 rounded-lg bg-sky-600 text-white font-medium">+ Add Supplier</button>
              </form>
            )}

            {workspace.purchaseOrders.length > 0 && (
              <div className="space-y-2">
                <div className="font-semibold">Purchase Orders</div>
                {workspace.purchaseOrders.map((po) => (
                  <div key={po.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold">{po.poNumber} · {po.productName} ({po.qty} units)</div>
                      <div className="text-[11px] text-slate-500">Supplier: {po.supplierName} · Est: {money(po.totalCents)} · Status: {po.status}</div>
                    </div>
                    {can('inventory:write') && po.status !== 'received' && (
                      <button
                        type="button"
                        onClick={() => void saveEntity('purchaseOrders', { ...po, status: po.status === 'approved' ? 'ordered' : 'received' } as unknown as Record<string, unknown> & { id: string })}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white"
                      >
                        Mark {po.status === 'approved' ? 'Ordered' : 'Received'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {workspace.inventoryMovements.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="font-semibold">Recent Inventory Movements</div>
                {workspace.inventoryMovements.slice(0, 12).map((m) => (
                  <div key={m.id} className="flex justify-between text-[11px] text-slate-500">
                    <span>{m.productName} — [{m.movementType}] {m.reason}</span>
                    <span className="font-mono-num">{m.delta >= 0 ? `+${m.delta}` : m.delta}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* FINANCIAL INTELLIGENCE */}
        {section === 'finance' && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div className="font-semibold flex items-center gap-1.5">
                <Wallet size={15} className="text-sky-500" /> P&amp;L, Margins, Cash Flow &amp; Tax
              </div>
              <button type="button" onClick={() => void handleExportFinanceCsv()} className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1.5">
                <Download size={13} /> Export Ledger CSV
              </button>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                { label: 'COGS', value: money(bi.executive.cogsCents) },
                { label: 'Gross Profit', value: `${money(bi.executive.grossProfitCents)} (${bi.executive.grossMarginPct}%)` },
                { label: 'Operating Expenses', value: money(bi.executive.totalExpensesCents) },
                { label: 'Net Profit', value: money(bi.executive.netProfitCents) },
                { label: 'Net Cash Flow', value: money(bi.executive.cashFlowCents) },
                { label: 'Outstanding Invoices', value: money(bi.executive.outstandingInvoicesCents) },
                { label: 'Refunds Processed', value: money(bi.executive.refundsCents) },
                { label: `${profile.taxName} Collected`, value: money(bi.executive.taxCollectedCents) },
              ].map((m) => (
                <div key={m.label} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                  <div className="text-[11px] text-slate-500">{m.label}</div>
                  <div className="font-display text-base font-bold mt-0.5 tabular-nums">{m.value}</div>
                </div>
              ))}
            </div>

            {can('finance:write') && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!expTitle.trim()) return;
                  void saveEntity('expenses', {
                    id: makeId('exp'),
                    title: expTitle.trim(),
                    category: expCategory.trim() || 'Operations',
                    amountCents: Math.max(0, Math.round((parseFloat(expAmount) || 0) * 100)),
                    taxCents: 0,
                    expenseDate: expDate,
                    notes: '',
                    createdAt: new Date().toISOString(),
                  });
                  setExpTitle('');
                  setExpAmount('');
                  flash('Expense logged.');
                }}
                className="grid grid-cols-1 sm:grid-cols-5 gap-2 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50"
              >
                <input value={expTitle} onChange={(e) => setExpTitle(e.target.value)} placeholder="Expense title *" required className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={expCategory} onChange={(e) => setExpCategory(e.target.value)} placeholder="Category" className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={expAmount} onChange={(e) => setExpAmount(e.target.value)} placeholder="Amount" type="number" step="0.01" min="0" required className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={expDate} onChange={(e) => setExpDate(e.target.value)} type="date" className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <button type="submit" className="min-h-[36px] px-3 rounded-lg bg-sky-600 text-white font-medium">Log Expense</button>
              </form>
            )}

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="font-semibold">Expense Breakdown by Category</div>
              {bi.expensesByCategory.length === 0 ? (
                <p className="text-slate-500">No expenses logged for this period.</p>
              ) : (
                bi.expensesByCategory.map((c) => (
                  <div key={c.category} className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span>{c.category} ({c.pct}%)</span>
                      <span className="font-mono-num">{money(c.amountCents)}</span>
                    </div>
                    <svg viewBox="0 0 200 6" className="w-full h-1.5">
                      <rect x="0" y="0" width="200" height="6" rx="3" className="fill-slate-200 dark:fill-slate-800" />
                      <rect x="0" y="0" width={Math.max(4, Math.round((c.amountCents / expCatMax) * 200))} height="6" rx="3" className="fill-rose-500" />
                    </svg>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* DELIVERY & LOGISTICS */}
        {section === 'logistics' && (
          <div className="space-y-4 text-xs">
            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] text-slate-500">
              Track internal dispatch dates, carrier references, and delayed/failed shipments. Live courier GPS/status updates require authorized external carrier API credentials on the server.
            </div>
            {can('logistics:write') && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!shipOrderNumber.trim()) return;
                  void saveEntity('shipments', {
                    id: makeId('shp'),
                    orderId: workspace.orders.find((o) => o.orderNumber === shipOrderNumber)?.id ?? '',
                    orderNumber: shipOrderNumber.trim(),
                    carrier: shipCarrier.trim() || 'Internal Fleet',
                    trackingRef: shipTracking.trim(),
                    dispatchDate: new Date().toISOString().slice(0, 10),
                    expectedDelivery: shipExpected,
                    actualDelivery: shipStatus === 'delivered' ? new Date().toISOString().slice(0, 10) : '',
                    status: shipStatus,
                    failedAttempts: shipStatus === 'failed' ? 1 : 0,
                    notes: '',
                    createdAt: new Date().toISOString(),
                  });
                  setShipOrderNumber('');
                  setShipCarrier('');
                  setShipTracking('');
                  flash('Shipment saved.');
                }}
                className="grid grid-cols-2 lg:grid-cols-6 gap-2 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50"
              >
                <input value={shipOrderNumber} onChange={(e) => setShipOrderNumber(e.target.value)} placeholder="Order # *" required className="min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={shipCarrier} onChange={(e) => setShipCarrier(e.target.value)} placeholder="Carrier" className="min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={shipTracking} onChange={(e) => setShipTracking(e.target.value)} placeholder="Tracking ref" className="min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <input value={shipExpected} onChange={(e) => setShipExpected(e.target.value)} type="date" className="min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                <select value={shipStatus} onChange={(e) => setShipStatus(e.target.value as OrgShipment['status'])} className="min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700">
                  <option value="preparing">Preparing</option>
                  <option value="dispatched">Dispatched</option>
                  <option value="in_transit">In Transit</option>
                  <option value="delivered">Delivered</option>
                  <option value="delayed">Delayed</option>
                  <option value="failed">Failed</option>
                </select>
                <button type="submit" className="min-h-[36px] px-3 rounded-lg bg-sky-600 text-white font-medium">Add Shipment</button>
              </form>
            )}

            <div className="space-y-2">
              {workspace.shipments.length === 0 ? (
                <p className="text-slate-500 text-center py-6 border border-dashed border-slate-300 dark:border-slate-800 rounded-xl">No shipments tracked yet.</p>
              ) : (
                workspace.shipments.map((s) => (
                  <div key={s.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold">{s.orderNumber} · {s.carrier} {s.trackingRef && `(${s.trackingRef})`}</div>
                      <div className="text-[11px] text-slate-500">
                        Status: {s.status.replace('_', ' ')} · ETA: {s.expectedDelivery || '—'} · Actual: {s.actualDelivery || '—'}
                      </div>
                    </div>
                    {can('logistics:write') && (
                      <div className="flex gap-2">
                        {s.status !== 'delivered' && (
                          <button type="button" onClick={() => void saveEntity('shipments', { ...s, status: 'delivered', actualDelivery: new Date().toISOString().slice(0, 10) } as unknown as Record<string, unknown> & { id: string })} className="px-2.5 py-1 rounded bg-emerald-600 text-white">
                            Mark Delivered
                          </button>
                        )}
                        <button type="button" onClick={() => void deleteEntity('shipments', s.id)} className="text-slate-400 hover:text-rose-500">
                          <Trash2 size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* WORKFORCE */}
        {section === 'workforce' && (
          <div className="space-y-4 text-xs">
            {can('workforce:write') && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!empName.trim()) return;
                    void saveEntity('employees', {
                      id: makeId('emp'),
                      name: empName.trim(),
                      role: empRole.trim() || 'Team Member',
                      email: empEmail.trim(),
                      department: empDept.trim() || 'Operations',
                      responsibilities: '',
                      status: 'active',
                      createdAt: new Date().toISOString(),
                    });
                    setEmpName('');
                    setEmpRole('');
                    setEmpEmail('');
                    flash('Team member added.');
                  }}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2"
                >
                  <div className="font-semibold">Add Team Member</div>
                  <div className="grid grid-cols-2 gap-2">
                    <input value={empName} onChange={(e) => setEmpName(e.target.value)} placeholder="Name *" required className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                    <input value={empRole} onChange={(e) => setEmpRole(e.target.value)} placeholder="Role" className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                    <input value={empDept} onChange={(e) => setEmpDept(e.target.value)} placeholder="Department" className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                    <input value={empEmail} onChange={(e) => setEmpEmail(e.target.value)} placeholder="Email" className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                  </div>
                  <button type="submit" className="min-h-[34px] px-3 rounded-lg bg-sky-600 text-white font-medium">Add Member</button>
                </form>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!taskTitle.trim()) return;
                    const now = new Date().toISOString();
                    void saveEntity('tasks', {
                      id: makeId('tsk'),
                      title: taskTitle.trim(),
                      assigneeName: taskAssignee.trim() || 'Unassigned',
                      department: 'Operations',
                      priority: taskPriority,
                      status: 'todo',
                      dueDate: taskDue,
                      notes: '',
                      createdAt: now,
                      updatedAt: now,
                    });
                    setTaskTitle('');
                    flash('Task created.');
                  }}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2"
                >
                  <div className="font-semibold">Assign Operational Task</div>
                  <div className="grid grid-cols-2 gap-2">
                    <input value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder="Task title *" required className="col-span-2 min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                    <input value={taskAssignee} onChange={(e) => setTaskAssignee(e.target.value)} placeholder="Assignee" className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                    <select value={taskPriority} onChange={(e) => setTaskPriority(e.target.value as OrgTask['priority'])} className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700">
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                    <input value={taskDue} onChange={(e) => setTaskDue(e.target.value)} type="date" className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                    <button type="submit" className="min-h-[34px] px-3 rounded-lg bg-sky-600 text-white font-medium">Create Task</button>
                  </div>
                </form>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div className="space-y-2">
                <div className="font-semibold">Team Directory ({workspace.employees.length})</div>
                {workspace.employees.map((emp) => (
                  <div key={emp.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex justify-between items-center">
                    <div>
                      <div className="font-semibold">{emp.name}</div>
                      <div className="text-[11px] text-slate-500">{emp.role} · {emp.department}</div>
                    </div>
                    {can('workforce:write') && (
                      <button type="button" onClick={() => void deleteEntity('employees', emp.id)} className="text-slate-400 hover:text-rose-500">
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div className="space-y-2">
                <div className="font-semibold">Operational Tasks ({workspace.tasks.length})</div>
                {workspace.tasks.map((t) => (
                  <div key={t.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex justify-between items-center gap-2">
                    <div className="min-w-0">
                      <div className={`font-semibold truncate ${t.status === 'done' ? 'line-through opacity-60' : ''}`}>{t.title}</div>
                      <div className="text-[11px] text-slate-500">{t.assigneeName} · {t.priority} · Due {t.dueDate}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {can('workforce:write') && (
                        <button
                          type="button"
                          onClick={() =>
                            void saveEntity('tasks', {
                              ...t,
                              status: t.status === 'todo' ? 'in_progress' : t.status === 'in_progress' ? 'done' : 'todo',
                              updatedAt: new Date().toISOString(),
                            } as unknown as Record<string, unknown> & { id: string })
                          }
                          className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 capitalize"
                        >
                          {t.status.replace('_', ' ')}
                        </button>
                      )}
                      {can('workforce:write') && (
                        <button type="button" onClick={() => void deleteEntity('tasks', t.id)} className="text-slate-400 hover:text-rose-500">
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* DATA HUB & SPREADSHEET INTELLIGENCE */}
        {section === 'data_hub' && (
          <DataHubSpreadsheetPanel
            data={workspace}
            currency={currency}
            onImportCustomers={(rows, log) => void handleImportCustomers(rows, log)}
            onImportProducts={(rows, log) => void handleImportProducts(rows, log)}
            onImportExpenses={(rows, log) => void handleImportExpenses(rows, log)}
            onFlash={(msg) => flash(msg)}
          />
        )}

        {/* AUTONOMOUS AUTOMATION */}
        {section === 'automation' && (
          <AutomationEnginePanel
            data={workspace}
            onToggleRule={(rule) => void handleToggleRule(rule)}
            onRunRule={(rule) => void handleRunRule(rule)}
            onResolveExecution={(execId, decision) => void handleResolveExecution(execId, decision)}
          />
        )}

        {/* MULTI-AGENT ORCHESTRATOR */}
        {section === 'ai_agents' && (
          <MultiAgentOrchestratorPanel
            jobs={workspace.aiJobs}
            isSignedIn={isCloudActive}
            busy={aiBusy}
            error={aiError}
            quota={aiQuota}
            onRunOrchestrator={handleRunOrchestrator}
          />
        )}

        {/* KNOWLEDGE BASE */}
        {section === 'knowledge' && (
          <KnowledgeBasePanel
            docs={workspace.knowledgeDocs}
            canWrite={can('knowledge:write')}
            actorEmail={actorEmail}
            onSaveDoc={(doc) => {
              void saveEntity('knowledgeDocs', doc as unknown as Record<string, unknown> & { id: string });
              flash(`Saved "${doc.title}"`);
            }}
            onDeleteDoc={(id) => void deleteEntity('knowledgeDocs', id)}
          />
        )}

        {/* INTEGRATIONS */}
        {section === 'integrations' && (
          <IntegrationsPanel
            integrations={workspace.integrations}
            canManage={can('integrations:manage')}
            onUpdateIntegration={(item) => {
              void saveEntity('integrations', item as unknown as Record<string, unknown> & { id: string });
              flash(`Updated ${item.displayName} status.`);
            }}
          />
        )}

        {/* AUDIT LOGS */}
        {section === 'audit' && (
          <AuditLogsPanel logs={workspace.auditLogs} isSignedIn={isCloudActive} />
        )}

        {/* MEMBERS & SETTINGS */}
        {section === 'settings' && (
          <>
            <MembersRolesPanel
              members={members}
              invitations={workspace.invitations}
              currentRole={activeRole}
              canManageMembers={can('members:manage')}
              isSignedIn={isCloudActive}
              onAddOrUpdateMember={handleAddMember}
              onCreateInvitation={handleCreateInvitation}
              onRevokeInvitation={handleRevokeInvitation}
              onAcceptInvitation={handleAcceptInvitation}
              onOpenSetupWizard={() => setWizardOpen(true)}
            />
            {isCloudActive && (
              <div className="mt-6">
                <ProjectsManagerPanel
                  projects={workspace.projects ?? []}
                  currency={currency}
                  canWrite={can('workforce:write')}
                  onSaveProject={(p) => void handleSaveProject(p)}
                  onDeleteProject={(id) => void handleDeleteProject(id)}
                />
              </div>
            )}
            {isCloudActive && (
              <div className="mt-6">
                <StartupManagementPanel
                  organizations={organizations}
                  activeOrgId={activeOrgId}
                  onOpenStartup={(orgId) => {
                    void reloadActiveWorkspace(orgId);
                    setSection('overview');
                  }}
                  onCreateStartup={() => setNewOrgOpen(true)}
                  onEditStartup={(orgId) => {
                    void (async () => {
                      if (orgId !== activeOrgId) await reloadActiveWorkspace(orgId);
                      setWizardOpen(true);
                    })();
                  }}
                  onOrganizationsUpdated={(orgs) => {
                    setOrganizations(orgs);
                    const actives = filterActiveStartups(orgs);
                    if (actives.length > 0 && !actives.some((o) => o.id === activeOrgId)) {
                      void reloadActiveWorkspace(actives[0].id);
                    }
                  }}
                  onFlash={flash}
                />
              </div>
            )}
            <BackupsAndLifecyclePanel
              orgId={activeOrgId}
              orgName={profile.companyName}
              currentRole={activeRole}
              isCloudActive={isCloudActive}
              canManage={can('org:manage')}
              initialBackups={workspace.backups ?? []}
              onFlash={flash}
              onWorkspaceRestored={async () => {
                if (activeOrgId) await reloadActiveWorkspace(activeOrgId);
              }}
              onOrganizationsUpdated={(orgs) => {
                setOrganizations(orgs);
                const actives = filterActiveStartups(orgs);
                if (actives.length > 0 && !actives.some((o) => o.id === activeOrgId)) {
                  void reloadActiveWorkspace(actives[0].id);
                }
              }}
            />
          </>
        )}
      </div>

      {/* Company Profile / Setup Wizard Modal (Edit Mode) */}
      {wizardOpen && (
        <CompanySetupWizard
          mode="edit"
          initialProfile={profile}
          hasFinancialTransactions={workspace.orders.length + workspace.expenses.length > 0}
          onCreateBackup={
            isCloudActive && activeOrgId
              ? async () => {
                  const res = await authFetch(`/api/orgs/${activeOrgId}/backups`, {
                    method: 'POST',
                    body: JSON.stringify({ retentionDays: 90, backupType: 'manual' }),
                  });
                  const json = await res.json().catch(() => ({}));
                  if (!res.ok) {
                    flash(json.error || 'Backup failed.', 'err');
                    return;
                  }
                  flash('Encrypted backup created and verified.');
                }
              : undefined
          }
          onSave={handleSaveProfile}
          onClose={() => setWizardOpen(false)}
        />
      )}

      {/* Create New Startup Wizard Modal (Create Mode — starts strictly empty) */}
      {newOrgOpen && (
        <CompanySetupWizard
          mode="create"
          initialProfile={null}
          onSave={handleCreateOrgViaWizard}
          onClose={() => setNewOrgOpen(false)}
        />
      )}

      {/* Legacy quick create modal replaced by full ISO CompanySetupWizard above */}
      {false && (
        <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleCreateOrg(e)}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-5 space-y-3 text-xs shadow-2xl"
          >
            <h3 className="font-display text-sm font-bold">Create New Startup Workspace</h3>
            <p className="text-[11px] text-slate-500">
              Starts completely clean with zero fake or sample records. All company data, roles, backups, and audit logs remain strictly isolated.
            </p>
            <input
              required
              autoFocus
              value={newOrgName}
              onChange={(e) => setNewOrgName(e.target.value)}
              placeholder="Startup / company name *"
              className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                value={newOrgBrand}
                onChange={(e) => setNewOrgBrand(e.target.value)}
                placeholder="Brand name"
                className="min-h-[36px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
              />
              <input
                value={newOrgIndustry}
                onChange={(e) => setNewOrgIndustry(e.target.value)}
                placeholder="Industry"
                className="min-h-[36px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
              />
              <input
                value={newOrgModel}
                onChange={(e) => setNewOrgModel(e.target.value)}
                placeholder="Business model (e.g. D2C, SaaS)"
                className="min-h-[36px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
              />
              <input
                value={newOrgCountry}
                onChange={(e) => setNewOrgCountry(e.target.value)}
                placeholder="Country"
                className="min-h-[36px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
              />
            </div>
            <select
              value={newOrgCurrency}
              onChange={(e) => setNewOrgCurrency(e.target.value)}
              className="w-full min-h-[36px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            >
              <option value="USD">USD ($)</option>
              <option value="INR">INR (₹)</option>
              <option value="EUR">EUR (€)</option>
              <option value="GBP">GBP (£)</option>
              <option value="SGD">SGD (S$)</option>
              <option value="AED">AED</option>
            </select>
            <textarea
              rows={2}
              value={newOrgDesc}
              onChange={(e) => setNewOrgDesc(e.target.value)}
              placeholder="Short description of products or services (optional)"
              className="w-full p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 resize-none"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setNewOrgOpen(false)}
                className="px-3 py-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-900"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium"
              >
                Create Clean Workspace
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
