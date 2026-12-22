import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  consumeAiQuota,
  createRateLimiter,
  getAiQuotaStatus,
  securityHeaders,
} from './src/middleware/security.ts';
import {
  getOrgProfile,
  getOrgWorkspaceData,
  listUserOrganizations,
  verifyOrgMembership,
} from './src/db/enterpriseRepo.ts';
import { checkDatabaseHealth } from './src/db/index.ts';
import { buildSystemConfigReport, logStartupConfigReport, recordHealthProbe } from './src/lib/configValidation.ts';
import { validateSearchProviderLive } from './src/lib/searchProvider.ts';
import { getActiveKeyVersion, isMasterKeyConfigured } from './src/lib/encryption.ts';
import { formatMinorUnits } from './src/lib/internationalCurrency.ts';
import {
  MAX_DOC_ANALYSIS_BYTES,
  hasValidDocMagicBytes,
  resolveSupportedDocMime,
} from './src/lib/docAnalysis.ts';
import { sanitizeFilename, validateUploadMetadata } from './src/lib/uploadValidation.ts';
import { handleCheckEmbed, handleHardenedDownloadProxy } from './src/lib/downloadProxy.ts';
import { enterpriseRouter } from './src/routes/enterpriseRoutes.ts';
import { fileStorageRouter } from './src/routes/fileStorageRoutes.ts';
import { searchRouter } from './src/routes/searchRoutes.ts';
import {
  clearLisaMessages,
  deleteFileForUser,
  getOrCreateUser,
  getSettingsForUser,
  getWorkspaceSnapshotForUser,
  insertLisaMessage,
  listEmbeddingsForUser,
  listFilesForUser,
  listLisaMessages,
  saveWorkspaceSnapshotForUser,
  upsertEmbedding,
  upsertFileForUser,
  upsertSettingsForUser,
} from './src/db/repository.ts';
import {
  deleteBusinessRecord,
  getAllBusinessData,
  insertStockLog,
  upsertCustomer,
  upsertEmployee,
  upsertExpense,
  upsertOrder,
  upsertProduct,
  upsertTask,
} from './src/db/businessRepo.ts';
import {
  analyzeBusinessRecords,
  analyzeDocumentBuffer,
  cosineSimilarity,
  embedContents,
  formatGeminiError,
  getGeminiClient,
  hasGeminiApiKey,
  runLisaChat,
} from './src/lib/gemini.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env['PORT'] ?? 3000);

app.set('trust proxy', 1);
app.use(securityHeaders);
const standardJsonParser = express.json({ limit: '2mb' });
const semanticSearchJsonParser = express.json({ limit: '6mb' });
const docAnalyzeJsonParser = express.json({ limit: '30mb' });
app.use((req, res, next) => {
  if (req.path === '/api/docs/analyze') {
    docAnalyzeJsonParser(req, res, next);
    return;
  }
  if (req.path === '/api/search/semantic') {
    semanticSearchJsonParser(req, res, next);
    return;
  }
  standardJsonParser(req, res, next);
});

const aiEndpointLimit = createRateLimiter({
  name: 'ai-endpoint',
  windowMs: 60_000,
  maxRequests: 15,
  keyFn: (req) => (req as AuthRequest).user?.uid || req.ip || 'anon',
});

const downloadProxyLimit = createRateLimiter({
  name: 'download-proxy',
  windowMs: 60_000,
  maxRequests: 20,
});

app.use('/api/orgs', enterpriseRouter);
app.use('/api/storage', fileStorageRouter);
app.use('/api/search', searchRouter);

const customWallpaperSchema = z
  .object({
    id: z.string().min(1).max(120),
    fileId: z.string().max(120).optional(),
    originalFileId: z.string().max(120).optional(),
    checksumSha256: z.string().max(128).optional(),
    kind: z.enum(['image', 'video']),
    name: z.string().min(1).max(200),
    mimeType: z.string().min(1).max(120),
    sizeBytes: z.number().int().min(0).max(500 * 1024 * 1024),
    fit: z.enum(['cover', 'contain', 'center']),
    muted: z.boolean(),
    loop: z.boolean(),
    trimStartSec: z.number().min(0).max(86400),
    trimEndSec: z.number().min(0).max(86400),
    durationSec: z.number().min(0).max(86400),
    performanceMode: z.enum(['auto', 'always', 'static_mobile']),
    posterDataUrl: z.string().max(350000).optional(),
    updatedAt: z.string().max(64),
  })
  .nullable()
  .optional();

const settingsSchema = z.object({
  theme: z.enum(['dark', 'light']).optional(),
  wallpaperId: z.enum(['obsidian_peaks', 'carbon_wave', 'light_horizon']).optional(),
  accentColor: z.enum(['sky', 'emerald', 'amber', 'slate']).optional(),
  fontScale: z.enum(['compact', 'normal', 'large']).optional(),
  reducedMotion: z.boolean().optional(),
  lisaLanguage: z.enum(['auto', 'en', 'hinglish']).optional(),
  lisaModel: z.enum(['flash-lite', 'helium']).optional(),
  installedApps: z.array(z.string().max(40)).max(30).optional(),
  customWallpaper: customWallpaperSchema,
});

const fileSchema = z.object({
  clientKey: z.string().min(1).max(120),
  parentKey: z.string().max(120).nullable().optional(),
  name: z.string().min(1).max(200),
  nodeType: z.enum(['folder', 'text', 'pdf', 'document', 'image', 'audio', 'video', 'binary', 'link']),
  mimeType: z.string().max(120).nullable().optional(),
  content: z.string().max(450000).nullable().optional(),
  sizeBytes: z.number().int().min(0).max(500000000).optional(),
  isPinned: z.boolean().optional(),
});

const lisaChatSchema = z.object({
  prompt: z.string().min(1).max(6000),
  modelMode: z.enum(['flash-lite', 'helium']).default('helium'),
  language: z.enum(['auto', 'en', 'hinglish']).default('auto'),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(6000),
      }),
    )
    .max(20)
    .default([]),
  contextSummary: z.string().max(4000).optional(),
  attachedDocument: z
    .object({
      name: z.string().min(1).max(200),
      content: z.string().max(15000),
    })
    .nullable()
    .optional(),
  orgId: z.number().int().positive().nullable().optional(),
  persist: z.boolean().optional(),
});

const semanticSearchSchema = z.object({
  query: z.string().max(1000).optional().default(''),
  imageBase64: z.string().max(4000000).optional(),
  imageMimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
  audioBase64: z.string().max(4000000).optional(),
  audioMimeType: z
    .enum(['audio/mpeg', 'audio/wav', 'audio/webm', 'audio/mp4'])
    .optional(),
  items: z
    .array(
      z.object({
        sourceType: z.enum(['file', 'app', 'note', 'command']),
        sourceKey: z.string().min(1).max(160),
        title: z.string().min(1).max(200),
        snippet: z.string().max(1200),
        appId: z.string().max(40).optional(),
        fileId: z.string().max(160).optional(),
      }),
    )
    .min(1)
    .max(40),
});

const editorAssistSchema = z.object({
  text: z.string().min(1).max(15000),
  task: z.enum(['summarize', 'polish', 'translate_hinglish', 'action_items']),
});

const bizCustomerSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().min(1).max(160),
  email: z.string().max(180).default(''),
  phone: z.string().max(60).default(''),
  company: z.string().max(160).default(''),
  notes: z.string().max(2000).default(''),
  isSample: z.boolean().optional(),
});

const bizProductSchema = z.object({
  id: z.string().min(1).max(120),
  sku: z.string().max(80).default(''),
  name: z.string().min(1).max(160),
  category: z.string().max(80).default('General'),
  priceCents: z.number().int().min(0).max(1000000000),
  costCents: z.number().int().min(0).max(1000000000),
  stockQty: z.number().int().min(0).max(1000000),
  lowStockThreshold: z.number().int().min(0).max(100000),
  isSample: z.boolean().optional(),
});

const bizOrderSchema = z.object({
  id: z.string().min(1).max(120),
  orderNumber: z.string().min(1).max(60),
  customerId: z.string().max(120).optional(),
  customerName: z.string().min(1).max(160),
  items: z
    .array(
      z.object({
        productId: z.string().max(120),
        productName: z.string().min(1).max(160),
        qty: z.number().int().min(1).max(100000),
        unitPriceCents: z.number().int().min(0).max(1000000000),
      }),
    )
    .min(1)
    .max(50),
  taxRate: z.number().min(0).max(0.5).optional(),
  status: z.enum(['draft', 'pending', 'paid', 'fulfilled', 'cancelled']),
  isSample: z.boolean().optional(),
});

const bizExpenseSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(160),
  category: z.string().max(80).default('Operations'),
  amountCents: z.number().int().min(0).max(1000000000),
  expenseDate: z.string().min(8).max(32),
  notes: z.string().max(1500).default(''),
  isSample: z.boolean().optional(),
});

const bizEmployeeSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().min(1).max(160),
  role: z.string().max(120).default(''),
  email: z.string().max(180).default(''),
  department: z.string().max(80).default('General'),
  status: z.enum(['active', 'on_leave', 'inactive']),
  isSample: z.boolean().optional(),
});

const bizTaskSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(200),
  assigneeName: z.string().max(160).default(''),
  priority: z.enum(['low', 'medium', 'high']),
  status: z.enum(['todo', 'in_progress', 'done']),
  dueDate: z.string().max(32).default(''),
  notes: z.string().max(1500).default(''),
  isSample: z.boolean().optional(),
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/ai/quota', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await ensureDbUser(req);
    const rawOrgId = req.query['orgId'] ? Number(req.query['orgId']) : null;
    let verifiedOrgId: number | null = null;
    if (rawOrgId && Number.isInteger(rawOrgId) && rawOrgId > 0) {
      const m = await verifyOrgMembership(dbUser.id, rawOrgId, 'org:read');
      if (m) verifiedOrgId = m.orgId;
    }
    const status = await getAiQuotaStatus(dbUser.id, verifiedOrgId);
    res.json(status);
  } catch (error) {
    console.error('Quota fetch error:', error);
    res.status(500).json({ error: 'Unable to check AI quota.' });
  }
});

async function ensureDbUser(req: AuthRequest) {
  const user = req.user;
  if (!user) throw new Error('Missing authenticated user');
  return await getOrCreateUser(
    user.uid,
    user.email ?? '',
    user.name ?? null,
    user.picture ?? null,
  );
}

// Hardened IP-pinned download proxy (blocks SSRF and DNS rebinding)
app.get('/api/browser/fetch-download', downloadProxyLimit, (req, res) => {
  void handleHardenedDownloadProxy(req, res);
});

// Hardened IP-pinned embeddability probe (inspects actual X-Frame-Options & CSP headers)
app.get('/api/browser/check-embed', downloadProxyLimit, (req, res) => {
  void handleCheckEmbed(req, res);
});

app.get('/api/security/status', requireAuth, (_req, res) => {
  res.json({
    masterKeyConfigured: isMasterKeyConfigured(),
    activeKeyVersion: getActiveKeyVersion(),
    algorithm: 'AES-256-GCM',
    backupStorage: 'PostgreSQL envelope-encrypted with SHA-256 checksums',
  });
});

// Authenticated Blocker Resolution Center & integration health report (NEVER returns secret values)
app.get('/api/system/health', requireAuth, async (req: AuthRequest, res) => {
  const dbCheck = await checkDatabaseHealth();
  const report = buildSystemConfigReport({ dbCheck });
  res.json(report);
});

const healthTestLimiter = createRateLimiter({
  name: 'system-health-test',
  windowMs: 60_000,
  maxRequests: 10,
  keyFn: (req) => (req as AuthRequest).user?.uid || req.ip || 'anon',
});

// Active connection retry probe (admin/owner only if user belongs to any organization)
app.post('/api/system/health/test', requireAuth, healthTestLimiter, async (req: AuthRequest, res) => {
  try {
    const dbUser = await ensureDbUser(req);
    const orgs = await listUserOrganizations(dbUser.id);
    if (orgs.length > 0 && !orgs.some((o) => o.roleKey === 'owner' || o.roleKey === 'admin')) {
      res.status(403).json({ error: 'Only workspace owners or admins can run live connection diagnostics.' });
      return;
    }

    const dbCheck = await checkDatabaseHealth();
    const searchStatus = await validateSearchProviderLive();
    recordHealthProbe(
      'search',
      Boolean(searchStatus.configured && searchStatus.validated === true),
      searchStatus.validationError || (!searchStatus.configured ? searchStatus.setupMessage : null),
    );
    const geminiConfigured = hasGeminiApiKey();
    if (!geminiConfigured) {
      recordHealthProbe('gemini', false, 'GEMINI_API_KEY is unset or a placeholder in Settings > Secrets.');
    }

    const report = buildSystemConfigReport({ dbCheck });
    res.json(report);
  } catch (err) {
    console.error('System health test error:', err);
    res.status(500).json({ error: 'Unable to run live integration diagnostics.' });
  }
});

// Cloud sync: bootstrap profile, settings, files, workspace layout, and LISA history
app.get('/api/sync/bootstrap', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await ensureDbUser(req);
    const [settingsRow, fileRows, messageRows, snapshotRow] = await Promise.all([
      getSettingsForUser(dbUser.id),
      listFilesForUser(dbUser.id),
      listLisaMessages(dbUser.id),
      getWorkspaceSnapshotForUser(dbUser.id),
    ]);

    let installedApps: string[] = ['notes', 'clock', 'palette'];
    try {
      const parsed = JSON.parse(settingsRow.installedApps || '[]');
      if (Array.isArray(parsed)) installedApps = parsed;
    } catch {
      installedApps = ['notes', 'clock', 'palette'];
    }

    let workspaceSnapshot: Record<string, unknown> | null = null;
    if (snapshotRow) {
      try {
        const parsedSnap = JSON.parse(snapshotRow.stateJson || '{}');
        workspaceSnapshot = {
          ...parsedSnap,
          schemaVersion: snapshotRow.schemaVersion,
          version: snapshotRow.version,
          updatedAt: snapshotRow.updatedAt.toISOString(),
        };
      } catch {
        workspaceSnapshot = null;
      }
    }

    res.json({
      user: {
        uid: dbUser.uid,
        email: dbUser.email,
        displayName: dbUser.displayName,
        photoURL: dbUser.photoUrl,
      },
      settings: {
        theme: settingsRow.theme,
        wallpaperId: settingsRow.wallpaperId,
        accentColor: settingsRow.accentColor,
        fontScale: settingsRow.fontScale,
        reducedMotion: settingsRow.reducedMotion,
        lisaLanguage: settingsRow.lisaLanguage,
        lisaModel:
          settingsRow.lisaModel === 'flash-lite' ? 'flash-lite' : 'helium',
        installedApps,
        customWallpaper: (() => {
          if (!settingsRow.customWallpaperJson) return null;
          try {
            return JSON.parse(settingsRow.customWallpaperJson);
          } catch {
            return null;
          }
        })(),
      },
      files: fileRows.map((f) => ({
        id: f.clientKey,
        parentId: f.parentKey,
        name: f.name,
        type: f.nodeType,
        mimeType: f.mimeType ?? undefined,
        content: f.content ?? undefined,
        sizeBytes: f.sizeBytes,
        isPinned: f.isPinned,
        updatedAt: f.updatedAt.toISOString(),
      })),
      messages: messageRows.map((m) => ({
        id: String(m.id),
        role: m.role,
        content: m.content,
        thoughtSummary: m.thoughtSummary,
        modelUsed: m.modelUsed ?? undefined,
        actions: (() => {
          if (!m.actionsJson) return undefined;
          try {
            return JSON.parse(m.actionsJson);
          } catch {
            return undefined;
          }
        })(),
        createdAt: m.createdAt.toISOString(),
      })),
      workspaceSnapshot,
    });
  } catch (error) {
    console.error('Bootstrap error:', error);
    res.status(500).json({ error: 'Unable to load synced workspace data.' });
  }
});

// Persistent desktop layout & window state snapshot with optimistic conflict detection
app.get('/api/workspace/snapshot', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await ensureDbUser(req);
    const row = await getWorkspaceSnapshotForUser(dbUser.id);
    if (!row) {
      res.json({ snapshot: null });
      return;
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(row.stateJson || '{}');
    } catch {
      parsed = {};
    }
    res.json({
      snapshot: {
        ...parsed,
        schemaVersion: row.schemaVersion,
        version: row.version,
        updatedAt: row.updatedAt.toISOString(),
      },
    });
  } catch (error) {
    console.error('Workspace snapshot load error:', error);
    res.status(500).json({ error: 'Failed to load workspace layout.' });
  }
});

const workspaceSnapshotSchema = z.object({
  schemaVersion: z.number().int().min(1).max(10).default(2),
  expectedVersion: z.number().int().min(0).default(0),
  forceOverwrite: z.boolean().optional(),
  windows: z.array(z.record(z.string(), z.unknown())).max(30),
  activeWindowId: z.string().max(120).nullable().optional(),
  desktopIconPositions: z.record(z.string(), z.object({ x: z.number(), y: z.number() })).optional(),
  taskbarPrefs: z
    .object({
      autoHide: z.boolean().optional(),
      compact: z.boolean().optional(),
      showClock: z.boolean().optional(),
      pinnedApps: z.array(z.string().max(40)).max(20).optional(),
    })
    .optional(),
  lisaSideOpen: z.boolean().optional(),
});

app.put('/api/workspace/snapshot', requireAuth, async (req: AuthRequest, res) => {
  const parsed = workspaceSnapshotSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid workspace snapshot payload.' });
    return;
  }
  try {
    const dbUser = await ensureDbUser(req);
    const stateJson = JSON.stringify({
      windows: parsed.data.windows,
      activeWindowId: parsed.data.activeWindowId ?? null,
      desktopIconPositions: parsed.data.desktopIconPositions ?? {},
      taskbarPrefs: parsed.data.taskbarPrefs ?? {},
      lisaSideOpen: Boolean(parsed.data.lisaSideOpen),
    });
    const result = await saveWorkspaceSnapshotForUser(dbUser.id, {
      schemaVersion: parsed.data.schemaVersion,
      expectedVersion: parsed.data.expectedVersion,
      forceOverwrite: parsed.data.forceOverwrite,
      stateJson,
    });
    if (result.conflict) {
      let serverState: Record<string, unknown> = {};
      try {
        serverState = JSON.parse(result.serverRow.stateJson || '{}');
      } catch {
        serverState = {};
      }
      res.status(409).json({
        error: 'A newer workspace layout exists on the server.',
        conflict: true,
        serverSnapshot: {
          ...serverState,
          schemaVersion: result.serverRow.schemaVersion,
          version: result.serverRow.version,
          updatedAt: result.serverRow.updatedAt.toISOString(),
        },
      });
      return;
    }
    res.json({
      ok: true,
      version: result.row.version,
      updatedAt: result.row.updatedAt.toISOString(),
    });
  } catch (error) {
    console.error('Workspace snapshot save error:', error);
    res.status(500).json({ error: 'Failed to save workspace layout.' });
  }
});

app.put('/api/settings', requireAuth, async (req: AuthRequest, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid settings payload.' });
    return;
  }
  try {
    const dbUser = await ensureDbUser(req);
    const { customWallpaper, ...rest } = parsed.data;
    const saved = await upsertSettingsForUser(dbUser.id, {
      ...rest,
      ...(customWallpaper !== undefined
        ? { customWallpaperJson: customWallpaper ? JSON.stringify(customWallpaper) : null }
        : {}),
    });
    res.json({ ok: true, updatedAt: saved.updatedAt.toISOString() });
  } catch (error) {
    console.error('Save settings error:', error);
    res.status(500).json({ error: 'Failed to save workspace settings.' });
  }
});

app.get('/api/files', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await ensureDbUser(req);
    const rows = await listFilesForUser(dbUser.id);
    res.json({
      files: rows.map((f) => ({
        id: f.clientKey,
        parentId: f.parentKey,
        name: f.name,
        type: f.nodeType,
        mimeType: f.mimeType ?? undefined,
        content: f.content ?? undefined,
        sizeBytes: f.sizeBytes,
        isPinned: f.isPinned,
        updatedAt: f.updatedAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('List files error:', error);
    res.status(500).json({ error: 'Failed to list files.' });
  }
});

app.put('/api/files', requireAuth, async (req: AuthRequest, res) => {
  const parsed = fileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid file payload.' });
    return;
  }
  const uploadCheck = validateUploadMetadata({
    filename: parsed.data.name,
    mimeType: parsed.data.mimeType,
    sizeBytes: parsed.data.sizeBytes ?? 0,
  });
  if (!uploadCheck.ok) {
    res.status(400).json({ error: uploadCheck.error || 'Unsupported or unsafe file.' });
    return;
  }
  try {
    const dbUser = await ensureDbUser(req);
    const saved = await upsertFileForUser(dbUser.id, {
      clientKey: parsed.data.clientKey,
      parentKey: parsed.data.parentKey ?? null,
      name: uploadCheck.safeName,
      nodeType: parsed.data.nodeType,
      mimeType: parsed.data.mimeType ?? null,
      content: parsed.data.content ?? null,
      sizeBytes: parsed.data.sizeBytes ?? 0,
      isPinned: parsed.data.isPinned ?? false,
    });
    res.json({ ok: true, id: saved.clientKey, name: uploadCheck.safeName });
  } catch (error) {
    console.error('Save file error:', error);
    res.status(500).json({ error: 'Failed to save file.' });
  }
});

app.post('/api/files/bulk', requireAuth, async (req: AuthRequest, res) => {
  const parsed = z.object({ files: z.array(fileSchema).max(60) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid bulk files payload.' });
    return;
  }
  const sanitizedItems = [];
  for (const item of parsed.data.files) {
    const check = validateUploadMetadata({
      filename: item.name,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes ?? 0,
    });
    if (!check.ok) {
      res.status(400).json({ error: check.error || 'Bulk sync contains unsafe file.' });
      return;
    }
    sanitizedItems.push({ ...item, name: check.safeName });
  }
  try {
    const dbUser = await ensureDbUser(req);
    await Promise.all(
      sanitizedItems.map((item) =>
        upsertFileForUser(dbUser.id, {
          clientKey: item.clientKey,
          parentKey: item.parentKey ?? null,
          name: item.name,
          nodeType: item.nodeType,
          mimeType: item.mimeType ?? null,
          content: item.content ?? null,
          sizeBytes: item.sizeBytes ?? 0,
          isPinned: item.isPinned ?? false,
        }),
      ),
    );
    res.json({ ok: true, synced: sanitizedItems.length });
  } catch (error) {
    console.error('Bulk sync files error:', error);
    res.status(500).json({ error: 'Failed to sync files.' });
  }
});

app.delete('/api/files/:clientKey', requireAuth, async (req: AuthRequest, res) => {
  const clientKey = String(req.params['clientKey'] ?? '').slice(0, 120);
  if (!clientKey) {
    res.status(400).json({ error: 'Missing file identifier.' });
    return;
  }
  try {
    const dbUser = await ensureDbUser(req);
    const removed = await deleteFileForUser(dbUser.id, clientKey);
    res.json({ ok: true, removed });
  } catch (error) {
    console.error('Delete file error:', error);
    res.status(500).json({ error: 'Failed to delete file.' });
  }
});

// Protected Business Center routes
app.get('/api/business/all', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await ensureDbUser(req);
    const data = await getAllBusinessData(dbUser.id);
    res.json(data);
  } catch (error) {
    console.error('Business fetch error:', error);
    res.status(500).json({ error: 'Failed to load business records.' });
  }
});

app.put('/api/business/customers', requireAuth, async (req: AuthRequest, res) => {
  const parsed = bizCustomerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid customer record.' });
    return;
  }
  try {
    const dbUser = await ensureDbUser(req);
    await upsertCustomer(dbUser.id, parsed.data);
    res.json({ ok: true });
  } catch (error) {
    console.error('Save customer error:', error);
    res.status(500).json({ error: 'Failed to save customer.' });
  }
});

app.put('/api/business/products', requireAuth, async (req: AuthRequest, res) => {
  const parsed = bizProductSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid product record.' });
    return;
  }
  try {
    const dbUser = await ensureDbUser(req);
    await upsertProduct(dbUser.id, parsed.data);
    res.json({ ok: true });
  } catch (error) {
    console.error('Save product error:', error);
    res.status(500).json({ error: 'Failed to save product.' });
  }
});

app.post('/api/business/stock-log', requireAuth, async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      productId: z.string().min(1).max(120),
      productName: z.string().min(1).max(160),
      delta: z.number().int().min(-100000).max(100000),
      reason: z.string().min(1).max(160),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid stock log entry.' });
    return;
  }
  try {
    const dbUser = await ensureDbUser(req);
    await insertStockLog(dbUser.id, parsed.data);
    res.json({ ok: true });
  } catch (error) {
    console.error('Stock log error:', error);
    res.status(500).json({ error: 'Failed to record stock movement.' });
  }
});

app.put('/api/business/orders', requireAuth, async (req: AuthRequest, res) => {
  const parsed = bizOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid order record.' });
    return;
  }
  try {
    const dbUser = await ensureDbUser(req);
    // Validate & recompute order totals strictly on the server
    const subtotalCents = parsed.data.items.reduce(
      (sum, item) => sum + item.qty * item.unitPriceCents,
      0,
    );
    const taxRate = parsed.data.taxRate ?? 0;
    const taxCents = Math.round(subtotalCents * taxRate);
    const totalCents = subtotalCents + taxCents;

    await upsertOrder(dbUser.id, {
      id: parsed.data.id,
      orderNumber: parsed.data.orderNumber,
      customerId: parsed.data.customerId,
      customerName: parsed.data.customerName,
      items: parsed.data.items,
      subtotalCents,
      taxCents,
      totalCents,
      status: parsed.data.status,
      isSample: parsed.data.isSample,
    });
    res.json({ ok: true, subtotalCents, taxCents, totalCents });
  } catch (error) {
    console.error('Save order error:', error);
    res.status(500).json({ error: 'Failed to save order.' });
  }
});

app.put('/api/business/expenses', requireAuth, async (req: AuthRequest, res) => {
  const parsed = bizExpenseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid expense record.' });
    return;
  }
  try {
    const dbUser = await ensureDbUser(req);
    await upsertExpense(dbUser.id, parsed.data);
    res.json({ ok: true });
  } catch (error) {
    console.error('Save expense error:', error);
    res.status(500).json({ error: 'Failed to save expense.' });
  }
});

app.put('/api/business/employees', requireAuth, async (req: AuthRequest, res) => {
  const parsed = bizEmployeeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid employee record.' });
    return;
  }
  try {
    const dbUser = await ensureDbUser(req);
    await upsertEmployee(dbUser.id, parsed.data);
    res.json({ ok: true });
  } catch (error) {
    console.error('Save employee error:', error);
    res.status(500).json({ error: 'Failed to save employee.' });
  }
});

app.put('/api/business/tasks', requireAuth, async (req: AuthRequest, res) => {
  const parsed = bizTaskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid task record.' });
    return;
  }
  try {
    const dbUser = await ensureDbUser(req);
    await upsertTask(dbUser.id, parsed.data);
    res.json({ ok: true });
  } catch (error) {
    console.error('Save task error:', error);
    res.status(500).json({ error: 'Failed to save task.' });
  }
});

app.delete(
  '/api/business/:collection/:clientKey',
  requireAuth,
  async (req: AuthRequest, res) => {
    const collection = String(req.params['collection'] ?? '');
    const clientKey = String(req.params['clientKey'] ?? '').slice(0, 120);
    if (
      ![
        'customers',
        'products',
        'orders',
        'expenses',
        'employees',
        'tasks',
      ].includes(collection)
    ) {
      res.status(400).json({ error: 'Unknown business collection.' });
      return;
    }
    try {
      const dbUser = await ensureDbUser(req);
      await deleteBusinessRecord(dbUser.id, collection, clientKey);
      res.json({ ok: true });
    } catch (error) {
      console.error('Delete business record error:', error);
      res.status(500).json({ error: 'Failed to delete record.' });
    }
  },
);

app.post('/api/business/analyze', requireAuth, aiEndpointLimit, async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      summaryText: z.string().min(10).max(12000),
      question: z.string().max(1000).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid business analysis request.' });
    return;
  }
  try {
    if (!hasGeminiApiKey()) {
      res.status(503).json({ error: 'Gemini API key is not configured. Please check Settings > Secrets.' });
      return;
    }
    const dbUser = await ensureDbUser(req);
    const quota = await consumeAiQuota({ userId: dbUser.id });
    if (!quota.allowed) {
      res.status(429).json({ error: quota.reason });
      return;
    }
    const result = await analyzeBusinessRecords(
      parsed.data.summaryText,
      parsed.data.question,
    );
    res.json(result);
  } catch (error) {
    const formatted = formatGeminiError(error);
    console.error('Business analyst error:', error);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.delete('/api/lisa/history', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await ensureDbUser(req);
    const rawOrgId = req.query['orgId'] ? Number(req.query['orgId']) : null;
    let verifiedOrgId: number | null = null;
    if (rawOrgId && Number.isInteger(rawOrgId) && rawOrgId > 0) {
      const m = await verifyOrgMembership(dbUser.id, rawOrgId, 'org:read');
      if (!m) {
        res.status(403).json({ error: 'Forbidden: organization access denied.' });
        return;
      }
      verifiedOrgId = m.orgId;
    }
    await clearLisaMessages(dbUser.id, 'default', verifiedOrgId);
    res.json({ ok: true });
  } catch (error) {
    console.error('Clear history error:', error);
    res.status(500).json({ error: 'Failed to clear conversation history.' });
  }
});

// Mandatory Firebase authentication + quota check BEFORE calling any AI provider
app.post('/api/lisa/chat', requireAuth, aiEndpointLimit, async (req: AuthRequest, res) => {
  const parsed = lisaChatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid chat message payload.' });
    return;
  }

  try {
    if (!hasGeminiApiKey()) {
      res.status(503).json({ error: 'Gemini API key is not configured. Please check Settings > Secrets.' });
      return;
    }
    const dbUser = await ensureDbUser(req);
    let verifiedOrgId: number | null = null;
    let orgContextBlock = '';
    if (parsed.data.orgId) {
      const membership = await verifyOrgMembership(dbUser.id, parsed.data.orgId, 'ai:run');
      if (!membership) {
        res.status(403).json({ error: 'Forbidden: you cannot run AI under that organization.' });
        return;
      }
      verifiedOrgId = membership.orgId;
      // Ground LISA in verified active-company records with source references
      const [profile, ws] = await Promise.all([
        getOrgProfile(verifiedOrgId),
        getOrgWorkspaceData(verifiedOrgId),
      ]);
      const sampleCount =
        ws.customers.filter((c) => c.isSample).length +
        ws.products.filter((p) => p.isSample).length +
        ws.orders.filter((o) => o.isSample).length +
        ws.expenses.filter((e) => e.isSample).length;
      const activeOrders = ws.orders.filter((o) => o.status !== 'cancelled');
      const revenueCents = activeOrders.reduce((s, o) => s + (o.totalCents || 0), 0);
      const ordersWithRefund = new Set(
        activeOrders.filter((o) => (o.refundCents || 0) > 0).map((o) => o.id),
      );
      const refundsCents =
        activeOrders.reduce((s, o) => s + (o.refundCents || 0), 0) +
        ws.returns
          .filter(
            (r) =>
              (r.status === 'approved' || r.status === 'received') &&
              !(r.orderId && ordersWithRefund.has(r.orderId)),
          )
          .reduce((s, r) => s + (r.refundCents || 0), 0);
      const netOrdersCents = Math.max(0, revenueCents - refundsCents);
      const expenseCents = ws.expenses.reduce((s, e) => s + (e.amountCents || 0), 0);
      const lowStock = ws.products.filter((p) => p.stockQty <= p.lowStockThreshold);
      const activeCurrency = profile?.currency || 'USD';
      orgContextBlock = [
        `Active Company: ${profile?.companyName || 'Workspace'} (${activeCurrency}, role: ${membership.roleKey})`,
        `Verified Records: ${ws.customers.length} customers, ${ws.products.length} products, ${ws.orders.length} orders, ${ws.expenses.length} expenses, ${ws.tasks.length} tasks, ${ws.shipments.length} shipments, ${ws.knowledgeDocs.length} docs.`,
        `Totals: Gross Orders=${formatMinorUnits(revenueCents, activeCurrency)}, Refunds=${formatMinorUnits(refundsCents, activeCurrency)}, Net Orders=${formatMinorUnits(netOrdersCents, activeCurrency)}, Expenses=${formatMinorUnits(expenseCents, activeCurrency)}.`,
        lowStock.length
          ? `Low Stock Sources: ${lowStock.slice(0, 8).map((p) => `[${p.sku || p.id}] ${p.name} (qty=${p.stockQty})`).join(', ')}`
          : 'Low Stock Sources: None flagged.',
        sampleCount > 0 ? `Note: ${sampleCount} sample/demo records exist and are flagged isSample=true.` : 'Sample records: 0.',
        'Rule: Cite source IDs when referencing records, never fabricate missing metrics, and always require human approval before irreversible or financial mutations.',
      ].join('\n');
    }

    const quota = await consumeAiQuota({ userId: dbUser.id, orgId: verifiedOrgId });
    if (!quota.allowed) {
      res.status(429).json({ error: quota.reason });
      return;
    }

    const combinedContext = [parsed.data.contextSummary, orgContextBlock]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 6000);

    const result = await runLisaChat({
      prompt: parsed.data.prompt,
      history: parsed.data.history,
      modelMode: parsed.data.modelMode,
      language: parsed.data.language,
      contextSummary: combinedContext || undefined,
      attachedDocument: parsed.data.attachedDocument ?? null,
    });

    if (parsed.data.persist !== false) {
      await insertLisaMessage(dbUser.id, {
        orgId: verifiedOrgId,
        role: 'user',
        content: parsed.data.prompt,
      });
      await insertLisaMessage(dbUser.id, {
        orgId: verifiedOrgId,
        role: 'assistant',
        content: result.reply,
        thoughtSummary: result.thoughtSummary,
        modelUsed: result.modelUsed,
        actionsJson:
          result.actions.length > 0 ? JSON.stringify(result.actions) : null,
      });
    }

    res.json({ ...result, quota: { used: quota.userUsed, limit: quota.userLimit } });
  } catch (error) {
    const formatted = formatGeminiError(error);
    console.error('LISA chat error:', error);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/editor/assist', requireAuth, aiEndpointLimit, async (req: AuthRequest, res) => {
  const parsed = editorAssistSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid editor assist payload.' });
    return;
  }

  const instructions: Record<string, string> = {
    summarize: 'Provide a concise 3-bullet summary of the text.',
    polish:
      'Improve clarity, spelling, and tone while keeping the exact meaning. Return only the polished text.',
    translate_hinglish:
      'Rewrite clearly in natural Hinglish (Roman script Hindi + English). Return only the rewritten text.',
    action_items:
      'Extract concrete action items as a clean Markdown checklist (- [ ] ...).',
  };

  try {
    if (!hasGeminiApiKey()) {
      res.status(503).json({ error: 'Gemini API key is not configured. Please check Settings > Secrets.' });
      return;
    }
    const dbUser = await ensureDbUser(req);
    const quota = await consumeAiQuota({ userId: dbUser.id });
    if (!quota.allowed) {
      res.status(429).json({ error: quota.reason });
      return;
    }

    const ai = getGeminiClient();
    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: parsed.data.text,
      system_instruction: instructions[parsed.data.task],
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });
    res.json({
      output: interaction.output_text?.trim() ?? '',
      modelUsed: 'gemini-3.5-flash-lite',
    });
  } catch (error) {
    const formatted = formatGeminiError(error);
    console.error('Editor assist error:', error);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/search/semantic', requireAuth, aiEndpointLimit, async (req: AuthRequest, res) => {
  const parsed = semanticSearchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid search payload.' });
    return;
  }

  const { query, imageBase64, imageMimeType, audioBase64, audioMimeType, items } =
    parsed.data;

  const hasText = query.trim().length > 0;
  const hasImage = Boolean(imageBase64 && imageMimeType);
  const hasAudio = Boolean(audioBase64 && audioMimeType);
  if (!hasText && !hasImage && !hasAudio) {
    res
      .status(400)
      .json({ error: 'Provide text, an image, or an audio clip to search.' });
    return;
  }

  try {
    if (!hasGeminiApiKey()) {
      res.status(503).json({ error: 'Gemini API key is not configured. Please check Settings > Secrets.' });
      return;
    }
    const dbUser = await ensureDbUser(req);
    const quota = await consumeAiQuota({ userId: dbUser.id });
    if (!quota.allowed) {
      res.status(429).json({ error: quota.reason });
      return;
    }

    const queryInput: string | { inlineData: { data: string; mimeType: string } } =
      hasImage && imageBase64 && imageMimeType
        ? { inlineData: { data: imageBase64, mimeType: imageMimeType } }
        : hasAudio && audioBase64 && audioMimeType
          ? { inlineData: { data: audioBase64, mimeType: audioMimeType } }
          : query.trim();

    const cachedMap = new Map<string, number[]>();
    const existingRows = await listEmbeddingsForUser(dbUser.id);
    for (const row of existingRows) {
      try {
        const vec = JSON.parse(row.vectorJson);
        if (Array.isArray(vec)) {
          cachedMap.set(`${row.sourceType}:${row.sourceKey}`, vec);
        }
      } catch {
        // ignore malformed cache
      }
    }

    const toEmbed = items.filter(
      (item) => !cachedMap.has(`${item.sourceType}:${item.sourceKey}`),
    );
    const contentsToEmbed: Array<
      string | { inlineData: { data: string; mimeType: string } }
    > = [queryInput, ...toEmbed.map((i) => `${i.title}\n${i.snippet}`)];

    const vectors = await embedContents(contentsToEmbed);
    const queryVector = vectors[0] ?? [];

    for (let i = 0; i < toEmbed.length; i++) {
      const item = toEmbed[i];
      const vec = vectors[i + 1] ?? [];
      const cacheKey = `${item.sourceType}:${item.sourceKey}`;
      cachedMap.set(cacheKey, vec);
      if (vec.length > 0) {
        void upsertEmbedding(dbUser.id, {
          sourceType: item.sourceType,
          sourceKey: item.sourceKey,
          title: item.title,
          snippet: item.snippet.slice(0, 600),
          vector: vec,
        }).catch(() => {});
      }
    }

    const ranked = items
      .map((item) => {
        const vec = cachedMap.get(`${item.sourceType}:${item.sourceKey}`) ?? [];
        const score = cosineSimilarity(queryVector, vec);
        return {
          ...item,
          score: Number(score.toFixed(4)),
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 12);

    res.json({
      results: ranked,
      modelUsed: 'gemini-embedding-2',
      modality: hasImage ? 'image' : hasAudio ? 'audio' : 'text',
    });
  } catch (error) {
    const formatted = formatGeminiError(error);
    console.error('Semantic search error:', error);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

const docAnalyzeSchema = z.object({
  fileName: z.string().min(1).max(200),
  mimeType: z.string().max(160).optional(),
  base64Data: z.string().min(16).max(Math.ceil((MAX_DOC_ANALYSIS_BYTES * 4) / 3) + 64),
  mode: z.enum(['summary', 'extract', 'qa']).default('summary'),
  question: z.string().max(2000).optional(),
  language: z.enum(['auto', 'en', 'hinglish']).default('auto'),
});

app.post('/api/docs/analyze', requireAuth, aiEndpointLimit, async (req: AuthRequest, res) => {
  const parsed = docAnalyzeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid document analysis payload. Supported: .pdf, .docx, .xlsx, .pptx (up to 20 MB).' });
    return;
  }

  const safeName = sanitizeFilename(parsed.data.fileName);
  const canonicalMime = resolveSupportedDocMime(safeName, parsed.data.mimeType);
  if (!canonicalMime) {
    res.status(400).json({
      error: 'Unsupported file type. Upload a PDF (.pdf), Word (.docx), Excel (.xlsx), or PowerPoint (.pptx) file.',
    });
    return;
  }

  if (parsed.data.mode === 'qa' && !(parsed.data.question ?? '').trim()) {
    res.status(400).json({ error: 'Please enter a question to ask about the document.' });
    return;
  }

  let fileBytes: Buffer;
  try {
    const cleanBase64 = parsed.data.base64Data.replace(/^data:[^;]+;base64,/, '').trim();
    fileBytes = Buffer.from(cleanBase64, 'base64');
  } catch {
    res.status(400).json({ error: 'Invalid base64 document payload.' });
    return;
  }

  if (fileBytes.byteLength === 0 || fileBytes.byteLength > MAX_DOC_ANALYSIS_BYTES) {
    res.status(413).json({
      error: `Document exceeds the maximum allowed size (${Math.round(MAX_DOC_ANALYSIS_BYTES / (1024 * 1024))} MB).`,
    });
    return;
  }

  if (!hasValidDocMagicBytes(fileBytes, canonicalMime)) {
    res.status(400).json({
      error: 'The uploaded file content does not match a valid PDF, DOCX, XLSX, or PPTX file header.',
    });
    return;
  }

  try {
    if (!hasGeminiApiKey()) {
      res.status(503).json({ error: 'Gemini API key is not configured. Please check Settings > Secrets.' });
      return;
    }
    const dbUser = await ensureDbUser(req);
    const quota = await consumeAiQuota({ userId: dbUser.id });
    if (!quota.allowed) {
      res.status(429).json({ error: quota.reason });
      return;
    }

    const result = await analyzeDocumentBuffer({
      fileName: safeName,
      mimeType: canonicalMime,
      bytes: fileBytes,
      mode: parsed.data.mode,
      question: parsed.data.question,
      language: parsed.data.language,
    });
    res.json(result);
  } catch (error) {
    const formatted = formatGeminiError(error);
    console.error('Document analyze error:', error);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

async function startServer() {
  const isProd = process.env['NODE_ENV'] === 'production';

  // Ensure unknown /api/* routes always return JSON 404 instead of SPA index.html
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  logStartupConfigReport();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SHADOW LEGION OS server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
