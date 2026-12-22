import { createHash, randomBytes } from 'node:crypto';
import { Router, type Response } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  companyIntegrations,
  orgAutomationExecutions,
  orgAutomationRules,
  orgBackups,
  orgCustomers,
  orgDataImports,
  orgDeletionRequests,
  orgDepartments,
  orgEmployees,
  orgExpenses,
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
  organizationMembers,
  organizations,
  storedFiles,
  users,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/repository.ts';
import {
  addOrgFxRate,
  adjustOrgProductStockTx,
  claimPendingInvitationsForEmail,
  countOrgFinancialTransactions,
  createOrganizationWithDefaults,
  ensureUserDefaultOrgAndMigrate,
  getOrgDeletionPreview,
  getOrgProfile,
  getOrgWorkspaceData,
  listOrgFxRates,
  listOrgMembers,
  listUserOrganizations,
  removeSampleDataForOrg,
  restoreOrgRecordsTx,
  saveAiJob,
  updateOrgProfileWithDiff,
  verifyOrgMembership,
  writeAuditLog,
} from '../db/enterpriseRepo.ts';
import {
  decryptEnvelope,
  encryptEnvelope,
  isEncryptionKeyError,
  isMasterKeyConfigured,
  isProductionEnv,
  validateMasterKeyConfig,
  type EnvelopePayload,
} from '../lib/encryption.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  consumeAiQuota,
  createRateLimiter,
  getAiQuotaStatus,
  safeErrorResponse,
} from '../middleware/security.ts';
import type { OrgPermission } from '../lib/rbac.ts';
import { evaluateAutomationRule } from '../lib/automationEngine.ts';
import {
  computeApprovalPayloadHash,
  isApprovalExpired,
  verifyApprovalPayloadBinding,
} from '../lib/approvalSecurity.ts';
import { isValidCurrencyCode } from '../lib/internationalCurrency.ts';
import {
  computeScheduledPurgeDate,
  evaluateDeleteGuard,
  isCurrencyChangeConfirmationRequired,
  SOFT_DELETE_RETENTION_DAYS,
  validateLogoUrl,
} from '../lib/startupLifecycle.ts';
import { INDUSTRY_TEMPLATES } from '../lib/rbac.ts';
import { runMultiAgentOrchestration } from '../lib/aiOrchestrator.ts';
import { formatGeminiError, hasGeminiApiKey } from '../lib/gemini.ts';
import { canChangeOrgMemberRole, safeDate, safeInt } from '../lib/validation.ts';
import type {
  BizModuleId,
  BusinessType,
  OrgRoleKey,
  SpecialistAgentId,
} from '../types/enterprise.ts';

export const enterpriseRouter = Router();

const aiRateLimit = createRateLimiter({
  name: 'multi-agent-ai',
  windowMs: 60_000,
  maxRequests: 10,
  keyFn: (req) => (req as AuthRequest).user?.uid || req.ip || 'anon',
});

const mutationRateLimit = createRateLimiter({
  name: 'org-mutations',
  windowMs: 60_000,
  maxRequests: 120,
  keyFn: (req) => (req as AuthRequest).user?.uid || req.ip || 'anon',
});

enterpriseRouter.use(requireAuth);

async function resolveAuthContext(
  req: AuthRequest,
  res: Response,
  requiredPermission?: OrgPermission,
) {
  const fbUser = req.user;
  if (!fbUser) {
    res.status(401).json({ error: 'Unauthorized' });
    return null;
  }
  const dbUser = await getOrCreateUser(
    fbUser.uid,
    fbUser.email ?? '',
    fbUser.name ?? null,
    fbUser.picture ?? null,
  );
  const rawOrgId = Number(req.params['orgId']);
  if (!Number.isInteger(rawOrgId) || rawOrgId <= 0) {
    res.status(400).json({ error: 'Invalid organization ID.' });
    return null;
  }
  const membership = await verifyOrgMembership(dbUser.id, rawOrgId, requiredPermission);
  if (!membership) {
    res.status(403).json({
      error: requiredPermission
        ? `Forbidden: insufficient permissions (${requiredPermission}).`
        : 'Forbidden: you do not belong to this organization.',
    });
    return null;
  }
  return { dbUser, orgId: membership.orgId, roleKey: membership.roleKey };
}

// Bootstrap all organizations for the signed-in user (auto-creates & safely migrates legacy data on first visit)
enterpriseRouter.get('/bootstrap', async (req: AuthRequest, res) => {
  try {
    const fbUser = req.user!;
    const dbUser = await getOrCreateUser(
      fbUser.uid,
      fbUser.email ?? '',
      fbUser.name ?? null,
      fbUser.picture ?? null,
    );
    if (dbUser.email) {
      await claimPendingInvitationsForEmail(dbUser.id, dbUser.email);
    }
    const orgs = await ensureUserDefaultOrgAndMigrate(dbUser.id, dbUser.email);
    const activeOrgId = orgs[0]?.id;
    const [profile, workspace, members, quota] = activeOrgId
      ? await Promise.all([
          getOrgProfile(activeOrgId),
          getOrgWorkspaceData(activeOrgId),
          listOrgMembers(activeOrgId),
          getAiQuotaStatus(dbUser.id, activeOrgId),
        ])
      : [null, null, [], null];
    res.json({ organizations: orgs, activeOrgId, profile, workspace, members, quota });
  } catch (err) {
    safeErrorResponse(res, 500, 'Unable to load organizations.', 'org_bootstrap_error', err);
  }
});

// Public read-only catalog of Universal Business OS industry templates (no user data)
enterpriseRouter.get('/templates', (_req, res) => {
  res.json({
    templates: INDUSTRY_TEMPLATES,
    count: INDUSTRY_TEMPLATES.length,
  });
});

// Create a brand new isolated company organization
enterpriseRouter.post('/', mutationRateLimit, async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      name: z.string().min(2).max(160),
      brandName: z.string().max(160).optional(),
      description: z.string().max(2000).optional(),
      industry: z.string().max(120).optional(),
      businessModel: z.string().max(160).optional(),
      productsServices: z.string().max(2000).optional(),
      country: z.string().max(80).optional(),
      countryCode: z.string().max(8).optional(),
      locale: z.string().max(24).optional(),
      timeZone: z.string().max(80).optional(),
      taxName: z.string().max(40).optional(),
      taxRatePercent: z.number().min(0).max(50).optional(),
      taxRegime: z.string().max(40).optional(),
      gstNumber: z.string().max(64).optional(),
      financialYearStart: z.string().regex(/^\d{2}-\d{2}$/).optional(),
      enabledModules: z.array(z.string().max(40)).max(24).optional(),
      onboardingCompleted: z.boolean().optional(),
      logoUrl: z.string().max(360_000).optional(),
      businessType: z
        .enum([
          'retail',
          'ecommerce',
          'wholesale',
          'manufacturing',
          'distribution',
          'restaurant',
          'clothing_footwear',
          'electronics',
          'digital_agency',
          'services',
          'logistics',
          'education',
          'real_estate',
          'healthcare',
          'small_business',
          'custom',
        ])
        .optional(),
      currency: z.string().min(3).max(8).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid organization details.' });
    return;
  }
  const currency = (parsed.data.currency || 'USD').toUpperCase();
  if (!isValidCurrencyCode(currency)) {
    res.status(400).json({ error: `Unsupported ISO 4217 currency code: ${currency}.` });
    return;
  }
  const logoCheck = validateLogoUrl(parsed.data.logoUrl);
  if (!logoCheck.valid) {
    res.status(400).json({ error: logoCheck.error });
    return;
  }
  try {
    const fbUser = req.user!;
    const dbUser = await getOrCreateUser(
      fbUser.uid,
      fbUser.email ?? '',
      fbUser.name ?? null,
      fbUser.picture ?? null,
    );
    const created = await createOrganizationWithDefaults({
      ownerUserId: dbUser.id,
      ownerEmail: dbUser.email,
      name: parsed.data.name,
      brandName: parsed.data.brandName,
      description: parsed.data.description,
      industry: parsed.data.industry,
      businessModel: parsed.data.businessModel,
      productsServices: parsed.data.productsServices,
      country: parsed.data.country,
      countryCode: parsed.data.countryCode,
      locale: parsed.data.locale,
      timeZone: parsed.data.timeZone,
      taxName: parsed.data.taxName,
      taxRatePercent: parsed.data.taxRatePercent,
      taxRegime: parsed.data.taxRegime,
      gstNumber: parsed.data.gstNumber,
      financialYearStart: parsed.data.financialYearStart,
      enabledModules: parsed.data.enabledModules as BizModuleId[] | undefined,
      onboardingCompleted: parsed.data.onboardingCompleted,
      logoUrl: logoCheck.value,
      businessType: parsed.data.businessType as BusinessType | undefined,
      currency,
      migrateLegacyForUser: false,
    });
    const orgs = await listUserOrganizations(dbUser.id);
    const [profile, workspace, members] = await Promise.all([
      getOrgProfile(created.id),
      getOrgWorkspaceData(created.id),
      listOrgMembers(created.id),
    ]);
    res.status(201).json({
      createdOrgId: created.id,
      organizations: orgs,
      profile,
      workspace,
      members,
    });
  } catch (err) {
    safeErrorResponse(res, 500, 'Failed to create organization.', 'org_create_error', err);
  }
});

// Load a specific authorized organization workspace
enterpriseRouter.get('/:orgId/workspace', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveAuthContext(req, res, 'org:read');
    if (!ctx) return;
    const [profile, workspace, members] = await Promise.all([
      getOrgProfile(ctx.orgId),
      getOrgWorkspaceData(ctx.orgId),
      listOrgMembers(ctx.orgId),
    ]);
    res.json({ orgId: ctx.orgId, roleKey: ctx.roleKey, profile, workspace, members });
  } catch (err) {
    safeErrorResponse(res, 500, 'Unable to load workspace.', 'org_workspace_error', err);
  }
});

// Phase A Readiness Summary — verified live counts scoped to the active company
enterpriseRouter.get('/:orgId/readiness', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveAuthContext(req, res, 'org:read');
    if (!ctx) return;
    const workspace = await getOrgWorkspaceData(ctx.orgId);
    const pendingApprovals = workspace.automationExecutions.filter(
      (e) => e.status === 'awaiting_approval',
    ).length;
    res.json({
      orgId: ctx.orgId,
      roleKey: ctx.roleKey,
      counts: {
        products: workspace.products.length,
        warehouses: workspace.warehouses?.length ?? 0,
        inventoryMovements: workspace.inventoryMovements.length,
        orders: workspace.orders.length,
        customers: workspace.customers.length,
        suppliers: workspace.suppliers.length,
        purchaseOrders: workspace.purchaseOrders.length,
        expenses: workspace.expenses.length,
        employees: workspace.employees.length,
        departments: workspace.departments?.length ?? 0,
        tasks: workspace.tasks.length,
        projects: workspace.projects?.length ?? 0,
        knowledgeDocs: workspace.knowledgeDocs.length,
        automationRules: workspace.automationRules.length,
        pendingApprovals,
        auditLogs: workspace.auditLogs.length,
      },
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    safeErrorResponse(res, 500, 'Unable to compute workspace readiness.', 'org_readiness_error', err);
  }
});

// Update Company Profile / Onboarding Wizard
enterpriseRouter.put('/:orgId/profile', mutationRateLimit, async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      companyName: z.string().min(1).max(160).optional(),
      brandName: z.string().max(160).optional(),
      logoUrl: z.string().max(360_000).optional(),
      businessType: z.string().max(40).optional(),
      industry: z.string().max(120).optional(),
      description: z.string().max(2000).optional(),
      productsServices: z.string().max(2000).optional(),
      website: z.string().max(240).optional(),
      country: z.string().max(80).optional(),
      countryCode: z.string().max(8).optional(),
      location: z.string().max(160).optional(),
      currency: z.string().max(10).optional(),
      locale: z.string().max(24).optional(),
      timeZone: z.string().max(80).optional(),
      taxName: z.string().max(40).optional(),
      taxRatePercent: z.number().min(0).max(50).optional(),
      taxRegime: z.string().max(40).optional(),
      gstNumber: z.string().max(64).optional(),
      financialYearStart: z.string().regex(/^\d{2}-\d{2}$/).optional(),
      operatingHours: z.string().max(120).optional(),
      teamSize: z.string().max(40).optional(),
      salesChannels: z.array(z.string().max(80)).max(20).optional(),
      existingSystems: z.array(z.string().max(80)).max(20).optional(),
      enabledModules: z.array(z.string().max(40)).max(24).optional(),
      onboardingCompleted: z.boolean().optional(),
      onboardingStep: z.number().int().min(0).max(10).optional(),
      confirmCurrencyChange: z.boolean().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid company profile payload.' });
    return;
  }
  if (parsed.data.currency && !isValidCurrencyCode(parsed.data.currency)) {
    res.status(400).json({
      error: `Unsupported ISO 4217 currency code: ${parsed.data.currency}.`,
    });
    return;
  }
  const logoCheck =
    parsed.data.logoUrl !== undefined
      ? validateLogoUrl(parsed.data.logoUrl)
      : { valid: true, value: undefined as unknown as string };
  if (!logoCheck.valid) {
    res.status(400).json({ error: logoCheck.error });
    return;
  }
  try {
    const ctx = await resolveAuthContext(req, res, 'org:manage');
    if (!ctx) return;

    const currentProfile = await getOrgProfile(ctx.orgId);
    const nextCurrency = parsed.data.currency?.toUpperCase();
    if (nextCurrency && currentProfile) {
      const txCount = await countOrgFinancialTransactions(ctx.orgId);
      if (
        isCurrencyChangeConfirmationRequired({
          previousCurrency: currentProfile.currency,
          nextCurrency,
          transactionCount: txCount,
          confirmed: parsed.data.confirmCurrencyChange,
        })
      ) {
        res.status(409).json({
          code: 'CURRENCY_CHANGE_REQUIRES_CONFIRMATION',
          previousCurrency: currentProfile.currency,
          nextCurrency,
          transactionCount: txCount,
          message: `This startup already has ${txCount} historical transaction(s) recorded in ${currentProfile.currency}. Changing the base currency to ${nextCurrency} will preserve historical currency amounts and will NOT silently convert past records. Create a backup first and confirm to proceed.`,
        });
        return;
      }
    }

    const { confirmCurrencyChange: _ignored, logoUrl: _rawLogo, ...profilePatch } = parsed.data;
    const { profile: saved, diffs } = await updateOrgProfileWithDiff(ctx.orgId, {
      ...profilePatch,
      ...(nextCurrency ? { currency: nextCurrency } : {}),
      ...(parsed.data.logoUrl !== undefined ? { logoUrl: logoCheck.value } : {}),
      businessType: parsed.data.businessType as BusinessType | undefined,
      enabledModules: parsed.data.enabledModules as BizModuleId[] | undefined,
    });

    const changedFields = diffs.map((d) => d.field);
    await writeAuditLog({
      orgId: ctx.orgId,
      actorUserId: ctx.dbUser.id,
      actorEmail: ctx.dbUser.email,
      action: changedFields.includes('currency') ? 'profile.currency_changed' : 'profile.updated',
      entityType: 'company_profile',
      entityId: String(ctx.orgId),
      summary:
        changedFields.length > 0
          ? `Updated company profile (${changedFields.join(', ')})`
          : `Saved company profile for "${saved?.companyName ?? ''}"`,
      metadata: { diffs },
    });

    res.json({
      profile: saved,
      changedFields,
      organizations: await listUserOrganizations(ctx.dbUser.id),
    });
  } catch (err) {
    safeErrorResponse(res, 500, 'Failed to update company profile.', 'org_profile_update_error', err);
  }
});

// Add / update member role (strict RBAC: members:manage)
enterpriseRouter.post('/:orgId/members', mutationRateLimit, async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      email: z.string().email().max(180),
      roleKey: z.enum([
        'admin',
        'operations_manager',
        'finance_manager',
        'sales_manager',
        'inventory_manager',
        'marketing_manager',
        'analyst',
        'employee',
        'viewer',
      ]),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid email and role.' });
    return;
  }
  try {
    const ctx = await resolveAuthContext(req, res, 'members:manage');
    if (!ctx) return;
    const [targetUser] = await db
      .select()
      .from(users)
      .where(eq(users.email, parsed.data.email.toLowerCase().trim()))
      .limit(1);
    if (!targetUser) {
      res.status(404).json({
        error: 'That user must sign into SHADOW LEGION OS once before being added to an organization.',
      });
      return;
    }
    const [existingMember] = await db
      .select({ roleKey: organizationMembers.roleKey, status: organizationMembers.status })
      .from(organizationMembers)
      .where(and(eq(organizationMembers.orgId, ctx.orgId), eq(organizationMembers.userId, targetUser.id)))
      .limit(1);

    const activeOwners = await db
      .select({ id: organizationMembers.id })
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.orgId, ctx.orgId),
          eq(organizationMembers.roleKey, 'owner'),
          eq(organizationMembers.status, 'active'),
        ),
      );

    const roleCheck = canChangeOrgMemberRole({
      actorRole: ctx.roleKey,
      existingTargetRole: existingMember ? (existingMember.roleKey as OrgRoleKey) : null,
      nextRole: parsed.data.roleKey as OrgRoleKey,
      activeOwnerCount: activeOwners.length,
    });
    if (!roleCheck.allowed) {
      res.status(403).json({ error: roleCheck.reason || 'Forbidden: cannot modify this member role.' });
      return;
    }

    await db
      .insert(organizationMembers)
      .values({
        orgId: ctx.orgId,
        userId: targetUser.id,
        roleKey: parsed.data.roleKey as OrgRoleKey,
        status: 'active',
      })
      .onConflictDoUpdate({
        target: [organizationMembers.orgId, organizationMembers.userId],
        set: { roleKey: parsed.data.roleKey, status: 'active' },
      });
    await writeAuditLog({
      orgId: ctx.orgId,
      actorUserId: ctx.dbUser.id,
      actorEmail: ctx.dbUser.email,
      action: 'member.role_updated',
      entityType: 'member',
      entityId: String(targetUser.id),
      summary: `Assigned ${parsed.data.roleKey} role to ${targetUser.email}`,
    });
    res.json({ members: await listOrgMembers(ctx.orgId) });
  } catch (err) {
    safeErrorResponse(res, 500, 'Failed to update member.', 'org_member_error', err);
  }
});

// Live AI Quota Status for active organization
enterpriseRouter.get('/:orgId/quota', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveAuthContext(req, res, 'org:read');
    if (!ctx) return;
    const quota = await getAiQuotaStatus(ctx.dbUser.id, ctx.orgId);
    res.json({ quota });
  } catch (err) {
    safeErrorResponse(res, 500, 'Unable to load quota status.', 'org_quota_error', err);
  }
});

// Organization Invitations (hashed token stored, never raw token persisted)
enterpriseRouter.post('/:orgId/invitations', mutationRateLimit, async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      email: z.string().email().max(180),
      roleKey: z.enum([
        'admin',
        'operations_manager',
        'finance_manager',
        'sales_manager',
        'inventory_manager',
        'marketing_manager',
        'analyst',
        'employee',
        'viewer',
      ]),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid invite email and role.' });
    return;
  }
  try {
    const ctx = await resolveAuthContext(req, res, 'members:manage');
    if (!ctx) return;
    const rawToken = randomBytes(24).toString('hex');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 7 * 86_400_000);
    const inviteEmail = parsed.data.email.trim().toLowerCase();

    const [created] = await db
      .insert(orgInvitations)
      .values({
        orgId: ctx.orgId,
        email: inviteEmail,
        roleKey: parsed.data.roleKey,
        invitedByEmail: ctx.dbUser.email,
        tokenHash,
        status: 'pending',
        expiresAt,
      })
      .returning();

    await writeAuditLog({
      orgId: ctx.orgId,
      actorUserId: ctx.dbUser.id,
      actorEmail: ctx.dbUser.email,
      action: 'invitation.created',
      entityType: 'invitation',
      entityId: String(created.id),
      summary: `Invited ${inviteEmail} as ${parsed.data.roleKey}`,
    });

    res.status(201).json({
      invitation: {
        id: String(created.id),
        email: created.email,
        roleKey: created.roleKey,
        status: created.status,
        expiresAt: created.expiresAt.toISOString(),
        createdByEmail: created.invitedByEmail,
        createdAt: created.createdAt.toISOString(),
      },
      // Returned once so owner can share manually (raw token is never stored in DB or logged)
      inviteCode: rawToken,
    });
  } catch (err) {
    safeErrorResponse(res, 500, 'Failed to create invitation.', 'org_invite_create_error', err);
  }
});

enterpriseRouter.post('/invitations/accept', mutationRateLimit, async (req: AuthRequest, res) => {
  const parsed = z.object({ inviteCode: z.string().min(16).max(128) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid invitation code.' });
    return;
  }
  try {
    const fbUser = req.user!;
    const dbUser = await getOrCreateUser(
      fbUser.uid,
      fbUser.email ?? '',
      fbUser.name ?? null,
      fbUser.picture ?? null,
    );
    const tokenHash = createHash('sha256').update(parsed.data.inviteCode.trim()).digest('hex');
    const [inv] = await db
      .select()
      .from(orgInvitations)
      .where(and(eq(orgInvitations.tokenHash, tokenHash), eq(orgInvitations.status, 'pending')))
      .limit(1);
    if (!inv || inv.expiresAt <= new Date()) {
      res.status(404).json({ error: 'Invitation is invalid or expired.' });
      return;
    }
    if (inv.email.toLowerCase() !== (dbUser.email || '').toLowerCase()) {
      res.status(403).json({ error: 'This invitation was issued for a different email address.' });
      return;
    }
    await db
      .insert(organizationMembers)
      .values({ orgId: inv.orgId, userId: dbUser.id, roleKey: inv.roleKey, status: 'active' })
      .onConflictDoNothing();
    await db
      .update(orgInvitations)
      .set({ status: 'accepted' })
      .where(eq(orgInvitations.id, inv.id));
    await writeAuditLog({
      orgId: inv.orgId,
      actorUserId: dbUser.id,
      actorEmail: dbUser.email,
      action: 'invitation.accepted',
      entityType: 'invitation',
      entityId: String(inv.id),
      summary: `${dbUser.email} accepted invitation as ${inv.roleKey}`,
    });
    res.json({ ok: true, organizations: await listUserOrganizations(dbUser.id), joinedOrgId: inv.orgId });
  } catch (err) {
    safeErrorResponse(res, 500, 'Failed to accept invitation.', 'org_invite_accept_error', err);
  }
});

enterpriseRouter.delete('/:orgId/invitations/:inviteId', mutationRateLimit, async (req: AuthRequest, res) => {
  const inviteId = Number(req.params['inviteId']);
  if (!Number.isInteger(inviteId) || inviteId <= 0) {
    res.status(400).json({ error: 'Invalid invitation ID.' });
    return;
  }
  try {
    const ctx = await resolveAuthContext(req, res, 'members:manage');
    if (!ctx) return;
    await db
      .update(orgInvitations)
      .set({ status: 'revoked' })
      .where(and(eq(orgInvitations.orgId, ctx.orgId), eq(orgInvitations.id, inviteId)));
    res.json({ ok: true });
  } catch (err) {
    safeErrorResponse(res, 500, 'Failed to revoke invitation.', 'org_invite_revoke_error', err);
  }
});

enterpriseRouter.post('/:orgId/notifications/read-all', mutationRateLimit, async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveAuthContext(req, res, 'org:read');
    if (!ctx) return;
    await db
      .update(orgNotifications)
      .set({ isRead: true })
      .where(eq(orgNotifications.orgId, ctx.orgId));
    res.json({ ok: true });
  } catch (err) {
    safeErrorResponse(res, 500, 'Failed to mark notifications read.', 'org_notif_read_error', err);
  }
});

// Generic tenant-isolated record upsert with RBAC mapping
const COLLECTION_PERMS: Record<string, OrgPermission> = {
  customers: 'customers:write',
  products: 'products:write',
  orders: 'orders:write',
  shipments: 'logistics:write',
  returns: 'orders:write',
  expenses: 'finance:write',
  suppliers: 'inventory:write',
  purchaseOrders: 'inventory:write',
  employees: 'workforce:write',
  tasks: 'workforce:write',
  projects: 'workforce:write',
  warehouses: 'inventory:write',
  departments: 'workforce:write',
  notifications: 'org:read',
  knowledgeDocs: 'knowledge:write',
  integrations: 'integrations:manage',
  automationRules: 'automation:manage',
};

enterpriseRouter.put(
  '/:orgId/records/:collection',
  mutationRateLimit,
  async (req: AuthRequest, res) => {
    const collection = String(req.params['collection'] ?? '');
    const perm = COLLECTION_PERMS[collection];
    if (!perm) {
      res.status(400).json({ error: 'Unknown workspace collection.' });
      return;
    }
    const r = req.body as Record<string, unknown>;
    const id = String(r['id'] ?? '').slice(0, 120);
    if (!id) {
      res.status(400).json({ error: 'Record id is required.' });
      return;
    }

    try {
      const ctx = await resolveAuthContext(req, res, perm);
      if (!ctx) return;
      const orgId = ctx.orgId;

      switch (collection) {
        case 'customers':
          await db
            .insert(orgCustomers)
            .values({
              orgId,
              clientKey: id,
              name: String(r['name'] ?? '').slice(0, 160),
              email: String(r['email'] ?? '').slice(0, 180),
              phone: String(r['phone'] ?? '').slice(0, 60),
              company: String(r['company'] ?? '').slice(0, 160),
              segment: String(r['segment'] ?? 'Standard').slice(0, 60),
              preferences: String(r['preferences'] ?? '').slice(0, 500),
              feedback: String(r['feedback'] ?? '').slice(0, 2000),
              notes: String(r['notes'] ?? '').slice(0, 2000),
              isSample: Boolean(r['isSample']),
              updatedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: [orgCustomers.orgId, orgCustomers.clientKey],
              set: {
                name: String(r['name'] ?? '').slice(0, 160),
                email: String(r['email'] ?? '').slice(0, 180),
                phone: String(r['phone'] ?? '').slice(0, 60),
                company: String(r['company'] ?? '').slice(0, 160),
                segment: String(r['segment'] ?? 'Standard').slice(0, 60),
                preferences: String(r['preferences'] ?? '').slice(0, 500),
                feedback: String(r['feedback'] ?? '').slice(0, 2000),
                notes: String(r['notes'] ?? '').slice(0, 2000),
                isSample: Boolean(r['isSample']),
                updatedAt: new Date(),
              },
            });
          break;
        case 'products':
          await db
            .insert(orgProducts)
            .values({
              orgId,
              clientKey: id,
              sku: String(r['sku'] ?? '').slice(0, 80),
              name: String(r['name'] ?? '').slice(0, 160),
              category: String(r['category'] ?? 'General').slice(0, 80),
              variantLabel: String(r['variantLabel'] ?? 'Default').slice(0, 80),
              warehouseName: String(r['warehouseName'] ?? 'Main Warehouse').slice(0, 120),
              priceCents: safeInt(r['priceCents'], 0),
              costCents: safeInt(r['costCents'], 0),
              stockQty: safeInt(r['stockQty'], 0),
              reservedQty: safeInt(r['reservedQty'], 0),
              damagedQty: safeInt(r['damagedQty'], 0),
              incomingQty: safeInt(r['incomingQty'], 0),
              lowStockThreshold: safeInt(r['lowStockThreshold'], 0, 1_000_000, 5),
              reorderQty: safeInt(r['reorderQty'], 1, 1_000_000, 20),
              isSample: Boolean(r['isSample']),
              updatedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: [orgProducts.orgId, orgProducts.clientKey],
              set: {
                sku: String(r['sku'] ?? '').slice(0, 80),
                name: String(r['name'] ?? '').slice(0, 160),
                category: String(r['category'] ?? 'General').slice(0, 80),
                variantLabel: String(r['variantLabel'] ?? 'Default').slice(0, 80),
                warehouseName: String(r['warehouseName'] ?? 'Main Warehouse').slice(0, 120),
                priceCents: safeInt(r['priceCents'], 0),
                costCents: safeInt(r['costCents'], 0),
                stockQty: safeInt(r['stockQty'], 0),
                reservedQty: safeInt(r['reservedQty'], 0),
                damagedQty: safeInt(r['damagedQty'], 0),
                incomingQty: safeInt(r['incomingQty'], 0),
                lowStockThreshold: safeInt(r['lowStockThreshold'], 0, 1_000_000, 5),
                reorderQty: safeInt(r['reorderQty'], 1, 1_000_000, 20),
                isSample: Boolean(r['isSample']),
                updatedAt: new Date(),
              },
            });
          break;
        case 'orders': {
          // Always recalculate order totals authoritatively on the server
          const items = Array.isArray(r['items'])
            ? (r['items'] as Array<{ productId?: string; productName?: string; qty?: number; unitPriceCents?: number; unitCostCents?: number }>)
            : [];
          const cleanItems = items.slice(0, 50).map((it) => ({
            productId: String(it.productId ?? ''),
            productName: String(it.productName ?? 'Item').slice(0, 160),
            qty: safeInt(it.qty, 1, 1_000_000, 1),
            unitPriceCents: safeInt(it.unitPriceCents, 0),
            unitCostCents: safeInt(it.unitCostCents, 0),
          }));
          const subtotal = cleanItems.reduce((s, it) => s + it.qty * it.unitPriceCents, 0);
          const taxCents = safeInt(r['taxCents'], 0);
          const refundCents = safeInt(r['refundCents'], 0);
          const totalCents = subtotal + taxCents;
          const parsedFulfilledAt = safeDate(r['fulfilledAt']);
          const shouldDeduct = Boolean(r['deductStock']);
          const [existingOrder] = await db
            .select({ id: orgOrders.id, currencyCode: orgOrders.currencyCode })
            .from(orgOrders)
            .where(and(eq(orgOrders.orgId, orgId), eq(orgOrders.clientKey, id)))
            .limit(1);
          const rawOrdCurrency = r['currencyCode'] ? String(r['currencyCode']).toUpperCase() : '';
          const orgProfileForOrder =
            !existingOrder && !isValidCurrencyCode(rawOrdCurrency)
              ? await getOrgProfile(orgId)
              : null;
          const insertOrderCurrency = isValidCurrencyCode(rawOrdCurrency)
            ? rawOrdCurrency
            : (orgProfileForOrder?.currency || 'USD').toUpperCase();

          await db
            .insert(orgOrders)
            .values({
              orgId,
              clientKey: id,
              orderNumber: String(r['orderNumber'] ?? `INV-${Date.now()}`).slice(0, 60),
              customerKey: r['customerId'] ? String(r['customerId']).slice(0, 120) : null,
              customerName: String(r['customerName'] ?? 'Customer').slice(0, 160),
              source: String(r['source'] ?? 'Direct').slice(0, 60),
              itemsJson: JSON.stringify(cleanItems),
              subtotalCents: subtotal,
              taxCents,
              refundCents,
              totalCents,
              paymentStatus: String(r['paymentStatus'] ?? 'unpaid').slice(0, 30),
              fulfilmentStatus: String(r['fulfilmentStatus'] ?? 'pending').slice(0, 30),
              status: String(r['status'] ?? 'pending').slice(0, 30),
              currencyCode: insertOrderCurrency,
              fxRateText: r['fxRateUsed'] ? String(r['fxRateUsed']).slice(0, 40) : null,
              convertedReportingMinor:
                r['convertedReportingMinor'] !== undefined && r['convertedReportingMinor'] !== null
                  ? safeInt(r['convertedReportingMinor'], 0)
                  : null,
              fulfilledAt: parsedFulfilledAt,
              isSample: Boolean(r['isSample']),
              updatedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: [orgOrders.orgId, orgOrders.clientKey],
              set: {
                customerName: String(r['customerName'] ?? 'Customer').slice(0, 160),
                source: String(r['source'] ?? 'Direct').slice(0, 60),
                itemsJson: JSON.stringify(cleanItems),
                subtotalCents: subtotal,
                taxCents,
                refundCents,
                totalCents,
                paymentStatus: String(r['paymentStatus'] ?? 'unpaid').slice(0, 30),
                fulfilmentStatus: String(r['fulfilmentStatus'] ?? 'pending').slice(0, 30),
                status: String(r['status'] ?? 'pending').slice(0, 30),
                fulfilledAt: parsedFulfilledAt,
                isSample: Boolean(r['isSample']),
                updatedAt: new Date(),
              },
            });

          // Optional atomic stock deduction on newly created order lines
          const stockWarnings: string[] = [];
          if (shouldDeduct && !existingOrder && r['status'] !== 'cancelled') {
            for (const line of cleanItems) {
              if (!line.productId) continue;
              try {
                await adjustOrgProductStockTx({
                  orgId,
                  productKey: line.productId,
                  delta: -line.qty,
                  movementType: 'out',
                  reason: `Order ${String(r['orderNumber'] ?? id)}`,
                });
              } catch (stockErr) {
                stockWarnings.push(
                  `Could not deduct stock for "${line.productName}": ${
                    stockErr instanceof Error ? stockErr.message : 'product not found'
                  }`,
                );
              }
            }
          }
          if (stockWarnings.length > 0) {
            await writeAuditLog({
              orgId,
              actorUserId: ctx.dbUser.id,
              actorEmail: ctx.dbUser.email,
              action: 'order.stock_warning',
              entityType: 'order',
              entityId: id,
              summary: stockWarnings.join(' | ').slice(0, 480),
            });
          }
          break;
        }
        case 'shipments':
          await db
            .insert(orgShipments)
            .values({
              orgId,
              clientKey: id,
              orderKey: String(r['orderId'] ?? '').slice(0, 120),
              orderNumber: String(r['orderNumber'] ?? '').slice(0, 60),
              carrier: String(r['carrier'] ?? '').slice(0, 100),
              trackingRef: String(r['trackingRef'] ?? '').slice(0, 120),
              dispatchDate: String(r['dispatchDate'] ?? '').slice(0, 32),
              expectedDelivery: String(r['expectedDelivery'] ?? '').slice(0, 32),
              actualDelivery: String(r['actualDelivery'] ?? '').slice(0, 32),
              status: String(r['status'] ?? 'preparing').slice(0, 30),
              failedAttempts: safeInt(r['failedAttempts'], 0, 1000, 0),
              notes: String(r['notes'] ?? '').slice(0, 1000),
            })
            .onConflictDoUpdate({
              target: [orgShipments.orgId, orgShipments.clientKey],
              set: {
                carrier: String(r['carrier'] ?? '').slice(0, 100),
                trackingRef: String(r['trackingRef'] ?? '').slice(0, 120),
                dispatchDate: String(r['dispatchDate'] ?? '').slice(0, 32),
                expectedDelivery: String(r['expectedDelivery'] ?? '').slice(0, 32),
                actualDelivery: String(r['actualDelivery'] ?? '').slice(0, 32),
                status: String(r['status'] ?? 'preparing').slice(0, 30),
                failedAttempts: safeInt(r['failedAttempts'], 0, 1000, 0),
                notes: String(r['notes'] ?? '').slice(0, 1000),
              },
            });
          break;
        case 'returns':
          await db
            .insert(orgReturns)
            .values({
              orgId,
              clientKey: id,
              orderKey: String(r['orderId'] ?? '').slice(0, 120),
              orderNumber: String(r['orderNumber'] ?? '').slice(0, 60),
              productName: String(r['productName'] ?? '').slice(0, 160),
              qty: safeInt(r['qty'], 1, 1_000_000, 1),
              refundCents: safeInt(r['refundCents'], 0),
              reason: String(r['reason'] ?? '').slice(0, 1000),
              status: String(r['status'] ?? 'requested').slice(0, 30),
            })
            .onConflictDoUpdate({
              target: [orgReturns.orgId, orgReturns.clientKey],
              set: {
                status: String(r['status'] ?? 'requested').slice(0, 30),
                refundCents: safeInt(r['refundCents'], 0),
                reason: String(r['reason'] ?? '').slice(0, 1000),
              },
            });
          break;
        case 'expenses': {
          const rawExpCurrency = r['currencyCode'] ? String(r['currencyCode']).toUpperCase() : '';
          const orgProfileForExp = !isValidCurrencyCode(rawExpCurrency)
            ? await getOrgProfile(orgId)
            : null;
          const insertExpCurrency = isValidCurrencyCode(rawExpCurrency)
            ? rawExpCurrency
            : (orgProfileForExp?.currency || 'USD').toUpperCase();
          await db
            .insert(orgExpenses)
            .values({
              orgId,
              clientKey: id,
              title: String(r['title'] ?? '').slice(0, 160),
              category: String(r['category'] ?? 'Operations').slice(0, 80),
              amountCents: safeInt(r['amountCents'], 0),
              taxCents: safeInt(r['taxCents'], 0),
              expenseDate: String(r['expenseDate'] ?? new Date().toISOString().slice(0, 10)).slice(0, 32),
              notes: String(r['notes'] ?? '').slice(0, 1500),
              currencyCode: insertExpCurrency,
              fxRateText: r['fxRateUsed'] ? String(r['fxRateUsed']).slice(0, 40) : null,
              convertedReportingMinor:
                r['convertedReportingMinor'] !== undefined && r['convertedReportingMinor'] !== null
                  ? safeInt(r['convertedReportingMinor'], 0)
                  : null,
              isSample: Boolean(r['isSample']),
            })
            .onConflictDoUpdate({
              target: [orgExpenses.orgId, orgExpenses.clientKey],
              set: {
                title: String(r['title'] ?? '').slice(0, 160),
                category: String(r['category'] ?? 'Operations').slice(0, 80),
                amountCents: safeInt(r['amountCents'], 0),
                taxCents: safeInt(r['taxCents'], 0),
                expenseDate: String(r['expenseDate'] ?? new Date().toISOString().slice(0, 10)).slice(0, 32),
                notes: String(r['notes'] ?? '').slice(0, 1500),
                isSample: Boolean(r['isSample']),
              },
            });
          break;
        }
        case 'suppliers':
          await db
            .insert(orgSuppliers)
            .values({
              orgId,
              clientKey: id,
              name: String(r['name'] ?? '').slice(0, 160),
              email: String(r['email'] ?? '').slice(0, 180),
              phone: String(r['phone'] ?? '').slice(0, 60),
              leadTimeDays: safeInt(r['leadTimeDays'], 1, 3650, 7),
              notes: String(r['notes'] ?? '').slice(0, 1000),
            })
            .onConflictDoUpdate({
              target: [orgSuppliers.orgId, orgSuppliers.clientKey],
              set: {
                name: String(r['name'] ?? '').slice(0, 160),
                email: String(r['email'] ?? '').slice(0, 180),
                phone: String(r['phone'] ?? '').slice(0, 60),
                leadTimeDays: safeInt(r['leadTimeDays'], 1, 3650, 7),
                notes: String(r['notes'] ?? '').slice(0, 1000),
              },
            });
          break;
        case 'purchaseOrders': {
          const poQty = safeInt(r['qty'], 1, 1_000_000, 1);
          const poUnitCost = safeInt(r['unitCostCents'], 0);
          await db
            .insert(orgPurchaseOrders)
            .values({
              orgId,
              clientKey: id,
              poNumber: String(r['poNumber'] ?? `PO-${Date.now()}`).slice(0, 60),
              supplierName: String(r['supplierName'] ?? 'Primary Supplier').slice(0, 160),
              productKey: String(r['productId'] ?? '').slice(0, 120),
              productName: String(r['productName'] ?? '').slice(0, 160),
              qty: poQty,
              unitCostCents: poUnitCost,
              totalCents: poQty * poUnitCost,
              status: String(r['status'] ?? 'proposed').slice(0, 30),
              createdByAgent: String(r['createdByAgent'] ?? '').slice(0, 80),
            })
            .onConflictDoUpdate({
              target: [orgPurchaseOrders.orgId, orgPurchaseOrders.clientKey],
              set: {
                status: String(r['status'] ?? 'proposed').slice(0, 30),
                qty: poQty,
                unitCostCents: poUnitCost,
                totalCents: poQty * poUnitCost,
              },
            });
          break;
        }
        case 'employees':
          await db
            .insert(orgEmployees)
            .values({
              orgId,
              clientKey: id,
              name: String(r['name'] ?? '').slice(0, 160),
              role: String(r['role'] ?? '').slice(0, 120),
              email: String(r['email'] ?? '').slice(0, 180),
              department: String(r['department'] ?? 'General').slice(0, 80),
              responsibilities: String(r['responsibilities'] ?? '').slice(0, 1000),
              status: String(r['status'] ?? 'active').slice(0, 30),
              isSample: Boolean(r['isSample']),
            })
            .onConflictDoUpdate({
              target: [orgEmployees.orgId, orgEmployees.clientKey],
              set: {
                name: String(r['name'] ?? '').slice(0, 160),
                role: String(r['role'] ?? '').slice(0, 120),
                email: String(r['email'] ?? '').slice(0, 180),
                department: String(r['department'] ?? 'General').slice(0, 80),
                responsibilities: String(r['responsibilities'] ?? '').slice(0, 1000),
                status: String(r['status'] ?? 'active').slice(0, 30),
                isSample: Boolean(r['isSample']),
              },
            });
          break;
        case 'tasks':
          await db
            .insert(orgTasks)
            .values({
              orgId,
              clientKey: id,
              title: String(r['title'] ?? '').slice(0, 200),
              assigneeName: String(r['assigneeName'] ?? '').slice(0, 160),
              department: String(r['department'] ?? 'General').slice(0, 80),
              priority: String(r['priority'] ?? 'medium').slice(0, 20),
              status: String(r['status'] ?? 'todo').slice(0, 30),
              dueDate: String(r['dueDate'] ?? '').slice(0, 32),
              notes: String(r['notes'] ?? '').slice(0, 1500),
              isSample: Boolean(r['isSample']),
              updatedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: [orgTasks.orgId, orgTasks.clientKey],
              set: {
                title: String(r['title'] ?? '').slice(0, 200),
                assigneeName: String(r['assigneeName'] ?? '').slice(0, 160),
                department: String(r['department'] ?? 'General').slice(0, 80),
                priority: String(r['priority'] ?? 'medium').slice(0, 20),
                status: String(r['status'] ?? 'todo').slice(0, 30),
                dueDate: String(r['dueDate'] ?? '').slice(0, 32),
                notes: String(r['notes'] ?? '').slice(0, 1500),
                isSample: Boolean(r['isSample']),
                updatedAt: new Date(),
              },
            });
          break;
        case 'projects':
          await db
            .insert(orgProjects)
            .values({
              orgId,
              clientKey: id,
              name: String(r['name'] ?? '').slice(0, 180),
              ownerName: String(r['ownerName'] ?? '').slice(0, 140),
              status: String(r['status'] ?? 'active').slice(0, 30),
              dueDate: String(r['dueDate'] ?? '').slice(0, 32),
              budgetCents: safeInt(r['budgetCents'], 0),
              notes: String(r['notes'] ?? '').slice(0, 1500),
              updatedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: [orgProjects.orgId, orgProjects.clientKey],
              set: {
                name: String(r['name'] ?? '').slice(0, 180),
                ownerName: String(r['ownerName'] ?? '').slice(0, 140),
                status: String(r['status'] ?? 'active').slice(0, 30),
                dueDate: String(r['dueDate'] ?? '').slice(0, 32),
                budgetCents: safeInt(r['budgetCents'], 0),
                notes: String(r['notes'] ?? '').slice(0, 1500),
                updatedAt: new Date(),
              },
            });
          break;
        case 'warehouses':
          await db
            .insert(orgWarehouses)
            .values({
              orgId,
              clientKey: id,
              name: String(r['name'] ?? '').slice(0, 120),
              location: String(r['location'] ?? '').slice(0, 180),
              isDefault: Boolean(r['isDefault']),
            })
            .onConflictDoUpdate({
              target: [orgWarehouses.orgId, orgWarehouses.clientKey],
              set: {
                name: String(r['name'] ?? '').slice(0, 120),
                location: String(r['location'] ?? '').slice(0, 180),
                isDefault: Boolean(r['isDefault']),
              },
            });
          break;
        case 'departments':
          await db
            .insert(orgDepartments)
            .values({
              orgId,
              clientKey: id,
              name: String(r['name'] ?? '').slice(0, 120),
              headName: String(r['leadName'] ?? r['headName'] ?? '').slice(0, 120),
              description: String(r['notes'] ?? r['description'] ?? '').slice(0, 1000),
            })
            .onConflictDoUpdate({
              target: [orgDepartments.orgId, orgDepartments.clientKey],
              set: {
                name: String(r['name'] ?? '').slice(0, 120),
                headName: String(r['leadName'] ?? r['headName'] ?? '').slice(0, 120),
                description: String(r['notes'] ?? r['description'] ?? '').slice(0, 1000),
              },
            });
          break;
        case 'notifications':
          await db
            .insert(orgNotifications)
            .values({
              orgId,
              clientKey: id,
              title: String(r['title'] ?? '').slice(0, 200),
              body: String(r['body'] ?? '').slice(0, 1000),
              category: String(r['category'] ?? 'system').slice(0, 40),
              isRead: Boolean(r['read']),
            })
            .onConflictDoUpdate({
              target: [orgNotifications.orgId, orgNotifications.clientKey],
              set: { isRead: Boolean(r['read']) },
            });
          break;
        case 'knowledgeDocs':
          await db
            .insert(orgKnowledgeDocs)
            .values({
              orgId,
              clientKey: id,
              title: String(r['title'] ?? '').slice(0, 200),
              category: String(r['category'] ?? 'sop').slice(0, 40),
              content: String(r['content'] ?? '').slice(0, 25000),
              sourceRef: String(r['sourceRef'] ?? 'Manual entry').slice(0, 200),
              updatedBy: ctx.dbUser.email,
              updatedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: [orgKnowledgeDocs.orgId, orgKnowledgeDocs.clientKey],
              set: {
                title: String(r['title'] ?? '').slice(0, 200),
                category: String(r['category'] ?? 'sop').slice(0, 40),
                content: String(r['content'] ?? '').slice(0, 25000),
                sourceRef: String(r['sourceRef'] ?? 'Manual entry').slice(0, 200),
                updatedBy: ctx.dbUser.email,
                updatedAt: new Date(),
              },
            });
          break;
        case 'automationRules': {
          const [existingRule] = await db
            .select({ proposedActionType: orgAutomationRules.proposedActionType })
            .from(orgAutomationRules)
            .where(and(eq(orgAutomationRules.orgId, orgId), eq(orgAutomationRules.clientKey, id)))
            .limit(1);
          const RESTRICTED_ACTIONS = new Set([
            'create_purchase_order',
            'draft_invoice_reminders',
            'draft_feedback_response',
            'propose_task_assignments',
          ]);
          const mustApprove = existingRule
            ? RESTRICTED_ACTIONS.has(existingRule.proposedActionType)
            : true;
          await db
            .update(orgAutomationRules)
            .set({
              enabled: Boolean(r['enabled']),
              requireApproval: mustApprove ? true : r['requireApproval'] !== false,
              updatedAt: new Date(),
            })
            .where(and(eq(orgAutomationRules.orgId, orgId), eq(orgAutomationRules.clientKey, id)));
          break;
        }
        case 'integrations': {
          const allowedStatuses = new Set([
            'connected',
            'disconnected',
            'not_configured',
            'error',
            'pending',
          ]);
          const rawStatus = String(r['status'] ?? 'not_configured').trim().toLowerCase();
          const safeStatus = allowedStatuses.has(rawStatus) ? rawStatus : 'not_configured';
          await db
            .update(companyIntegrations)
            .set({
              status: safeStatus,
              note: String(r['note'] ?? '').slice(0, 300),
              updatedAt: new Date(),
            })
            .where(and(eq(companyIntegrations.orgId, orgId), eq(companyIntegrations.clientKey, id)));
          break;
        }
        default:
          break;
      }

      await writeAuditLog({
        orgId,
        actorUserId: ctx.dbUser.id,
        actorEmail: ctx.dbUser.email,
        action: `${collection}.upsert`,
        entityType: collection,
        entityId: id,
        summary: `Saved ${collection} record "${String(r['name'] ?? r['title'] ?? r['orderNumber'] ?? r['poNumber'] ?? id)}"`,
      });
      res.json({ ok: true });
    } catch (err) {
      safeErrorResponse(res, 500, 'Failed to save record.', 'org_upsert_error', err);
    }
  },
);

// Tenant-isolated record delete
enterpriseRouter.delete(
  '/:orgId/records/:collection/:clientKey',
  mutationRateLimit,
  async (req: AuthRequest, res) => {
    const collection = String(req.params['collection'] ?? '');
    const clientKey = String(req.params['clientKey'] ?? '').slice(0, 120);
    const perm = COLLECTION_PERMS[collection];
    if (!perm || !clientKey) {
      res.status(400).json({ error: 'Invalid collection or record ID.' });
      return;
    }
    try {
      const ctx = await resolveAuthContext(req, res, perm);
      if (!ctx) return;
      const orgId = ctx.orgId;
      switch (collection) {
        case 'customers':
          await db.delete(orgCustomers).where(and(eq(orgCustomers.orgId, orgId), eq(orgCustomers.clientKey, clientKey)));
          break;
        case 'products':
          await db.delete(orgProducts).where(and(eq(orgProducts.orgId, orgId), eq(orgProducts.clientKey, clientKey)));
          break;
        case 'orders':
          await db.delete(orgOrders).where(and(eq(orgOrders.orgId, orgId), eq(orgOrders.clientKey, clientKey)));
          break;
        case 'shipments':
          await db.delete(orgShipments).where(and(eq(orgShipments.orgId, orgId), eq(orgShipments.clientKey, clientKey)));
          break;
        case 'returns':
          await db.delete(orgReturns).where(and(eq(orgReturns.orgId, orgId), eq(orgReturns.clientKey, clientKey)));
          break;
        case 'expenses':
          await db.delete(orgExpenses).where(and(eq(orgExpenses.orgId, orgId), eq(orgExpenses.clientKey, clientKey)));
          break;
        case 'suppliers':
          await db.delete(orgSuppliers).where(and(eq(orgSuppliers.orgId, orgId), eq(orgSuppliers.clientKey, clientKey)));
          break;
        case 'purchaseOrders':
          await db.delete(orgPurchaseOrders).where(and(eq(orgPurchaseOrders.orgId, orgId), eq(orgPurchaseOrders.clientKey, clientKey)));
          break;
        case 'employees':
          await db.delete(orgEmployees).where(and(eq(orgEmployees.orgId, orgId), eq(orgEmployees.clientKey, clientKey)));
          break;
        case 'tasks':
          await db.delete(orgTasks).where(and(eq(orgTasks.orgId, orgId), eq(orgTasks.clientKey, clientKey)));
          break;
        case 'projects':
          await db.delete(orgProjects).where(and(eq(orgProjects.orgId, orgId), eq(orgProjects.clientKey, clientKey)));
          break;
        case 'warehouses':
          await db.delete(orgWarehouses).where(and(eq(orgWarehouses.orgId, orgId), eq(orgWarehouses.clientKey, clientKey)));
          break;
        case 'departments':
          await db.delete(orgDepartments).where(and(eq(orgDepartments.orgId, orgId), eq(orgDepartments.clientKey, clientKey)));
          break;
        case 'notifications':
          await db.delete(orgNotifications).where(and(eq(orgNotifications.orgId, orgId), eq(orgNotifications.clientKey, clientKey)));
          break;
        case 'knowledgeDocs':
          await db.delete(orgKnowledgeDocs).where(and(eq(orgKnowledgeDocs.orgId, orgId), eq(orgKnowledgeDocs.clientKey, clientKey)));
          break;
        default:
          break;
      }
      await writeAuditLog({
        orgId,
        actorUserId: ctx.dbUser.id,
        actorEmail: ctx.dbUser.email,
        action: `${collection}.delete`,
        entityType: collection,
        entityId: clientKey,
        summary: `Deleted ${collection} record "${clientKey}"`,
      });
      res.json({ ok: true });
    } catch (err) {
      safeErrorResponse(res, 500, 'Failed to delete record.', 'org_delete_error', err);
    }
  },
);

// Atomic inventory movement adjustment
enterpriseRouter.post(
  '/:orgId/inventory/adjust',
  mutationRateLimit,
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        productId: z.string().min(1).max(120),
        delta: z.number().int().min(-100000).max(100000),
        movementType: z.enum(['in', 'out', 'damaged', 'reserved', 'adjustment']),
        reason: z.string().min(1).max(200),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid stock adjustment.' });
      return;
    }
    try {
      const ctx = await resolveAuthContext(req, res, 'inventory:write');
      if (!ctx) return;
      const result = await adjustOrgProductStockTx({
        orgId: ctx.orgId,
        productKey: parsed.data.productId,
        delta: parsed.data.delta,
        movementType: parsed.data.movementType,
        reason: parsed.data.reason,
      });
      await writeAuditLog({
        orgId: ctx.orgId,
        actorUserId: ctx.dbUser.id,
        actorEmail: ctx.dbUser.email,
        action: 'inventory.adjusted',
        entityType: 'product',
        entityId: parsed.data.productId,
        summary: `${parsed.data.movementType} (${parsed.data.delta}): ${parsed.data.reason}`,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      safeErrorResponse(res, 400, 'Could not adjust stock atomically.', 'inventory_adjust_error', err);
    }
  },
);

// Record completed data import metadata
enterpriseRouter.post(
  '/:orgId/imports',
  mutationRateLimit,
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        id: z.string().min(1).max(120),
        sourceName: z.string().min(1).max(200),
        sourceType: z.enum(['csv', 'xlsx', 'pdf', 'invoice', 'manual', 'api']),
        targetEntity: z.string().min(1).max(60),
        rowCount: z.number().int().min(0),
        importedCount: z.number().int().min(0),
        duplicateCount: z.number().int().min(0),
        errorCount: z.number().int().min(0),
        errorsSample: z.array(z.string().max(300)).max(20),
        status: z.enum(['preview', 'completed', 'partial', 'failed']),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid import log payload.' });
      return;
    }
    try {
      const ctx = await resolveAuthContext(req, res, 'data:import');
      if (!ctx) return;
      await db.insert(orgDataImports).values({
        orgId: ctx.orgId,
        clientKey: parsed.data.id,
        sourceName: parsed.data.sourceName,
        sourceType: parsed.data.sourceType,
        targetEntity: parsed.data.targetEntity,
        rowCount: parsed.data.rowCount,
        importedCount: parsed.data.importedCount,
        duplicateCount: parsed.data.duplicateCount,
        errorCount: parsed.data.errorCount,
        errorsSampleJson: JSON.stringify(parsed.data.errorsSample),
        status: parsed.data.status,
      });
      await writeAuditLog({
        orgId: ctx.orgId,
        actorUserId: ctx.dbUser.id,
        actorEmail: ctx.dbUser.email,
        action: 'data.imported',
        entityType: 'data_import',
        entityId: parsed.data.id,
        summary: `Imported ${parsed.data.importedCount}/${parsed.data.rowCount} rows into ${parsed.data.targetEntity} from ${parsed.data.sourceName}`,
      });
      res.json({ ok: true });
    } catch (err) {
      safeErrorResponse(res, 500, 'Failed to record import log.', 'import_log_error', err);
    }
  },
);

// Evaluate automation rule & enqueue approval-gated proposals
enterpriseRouter.post(
  '/:orgId/automation/run/:ruleId',
  mutationRateLimit,
  async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveAuthContext(req, res, 'automation:manage');
      if (!ctx) return;
      const ruleId = String(req.params['ruleId'] ?? '');
      const [workspace, profile] = await Promise.all([
        getOrgWorkspaceData(ctx.orgId),
        getOrgProfile(ctx.orgId),
      ]);
      const rule = workspace.automationRules.find((r) => r.id === ruleId);
      if (!rule) {
        res.status(404).json({ error: 'Automation rule not found.' });
        return;
      }
      const executions = evaluateAutomationRule(rule, workspace, profile?.currency || 'USD');
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      for (const ex of executions) {
        const serialized = JSON.stringify(ex.proposedPayload);
        const payloadHash = computeApprovalPayloadHash(ex.proposedPayload);
        await db.insert(orgAutomationExecutions).values({
          orgId: ctx.orgId,
          clientKey: ex.id,
          ruleKey: ex.ruleId,
          ruleName: ex.ruleName,
          status: ex.status,
          analysisSummary: ex.analysisSummary,
          proposedPayloadJson: serialized,
          payloadHash,
          payloadVersion: 1,
          idempotencyKey: `${ex.ruleId}:${ex.id}`,
          expiresAt,
          retryCount: ex.retryCount,
          resolvedAt: ex.resolvedAt ? new Date(ex.resolvedAt) : null,
        });
      }
      await db
        .update(orgAutomationRules)
        .set({ lastRunAt: new Date(), updatedAt: new Date() })
        .where(and(eq(orgAutomationRules.orgId, ctx.orgId), eq(orgAutomationRules.clientKey, ruleId)));
      await writeAuditLog({
        orgId: ctx.orgId,
        actorUserId: ctx.dbUser.id,
        actorEmail: ctx.dbUser.email,
        action: 'automation.evaluated',
        entityType: 'automation_rule',
        entityId: ruleId,
        summary: `Evaluated "${rule.name}" -> ${executions.length} proposal(s) queued`,
      });
      res.json({ executions });
    } catch (err) {
      safeErrorResponse(res, 500, 'Automation run failed.', 'automation_run_error', err);
    }
  },
);

// Approve, reject, or request modification on a queued automation execution
enterpriseRouter.post(
  '/:orgId/automation/executions/:execId/:decision',
  mutationRateLimit,
  async (req: AuthRequest, res) => {
    const decision = String(req.params['decision'] ?? '');
    if (decision !== 'approve' && decision !== 'reject' && decision !== 'modify') {
      res.status(400).json({ error: 'Decision must be approve, reject, or modify.' });
      return;
    }
    try {
      const ctx = await resolveAuthContext(req, res, 'automation:approve');
      if (!ctx) return;
      const execId = String(req.params['execId'] ?? '');
      const modificationNote =
        typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 1000) : null;
      const expectedPayloadHash =
        typeof req.body?.expectedPayloadHash === 'string'
          ? req.body.expectedPayloadHash.trim()
          : null;

      const result = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(orgAutomationExecutions)
          .where(and(eq(orgAutomationExecutions.orgId, ctx.orgId), eq(orgAutomationExecutions.clientKey, execId)))
          .limit(1);
        if (!existing) return { kind: 'not_found' as const };
        if (existing.status !== 'awaiting_approval') {
          return { kind: 'already_resolved' as const, status: existing.status };
        }
        if (decision === 'approve' && isApprovalExpired(existing.expiresAt)) {
          await tx
            .update(orgAutomationExecutions)
            .set({ status: 'expired', resolvedAt: new Date() })
            .where(eq(orgAutomationExecutions.id, existing.id));
          return { kind: 'expired' as const };
        }

        let payload: Record<string, unknown> = {};
        try {
          payload = JSON.parse(existing.proposedPayloadJson || '{}');
        } catch {
          payload = {};
        }

        if (decision === 'approve') {
          // Enforce cryptographic binding: payload must match stored hash AND client-reviewed hash if supplied
          if (existing.payloadHash && !verifyApprovalPayloadBinding(existing.payloadHash, payload)) {
            return { kind: 'payload_modified' as const };
          }
          if (
            expectedPayloadHash &&
            existing.payloadHash &&
            expectedPayloadHash !== existing.payloadHash
          ) {
            return { kind: 'payload_modified' as const };
          }
        }

        const targetStatus =
          decision === 'reject'
            ? 'rejected'
            : decision === 'modify'
              ? 'modification_requested'
              : 'approved_executed';
        const [claimed] = await tx
          .update(orgAutomationExecutions)
          .set({
            status: targetStatus,
            modificationNote: decision === 'modify' ? modificationNote : existing.modificationNote,
            resolvedAt: new Date(),
          })
          .where(
            and(
              eq(orgAutomationExecutions.id, existing.id),
              eq(orgAutomationExecutions.status, 'awaiting_approval'),
            ),
          )
          .returning();
        if (!claimed) {
          return { kind: 'already_resolved' as const, status: 'resolved' };
        }

        if (decision === 'approve') {
          const actionType = String(payload['actionType'] ?? '');
          if (actionType === 'create_purchase_order') {
            const qty = safeInt(payload['qty'], 1, 1_000_000, 1);
            const unitCostCents = safeInt(payload['unitCostCents'], 0);
            await tx.insert(orgPurchaseOrders).values({
              orgId: ctx.orgId,
              clientKey: `po-${Date.now()}-${randomBytes(3).toString('hex')}`,
              poNumber: `PO-${Date.now().toString().slice(-5)}-${randomBytes(2).toString('hex').toUpperCase()}`,
              supplierName: String(payload['supplierName'] ?? 'Primary Supplier'),
              productKey: String(payload['productId'] ?? ''),
              productName: String(payload['productName'] ?? 'Product'),
              qty,
              unitCostCents,
              totalCents: qty * unitCostCents,
              status: 'approved',
              createdByAgent: 'Automation Engine',
            });
          } else if (actionType === 'create_fulfilment_tasks') {
            await tx.insert(orgTasks).values({
              orgId: ctx.orgId,
              clientKey: `tsk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              title: String(payload['taskTitle'] ?? 'Review pending orders'),
              assigneeName: ctx.dbUser.displayName || ctx.dbUser.email,
              department: 'Operations',
              priority: 'high',
              status: 'todo',
              dueDate: new Date().toISOString().slice(0, 10),
              notes: `Orders: ${Array.isArray(payload['orderNumbers']) ? payload['orderNumbers'].join(', ') : ''}`,
            });
          } else if (actionType === 'generate_daily_report' || actionType === 'generate_weekly_report') {
            await tx.insert(orgKnowledgeDocs).values({
              orgId: ctx.orgId,
              clientKey: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              title: String(payload['reportTitle'] ?? 'Business Report'),
              category: 'report',
              content: String(payload['reportContent'] ?? claimed.analysisSummary),
              sourceRef: 'Automation Engine',
              updatedBy: ctx.dbUser.email,
            });
          } else if (actionType === 'flag_delayed_shipments') {
            await tx.insert(orgTasks).values({
              orgId: ctx.orgId,
              clientKey: `tsk-del-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              title: String(payload['taskTitle'] ?? 'Follow up on delayed shipments'),
              assigneeName: ctx.dbUser.displayName || ctx.dbUser.email,
              department: 'Logistics',
              priority: 'high',
              status: 'todo',
              dueDate: new Date().toISOString().slice(0, 10),
              notes: claimed.analysisSummary,
            });
          } else if (actionType === 'propose_task_assignments') {
            const suggestions = Array.isArray(payload['suggestions'])
              ? (payload['suggestions'] as Array<{ taskId?: string; suggestedAssignee?: string }>)
              : [];
            for (const s of suggestions) {
              if (!s.taskId || !s.suggestedAssignee) continue;
              await tx
                .update(orgTasks)
                .set({ assigneeName: String(s.suggestedAssignee).slice(0, 160), updatedAt: new Date() })
                .where(and(eq(orgTasks.orgId, ctx.orgId), eq(orgTasks.clientKey, String(s.taskId))));
            }
          } else if (actionType === 'draft_invoice_reminders' || actionType === 'draft_feedback_response') {
            // Never sends external email/messages automatically — saves a draft in notifications & knowledge base
            await tx.insert(orgNotifications).values({
              orgId: ctx.orgId,
              clientKey: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              title: actionType === 'draft_invoice_reminders'
                ? `Invoice reminder draft ready (${String(payload['orderNumber'] ?? '')})`
                : `Feedback reply draft ready (${String(payload['customerName'] ?? '')})`,
              body: String(payload['draftMessage'] ?? payload['draftReply'] ?? claimed.analysisSummary).slice(0, 900),
              category: 'automation',
              isRead: false,
            });
          }
        }
        return { kind: 'ok' as const, row: claimed };
      });

      if (result.kind === 'not_found') {
        res.status(404).json({ error: 'Execution record not found.' });
        return;
      }
      if (result.kind === 'already_resolved') {
        res.status(409).json({
          error: `This approval item has already been resolved (${result.status}).`,
        });
        return;
      }
      if (result.kind === 'expired') {
        res.status(410).json({
          error: 'This approval request has expired and cannot be executed. Re-run the rule to create a fresh proposal.',
          code: 'APPROVAL_EXPIRED',
        });
        return;
      }
      if (result.kind === 'payload_modified') {
        res.status(409).json({
          error: 'Approval payload hash mismatch. The action changed after approval was requested, so fresh approval is required.',
          code: 'PAYLOAD_MODIFIED',
        });
        return;
      }
      const row = result.row;

      await writeAuditLog({
        orgId: ctx.orgId,
        actorUserId: ctx.dbUser.id,
        actorEmail: ctx.dbUser.email,
        action: `automation.${decision}`,
        entityType: 'automation_execution',
        entityId: execId,
        summary: `${
          decision === 'approve'
            ? 'Approved & executed'
            : decision === 'modify'
              ? 'Requested modification for'
              : 'Rejected'
        } "${row.ruleName}"${modificationNote ? ` (${modificationNote})` : ''}`,
      });
      res.json({ ok: true, workspace: await getOrgWorkspaceData(ctx.orgId) });
    } catch (err) {
      safeErrorResponse(res, 500, 'Failed to resolve automation approval.', 'automation_resolve_error', err);
    }
  },
);

// Run Multi-Agent AI Orchestrator over authorized org data
enterpriseRouter.post(
  '/:orgId/ai/orchestrate',
  aiRateLimit,
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        goal: z.string().min(4).max(1500),
        preferredModel: z.enum(['gemini-helium', 'gemini-3.5-flash-lite']).optional(),
        requestedAgents: z
          .array(
            z.enum([
              'business_analyst',
              'finance_analyst',
              'inventory',
              'sales',
              'customer_intel',
              'operations',
              'logistics_analyst',
              'research',
              'data_analyst',
              'report',
              'quality_verifier',
            ]),
          )
          .optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a clear business analysis goal.' });
      return;
    }
    try {
      const ctx = await resolveAuthContext(req, res, 'ai:run');
      if (!ctx) return;

      if (!hasGeminiApiKey()) {
        res.status(503).json({ error: 'Gemini API key is not configured. Please check Settings > Secrets.' });
        return;
      }

      const quota = await consumeAiQuota({
        userId: ctx.dbUser.id,
        orgId: ctx.orgId,
        units: Math.max(1, Math.min(5, parsed.data.requestedAgents?.length ?? 3)),
      });
      if (!quota.allowed) {
        res.status(429).json({ error: quota.reason || 'Daily AI quota reached.' });
        return;
      }

      const [profile, data] = await Promise.all([
        getOrgProfile(ctx.orgId),
        getOrgWorkspaceData(ctx.orgId),
      ]);
      const job = await runMultiAgentOrchestration({
        goal: parsed.data.goal,
        profile,
        data,
        requestedAgents: parsed.data.requestedAgents as SpecialistAgentId[] | undefined,
        preferredModel: parsed.data.preferredModel,
      });
      await saveAiJob(ctx.orgId, job);
      await writeAuditLog({
        orgId: ctx.orgId,
        actorUserId: ctx.dbUser.id,
        actorEmail: ctx.dbUser.email,
        action: 'ai.orchestrated',
        entityType: 'ai_job',
        entityId: job.id,
        summary: `Ran ${job.agentsUsed.length} AI agents for "${job.goal.slice(0, 80)}"`,
      });
      const updatedQuota = await getAiQuotaStatus(ctx.dbUser.id, ctx.orgId);
      res.json({ job, quota: updatedQuota });
    } catch (err) {
      const formatted = formatGeminiError(err);
      if (formatted.status === 500) {
        safeErrorResponse(res, 500, formatted.message, 'ai_orchestrate_error', err);
      } else {
        res.status(formatted.status).json({ error: formatted.message });
      }
    }
  },
);

// Safely remove ONLY records marked isSample=true (never deletes real company records)
enterpriseRouter.post(
  '/:orgId/sample-data/remove',
  mutationRateLimit,
  async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveAuthContext(req, res, 'org:manage');
      if (!ctx) return;
      const removed = await removeSampleDataForOrg(ctx.orgId);
      await writeAuditLog({
        orgId: ctx.orgId,
        actorUserId: ctx.dbUser.id,
        actorEmail: ctx.dbUser.email,
        action: 'sample_data.removed',
        entityType: 'organization',
        entityId: String(ctx.orgId),
        summary: `Removed ${removed.total} sample/demo record(s) without affecting real data`,
        metadata: removed,
      });
      res.json({ ok: true, removed, workspace: await getOrgWorkspaceData(ctx.orgId) });
    } catch (err) {
      safeErrorResponse(res, 500, 'Failed to remove sample records.', 'sample_remove_error', err);
    }
  },
);

// Full company JSON export for portability & pre-archive backups
enterpriseRouter.get('/:orgId/export', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveAuthContext(req, res, 'org:manage');
    if (!ctx) return;
    const [profile, workspace] = await Promise.all([
      getOrgProfile(ctx.orgId),
      getOrgWorkspaceData(ctx.orgId),
    ]);
    await writeAuditLog({
      orgId: ctx.orgId,
      actorUserId: ctx.dbUser.id,
      actorEmail: ctx.dbUser.email,
      action: 'data.exported',
      entityType: 'organization',
      entityId: String(ctx.orgId),
      summary: `Exported company dataset (${workspace.customers.length} customers, ${workspace.products.length} products, ${workspace.orders.length} orders)`,
    });
    res.json({
      format: 'shadow-legion-company-export-v1',
      exportedAt: new Date().toISOString(),
      orgId: ctx.orgId,
      profile,
      data: workspace,
    });
  } catch (err) {
    safeErrorResponse(res, 500, 'Failed to export organization data.', 'org_export_error', err);
  }
});

// Create an envelope-encrypted company backup with SHA-256 checksum
enterpriseRouter.post('/:orgId/backups', mutationRateLimit, async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveAuthContext(req, res, 'org:manage');
    if (!ctx) return;
    const [profile, workspace] = await Promise.all([
      getOrgProfile(ctx.orgId),
      getOrgWorkspaceData(ctx.orgId),
    ]);
    const payloadJson = JSON.stringify({
      orgId: ctx.orgId,
      profile,
      customers: workspace.customers,
      products: workspace.products,
      orders: workspace.orders,
      expenses: workspace.expenses,
      employees: workspace.employees,
      tasks: workspace.tasks,
      projects: workspace.projects ?? [],
      warehouses: workspace.warehouses ?? [],
      suppliers: workspace.suppliers,
      knowledgeDocs: workspace.knowledgeDocs,
      exportedAt: new Date().toISOString(),
    });
    const envelope = encryptEnvelope(payloadJson);
    const serializedEnvelope = JSON.stringify(envelope);
    const clientKey = `bkp-${Date.now()}-${randomBytes(3).toString('hex')}`;
    const retentionDays = Math.min(365, Math.max(7, Number(req.body?.retentionDays ?? 90) || 90));
    const backupType = req.body?.backupType === 'pre_delete' ? 'pre_delete' : 'manual';

    const [created] = await db
      .insert(orgBackups)
      .values({
        orgId: ctx.orgId,
        clientKey,
        createdByEmail: ctx.dbUser.email,
        backupType,
        encryptedPayload: serializedEnvelope,
        keyVersion: envelope.keyVersion,
        sha256Hash: envelope.sha256Hash,
        sizeBytes: Buffer.byteLength(payloadJson, 'utf8'),
        retentionDays,
        verifiedAt: new Date(),
      })
      .returning();

    await writeAuditLog({
      orgId: ctx.orgId,
      actorUserId: ctx.dbUser.id,
      actorEmail: ctx.dbUser.email,
      action: 'backup.created',
      entityType: 'backup',
      entityId: clientKey,
      summary: `Created encrypted backup (${Math.round(created.sizeBytes / 1024)} KB, key ${created.keyVersion})`,
    });

    res.status(201).json({
      backup: {
        id: created.id,
        clientKey: created.clientKey,
        createdByEmail: created.createdByEmail,
        backupType: created.backupType,
        keyVersion: created.keyVersion,
        sha256Hash: created.sha256Hash,
        sizeBytes: created.sizeBytes,
        retentionDays: created.retentionDays,
        verifiedAt: created.verifiedAt?.toISOString() ?? null,
        createdAt: created.createdAt.toISOString(),
        isEphemeralKey: created.keyVersion === 'ephemeral-dev' && !isMasterKeyConfigured(),
      },
      masterKeyConfigured: isMasterKeyConfigured(),
    });
  } catch (err) {
    if (isEncryptionKeyError(err)) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    safeErrorResponse(res, 500, 'Failed to create encrypted backup.', 'backup_create_error', err);
  }
});

// List backup metadata for active organization (never returns raw ciphertext)
enterpriseRouter.get('/:orgId/backups', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveAuthContext(req, res, 'org:manage');
    if (!ctx) return;
    const rows = await db
      .select({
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
      })
      .from(orgBackups)
      .where(eq(orgBackups.orgId, ctx.orgId));
    const keyStatus = validateMasterKeyConfig();
    res.json({
      masterKeyConfigured: isMasterKeyConfigured(),
      masterKeyValid: keyStatus.valid,
      masterKeyRequired: isProductionEnv(),
      warning: keyStatus.warning,
      backups: rows
        .map((b) => ({
          ...b,
          verifiedAt: b.verifiedAt ? b.verifiedAt.toISOString() : null,
          createdAt: b.createdAt.toISOString(),
          isEphemeralKey: b.keyVersion === 'ephemeral-dev' && !isMasterKeyConfigured(),
        }))
        .reverse(),
    });
  } catch (err) {
    safeErrorResponse(res, 500, 'Failed to list backups.', 'backup_list_error', err);
  }
});

// Verify backup decryption + SHA-256 integrity hash
enterpriseRouter.post('/:orgId/backups/:backupId/verify', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveAuthContext(req, res, 'org:manage');
    if (!ctx) return;
    const backupId = Number(req.params['backupId']);
    if (!Number.isInteger(backupId) || backupId <= 0) {
      res.status(400).json({ error: 'Invalid backup ID.' });
      return;
    }
    const [row] = await db
      .select()
      .from(orgBackups)
      .where(and(eq(orgBackups.orgId, ctx.orgId), eq(orgBackups.id, backupId)))
      .limit(1);
    if (!row) {
      res.status(404).json({ error: 'Backup not found.' });
      return;
    }
    const envelope = JSON.parse(row.encryptedPayload) as EnvelopePayload;
    const decrypted = decryptEnvelope(envelope);
    const parsed = JSON.parse(decrypted) as Record<string, unknown>;
    const verifiedAt = new Date();
    await db
      .update(orgBackups)
      .set({ verifiedAt })
      .where(eq(orgBackups.id, row.id));
    await writeAuditLog({
      orgId: ctx.orgId,
      actorUserId: ctx.dbUser.id,
      actorEmail: ctx.dbUser.email,
      action: 'backup.verified',
      entityType: 'backup',
      entityId: row.clientKey,
      summary: `Verified backup integrity (SHA-256 matched, key ${row.keyVersion})`,
    });
    res.json({
      ok: true,
      verifiedAt: verifiedAt.toISOString(),
      sha256Hash: row.sha256Hash,
      counts: {
        customers: Array.isArray(parsed['customers']) ? parsed['customers'].length : 0,
        products: Array.isArray(parsed['products']) ? parsed['products'].length : 0,
        orders: Array.isArray(parsed['orders']) ? parsed['orders'].length : 0,
        expenses: Array.isArray(parsed['expenses']) ? parsed['expenses'].length : 0,
      },
    });
  } catch (err) {
    if (isEncryptionKeyError(err)) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    safeErrorResponse(
      res,
      400,
      'Backup integrity check failed. If this backup used a temporary dev key before a restart, set WORKSPACE_MASTER_KEY for persistent encryption.',
      'backup_verify_error',
      err,
    );
  }
});

// Restore company records from an encrypted verified backup (owner/admin only)
enterpriseRouter.post('/:orgId/backups/:backupId/restore', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveAuthContext(req, res, 'org:manage');
    if (!ctx) return;
    if (ctx.roleKey !== 'owner' && ctx.roleKey !== 'admin') {
      res.status(403).json({ error: 'Only an owner or admin can restore backups.' });
      return;
    }
    const backupId = Number(req.params['backupId']);
    if (!Number.isInteger(backupId) || backupId <= 0) {
      res.status(400).json({ error: 'Invalid backup ID.' });
      return;
    }
    const [row] = await db
      .select()
      .from(orgBackups)
      .where(and(eq(orgBackups.orgId, ctx.orgId), eq(orgBackups.id, backupId)))
      .limit(1);
    if (!row) {
      res.status(404).json({ error: 'Backup not found.' });
      return;
    }
    const envelope = JSON.parse(row.encryptedPayload) as EnvelopePayload;
    const decrypted = decryptEnvelope(envelope);
    const parsed = JSON.parse(decrypted) as Record<string, unknown>;
    const result = await restoreOrgRecordsTx(ctx.orgId, parsed);
    await writeAuditLog({
      orgId: ctx.orgId,
      actorUserId: ctx.dbUser.id,
      actorEmail: ctx.dbUser.email,
      action: 'backup.restored',
      entityType: 'backup',
      entityId: row.clientKey,
      summary: `Restored ${result.restored} record(s) from verified backup ${row.clientKey}`,
    });
    res.json({ ok: true, restored: result.restored, workspace: await getOrgWorkspaceData(ctx.orgId) });
  } catch (err) {
    if (isEncryptionKeyError(err)) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    safeErrorResponse(res, 400, 'Failed to restore backup.', 'backup_restore_error', err);
  }
});

// List explicit FX rate records for an organization (never fabricates live market rates)
enterpriseRouter.get('/:orgId/fx-rates', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveAuthContext(req, res, 'org:read');
    if (!ctx) return;
    const rates = await listOrgFxRates(ctx.orgId);
    res.json({
      rates,
      liveProviderConfigured: false,
      providerNotice:
        'No external FX API provider is configured. Recorded rates come from explicit owner/historical entries.',
    });
  } catch (err) {
    safeErrorResponse(res, 500, 'Failed to load FX rates.', 'fx_list_error', err);
  }
});

// Record an explicit manual or historical FX rate (owner or finance manager)
enterpriseRouter.post('/:orgId/fx-rates', mutationRateLimit, async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      fromCurrency: z.string().min(3).max(8),
      toCurrency: z.string().min(3).max(8),
      rate: z.union([z.number().positive(), z.string().min(1).max(32)]),
      source: z.enum(['manual_owner', 'historical_import']).optional(),
      effectiveAt: z.string().max(40).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide valid currencies and a positive numeric exchange rate.' });
    return;
  }
  const from = parsed.data.fromCurrency.toUpperCase();
  const to = parsed.data.toCurrency.toUpperCase();
  const rateNum = Number(parsed.data.rate);
  if (!isValidCurrencyCode(from) || !isValidCurrencyCode(to)) {
    res.status(400).json({ error: 'Both currencies must be valid ISO 4217 codes.' });
    return;
  }
  if (!Number.isFinite(rateNum) || rateNum <= 0) {
    res.status(400).json({ error: 'Exchange rate must be a positive finite number.' });
    return;
  }
  try {
    const ctx = await resolveAuthContext(req, res, 'finance:write');
    if (!ctx) return;
    const entry = await addOrgFxRate({
      orgId: ctx.orgId,
      fromCurrency: from,
      toCurrency: to,
      rateText: String(parsed.data.rate),
      source: parsed.data.source ?? 'manual_owner',
      effectiveAt: safeDate(parsed.data.effectiveAt) ?? new Date(),
      createdByEmail: ctx.dbUser.email,
    });
    await writeAuditLog({
      orgId: ctx.orgId,
      actorUserId: ctx.dbUser.id,
      actorEmail: ctx.dbUser.email,
      action: 'fx_rate.recorded',
      entityType: 'fx_rate',
      entityId: String(entry.id),
      summary: `Recorded ${entry.source} FX rate: 1 ${from} = ${entry.rateText} ${to}`,
    });
    res.status(201).json({ rate: entry, rates: await listOrgFxRates(ctx.orgId) });
  } catch (err) {
    safeErrorResponse(res, 500, 'Failed to record FX rate.', 'fx_create_error', err);
  }
});

// Deletion impact preview (owner only): exact affected record + cloud file counts + backup verification state
enterpriseRouter.get('/:orgId/deletion-preview', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveAuthContext(req, res, 'org:manage');
    if (!ctx) return;
    if (ctx.roleKey !== 'owner') {
      res.status(403).json({ error: 'Only the organization owner can preview deletion impact.' });
      return;
    }
    const preview = await getOrgDeletionPreview(ctx.orgId);
    if (!preview) {
      res.status(404).json({ error: 'Organization not found.' });
      return;
    }
    res.json({ preview });
  } catch (err) {
    safeErrorResponse(res, 500, 'Failed to compute deletion preview.', 'org_delete_preview_error', err);
  }
});

// Archive or restore startup workspace (owner only)
enterpriseRouter.post('/:orgId/archive', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveAuthContext(req, res, 'org:manage');
    if (!ctx) return;
    if (ctx.roleKey !== 'owner') {
      res.status(403).json({ error: 'Only the organization owner can archive a startup.' });
      return;
    }
    const [orgRow] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, ctx.orgId))
      .limit(1);
    if (!orgRow) {
      res.status(404).json({ error: 'Organization not found.' });
      return;
    }
    if (orgRow.deletedAt) {
      res.status(409).json({
        code: 'STARTUP_DELETED',
        error: 'This startup is pending deletion. Restore it from Trash before changing archive status.',
      });
      return;
    }
    const unarchive = Boolean(req.body?.unarchive);
    await db
      .update(organizations)
      .set({ archivedAt: unarchive ? null : new Date(), updatedAt: new Date() })
      .where(eq(organizations.id, ctx.orgId));
    await writeAuditLog({
      orgId: ctx.orgId,
      actorUserId: ctx.dbUser.id,
      actorEmail: ctx.dbUser.email,
      action: unarchive ? 'org.unarchived' : 'org.archived',
      entityType: 'organization',
      entityId: String(ctx.orgId),
      summary: unarchive ? 'Restored archived startup workspace' : 'Archived startup workspace',
    });
    res.json({ ok: true, organizations: await listUserOrganizations(ctx.dbUser.id) });
  } catch (err) {
    safeErrorResponse(res, 500, 'Failed to update archive status.', 'org_archive_error', err);
  }
});

// Restore a soft-deleted startup during the 30-day recovery window (owner only)
enterpriseRouter.post('/:orgId/restore-deleted', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveAuthContext(req, res, 'org:manage');
    if (!ctx) return;
    if (ctx.roleKey !== 'owner') {
      res.status(403).json({ error: 'Only the organization owner can restore a deleted startup.' });
      return;
    }
    const [orgRow] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, ctx.orgId))
      .limit(1);
    if (!orgRow) {
      res.status(404).json({ error: 'Organization not found.' });
      return;
    }
    if (!orgRow.deletedAt) {
      res.json({ ok: true, alreadyActive: true, organizations: await listUserOrganizations(ctx.dbUser.id) });
      return;
    }
    await db
      .update(organizations)
      .set({
        deletedAt: null,
        scheduledPurgeAt: null,
        deletionRequestedByEmail: null,
        deletionReason: null,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, ctx.orgId));
    await db.insert(orgDeletionRequests).values({
      orgIdRef: orgRow.id,
      orgName: orgRow.name,
      actorUserId: ctx.dbUser.id,
      actorEmail: ctx.dbUser.email,
      action: 'restored_from_trash',
      reason: 'Owner restored startup during recovery window.',
      affectedCountsJson: '{}',
      backupVerified: false,
      exportConfirmed: false,
      completedAt: new Date(),
    });
    await writeAuditLog({
      orgId: ctx.orgId,
      actorUserId: ctx.dbUser.id,
      actorEmail: ctx.dbUser.email,
      action: 'org.restored_from_trash',
      entityType: 'organization',
      entityId: String(ctx.orgId),
      summary: `Restored "${orgRow.name}" from pending-deletion trash`,
    });
    res.json({ ok: true, organizations: await listUserOrganizations(ctx.dbUser.id) });
  } catch (err) {
    safeErrorResponse(res, 500, 'Failed to restore startup from trash.', 'org_restore_deleted_error', err);
  }
});

// Safe startup deletion: 30-day soft-delete by default, post-retention purge only after expiry (strict owner-only)
enterpriseRouter.delete('/:orgId', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveAuthContext(req, res, 'org:manage');
    if (!ctx) return;
    if (ctx.roleKey !== 'owner') {
      res.status(403).json({
        code: 'OWNER_ONLY',
        error: 'Only the organization owner can delete this startup.',
      });
      return;
    }
    const [orgRow] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, ctx.orgId))
      .limit(1);
    if (!orgRow) {
      res.status(404).json({ error: 'Organization not found.' });
      return;
    }

    const preview = await getOrgDeletionPreview(ctx.orgId);
    const confirmName = String(req.body?.confirmName ?? req.query['confirmName'] ?? '').trim();
    const exportConfirmed = Boolean(req.body?.exportConfirmed);
    const secondConfirmation = Boolean(req.body?.secondConfirmation);
    const reason = String(req.body?.reason ?? '').slice(0, 500);
    const rawMode = String(req.body?.mode ?? req.query['mode'] ?? 'soft_delete');
    const mode = rawMode === 'purge' ? 'purge' : 'soft_delete';

    const guard = evaluateDeleteGuard({
      roleKey: ctx.roleKey,
      orgName: orgRow.name,
      confirmName,
      hasVerifiedBackup: Boolean(preview?.hasVerifiedBackup),
      exportConfirmed,
      secondConfirmation,
      mode,
      scheduledPurgeAt: orgRow.scheduledPurgeAt,
    });
    if (!guard.allowed) {
      res.status(guard.status).json({
        code: guard.code,
        error: guard.error,
        hasVerifiedBackup: Boolean(preview?.hasVerifiedBackup),
        scheduledPurgeAt: orgRow.scheduledPurgeAt ? orgRow.scheduledPurgeAt.toISOString() : null,
      });
      return;
    }

    if (guard.action === 'soft_delete') {
      const now = new Date();
      const scheduledPurgeAt = computeScheduledPurgeDate(now, SOFT_DELETE_RETENTION_DAYS);
      await db
        .update(organizations)
        .set({
          deletedAt: now,
          scheduledPurgeAt,
          deletionRequestedByEmail: ctx.dbUser.email,
          deletionReason: reason || null,
          updatedAt: now,
        })
        .where(eq(organizations.id, ctx.orgId));

      await db.insert(orgDeletionRequests).values({
        orgIdRef: orgRow.id,
        orgName: orgRow.name,
        actorUserId: ctx.dbUser.id,
        actorEmail: ctx.dbUser.email,
        action: 'soft_delete_requested',
        reason,
        affectedCountsJson: JSON.stringify(preview?.counts ?? {}),
        backupVerified: Boolean(preview?.hasVerifiedBackup),
        exportConfirmed,
        scheduledPurgeAt,
      });

      await writeAuditLog({
        orgId: ctx.orgId,
        actorUserId: ctx.dbUser.id,
        actorEmail: ctx.dbUser.email,
        action: 'org.soft_deleted',
        entityType: 'organization',
        entityId: String(ctx.orgId),
        summary: `Moved "${orgRow.name}" to ${SOFT_DELETE_RETENTION_DAYS}-day trash (scheduled purge: ${scheduledPurgeAt.toISOString().slice(0, 10)})`,
        metadata: { counts: preview?.counts ?? {}, backupVerified: preview?.hasVerifiedBackup, exportConfirmed },
      });

      res.json({
        ok: true,
        softDeleted: true,
        retentionDays: SOFT_DELETE_RETENTION_DAYS,
        scheduledPurgeAt: scheduledPurgeAt.toISOString(),
        organizations: await listUserOrganizations(ctx.dbUser.id),
      });
      return;
    }

    // Final purge after retention window has expired — idempotent & tenant-scoped, cleans up cloud files & records
    await db.transaction(async (tx) => {
      await tx.delete(storedFiles).where(eq(storedFiles.orgId, ctx.orgId));
      await tx.delete(organizations).where(eq(organizations.id, ctx.orgId));
      await tx.insert(orgDeletionRequests).values({
        orgIdRef: orgRow.id,
        orgName: orgRow.name,
        actorUserId: ctx.dbUser.id,
        actorEmail: ctx.dbUser.email,
        action: 'purged',
        reason,
        affectedCountsJson: JSON.stringify(preview?.counts ?? {}),
        backupVerified: Boolean(preview?.hasVerifiedBackup),
        exportConfirmed,
        scheduledPurgeAt: orgRow.scheduledPurgeAt,
        completedAt: new Date(),
      });
    });

    res.json({
      ok: true,
      purged: true,
      organizations: await listUserOrganizations(ctx.dbUser.id),
    });
  } catch (err) {
    safeErrorResponse(res, 500, 'Failed to delete organization.', 'org_delete_error', err);
  }
});

