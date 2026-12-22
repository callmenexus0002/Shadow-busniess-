/**
 * Server-side environment validation & Blocker Resolution Center diagnostics.
 * STRICT SECURITY RULE:
 *   NEVER return, log, or embed actual secret values in any report or HTTP response.
 *   Only boolean presence, validation state, provider names, and remediation guidance are exposed.
 */
import { isDevEphemeralFallbackActive, isProductionEnv, validateMasterKeyConfig } from './encryption.ts';
import { cleanEnvSecret, getSearchProviderStatus } from './searchProvider.ts';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

export type IntegrationStatus = 'ok' | 'degraded' | 'missing' | 'invalid' | 'optional_unset';
export type AcceptanceStatus = 'PASS' | 'PARTIAL' | 'BLOCKED' | 'FAIL' | 'NOT TESTED';
export type BlockerCategory = 'none' | 'A' | 'B' | 'C' | 'D';

export interface ServiceProbeRecord {
  lastTestedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
}

const probeHistory = new Map<string, ServiceProbeRecord>();

export function recordHealthProbe(
  serviceId: string,
  ok: boolean,
  error?: string | null,
): void {
  const now = new Date().toISOString();
  const prev = probeHistory.get(serviceId);
  probeHistory.set(serviceId, {
    lastTestedAt: now,
    lastSuccessAt: ok ? now : (prev?.lastSuccessAt ?? null),
    lastError: ok ? null : (error ? error.slice(0, 320) : 'Check failed'),
  });
}

function getProbeRecord(serviceId: string): ServiceProbeRecord {
  return (
    probeHistory.get(serviceId) ?? {
      lastTestedAt: null,
      lastSuccessAt: null,
      lastError: null,
    }
  );
}

export interface IntegrationHealthItem {
  id:
    | 'database'
    | 'firebase'
    | 'gemini'
    | 'search'
    | 'encryption'
    | 'download_proxy'
    | 'physical_devices';
  name: string;
  status: IntegrationStatus;
  acceptanceStatus: AcceptanceStatus;
  blockerCategory: BlockerCategory;
  configured: boolean;
  required: boolean;
  summary: string;
  envVars: string[];
  service: string;
  configureIn: string;
  restartRequired: boolean;
  lastTestedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  setupSteps: string[];
  details?: Record<string, boolean | string | number | null>;
}

export interface SystemConfigReport {
  environment: 'production' | 'development';
  generatedAt: string;
  overallStatus: 'healthy' | 'degraded' | 'action_required';
  integrations: IntegrationHealthItem[];
  warnings: string[];
}

export function buildDatabaseConfigItem(dbCheck?: { ok: boolean; error?: string }): IntegrationHealthItem {
  const hasSqlParts = Boolean(
    cleanEnvSecret(process.env['SQL_HOST']) &&
      cleanEnvSecret(process.env['SQL_DB_NAME']) &&
      cleanEnvSecret(process.env['SQL_USER']),
  );

  if (dbCheck) {
    recordHealthProbe('database', dbCheck.ok, dbCheck.ok ? null : (dbCheck.error || 'Database ping failed'));
  }
  const probe = getProbeRecord('database');

  if (!hasSqlParts) {
    return {
      id: 'database',
      name: 'Cloud SQL (PostgreSQL)',
      status: 'missing',
      acceptanceStatus: 'BLOCKED',
      blockerCategory: 'C',
      configured: false,
      required: true,
      summary: 'No Cloud SQL connection settings found (set SQL_HOST, SQL_DB_NAME, SQL_USER, and SQL_PASSWORD).',
      envVars: ['SQL_HOST', 'SQL_DB_NAME', 'SQL_USER', 'SQL_PASSWORD'],
      service: 'Cloud SQL (PostgreSQL)',
      configureIn: 'AI Studio Cloud SQL / Server Environment',
      restartRequired: true,
      ...probe,
      setupSteps: [
        'Provision or attach the Cloud SQL PostgreSQL instance in AI Studio.',
        'Verify SQL_HOST, SQL_DB_NAME, SQL_USER, and SQL_PASSWORD are injected into the server runtime.',
        'Restart the server and click Retry Connection Test.',
      ],
      details: { hasSqlParts },
    };
  }

  if (dbCheck && !dbCheck.ok) {
    return {
      id: 'database',
      name: 'Cloud SQL (PostgreSQL)',
      status: 'invalid',
      acceptanceStatus: 'FAIL',
      blockerCategory: 'C',
      configured: true,
      required: true,
      summary: 'Cloud SQL credentials are present, but the live health check failed.',
      envVars: ['SQL_HOST', 'SQL_DB_NAME', 'SQL_USER', 'SQL_PASSWORD'],
      service: 'Cloud SQL (PostgreSQL)',
      configureIn: 'AI Studio Cloud SQL / Server Environment',
      restartRequired: true,
      ...probe,
      setupSteps: [
        'Verify the Cloud SQL instance is running and reachable from the server socket.',
        'Confirm SQL_USER and SQL_PASSWORD match the active database instance.',
        'Click Retry Connection Test after restarting.',
      ],
      details: { hasSqlParts, livePingOk: false },
    };
  }

  return {
    id: 'database',
    name: 'Cloud SQL (PostgreSQL)',
    status: 'ok',
    acceptanceStatus: dbCheck?.ok ? 'PASS' : 'PARTIAL',
    blockerCategory: 'none',
    configured: true,
    required: true,
    summary: dbCheck?.ok
      ? 'Connected to Cloud SQL (PostgreSQL) via live SELECT 1 check.'
      : 'Configured via Cloud SQL parameters (SQL_HOST/SQL_DB_NAME/SQL_USER).',
    envVars: ['SQL_HOST', 'SQL_DB_NAME', 'SQL_USER', 'SQL_PASSWORD'],
    service: 'Cloud SQL (PostgreSQL)',
    configureIn: 'AI Studio Cloud SQL / Server Environment',
    restartRequired: true,
    ...probe,
    setupSteps: [],
    details: { hasSqlParts, livePingOk: dbCheck?.ok ?? null },
  };
}

export function buildFirebaseConfigItem(): IntegrationHealthItem {
  const projectId = typeof firebaseConfig?.projectId === 'string' ? firebaseConfig.projectId.trim() : '';
  const authDomain = typeof firebaseConfig?.authDomain === 'string' ? firebaseConfig.authDomain.trim() : '';
  const configured = Boolean(projectId && authDomain);
  recordHealthProbe('firebase', configured, configured ? null : 'Missing projectId or authDomain in firebase-applet-config.json');
  const probe = getProbeRecord('firebase');

  return {
    id: 'firebase',
    name: 'Firebase Authentication',
    status: configured ? 'ok' : 'missing',
    acceptanceStatus: configured ? 'PASS' : 'BLOCKED',
    blockerCategory: configured ? 'none' : 'C',
    configured,
    required: true,
    summary: configured
      ? `Project "${projectId}" configured for Google/Email sign-in and server ID token verification.`
      : 'firebase-applet-config.json is missing projectId or authDomain.',
    envVars: ['firebase-applet-config.json'],
    service: 'Firebase Authentication',
    configureIn: 'AI Studio Firebase Integration / Firebase Console',
    restartRequired: true,
    ...probe,
    setupSteps: configured
      ? []
      : [
          'Link Firebase Authentication in AI Studio.',
          'Add your dev and production hostnames to Authorized Domains in Firebase Console.',
        ],
    details: { projectId: projectId || null, hasAuthDomain: Boolean(authDomain) },
  };
}

export function buildGeminiConfigItem(): IntegrationHealthItem {
  const configured = Boolean(cleanEnvSecret(process.env['GEMINI_API_KEY']));
  const probe = getProbeRecord('gemini');
  return {
    id: 'gemini',
    name: 'LISA AI (Gemini API)',
    status: configured ? 'ok' : 'missing',
    acceptanceStatus: configured ? (probe.lastError ? 'FAIL' : 'PARTIAL') : 'BLOCKED',
    blockerCategory: configured ? (probe.lastError ? 'B' : 'none') : 'B',
    configured,
    required: false,
    summary: configured
      ? 'GEMINI_API_KEY is configured server-side for LISA chat, document analysis, semantic embeddings, and grounded search answers.'
      : 'GEMINI_API_KEY is unset or a placeholder. LISA chat, document analysis, AI search answers, and embeddings require it.',
    envVars: ['GEMINI_API_KEY'],
    service: 'Google Gemini API',
    configureIn: 'Settings > Secrets',
    restartRequired: true,
    ...probe,
    setupSteps: [
      'Generate or select a Gemini API key in Google AI Studio.',
      'Save it as GEMINI_API_KEY in Settings > Secrets.',
      'Restart the server, then send a test prompt in LISA or click Retry Connection Test.',
    ],
    details: { keyPresent: configured },
  };
}

export function buildSearchConfigItem(): IntegrationHealthItem {
  const status = getSearchProviderStatus();
  const preferred = String(process.env['SEARCH_PROVIDER'] ?? 'auto').trim().toLowerCase() || 'auto';
  const anyPresent = Boolean(
    status.envPresence?.GOOGLE_SEARCH_API_KEY ||
      status.envPresence?.BRAVE_SEARCH_API_KEY ||
      status.envPresence?.SERPER_API_KEY,
  );

  if (status.validated === true) {
    recordHealthProbe('search', true, null);
  } else if (status.validated === false && anyPresent) {
    recordHealthProbe('search', false, status.validationError || 'All configured search keys were rejected');
  }
  const probe = getProbeRecord('search');

  let health: IntegrationStatus = 'optional_unset';
  let acceptanceStatus: AcceptanceStatus = 'BLOCKED';
  let blockerCategory: BlockerCategory = 'B';
  let summary = status.setupMessage || 'No web search provider configured. External search fallbacks remain active.';

  if (status.configured) {
    if (status.validated === true) {
      health = 'ok';
      acceptanceStatus = 'PASS';
      blockerCategory = 'none';
      summary = `Active provider: ${status.displayName} (live validation passed).`;
    } else if (status.validated === false) {
      health = 'invalid';
      acceptanceStatus = 'BLOCKED';
      blockerCategory = 'B';
      summary = status.validationError || `${status.displayName} credentials failed live validation.`;
    } else {
      health = 'degraded';
      acceptanceStatus = 'PARTIAL';
      blockerCategory = 'B';
      summary = `Configured (${status.displayName}); run Retry Connection Test to verify live credentials.`;
    }
  } else if (anyPresent) {
    health = 'degraded';
    acceptanceStatus = 'BLOCKED';
    blockerCategory = 'B';
    summary = status.setupMessage || 'Partial search provider configuration detected.';
  }

  return {
    id: 'search',
    name: 'Smart Web Search',
    status: health,
    acceptanceStatus,
    blockerCategory,
    configured: status.configured,
    required: false,
    summary,
    envVars: [
      'SEARCH_PROVIDER',
      'GOOGLE_SEARCH_API_KEY',
      'GOOGLE_SEARCH_CX',
      'BRAVE_SEARCH_API_KEY',
      'SERPER_API_KEY',
    ],
    service: 'Google Custom Search / Brave Search / Serper',
    configureIn: 'Settings > Secrets',
    restartRequired: true,
    ...probe,
    setupSteps: [
      'Google Custom Search: create a Google Cloud API key (enable Custom Search API) and a Programmable Search Engine ID (CX).',
      'Or Brave Search: generate a subscription token at api.search.brave.com and store it as BRAVE_SEARCH_API_KEY.',
      'Or Serper: generate a key at serper.dev and store it as SERPER_API_KEY.',
      'Save valid key(s) in Settings > Secrets, restart the server, and click Retry Connection Test.',
      'Note: Verified external search links remain functional even without API keys.',
    ],
    details: {
      preferredMode: preferred,
      activeProvider: status.provider,
      validated: status.validated ?? null,
      hasGoogleKey: Boolean(status.envPresence?.GOOGLE_SEARCH_API_KEY),
      hasGoogleCx: Boolean(status.envPresence?.GOOGLE_SEARCH_CX),
      hasBraveKey: Boolean(status.envPresence?.BRAVE_SEARCH_API_KEY),
      hasSerperKey: Boolean(status.envPresence?.SERPER_API_KEY),
    },
  };
}

export function buildEncryptionConfigItem(): IntegrationHealthItem {
  const check = validateMasterKeyConfig();
  const ephemeral = isDevEphemeralFallbackActive();
  const prod = isProductionEnv();

  let status: IntegrationStatus = 'ok';
  let acceptanceStatus: AcceptanceStatus = 'PASS';
  let blockerCategory: BlockerCategory = 'none';
  let summary = 'Persistent AES-256-GCM master key (WORKSPACE_MASTER_KEY) is configured and valid.';

  if (!check.valid) {
    status = check.code === 'MASTER_KEY_INVALID' ? 'invalid' : 'missing';
    acceptanceStatus = 'BLOCKED';
    blockerCategory = 'B';
    summary = check.warning || 'WORKSPACE_MASTER_KEY is missing or invalid.';
  } else if (ephemeral) {
    status = 'degraded';
    acceptanceStatus = 'PARTIAL';
    blockerCategory = 'B';
    summary =
      'Running in non-production with an ephemeral key. Data encrypted now cannot be decrypted after restart. Set WORKSPACE_MASTER_KEY (16+ chars) in Secrets.';
  }

  recordHealthProbe('encryption', check.valid && !ephemeral, check.valid ? (ephemeral ? 'Using ephemeral dev key' : null) : summary);
  const probe = getProbeRecord('encryption');

  return {
    id: 'encryption',
    name: 'Encrypted Cloud Storage & Backups',
    status,
    acceptanceStatus,
    blockerCategory,
    configured: check.configured,
    required: prod,
    summary,
    envVars: [
      'WORKSPACE_MASTER_KEY',
      'WORKSPACE_MASTER_KEY_VERSION',
      'WORKSPACE_MASTER_KEY_PREVIOUS',
      'WORKSPACE_MASTER_KEY_PREVIOUS_VERSION',
    ],
    service: 'Server-side AES-256-GCM Envelope Encryption',
    configureIn: 'Settings > Secrets',
    restartRequired: true,
    ...probe,
    setupSteps: [
      'Generate a random secret string of at least 32 characters (never reuse passwords).',
      'Store it as WORKSPACE_MASTER_KEY in Settings > Secrets.',
      'When rotating later, move the old key to WORKSPACE_MASTER_KEY_PREVIOUS first so existing backups stay decryptable.',
      'Restart the server and click Retry Connection Test.',
    ],
    details: {
      masterKeyConfigured: check.configured,
      masterKeyValid: check.valid,
      ephemeralDevFallback: ephemeral,
      productionEnforced: prod,
    },
  };
}

export function buildDownloadProxyConfigItem(): IntegrationHealthItem {
  const raw = Number(process.env['BROWSER_MAX_DOWNLOAD_BYTES'] ?? 15 * 1024 * 1024);
  const effectiveBytes =
    Number.isFinite(raw) && raw >= 1024 * 1024 ? Math.min(25 * 1024 * 1024, Math.floor(raw)) : 15 * 1024 * 1024;
  recordHealthProbe('download_proxy', true, null);
  const probe = getProbeRecord('download_proxy');

  return {
    id: 'download_proxy',
    name: 'Hardened Download Proxy',
    status: 'ok',
    acceptanceStatus: 'PASS',
    blockerCategory: 'none',
    configured: true,
    required: false,
    summary: `Enabled with IP-pinned filtering, redirect validation, executable blocking, and ${Math.round(effectiveBytes / (1024 * 1024))} MB max file size.`,
    envVars: ['BROWSER_MAX_DOWNLOAD_BYTES'],
    service: 'Built-in Server Download Proxy',
    configureIn: 'Settings > Secrets (optional)',
    restartRequired: true,
    ...probe,
    setupSteps: [],
    details: { maxBytes: effectiveBytes },
  };
}

export function buildPhysicalDevicesItem(): IntegrationHealthItem {
  return {
    id: 'physical_devices',
    name: 'Physical Device & Cross-Device Sync QA',
    status: 'optional_unset',
    acceptanceStatus: 'NOT TESTED',
    blockerCategory: 'D',
    configured: false,
    required: false,
    summary: 'Real Android/iOS touch gestures, reload persistence, and two-device cloud sync require manual testing on actual devices.',
    envVars: [],
    service: 'Real Browser / Mobile Hardware QA',
    configureIn: 'Manual Verification Checklist',
    restartRequired: false,
    lastTestedAt: null,
    lastSuccessAt: null,
    lastError: null,
    setupSteps: [
      'Open the Shared App URL on an Android phone and a desktop browser signed into the same account.',
      'Upload an image/PDF in Files on desktop, reload the page, and confirm it persists.',
      'Click Sync Now on both devices and confirm workspace settings and authorized company records match.',
      'Test window switching, Downloads, Browser, and Business Center forms on a narrow mobile viewport.',
    ],
  };
}

export function buildSystemConfigReport(opts?: {
  dbCheck?: { ok: boolean; error?: string };
}): SystemConfigReport {
  const integrations = [
    buildDatabaseConfigItem(opts?.dbCheck),
    buildFirebaseConfigItem(),
    buildGeminiConfigItem(),
    buildSearchConfigItem(),
    buildEncryptionConfigItem(),
    buildDownloadProxyConfigItem(),
    buildPhysicalDevicesItem(),
  ];

  const warnings: string[] = [];
  for (const item of integrations) {
    if (item.acceptanceStatus === 'FAIL' || (item.required && item.acceptanceStatus === 'BLOCKED')) {
      warnings.push(`[${item.name}] ${item.summary}`);
    } else if (item.acceptanceStatus === 'BLOCKED' && item.id !== 'physical_devices') {
      warnings.push(`[${item.name}] ${item.summary}`);
    } else if (item.status === 'degraded') {
      warnings.push(`[${item.name}] ${item.summary}`);
    }
  }

  const hasCriticalFailure = integrations.some(
    (i) =>
      i.acceptanceStatus === 'FAIL' ||
      (i.required && i.acceptanceStatus === 'BLOCKED') ||
      (i.id === 'encryption' && i.status === 'invalid'),
  );
  const hasDegraded = integrations.some(
    (i) =>
      i.id !== 'physical_devices' &&
      (i.status === 'degraded' || i.status === 'invalid' || i.status === 'missing'),
  );

  return {
    environment: isProductionEnv() ? 'production' : 'development',
    generatedAt: new Date().toISOString(),
    overallStatus: hasCriticalFailure ? 'action_required' : hasDegraded ? 'degraded' : 'healthy',
    integrations,
    warnings,
  };
}

export function logStartupConfigReport(): SystemConfigReport {
  const report = buildSystemConfigReport();
  const statusLine = report.integrations
    .filter((i) => i.id !== 'physical_devices')
    .map((i) => `${i.id}=${i.acceptanceStatus}`)
    .join(' | ');
  console.log(`[SHADOW LEGION OS] Startup Config (${report.environment}): ${statusLine}`);
  for (const w of report.warnings) {
    console.warn(`[SHADOW LEGION OS] Config Notice: ${w}`);
  }
  return report;
}
