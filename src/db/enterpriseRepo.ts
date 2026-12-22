import { and, count, desc, eq, isNotNull } from 'drizzle-orm';
import { db } from './index.ts';
import {
  businessCustomers,
  businessEmployees,
  businessExpenses,
  businessOrders,
  businessProducts,
  businessStockLogs,
  businessTasks,
  companyIntegrations,
  companyProfiles,
  orgAiJobs,
  orgAutomationExecutions,
  orgAutomationRules,
  orgBackups,
  orgCurrencyRates,
  orgCustomers,
  orgDataImports,
  orgDepartments,
  orgEmployees,
  orgExpenses,
  orgInventoryMovements,
  orgInvitations,
  orgKnowledgeDocs,
  orgNotifications,
  orgOrders,
  orgProducts,
  orgProjects,
  orgPurchaseOrders,
  orgReturns,
  orgShipments,
  orgSuppliers,
  orgTasks,
  orgWarehouses,
  organizationAuditLogs,
  organizationMembers,
  organizationRoles,
  organizationSettings,
  organizations,
  storedFiles,
  users,
} from './schema.ts';
import { isMasterKeyConfigured } from '../lib/encryption.ts';
import { isValidCurrencyCode } from '../lib/internationalCurrency.ts';
import { safeInt } from '../lib/validation.ts';
import {
  getDefaultModulesForType,
  hasPermission,
  ROLE_DEFINITIONS,
  type OrgPermission,
} from '../lib/rbac.ts';
import { AUTOMATION_TEMPLATES } from '../lib/automationEngine.ts';
import {
  computeProfileFieldDiff,
  SOFT_DELETE_RETENTION_DAYS,
} from '../lib/startupLifecycle.ts';
import type {
  BizModuleId,
  BusinessType,
  CompanyProfile,
  DeletionPreview,
  EnterpriseWorkspaceData,
  FxRateEntry,
  OrchestrationJob,
  OrgRoleKey,
  OrganizationSummary,
  ProfileFieldDiff,
} from '../types/enterprise.ts';

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${base || 'company'}-${Math.random().toString(36).slice(2, 6)}`;
}

const DEFAULT_INTEGRATIONS = [
  { key: 'shopify', providerKey: 'shopify', category: 'ecommerce', displayName: 'Shopify', note: 'Connect store orders & inventory via official OAuth.' },
  { key: 'stripe', providerKey: 'stripe', category: 'payments', displayName: 'Stripe Payments', note: 'Official payment ledger sync (configure server secrets).' },
  { key: 'quickbooks', providerKey: 'quickbooks', category: 'accounting', displayName: 'QuickBooks / Accounting', note: 'Sync chart of accounts and tax invoices.' },
  { key: 'hubspot', providerKey: 'hubspot', category: 'crm', displayName: 'HubSpot CRM', note: 'Two-way customer contacts & deal sync.' },
  { key: 'shiprocket', providerKey: 'shiprocket', category: 'shipping', displayName: 'Carrier / Shipping API', note: 'Live shipment tracking via authorized carrier credentials.' },
  { key: 'gmail', providerKey: 'gmail', category: 'email', displayName: 'Google Workspace Mail', note: 'Official OAuth connection for approved notifications.' },
  { key: 'gcal', providerKey: 'gcal', category: 'calendar', displayName: 'Google Calendar', note: 'Sync operational deadlines and team schedules.' },
  { key: 'gdrive', providerKey: 'gdrive', category: 'storage', displayName: 'Google Drive', note: 'Import authorized spreadsheets and SOP documents.' },
  { key: 'slack', providerKey: 'slack', category: 'communication', displayName: 'Slack / Team Chat', note: 'Send approval queue notifications to team channels.' },
];

export async function seedRolesIfMissing() {
  for (const [key, def] of Object.entries(ROLE_DEFINITIONS)) {
    await db
      .insert(organizationRoles)
      .values({
        key,
        label: def.label,
        description: def.description,
        permissionsJson: JSON.stringify(def.permissions),
      })
      .onConflictDoNothing({ target: organizationRoles.key });
  }
}

export async function writeAuditLog(params: {
  orgId: number;
  actorUserId?: number | null;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId?: string;
  summary: string;
  metadata?: Record<string, unknown>;
}) {
  try {
    await db.insert(organizationAuditLogs).values({
      orgId: params.orgId,
      actorUserId: params.actorUserId ?? null,
      actorEmail: params.actorEmail,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId ?? '',
      summary: params.summary.slice(0, 500),
      metadataJson: JSON.stringify(params.metadata ?? {}),
    });
  } catch (err) {
    console.error('Audit log insert failed:', err);
  }
}

export async function listUserOrganizations(userId: number): Promise<OrganizationSummary[]> {
  await seedRolesIfMissing();
  const memberships = await db
    .select({
      orgId: organizations.id,
      slug: organizations.slug,
      name: organizations.name,
      businessModel: organizations.businessModel,
      logoUrl: organizations.logoUrl,
      archivedAt: organizations.archivedAt,
      deletedAt: organizations.deletedAt,
      scheduledPurgeAt: organizations.scheduledPurgeAt,
      createdAt: organizations.createdAt,
      updatedAt: organizations.updatedAt,
      roleKey: organizationMembers.roleKey,
      onboardingCompleted: companyProfiles.onboardingCompleted,
      businessType: companyProfiles.businessType,
      brandName: companyProfiles.brandName,
      industry: companyProfiles.industry,
      country: companyProfiles.country,
      countryCode: companyProfiles.countryCode,
      locale: companyProfiles.locale,
      financialYearStart: companyProfiles.financialYearStart,
      profileLogoUrl: companyProfiles.logoUrl,
      currency: companyProfiles.currency,
    })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizationMembers.orgId, organizations.id))
    .leftJoin(companyProfiles, eq(companyProfiles.orgId, organizations.id))
    .where(and(eq(organizationMembers.userId, userId), eq(organizationMembers.status, 'active')));

  return memberships.map((m) => {
    const rk = (m.roleKey as OrgRoleKey) || 'viewer';
    const def = ROLE_DEFINITIONS[rk] ?? ROLE_DEFINITIONS.viewer;
    return {
      id: m.orgId,
      slug: m.slug,
      name: m.name,
      brandName: m.brandName || '',
      roleKey: rk,
      roleLabel: def.label,
      permissions: def.permissions,
      onboardingCompleted: Boolean(m.onboardingCompleted),
      businessType: ((m.businessType as BusinessType) || 'small_business'),
      businessModel: m.businessModel || '',
      industry: m.industry || '',
      country: m.country || '',
      countryCode: m.countryCode || '',
      locale: m.locale || 'en-US',
      financialYearStart: m.financialYearStart || '04-01',
      logoUrl: m.profileLogoUrl || m.logoUrl || '',
      archivedAt: m.archivedAt ? m.archivedAt.toISOString() : null,
      deletedAt: m.deletedAt ? m.deletedAt.toISOString() : null,
      scheduledPurgeAt: m.scheduledPurgeAt ? m.scheduledPurgeAt.toISOString() : null,
      createdAt: m.createdAt ? m.createdAt.toISOString() : undefined,
      updatedAt: m.updatedAt ? m.updatedAt.toISOString() : undefined,
      currency: m.currency || 'USD',
    };
  });
}

/**
 * Verifies server-side that a user belongs to the target organization and optionally holds a required permission.
 * NEVER trusts orgId from the browser without verifying membership!
 */
export async function verifyOrgMembership(
  userId: number,
  orgId: number,
  requiredPermission?: OrgPermission,
): Promise<{ orgId: number; roleKey: OrgRoleKey } | null> {
  if (!Number.isInteger(orgId) || orgId <= 0) return null;
  const rows = await db
    .select({ roleKey: organizationMembers.roleKey, status: organizationMembers.status })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)))
    .limit(1);
  if (!rows.length || rows[0].status !== 'active') return null;
  const roleKey = (rows[0].roleKey as OrgRoleKey) || 'viewer';
  if (requiredPermission && !hasPermission(roleKey, requiredPermission)) {
    return null;
  }
  return { orgId, roleKey };
}

export async function createOrganizationWithDefaults(params: {
  ownerUserId: number;
  ownerEmail: string;
  name: string;
  brandName?: string;
  description?: string;
  industry?: string;
  businessModel?: string;
  productsServices?: string;
  country?: string;
  countryCode?: string;
  locale?: string;
  timeZone?: string;
  taxName?: string;
  taxRatePercent?: number;
  taxRegime?: string;
  gstNumber?: string;
  financialYearStart?: string;
  enabledModules?: BizModuleId[];
  onboardingCompleted?: boolean;
  logoUrl?: string;
  businessType?: BusinessType;
  currency?: string;
  migrateLegacyForUser?: boolean;
}) {
  await seedRolesIfMissing();
  const bType: BusinessType = params.businessType ?? 'small_business';
  const defaultMods = params.enabledModules?.length
    ? params.enabledModules
    : getDefaultModulesForType(bType);
  const fyStart = params.financialYearStart || '04-01';

  const created = await db.transaction(async (tx) => {
    const [org] = await tx
      .insert(organizations)
      .values({
        slug: slugify(params.name),
        name: params.name.trim(),
        ownerUserId: params.ownerUserId,
        businessModel: (params.businessModel || '').slice(0, 160),
        logoUrl: params.logoUrl || '',
      })
      .returning();

    await tx.insert(organizationMembers).values({
      orgId: org.id,
      userId: params.ownerUserId,
      roleKey: 'owner',
      status: 'active',
    });

    await tx.insert(organizationSettings).values({
      orgId: org.id,
      enabledModulesJson: JSON.stringify(defaultMods),
      fiscalYearStart: fyStart,
      automationEnabled: true,
    });

    await tx.insert(companyProfiles).values({
      orgId: org.id,
      companyName: params.name.trim(),
      brandName: (params.brandName || params.name).trim(),
      businessType: bType,
      industry: (params.industry || '').slice(0, 120),
      description: (params.description || '').slice(0, 2000),
      productsServices: (params.productsServices || '').slice(0, 2000),
      country: (params.country || '').slice(0, 80),
      countryCode: (params.countryCode || '').slice(0, 8).toUpperCase(),
      currency: (params.currency || 'USD').toUpperCase(),
      locale: (params.locale || 'en-US').slice(0, 24),
      logoUrl: params.logoUrl || '',
      timeZone: (params.timeZone || 'UTC').slice(0, 80),
      taxName: (params.taxName || 'Tax').slice(0, 40),
      taxRatePercent: Math.round((params.taxRatePercent ?? 0) * 100),
      taxRegime: (params.taxRegime || 'standard').slice(0, 40),
      gstNumber: params.gstNumber ? params.gstNumber.slice(0, 64) : null,
      financialYearStart: fyStart,
      onboardingCompleted: Boolean(params.onboardingCompleted),
      onboardingStep: params.onboardingCompleted ? 4 : 0,
    });

    for (const intg of DEFAULT_INTEGRATIONS) {
      await tx
        .insert(companyIntegrations)
        .values({
          orgId: org.id,
          clientKey: intg.key,
          providerKey: intg.providerKey,
          category: intg.category,
          displayName: intg.displayName,
          status: 'not_configured',
          note: intg.note,
        })
        .onConflictDoNothing();
    }

    for (const tpl of AUTOMATION_TEMPLATES) {
      await tx
        .insert(orgAutomationRules)
        .values({
          orgId: org.id,
          clientKey: `tpl-${tpl.templateKey}`,
          templateKey: tpl.templateKey,
          name: tpl.name,
          description: tpl.description,
          triggerType: tpl.triggerType,
          conditionSummary: tpl.conditionSummary,
          proposedActionType: tpl.proposedActionType,
          enabled: tpl.enabled,
          requireApproval: tpl.requireApproval,
          maxRetries: tpl.maxRetries,
        })
        .onConflictDoNothing();
    }

    if (params.migrateLegacyForUser) {
      const legacyCusts = await tx
        .select()
        .from(businessCustomers)
        .where(eq(businessCustomers.userId, params.ownerUserId));
      for (const c of legacyCusts) {
        await tx
          .insert(orgCustomers)
          .values({
            orgId: org.id,
            clientKey: c.clientKey,
            name: c.name,
            email: c.email,
            phone: c.phone,
            company: c.company,
            notes: c.notes,
            isSample: c.isSample,
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
          })
          .onConflictDoNothing();
      }

      const legacyProds = await tx
        .select()
        .from(businessProducts)
        .where(eq(businessProducts.userId, params.ownerUserId));
      for (const p of legacyProds) {
        await tx
          .insert(orgProducts)
          .values({
            orgId: org.id,
            clientKey: p.clientKey,
            sku: p.sku,
            name: p.name,
            category: p.category,
            priceCents: p.priceCents,
            costCents: p.costCents,
            stockQty: p.stockQty,
            lowStockThreshold: p.lowStockThreshold,
            isSample: p.isSample,
            updatedAt: p.updatedAt,
          })
          .onConflictDoNothing();
      }

      const legacyLogs = await tx
        .select()
        .from(businessStockLogs)
        .where(eq(businessStockLogs.userId, params.ownerUserId));
      for (const l of legacyLogs) {
        await tx.insert(orgInventoryMovements).values({
          orgId: org.id,
          clientKey: `mig-${l.id}`,
          productKey: l.productKey,
          productName: l.productName,
          movementType: 'adjustment',
          delta: l.delta,
          reason: l.reason,
          warehouseName: 'Main Warehouse',
          createdAt: l.createdAt,
        });
      }

      const legacyOrds = await tx
        .select()
        .from(businessOrders)
        .where(eq(businessOrders.userId, params.ownerUserId));
      for (const o of legacyOrds) {
        await tx
          .insert(orgOrders)
          .values({
            orgId: org.id,
            clientKey: o.clientKey,
            orderNumber: o.orderNumber,
            customerKey: o.customerKey,
            customerName: o.customerName,
            itemsJson: o.itemsJson,
            subtotalCents: o.subtotalCents,
            taxCents: o.taxCents,
            totalCents: o.totalCents,
            paymentStatus: o.status === 'paid' || o.status === 'fulfilled' ? 'paid' : 'unpaid',
            fulfilmentStatus: o.status === 'fulfilled' ? 'delivered' : o.status === 'cancelled' ? 'cancelled' : 'pending',
            status: o.status,
            isSample: o.isSample,
            createdAt: o.createdAt,
            updatedAt: o.updatedAt,
          })
          .onConflictDoNothing();
      }

      const legacyExps = await tx
        .select()
        .from(businessExpenses)
        .where(eq(businessExpenses.userId, params.ownerUserId));
      for (const e of legacyExps) {
        await tx
          .insert(orgExpenses)
          .values({
            orgId: org.id,
            clientKey: e.clientKey,
            title: e.title,
            category: e.category,
            amountCents: e.amountCents,
            expenseDate: e.expenseDate,
            notes: e.notes,
            isSample: e.isSample,
            createdAt: e.createdAt,
          })
          .onConflictDoNothing();
      }

      const legacyEmps = await tx
        .select()
        .from(businessEmployees)
        .where(eq(businessEmployees.userId, params.ownerUserId));
      for (const emp of legacyEmps) {
        await tx
          .insert(orgEmployees)
          .values({
            orgId: org.id,
            clientKey: emp.clientKey,
            name: emp.name,
            role: emp.role,
            email: emp.email,
            department: emp.department,
            status: emp.status,
            isSample: emp.isSample,
            createdAt: emp.createdAt,
          })
          .onConflictDoNothing();
      }

      const legacyTasks = await tx
        .select()
        .from(businessTasks)
        .where(eq(businessTasks.userId, params.ownerUserId));
      for (const t of legacyTasks) {
        await tx
          .insert(orgTasks)
          .values({
            orgId: org.id,
            clientKey: t.clientKey,
            title: t.title,
            assigneeName: t.assigneeName,
            priority: t.priority,
            status: t.status,
            dueDate: t.dueDate,
            notes: t.notes,
            isSample: t.isSample,
            createdAt: t.createdAt,
            updatedAt: t.updatedAt,
          })
          .onConflictDoNothing();
      }
    }

    return org;
  });

  await writeAuditLog({
    orgId: created.id,
    actorUserId: params.ownerUserId,
    actorEmail: params.ownerEmail,
    action: 'org.created',
    entityType: 'organization',
    entityId: String(created.id),
    summary: `Created organization "${created.name}"${params.migrateLegacyForUser ? ' (migrated legacy records safely)' : ''}`,
  });

  return created;
}

export async function ensureUserDefaultOrgAndMigrate(userId: number, email: string) {
  const existing = await listUserOrganizations(userId);
  if (existing.length > 0) return existing;
  const orgName = email ? `${email.split('@')[0]} Workspace` : 'My Company Workspace';
  await createOrganizationWithDefaults({
    ownerUserId: userId,
    ownerEmail: email,
    name: orgName,
    migrateLegacyForUser: true,
  });
  return listUserOrganizations(userId);
}

export async function getOrgProfile(orgId: number): Promise<CompanyProfile | null> {
  const [prof] = await db
    .select()
    .from(companyProfiles)
    .where(eq(companyProfiles.orgId, orgId))
    .limit(1);
  if (!prof) return null;
  const [setRow] = await db
    .select()
    .from(organizationSettings)
    .where(eq(organizationSettings.orgId, orgId))
    .limit(1);

  const safeArr = (json: string | undefined): string[] => {
    try {
      const p = JSON.parse(json || '[]');
      return Array.isArray(p) ? p.map(String) : [];
    } catch {
      return [];
    }
  };

  return {
    companyName: prof.companyName,
    brandName: prof.brandName,
    logoUrl: prof.logoUrl || '',
    businessType: (prof.businessType as BusinessType) || 'small_business',
    industry: prof.industry,
    description: prof.description,
    productsServices: prof.productsServices,
    website: prof.website,
    country: prof.country,
    countryCode: prof.countryCode || '',
    location: prof.location,
    currency: prof.currency,
    locale: prof.locale || 'en-US',
    timeZone: prof.timeZone,
    taxName: prof.taxName,
    taxRatePercent: prof.taxRatePercent / 100,
    taxRegime: prof.taxRegime || 'standard',
    gstNumber: prof.gstNumber || '',
    financialYearStart: prof.financialYearStart || setRow?.fiscalYearStart || '04-01',
    operatingHours: prof.operatingHours,
    teamSize: prof.teamSize,
    salesChannels: safeArr(prof.salesChannelsJson),
    existingSystems: safeArr(prof.existingSystemsJson),
    enabledModules: (safeArr(setRow?.enabledModulesJson) as BizModuleId[]).length
      ? (safeArr(setRow?.enabledModulesJson) as BizModuleId[])
      : getDefaultModulesForType((prof.businessType as BusinessType) || 'small_business'),
    onboardingCompleted: prof.onboardingCompleted,
    onboardingStep: prof.onboardingStep,
    updatedAt: prof.updatedAt.toISOString(),
  };
}

export async function updateOrgProfileWithDiff(
  orgId: number,
  profile: Partial<CompanyProfile>,
): Promise<{ profile: CompanyProfile | null; diffs: ProfileFieldDiff[] }> {
  const existing = await getOrgProfile(orgId);
  const bType = profile.businessType ?? existing?.businessType ?? 'small_business';
  const enabledModules =
    profile.enabledModules ??
    existing?.enabledModules ??
    getDefaultModulesForType(bType);

  const nextCurrency = (profile.currency ?? existing?.currency ?? 'USD').toUpperCase();
  const nextFyStart = profile.financialYearStart ?? existing?.financialYearStart ?? '04-01';
  const nextLogoUrl = profile.logoUrl ?? existing?.logoUrl ?? '';
  const nextCountryCode = (profile.countryCode ?? existing?.countryCode ?? '').toUpperCase();
  const nextLocale = profile.locale ?? existing?.locale ?? 'en-US';
  const nextTaxRegime = profile.taxRegime ?? existing?.taxRegime ?? 'standard';
  const nextGstNumber =
    profile.gstNumber !== undefined ? profile.gstNumber : (existing?.gstNumber ?? '');

  await db
    .insert(companyProfiles)
    .values({
      orgId,
      companyName: profile.companyName ?? existing?.companyName ?? 'Company',
      brandName: profile.brandName ?? existing?.brandName ?? '',
      logoUrl: nextLogoUrl,
      businessType: bType,
      industry: profile.industry ?? existing?.industry ?? '',
      description: profile.description ?? existing?.description ?? '',
      productsServices: profile.productsServices ?? existing?.productsServices ?? '',
      website: profile.website ?? existing?.website ?? '',
      country: profile.country ?? existing?.country ?? '',
      countryCode: nextCountryCode,
      location: profile.location ?? existing?.location ?? '',
      currency: nextCurrency,
      locale: nextLocale,
      timeZone: profile.timeZone ?? existing?.timeZone ?? 'UTC',
      taxName: profile.taxName ?? existing?.taxName ?? 'Tax',
      taxRatePercent: Math.round((profile.taxRatePercent ?? existing?.taxRatePercent ?? 0) * 100),
      taxRegime: nextTaxRegime,
      gstNumber: nextGstNumber || null,
      financialYearStart: nextFyStart,
      operatingHours: profile.operatingHours ?? existing?.operatingHours ?? '09:00 - 18:00',
      teamSize: profile.teamSize ?? existing?.teamSize ?? '1-5',
      salesChannelsJson: JSON.stringify(profile.salesChannels ?? existing?.salesChannels ?? []),
      existingSystemsJson: JSON.stringify(profile.existingSystems ?? existing?.existingSystems ?? []),
      onboardingCompleted: profile.onboardingCompleted ?? existing?.onboardingCompleted ?? false,
      onboardingStep: profile.onboardingStep ?? existing?.onboardingStep ?? 0,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: companyProfiles.orgId,
      set: {
        companyName: profile.companyName ?? existing?.companyName ?? 'Company',
        brandName: profile.brandName ?? existing?.brandName ?? '',
        logoUrl: nextLogoUrl,
        businessType: bType,
        industry: profile.industry ?? existing?.industry ?? '',
        description: profile.description ?? existing?.description ?? '',
        productsServices: profile.productsServices ?? existing?.productsServices ?? '',
        website: profile.website ?? existing?.website ?? '',
        country: profile.country ?? existing?.country ?? '',
        countryCode: nextCountryCode,
        location: profile.location ?? existing?.location ?? '',
        currency: nextCurrency,
        locale: nextLocale,
        timeZone: profile.timeZone ?? existing?.timeZone ?? 'UTC',
        taxName: profile.taxName ?? existing?.taxName ?? 'Tax',
        taxRatePercent: Math.round((profile.taxRatePercent ?? existing?.taxRatePercent ?? 0) * 100),
        taxRegime: nextTaxRegime,
        gstNumber: nextGstNumber || null,
        financialYearStart: nextFyStart,
        operatingHours: profile.operatingHours ?? existing?.operatingHours ?? '09:00 - 18:00',
        teamSize: profile.teamSize ?? existing?.teamSize ?? '1-5',
        salesChannelsJson: JSON.stringify(profile.salesChannels ?? existing?.salesChannels ?? []),
        existingSystemsJson: JSON.stringify(profile.existingSystems ?? existing?.existingSystems ?? []),
        onboardingCompleted: profile.onboardingCompleted ?? existing?.onboardingCompleted ?? false,
        onboardingStep: profile.onboardingStep ?? existing?.onboardingStep ?? 0,
        updatedAt: new Date(),
      },
    });

  await db
    .insert(organizationSettings)
    .values({
      orgId,
      enabledModulesJson: JSON.stringify(enabledModules),
      fiscalYearStart: nextFyStart,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: organizationSettings.orgId,
      set: {
        enabledModulesJson: JSON.stringify(enabledModules),
        fiscalYearStart: nextFyStart,
        updatedAt: new Date(),
      },
    });

  const orgPatch: Partial<typeof organizations.$inferInsert> = { updatedAt: new Date() };
  if (profile.companyName) orgPatch.name = profile.companyName;
  if (profile.logoUrl !== undefined) orgPatch.logoUrl = nextLogoUrl;
  await db.update(organizations).set(orgPatch).where(eq(organizations.id, orgId));

  const updated = await getOrgProfile(orgId);
  const diffs = updated ? computeProfileFieldDiff(existing, updated) : [];
  return { profile: updated, diffs };
}

export async function updateOrgProfile(
  orgId: number,
  profile: Partial<CompanyProfile>,
) {
  const { profile: updated } = await updateOrgProfileWithDiff(orgId, profile);
  return updated;
}

export async function countOrgFinancialTransactions(orgId: number): Promise<number> {
  const [[ordRow], [expRow]] = await Promise.all([
    db.select({ n: count() }).from(orgOrders).where(eq(orgOrders.orgId, orgId)),
    db.select({ n: count() }).from(orgExpenses).where(eq(orgExpenses.orgId, orgId)),
  ]);
  return Number(ordRow?.n ?? 0) + Number(expRow?.n ?? 0);
}

export async function getOrgDeletionPreview(orgId: number): Promise<DeletionPreview | null> {
  const [orgRow] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!orgRow) return null;

  const [prof] = await db
    .select()
    .from(companyProfiles)
    .where(eq(companyProfiles.orgId, orgId))
    .limit(1);

  const [
    [productsCnt],
    [customersCnt],
    [ordersCnt],
    [movementsCnt],
    [expensesCnt],
    [employeesCnt],
    [suppliersCnt],
    [posCnt],
    [tasksCnt],
    [projectsCnt],
    [backupsCnt],
    [storedFilesCnt],
    latestVerifiedBackup,
  ] = await Promise.all([
    db.select({ n: count() }).from(orgProducts).where(eq(orgProducts.orgId, orgId)),
    db.select({ n: count() }).from(orgCustomers).where(eq(orgCustomers.orgId, orgId)),
    db.select({ n: count() }).from(orgOrders).where(eq(orgOrders.orgId, orgId)),
    db.select({ n: count() }).from(orgInventoryMovements).where(eq(orgInventoryMovements.orgId, orgId)),
    db.select({ n: count() }).from(orgExpenses).where(eq(orgExpenses.orgId, orgId)),
    db.select({ n: count() }).from(orgEmployees).where(eq(orgEmployees.orgId, orgId)),
    db.select({ n: count() }).from(orgSuppliers).where(eq(orgSuppliers.orgId, orgId)),
    db.select({ n: count() }).from(orgPurchaseOrders).where(eq(orgPurchaseOrders.orgId, orgId)),
    db.select({ n: count() }).from(orgTasks).where(eq(orgTasks.orgId, orgId)),
    db.select({ n: count() }).from(orgProjects).where(eq(orgProjects.orgId, orgId)),
    db.select({ n: count() }).from(orgBackups).where(eq(orgBackups.orgId, orgId)),
    db.select({ n: count() }).from(storedFiles).where(eq(storedFiles.orgId, orgId)),
    db
      .select({ verifiedAt: orgBackups.verifiedAt, createdAt: orgBackups.createdAt })
      .from(orgBackups)
      .where(and(eq(orgBackups.orgId, orgId), isNotNull(orgBackups.verifiedAt)))
      .orderBy(desc(orgBackups.verifiedAt))
      .limit(1),
  ]);

  const counts = {
    products: Number(productsCnt?.n ?? 0),
    customers: Number(customersCnt?.n ?? 0),
    orders: Number(ordersCnt?.n ?? 0),
    inventoryMovements: Number(movementsCnt?.n ?? 0),
    expenses: Number(expensesCnt?.n ?? 0),
    employees: Number(employeesCnt?.n ?? 0),
    suppliers: Number(suppliersCnt?.n ?? 0),
    purchaseOrders: Number(posCnt?.n ?? 0),
    tasks: Number(tasksCnt?.n ?? 0),
    projects: Number(projectsCnt?.n ?? 0),
    backups: Number(backupsCnt?.n ?? 0),
    storedFiles: Number(storedFilesCnt?.n ?? 0),
    totalRecords: 0,
  };
  counts.totalRecords =
    counts.products +
    counts.customers +
    counts.orders +
    counts.inventoryMovements +
    counts.expenses +
    counts.employees +
    counts.suppliers +
    counts.purchaseOrders +
    counts.tasks +
    counts.projects;

  const latest = latestVerifiedBackup[0];
  return {
    orgId: orgRow.id,
    orgName: orgRow.name,
    brandName: prof?.brandName || '',
    currency: prof?.currency || 'USD',
    archivedAt: orgRow.archivedAt ? orgRow.archivedAt.toISOString() : null,
    deletedAt: orgRow.deletedAt ? orgRow.deletedAt.toISOString() : null,
    scheduledPurgeAt: orgRow.scheduledPurgeAt ? orgRow.scheduledPurgeAt.toISOString() : null,
    hasVerifiedBackup: Boolean(latest?.verifiedAt),
    latestBackupAt: latest?.verifiedAt ? latest.verifiedAt.toISOString() : null,
    retentionDays: SOFT_DELETE_RETENTION_DAYS,
    counts,
  };
}

export async function listOrgFxRates(orgId: number): Promise<FxRateEntry[]> {
  const rows = await db
    .select()
    .from(orgCurrencyRates)
    .where(eq(orgCurrencyRates.orgId, orgId))
    .orderBy(desc(orgCurrencyRates.effectiveAt))
    .limit(100);
  return rows.map((r) => ({
    id: r.id,
    fromCurrency: r.fromCurrency,
    toCurrency: r.toCurrency,
    rateText: r.rateText,
    source: (r.source as FxRateEntry['source']) || 'manual_owner',
    providerName: r.providerName,
    effectiveAt: r.effectiveAt.toISOString(),
    createdByEmail: r.createdByEmail,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function addOrgFxRate(params: {
  orgId: number;
  fromCurrency: string;
  toCurrency: string;
  rateText: string;
  source?: FxRateEntry['source'];
  providerName?: string | null;
  effectiveAt?: Date;
  createdByEmail: string;
}): Promise<FxRateEntry> {
  const [inserted] = await db
    .insert(orgCurrencyRates)
    .values({
      orgId: params.orgId,
      fromCurrency: params.fromCurrency.toUpperCase(),
      toCurrency: params.toCurrency.toUpperCase(),
      rateText: params.rateText,
      source: params.source || 'manual_owner',
      providerName: params.providerName ?? null,
      effectiveAt: params.effectiveAt ?? new Date(),
      createdByEmail: params.createdByEmail,
    })
    .returning();
  return {
    id: inserted.id,
    fromCurrency: inserted.fromCurrency,
    toCurrency: inserted.toCurrency,
    rateText: inserted.rateText,
    source: (inserted.source as FxRateEntry['source']) || 'manual_owner',
    providerName: inserted.providerName,
    effectiveAt: inserted.effectiveAt.toISOString(),
    createdByEmail: inserted.createdByEmail,
    createdAt: inserted.createdAt.toISOString(),
  };
}

export async function ensureAutomationTemplatesForOrg(orgId: number) {
  for (const tpl of AUTOMATION_TEMPLATES) {
    await db
      .insert(orgAutomationRules)
      .values({
        orgId,
        clientKey: `tpl-${tpl.templateKey}`,
        templateKey: tpl.templateKey,
        name: tpl.name,
        description: tpl.description,
        triggerType: tpl.triggerType,
        conditionSummary: tpl.conditionSummary,
        proposedActionType: tpl.proposedActionType,
        enabled: tpl.enabled,
        requireApproval: tpl.requireApproval,
        maxRetries: tpl.maxRetries,
      })
      .onConflictDoNothing();
  }
}

export async function claimPendingInvitationsForEmail(userId: number, rawEmail: string) {
  const email = rawEmail.trim().toLowerCase();
  if (!email) return 0;
  const now = new Date();
  const pending = await db
    .select()
    .from(orgInvitations)
    .where(and(eq(orgInvitations.email, email), eq(orgInvitations.status, 'pending')));

  let claimed = 0;
  for (const inv of pending) {
    if (inv.expiresAt <= now) {
      await db
        .update(orgInvitations)
        .set({ status: 'expired' })
        .where(eq(orgInvitations.id, inv.id));
      continue;
    }
    await db
      .insert(organizationMembers)
      .values({
        orgId: inv.orgId,
        userId,
        roleKey: inv.roleKey,
        status: 'active',
      })
      .onConflictDoNothing();
    await db
      .update(orgInvitations)
      .set({ status: 'accepted' })
      .where(eq(orgInvitations.id, inv.id));
    claimed += 1;
  }
  return claimed;
}

export async function getOrgWorkspaceData(orgId: number): Promise<EnterpriseWorkspaceData> {
  await ensureAutomationTemplatesForOrg(orgId);
  const [
    customers,
    products,
    movements,
    orders,
    shipments,
    returns,
    expenses,
    suppliers,
    pos,
    employees,
    tasks,
    projects,
    warehouses,
    departments,
    notifications,
    invitations,
    backups,
    imports,
    docs,
    integrations,
    rules,
    executions,
    audits,
    aiJobs,
  ] = await Promise.all([
    db.select().from(orgCustomers).where(eq(orgCustomers.orgId, orgId)).orderBy(desc(orgCustomers.updatedAt)).limit(300),
    db.select().from(orgProducts).where(eq(orgProducts.orgId, orgId)).orderBy(desc(orgProducts.updatedAt)).limit(300),
    db.select().from(orgInventoryMovements).where(eq(orgInventoryMovements.orgId, orgId)).orderBy(desc(orgInventoryMovements.createdAt)).limit(200),
    db.select().from(orgOrders).where(eq(orgOrders.orgId, orgId)).orderBy(desc(orgOrders.createdAt)).limit(300),
    db.select().from(orgShipments).where(eq(orgShipments.orgId, orgId)).orderBy(desc(orgShipments.createdAt)).limit(200),
    db.select().from(orgReturns).where(eq(orgReturns.orgId, orgId)).orderBy(desc(orgReturns.createdAt)).limit(150),
    db.select().from(orgExpenses).where(eq(orgExpenses.orgId, orgId)).orderBy(desc(orgExpenses.expenseDate)).limit(300),
    db.select().from(orgSuppliers).where(eq(orgSuppliers.orgId, orgId)).orderBy(desc(orgSuppliers.createdAt)).limit(100),
    db.select().from(orgPurchaseOrders).where(eq(orgPurchaseOrders.orgId, orgId)).orderBy(desc(orgPurchaseOrders.createdAt)).limit(150),
    db.select().from(orgEmployees).where(eq(orgEmployees.orgId, orgId)).orderBy(desc(orgEmployees.createdAt)).limit(150),
    db.select().from(orgTasks).where(eq(orgTasks.orgId, orgId)).orderBy(desc(orgTasks.updatedAt)).limit(300),
    db.select().from(orgProjects).where(eq(orgProjects.orgId, orgId)).orderBy(desc(orgProjects.updatedAt)).limit(150),
    db.select().from(orgWarehouses).where(eq(orgWarehouses.orgId, orgId)).orderBy(desc(orgWarehouses.createdAt)).limit(100),
    db.select().from(orgDepartments).where(eq(orgDepartments.orgId, orgId)).orderBy(desc(orgDepartments.createdAt)).limit(100),
    db.select().from(orgNotifications).where(eq(orgNotifications.orgId, orgId)).orderBy(desc(orgNotifications.createdAt)).limit(100),
    db.select().from(orgInvitations).where(eq(orgInvitations.orgId, orgId)).orderBy(desc(orgInvitations.createdAt)).limit(50),
    db.select({
      id: orgBackups.id,
      clientKey: orgBackups.clientKey,
      createdByEmail: orgBackups.createdByEmail,
      backupType: orgBackups.backupType,
      keyVersion: orgBackups.keyVersion,
      sha256Hash: orgBackups.sha256Hash,
      sizeBytes: orgBackups.sizeBytes,
      retentionDays: orgBackups.retentionDays,
      verifiedAt: orgBackups.verifiedAt,
      createdAt: orgBackups.createdAt,
    }).from(orgBackups).where(eq(orgBackups.orgId, orgId)).orderBy(desc(orgBackups.createdAt)).limit(50),
    db.select().from(orgDataImports).where(eq(orgDataImports.orgId, orgId)).orderBy(desc(orgDataImports.createdAt)).limit(100),
    db.select().from(orgKnowledgeDocs).where(eq(orgKnowledgeDocs.orgId, orgId)).orderBy(desc(orgKnowledgeDocs.updatedAt)).limit(150),
    db.select().from(companyIntegrations).where(eq(companyIntegrations.orgId, orgId)).orderBy(companyIntegrations.displayName),
    db.select().from(orgAutomationRules).where(eq(orgAutomationRules.orgId, orgId)).orderBy(desc(orgAutomationRules.updatedAt)),
    db.select().from(orgAutomationExecutions).where(eq(orgAutomationExecutions.orgId, orgId)).orderBy(desc(orgAutomationExecutions.createdAt)).limit(150),
    db.select().from(organizationAuditLogs).where(eq(organizationAuditLogs.orgId, orgId)).orderBy(desc(organizationAuditLogs.createdAt)).limit(150),
    db.select().from(orgAiJobs).where(eq(orgAiJobs.orgId, orgId)).orderBy(desc(orgAiJobs.createdAt)).limit(40),
  ]);

  const safeJson = <T,>(raw: string | null | undefined, fallback: T): T => {
    try {
      return JSON.parse(raw || '') as T;
    } catch {
      return fallback;
    }
  };

  return {
    customers: customers.map((c) => ({
      id: c.clientKey,
      name: c.name,
      email: c.email,
      phone: c.phone,
      company: c.company,
      segment: c.segment,
      preferences: c.preferences,
      feedback: c.feedback,
      notes: c.notes,
      isSample: c.isSample,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    })),
    products: products.map((p) => ({
      id: p.clientKey,
      sku: p.sku,
      name: p.name,
      category: p.category,
      variantLabel: p.variantLabel,
      warehouseName: p.warehouseName,
      priceCents: p.priceCents,
      costCents: p.costCents,
      stockQty: p.stockQty,
      reservedQty: p.reservedQty,
      damagedQty: p.damagedQty,
      incomingQty: p.incomingQty,
      lowStockThreshold: p.lowStockThreshold,
      reorderQty: p.reorderQty,
      isSample: p.isSample,
      updatedAt: p.updatedAt.toISOString(),
    })),
    inventoryMovements: movements.map((m) => ({
      id: m.clientKey,
      productId: m.productKey,
      productName: m.productName,
      movementType: m.movementType as EnterpriseWorkspaceData['inventoryMovements'][number]['movementType'],
      delta: m.delta,
      reason: m.reason,
      warehouseName: m.warehouseName,
      createdAt: m.createdAt.toISOString(),
    })),
    orders: orders.map((o) => ({
      id: o.clientKey,
      orderNumber: o.orderNumber,
      customerId: o.customerKey ?? undefined,
      customerName: o.customerName,
      source: o.source,
      items: safeJson(o.itemsJson, []),
      subtotalCents: o.subtotalCents,
      taxCents: o.taxCents,
      refundCents: o.refundCents,
      totalCents: o.totalCents,
      paymentStatus: o.paymentStatus as EnterpriseWorkspaceData['orders'][number]['paymentStatus'],
      fulfilmentStatus: o.fulfilmentStatus as EnterpriseWorkspaceData['orders'][number]['fulfilmentStatus'],
      status: o.status as EnterpriseWorkspaceData['orders'][number]['status'],
      currencyCode: o.currencyCode ?? null,
      fxRateUsed: o.fxRateText ?? null,
      convertedReportingMinor: o.convertedReportingMinor ?? null,
      originalAmountMinor: o.totalCents,
      fulfilledAt: o.fulfilledAt?.toISOString() ?? null,
      isSample: o.isSample,
      createdAt: o.createdAt.toISOString(),
      updatedAt: o.updatedAt.toISOString(),
    })),
    shipments: shipments.map((s) => ({
      id: s.clientKey,
      orderId: s.orderKey,
      orderNumber: s.orderNumber,
      carrier: s.carrier,
      trackingRef: s.trackingRef,
      dispatchDate: s.dispatchDate,
      expectedDelivery: s.expectedDelivery,
      actualDelivery: s.actualDelivery,
      status: s.status as EnterpriseWorkspaceData['shipments'][number]['status'],
      failedAttempts: s.failedAttempts,
      notes: s.notes,
      createdAt: s.createdAt.toISOString(),
    })),
    returns: returns.map((r) => ({
      id: r.clientKey,
      orderId: r.orderKey,
      orderNumber: r.orderNumber,
      productName: r.productName,
      qty: r.qty,
      refundCents: r.refundCents,
      reason: r.reason,
      status: r.status as EnterpriseWorkspaceData['returns'][number]['status'],
      createdAt: r.createdAt.toISOString(),
    })),
    expenses: expenses.map((e) => ({
      id: e.clientKey,
      title: e.title,
      category: e.category,
      amountCents: e.amountCents,
      taxCents: e.taxCents,
      expenseDate: e.expenseDate,
      notes: e.notes,
      currencyCode: e.currencyCode ?? null,
      fxRateUsed: e.fxRateText ?? null,
      convertedReportingMinor: e.convertedReportingMinor ?? null,
      originalAmountMinor: e.amountCents,
      isSample: e.isSample,
      createdAt: e.createdAt.toISOString(),
    })),
    suppliers: suppliers.map((s) => ({
      id: s.clientKey,
      name: s.name,
      email: s.email,
      phone: s.phone,
      leadTimeDays: s.leadTimeDays,
      notes: s.notes,
      createdAt: s.createdAt.toISOString(),
    })),
    purchaseOrders: pos.map((po) => ({
      id: po.clientKey,
      poNumber: po.poNumber,
      supplierName: po.supplierName,
      productId: po.productKey,
      productName: po.productName,
      qty: po.qty,
      unitCostCents: po.unitCostCents,
      totalCents: po.totalCents,
      status: po.status as EnterpriseWorkspaceData['purchaseOrders'][number]['status'],
      createdByAgent: po.createdByAgent || undefined,
      createdAt: po.createdAt.toISOString(),
    })),
    employees: employees.map((e) => ({
      id: e.clientKey,
      name: e.name,
      role: e.role,
      email: e.email,
      department: e.department,
      responsibilities: e.responsibilities,
      status: e.status as EnterpriseWorkspaceData['employees'][number]['status'],
      isSample: e.isSample,
      createdAt: e.createdAt.toISOString(),
    })),
    tasks: tasks.map((t) => ({
      id: t.clientKey,
      title: t.title,
      assigneeName: t.assigneeName,
      department: t.department,
      priority: t.priority as EnterpriseWorkspaceData['tasks'][number]['priority'],
      status: t.status as EnterpriseWorkspaceData['tasks'][number]['status'],
      dueDate: t.dueDate,
      notes: t.notes,
      isSample: t.isSample,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    })),
    projects: projects.map((pr) => ({
      id: pr.clientKey,
      name: pr.name,
      ownerName: pr.ownerName,
      status: pr.status as NonNullable<EnterpriseWorkspaceData['projects']>[number]['status'],
      dueDate: pr.dueDate,
      budgetCents: pr.budgetCents,
      notes: pr.notes,
      createdAt: pr.createdAt.toISOString(),
      updatedAt: pr.updatedAt.toISOString(),
    })),
    warehouses:
      warehouses.length > 0
        ? warehouses.map((w) => ({
            id: w.clientKey,
            name: w.name,
            code: w.clientKey.replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase(),
            location: w.location,
            capacityUnits: products
              .filter((p) => (p.warehouseName || 'Main Warehouse').toLowerCase() === w.name.toLowerCase())
              .reduce((sum, p) => sum + Math.max(0, p.stockQty - p.damagedQty), 0),
            managerName: '',
            status: 'active' as const,
            createdAt: w.createdAt.toISOString(),
          }))
        : Array.from(
            products.reduce((map, p) => {
              const wName = p.warehouseName || 'Main Warehouse';
              const cur = map.get(wName) ?? 0;
              map.set(wName, cur + Math.max(0, p.stockQty - p.damagedQty));
              return map;
            }, new Map<string, number>()),
          ).map(([name, capacityUnits], idx) => ({
            id: `wh-${idx + 1}`,
            name,
            code: name.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase() || `WH${idx + 1}`,
            location: 'Derived from inventory records',
            capacityUnits,
            managerName: '',
            status: 'active' as const,
            createdAt: new Date().toISOString(),
          })),
    backups: backups.map((b) => ({
      id: b.id,
      clientKey: b.clientKey,
      createdByEmail: b.createdByEmail,
      backupType: b.backupType as NonNullable<EnterpriseWorkspaceData['backups']>[number]['backupType'],
      keyVersion: b.keyVersion,
      sha256Hash: b.sha256Hash,
      sizeBytes: b.sizeBytes,
      retentionDays: b.retentionDays,
      verifiedAt: b.verifiedAt ? b.verifiedAt.toISOString() : null,
      createdAt: b.createdAt.toISOString(),
      isEphemeralKey: b.keyVersion === 'ephemeral-dev' && !isMasterKeyConfigured(),
    })),
    departments: departments.map((d) => ({
      id: d.clientKey,
      name: d.name,
      leadName: d.headName,
      headcount: employees.filter(
        (e) => e.department.toLowerCase() === d.name.toLowerCase() && e.status === 'active',
      ).length,
      budgetCents: 0,
      notes: d.description,
      createdAt: d.createdAt.toISOString(),
    })),
    notifications: notifications.map((n) => ({
      id: n.clientKey,
      category: n.category as NonNullable<EnterpriseWorkspaceData['notifications']>[number]['category'],
      severity: 'info' as const,
      title: n.title,
      body: n.body,
      read: n.isRead,
      createdAt: n.createdAt.toISOString(),
    })),
    invitations: invitations.map((inv) => ({
      id: String(inv.id),
      email: inv.email,
      roleKey: inv.roleKey as OrgRoleKey,
      status: inv.status as NonNullable<EnterpriseWorkspaceData['invitations']>[number]['status'],
      expiresAt: inv.expiresAt.toISOString(),
      createdByEmail: inv.invitedByEmail,
      createdAt: inv.createdAt.toISOString(),
    })),
    imports: imports.map((imp) => ({
      id: imp.clientKey,
      sourceName: imp.sourceName,
      sourceType: imp.sourceType as EnterpriseWorkspaceData['imports'][number]['sourceType'],
      targetEntity: imp.targetEntity,
      rowCount: imp.rowCount,
      importedCount: imp.importedCount,
      duplicateCount: imp.duplicateCount,
      errorCount: imp.errorCount,
      errorsSample: safeJson(imp.errorsSampleJson, []),
      status: imp.status as EnterpriseWorkspaceData['imports'][number]['status'],
      createdAt: imp.createdAt.toISOString(),
    })),
    knowledgeDocs: docs.map((d) => ({
      id: d.clientKey,
      title: d.title,
      category: d.category as EnterpriseWorkspaceData['knowledgeDocs'][number]['category'],
      content: d.content,
      sourceRef: d.sourceRef,
      updatedBy: d.updatedBy,
      updatedAt: d.updatedAt.toISOString(),
    })),
    integrations: integrations.map((i) => ({
      id: i.clientKey,
      providerKey: i.providerKey,
      category: i.category as EnterpriseWorkspaceData['integrations'][number]['category'],
      displayName: i.displayName,
      status: i.status as EnterpriseWorkspaceData['integrations'][number]['status'],
      lastSyncAt: i.lastSyncAt?.toISOString() ?? null,
      note: i.note,
    })),
    automationRules: rules.map((r) => ({
      id: r.clientKey,
      templateKey: r.templateKey as EnterpriseWorkspaceData['automationRules'][number]['templateKey'],
      name: r.name,
      description: r.description,
      triggerType: r.triggerType,
      conditionSummary: r.conditionSummary,
      proposedActionType: r.proposedActionType as EnterpriseWorkspaceData['automationRules'][number]['proposedActionType'],
      enabled: r.enabled,
      requireApproval: r.requireApproval,
      maxRetries: r.maxRetries,
      lastRunAt: r.lastRunAt?.toISOString() ?? null,
      updatedAt: r.updatedAt.toISOString(),
    })),
    automationExecutions: executions.map((ex) => ({
      id: ex.clientKey,
      ruleId: ex.ruleKey,
      ruleName: ex.ruleName,
      status: ex.status as EnterpriseWorkspaceData['automationExecutions'][number]['status'],
      analysisSummary: ex.analysisSummary,
      proposedPayload: safeJson(ex.proposedPayloadJson, {}),
      errorText: ex.errorText,
      retryCount: ex.retryCount,
      createdAt: ex.createdAt.toISOString(),
      resolvedAt: ex.resolvedAt?.toISOString() ?? null,
    })),
    auditLogs: audits.map((a) => ({
      id: a.id,
      actorEmail: a.actorEmail,
      action: a.action,
      entityType: a.entityType,
      entityId: a.entityId,
      summary: a.summary,
      createdAt: a.createdAt.toISOString(),
    })),
    aiJobs: aiJobs.map((j) => ({
      id: j.clientKey,
      goal: j.goal,
      status: j.status as OrchestrationJob['status'],
      agentsUsed: safeJson(j.agentsUsedJson, []),
      consolidatedReport: j.consolidatedReport,
      verificationChecks: safeJson(j.verificationJson, []),
      limitations: safeJson(j.limitationsJson, []),
      createdAt: j.createdAt.toISOString(),
    })),
  };
}

/**
 * Atomic transactional inventory adjustment — never updates stock quantities without writing an auditable movement record!
 */
export async function adjustOrgProductStockTx(params: {
  orgId: number;
  productKey: string;
  delta: number;
  movementType: 'in' | 'out' | 'damaged' | 'reserved' | 'adjustment';
  reason: string;
}) {
  return await db.transaction(async (tx) => {
    const [prod] = await tx
      .select()
      .from(orgProducts)
      .where(and(eq(orgProducts.orgId, params.orgId), eq(orgProducts.clientKey, params.productKey)))
      .limit(1);
    if (!prod) {
      throw new Error('Product not found in this organization.');
    }

    let nextStock = prod.stockQty;
    let nextDamaged = prod.damagedQty;
    let nextReserved = prod.reservedQty;
    let nextIncoming = prod.incomingQty;

    if (params.movementType === 'damaged') {
      nextDamaged = Math.max(0, prod.damagedQty + Math.abs(params.delta));
    } else if (params.movementType === 'reserved') {
      nextReserved = Math.max(0, prod.reservedQty + params.delta);
    } else if (params.movementType === 'in') {
      nextStock = Math.max(0, prod.stockQty + Math.abs(params.delta));
      nextIncoming = Math.max(0, prod.incomingQty - Math.abs(params.delta));
    } else {
      nextStock = Math.max(0, prod.stockQty + params.delta);
    }

    await tx
      .update(orgProducts)
      .set({
        stockQty: nextStock,
        damagedQty: nextDamaged,
        reservedQty: nextReserved,
        incomingQty: nextIncoming,
        updatedAt: new Date(),
      })
      .where(and(eq(orgProducts.orgId, params.orgId), eq(orgProducts.clientKey, params.productKey)));

    await tx.insert(orgInventoryMovements).values({
      orgId: params.orgId,
      clientKey: `mov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      productKey: params.productKey,
      productName: prod.name,
      movementType: params.movementType,
      delta: params.delta,
      reason: params.reason,
      warehouseName: prod.warehouseName,
    });

    return { stockQty: nextStock, damagedQty: nextDamaged, reservedQty: nextReserved };
  });
}

export async function listOrgMembers(orgId: number) {
  const rows = await db
    .select({
      id: organizationMembers.id,
      userId: organizationMembers.userId,
      email: users.email,
      displayName: users.displayName,
      roleKey: organizationMembers.roleKey,
      status: organizationMembers.status,
      createdAt: organizationMembers.createdAt,
    })
    .from(organizationMembers)
    .innerJoin(users, eq(organizationMembers.userId, users.id))
    .where(eq(organizationMembers.orgId, orgId));

  return rows.map((r) => ({
    id: r.id,
    userId: r.userId,
    email: r.email,
    displayName: r.displayName || r.email,
    roleKey: r.roleKey as OrgRoleKey,
    status: r.status as 'active' | 'invited' | 'disabled',
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function saveAiJob(orgId: number, job: OrchestrationJob) {
  await db.insert(orgAiJobs).values({
    orgId,
    clientKey: job.id,
    goal: job.goal,
    status: job.status,
    agentsUsedJson: JSON.stringify(job.agentsUsed),
    consolidatedReport: job.consolidatedReport,
    verificationJson: JSON.stringify(job.verificationChecks),
    limitationsJson: JSON.stringify(job.limitations),
  });
}

/**
 * Safely deletes ONLY rows explicitly flagged isSample=true within the target org.
 * Real customer, product, order, expense, employee, and task records are never touched.
 */
export async function removeSampleDataForOrg(orgId: number) {
  return db.transaction(async (tx) => {
    const cust = await tx.delete(orgCustomers).where(and(eq(orgCustomers.orgId, orgId), eq(orgCustomers.isSample, true))).returning({ id: orgCustomers.id });
    const prod = await tx.delete(orgProducts).where(and(eq(orgProducts.orgId, orgId), eq(orgProducts.isSample, true))).returning({ id: orgProducts.id });
    const ord = await tx.delete(orgOrders).where(and(eq(orgOrders.orgId, orgId), eq(orgOrders.isSample, true))).returning({ id: orgOrders.id });
    const exp = await tx.delete(orgExpenses).where(and(eq(orgExpenses.orgId, orgId), eq(orgExpenses.isSample, true))).returning({ id: orgExpenses.id });
    const emp = await tx.delete(orgEmployees).where(and(eq(orgEmployees.orgId, orgId), eq(orgEmployees.isSample, true))).returning({ id: orgEmployees.id });
    const tsk = await tx.delete(orgTasks).where(and(eq(orgTasks.orgId, orgId), eq(orgTasks.isSample, true))).returning({ id: orgTasks.id });
    return {
      customers: cust.length,
      products: prod.length,
      orders: ord.length,
      expenses: exp.length,
      employees: emp.length,
      tasks: tsk.length,
      total: cust.length + prod.length + ord.length + exp.length + emp.length + tsk.length,
    };
  });
}

/**
 * Restores company records from a verified backup payload inside a single transaction.
 * Uses upserts keyed by (orgId, clientKey) so other organizations are strictly untouched.
 */
export async function restoreOrgRecordsTx(orgId: number, payload: Record<string, unknown>) {
  const arr = <T,>(k: string): T[] => (Array.isArray(payload[k]) ? (payload[k] as T[]) : []);
  return db.transaction(async (tx) => {
    let restored = 0;

    for (const c of arr<Record<string, unknown>>('customers')) {
      const id = String(c['id'] ?? '').slice(0, 120);
      if (!id) continue;
      await tx.insert(orgCustomers).values({
        orgId,
        clientKey: id,
        name: String(c['name'] ?? '').slice(0, 160),
        email: String(c['email'] ?? '').slice(0, 180),
        phone: String(c['phone'] ?? '').slice(0, 60),
        company: String(c['company'] ?? '').slice(0, 160),
        segment: String(c['segment'] ?? 'Standard').slice(0, 60),
        preferences: String(c['preferences'] ?? '').slice(0, 500),
        feedback: String(c['feedback'] ?? '').slice(0, 2000),
        notes: String(c['notes'] ?? '').slice(0, 2000),
        isSample: Boolean(c['isSample']),
      }).onConflictDoUpdate({
        target: [orgCustomers.orgId, orgCustomers.clientKey],
        set: {
          name: String(c['name'] ?? '').slice(0, 160),
          email: String(c['email'] ?? '').slice(0, 180),
          phone: String(c['phone'] ?? '').slice(0, 60),
          company: String(c['company'] ?? '').slice(0, 160),
          updatedAt: new Date(),
        },
      });
      restored += 1;
    }

    for (const p of arr<Record<string, unknown>>('products')) {
      const id = String(p['id'] ?? '').slice(0, 120);
      if (!id) continue;
      await tx.insert(orgProducts).values({
        orgId,
        clientKey: id,
        sku: String(p['sku'] ?? '').slice(0, 80),
        name: String(p['name'] ?? '').slice(0, 160),
        category: String(p['category'] ?? 'General').slice(0, 80),
        variantLabel: String(p['variantLabel'] ?? 'Default').slice(0, 80),
        warehouseName: String(p['warehouseName'] ?? 'Main Warehouse').slice(0, 120),
        priceCents: safeInt(p['priceCents'], 0),
        costCents: safeInt(p['costCents'], 0),
        stockQty: safeInt(p['stockQty'], 0),
        lowStockThreshold: safeInt(p['lowStockThreshold'], 0, 1_000_000, 5),
        isSample: Boolean(p['isSample']),
      }).onConflictDoUpdate({
        target: [orgProducts.orgId, orgProducts.clientKey],
        set: {
          name: String(p['name'] ?? '').slice(0, 160),
          priceCents: safeInt(p['priceCents'], 0),
          stockQty: safeInt(p['stockQty'], 0),
          updatedAt: new Date(),
        },
      });
      restored += 1;
    }

    const profileObj =
      payload['profile'] && typeof payload['profile'] === 'object'
        ? (payload['profile'] as Record<string, unknown>)
        : null;
    const backupDefaultCurrency =
      profileObj && typeof profileObj['currency'] === 'string' && isValidCurrencyCode(profileObj['currency'])
        ? profileObj['currency'].toUpperCase()
        : 'USD';

    for (const o of arr<Record<string, unknown>>('orders')) {
      const id = String(o['id'] ?? '').slice(0, 120);
      if (!id) continue;
      const rawCurr = typeof o['currencyCode'] === 'string' ? o['currencyCode'].toUpperCase() : '';
      const currencyCode = isValidCurrencyCode(rawCurr) ? rawCurr : backupDefaultCurrency;
      await tx.insert(orgOrders).values({
        orgId,
        clientKey: id,
        orderNumber: String(o['orderNumber'] ?? id).slice(0, 60),
        customerKey: o['customerId'] ? String(o['customerId']).slice(0, 120) : null,
        customerName: String(o['customerName'] ?? 'Customer').slice(0, 160),
        source: String(o['source'] ?? 'Direct').slice(0, 60),
        itemsJson: JSON.stringify(Array.isArray(o['items']) ? o['items'] : []),
        subtotalCents: safeInt(o['subtotalCents'], 0),
        taxCents: safeInt(o['taxCents'], 0),
        refundCents: safeInt(o['refundCents'], 0),
        totalCents: safeInt(o['totalCents'], 0),
        paymentStatus: String(o['paymentStatus'] ?? 'unpaid').slice(0, 30),
        fulfilmentStatus: String(o['fulfilmentStatus'] ?? 'pending').slice(0, 30),
        status: String(o['status'] ?? 'pending').slice(0, 30),
        currencyCode,
        fxRateText: o['fxRateUsed'] ? String(o['fxRateUsed']).slice(0, 40) : null,
        convertedReportingMinor:
          o['convertedReportingMinor'] !== undefined && o['convertedReportingMinor'] !== null
            ? safeInt(o['convertedReportingMinor'], 0)
            : null,
        isSample: Boolean(o['isSample']),
      }).onConflictDoNothing();
      restored += 1;
    }

    for (const e of arr<Record<string, unknown>>('expenses')) {
      const id = String(e['id'] ?? '').slice(0, 120);
      if (!id) continue;
      const rawCurr = typeof e['currencyCode'] === 'string' ? e['currencyCode'].toUpperCase() : '';
      const currencyCode = isValidCurrencyCode(rawCurr) ? rawCurr : backupDefaultCurrency;
      await tx.insert(orgExpenses).values({
        orgId,
        clientKey: id,
        title: String(e['title'] ?? '').slice(0, 160),
        category: String(e['category'] ?? 'Operations').slice(0, 80),
        amountCents: safeInt(e['amountCents'], 0),
        taxCents: safeInt(e['taxCents'], 0),
        expenseDate: String(e['expenseDate'] ?? new Date().toISOString().slice(0, 10)).slice(0, 32),
        notes: String(e['notes'] ?? '').slice(0, 1500),
        currencyCode,
        fxRateText: e['fxRateUsed'] ? String(e['fxRateUsed']).slice(0, 40) : null,
        convertedReportingMinor:
          e['convertedReportingMinor'] !== undefined && e['convertedReportingMinor'] !== null
            ? safeInt(e['convertedReportingMinor'], 0)
            : null,
        isSample: Boolean(e['isSample']),
      }).onConflictDoNothing();
      restored += 1;
    }

    for (const emp of arr<Record<string, unknown>>('employees')) {
      const id = String(emp['id'] ?? '').slice(0, 120);
      if (!id) continue;
      await tx.insert(orgEmployees).values({
        orgId,
        clientKey: id,
        name: String(emp['name'] ?? '').slice(0, 160),
        role: String(emp['role'] ?? '').slice(0, 120),
        email: String(emp['email'] ?? '').slice(0, 180),
        department: String(emp['department'] ?? 'General').slice(0, 80),
        responsibilities: String(emp['responsibilities'] ?? '').slice(0, 1000),
        status: String(emp['status'] ?? 'active').slice(0, 30),
        isSample: Boolean(emp['isSample']),
      }).onConflictDoNothing();
      restored += 1;
    }

    for (const sup of arr<Record<string, unknown>>('suppliers')) {
      const id = String(sup['id'] ?? '').slice(0, 120);
      if (!id) continue;
      await tx.insert(orgSuppliers).values({
        orgId,
        clientKey: id,
        name: String(sup['name'] ?? '').slice(0, 160),
        email: String(sup['email'] ?? '').slice(0, 180),
        phone: String(sup['phone'] ?? '').slice(0, 60),
        leadTimeDays: safeInt(sup['leadTimeDays'], 1, 3650, 7),
        notes: String(sup['notes'] ?? '').slice(0, 1000),
      }).onConflictDoNothing();
      restored += 1;
    }

    for (const doc of arr<Record<string, unknown>>('knowledgeDocs')) {
      const id = String(doc['id'] ?? '').slice(0, 120);
      if (!id) continue;
      await tx.insert(orgKnowledgeDocs).values({
        orgId,
        clientKey: id,
        title: String(doc['title'] ?? '').slice(0, 200),
        category: String(doc['category'] ?? 'sop').slice(0, 40),
        content: String(doc['content'] ?? '').slice(0, 25000),
        sourceRef: String(doc['sourceRef'] ?? 'Backup restore').slice(0, 200),
        updatedBy: String(doc['updatedBy'] ?? 'restore').slice(0, 180),
      }).onConflictDoNothing();
      restored += 1;
    }

    for (const t of arr<Record<string, unknown>>('tasks')) {
      const id = String(t['id'] ?? '').slice(0, 120);
      if (!id) continue;
      await tx.insert(orgTasks).values({
        orgId,
        clientKey: id,
        title: String(t['title'] ?? '').slice(0, 200),
        assigneeName: String(t['assigneeName'] ?? '').slice(0, 160),
        department: String(t['department'] ?? 'General').slice(0, 80),
        priority: String(t['priority'] ?? 'medium').slice(0, 20),
        status: String(t['status'] ?? 'todo').slice(0, 30),
        dueDate: String(t['dueDate'] ?? '').slice(0, 32),
        notes: String(t['notes'] ?? '').slice(0, 1500),
        isSample: Boolean(t['isSample']),
      }).onConflictDoNothing();
      restored += 1;
    }

    for (const pr of arr<Record<string, unknown>>('projects')) {
      const id = String(pr['id'] ?? '').slice(0, 120);
      if (!id) continue;
      await tx.insert(orgProjects).values({
        orgId,
        clientKey: id,
        name: String(pr['name'] ?? '').slice(0, 180),
        ownerName: String(pr['ownerName'] ?? '').slice(0, 140),
        status: String(pr['status'] ?? 'active').slice(0, 30),
        dueDate: String(pr['dueDate'] ?? '').slice(0, 32),
        budgetCents: safeInt(pr['budgetCents'], 0),
        notes: String(pr['notes'] ?? '').slice(0, 1500),
      }).onConflictDoNothing();
      restored += 1;
    }

    for (const w of arr<Record<string, unknown>>('warehouses')) {
      const id = String(w['id'] ?? '').slice(0, 120);
      if (!id || id.startsWith('wh-')) continue;
      await tx.insert(orgWarehouses).values({
        orgId,
        clientKey: id,
        name: String(w['name'] ?? '').slice(0, 120),
        location: String(w['location'] ?? '').slice(0, 180),
        isDefault: Boolean(w['isDefault']),
      }).onConflictDoNothing();
      restored += 1;
    }

    return { restored };
  });
}

