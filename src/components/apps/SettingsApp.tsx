import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cloud,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Monitor,
  Moon,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  Shield,
  Sun,
} from 'lucide-react';
import type {
  AccentColorId,
  DeviceMode,
  LisaLanguageMode,
  LisaModelMode,
  OSFileNode,
  OSSettings,
  OSUser,
  SyncStatus,
} from '../../types/os.ts';
import {
  authFetch,
  reauthenticateCurrentUser,
  sendResetPasswordEmail,
  sendVerificationToCurrentUser,
  signInWithEmail,
  signUpWithEmail,
} from '../../lib/firebase.ts';
import { WALLPAPERS } from '../../lib/osData.ts';
import { CustomWallpaperManager } from './CustomWallpaperManager.tsx';

interface SettingsAppProps {
  settings: OSSettings;
  files?: OSFileNode[];
  user: OSUser | null;
  deviceMode: DeviceMode;
  syncStatus: SyncStatus;
  lastSavedAt?: string | null;
  workspaceVersion?: number;
  hasConflict?: boolean;
  onUpdateSettings: (patch: Partial<OSSettings>) => void;
  onFileRegistered?: (node: OSFileNode) => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onSyncNow?: () => void;
  onSaveWorkspace?: () => void;
  onRestoreWorkspace?: () => void;
  onResolveConflict?: (choice: 'server' | 'local') => void;
  onResetWorkspace: () => void;
}

const ACCENTS: Array<{ id: AccentColorId; label: string; swatch: string }> = [
  { id: 'sky', label: 'Sky', swatch: 'bg-sky-500' },
  { id: 'emerald', label: 'Emerald', swatch: 'bg-emerald-500' },
  { id: 'amber', label: 'Amber', swatch: 'bg-amber-500' },
  { id: 'slate', label: 'Slate', swatch: 'bg-slate-400' },
];

const SYNC_LABELS: Record<SyncStatus, { label: string; className: string }> = {
  local: { label: 'Local only', className: 'text-slate-500' },
  offline: { label: 'Offline', className: 'text-amber-500' },
  syncing: { label: 'Syncing…', className: 'text-sky-500' },
  synced: { label: 'Synced', className: 'text-emerald-500' },
  error: { label: 'Sync failed', className: 'text-rose-500' },
  conflict: { label: 'Conflict detected', className: 'text-amber-500' },
};

type IntegrationStatus = 'ok' | 'degraded' | 'missing' | 'invalid' | 'optional_unset';
type AcceptanceStatus = 'PASS' | 'PARTIAL' | 'BLOCKED' | 'FAIL' | 'NOT TESTED';
type BlockerCategory = 'none' | 'A' | 'B' | 'C' | 'D';

interface IntegrationHealthItem {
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
}

interface SystemConfigReport {
  environment: 'production' | 'development';
  generatedAt: string;
  overallStatus: 'healthy' | 'degraded' | 'action_required';
  integrations: IntegrationHealthItem[];
  warnings: string[];
}

const ACCEPTANCE_BADGES: Record<AcceptanceStatus, string> = {
  PASS: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  PARTIAL: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  BLOCKED: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  FAIL: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  'NOT TESTED': 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/25',
};

const BLOCKER_CATEGORY_LABELS: Record<Exclude<BlockerCategory, 'none'>, string> = {
  A: 'Category A · Code / Config',
  B: 'Category B · Owner Credential',
  C: 'Category C · Infrastructure',
  D: 'Category D · Physical Device',
};

export const SettingsApp: React.FC<SettingsAppProps> = ({
  settings,
  files = [],
  user,
  deviceMode,
  syncStatus,
  lastSavedAt,
  workspaceVersion = 0,
  hasConflict = false,
  onUpdateSettings,
  onFileRegistered,
  onSignIn,
  onSignOut,
  onSyncNow,
  onSaveWorkspace,
  onRestoreWorkspace,
  onResolveConflict,
  onResetWorkspace,
}) => {
  const [authTab, setAuthTab] = useState<'google' | 'email' | 'reset'>('google');
  const [emailMode, setEmailMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authMessage, setAuthMessage] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [reauthPassword, setReauthPassword] = useState('');
  const [reauthOpen, setReauthOpen] = useState(false);
  const [securityInfo, setSecurityInfo] = useState<{
    masterKeyConfigured: boolean;
    activeKeyVersion: string;
    algorithm: string;
  } | null>(null);
  const [healthReport, setHealthReport] = useState<SystemConfigReport | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);

  const fetchHealthReport = async (runLiveTest = false) => {
    setHealthLoading(true);
    setHealthError(null);
    try {
      const res = await authFetch(
        runLiveTest ? '/api/system/health/test' : '/api/system/health',
        runLiveTest ? { method: 'POST' } : undefined,
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setHealthError(
          body && typeof body.error === 'string'
            ? body.error
            : `Unable to load integration health (HTTP ${res.status}).`,
        );
        return;
      }
      const json = (await res.json()) as SystemConfigReport;
      setHealthReport(json);
    } catch {
      setHealthError('Network error while checking integration health.');
    } finally {
      setHealthLoading(false);
    }
  };

  useEffect(() => {
    if (!user) {
      setSecurityInfo(null);
      setHealthReport(null);
      setHealthError(null);
      return;
    }
    let active = true;
    void authFetch('/api/security/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (active && json) setSecurityInfo(json);
      })
      .catch(() => {});
    setHealthLoading(true);
    setHealthError(null);
    void authFetch('/api/system/health')
      .then(async (r) => {
        if (!active) return;
        if (!r.ok) {
          setHealthError(`Unable to load integration health (HTTP ${r.status}).`);
          return;
        }
        const json = (await r.json()) as SystemConfigReport;
        if (active) setHealthReport(json);
      })
      .catch(() => {
        if (active) setHealthError('Network error while checking integration health.');
      })
      .finally(() => {
        if (active) setHealthLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthMessage(null);
    try {
      if (emailMode === 'signup') {
        await signUpWithEmail(email, password, displayName);
        setAuthMessage({
          tone: 'ok',
          text: 'Account created. Verification email sent if enabled in Firebase Console.',
        });
      } else {
        await signInWithEmail(email, password);
        setAuthMessage({ tone: 'ok', text: 'Signed in successfully.' });
      }
      setPassword('');
    } catch (err) {
      setAuthMessage({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Authentication failed.',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthMessage(null);
    try {
      await sendResetPasswordEmail(email);
      setAuthMessage({
        tone: 'ok',
        text: 'Password reset link sent to your email address.',
      });
    } catch (err) {
      setAuthMessage({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Unable to send reset email.',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSendVerification = async () => {
    setAuthBusy(true);
    setAuthMessage(null);
    try {
      await sendVerificationToCurrentUser();
      setAuthMessage({ tone: 'ok', text: 'Verification email sent.' });
    } catch (err) {
      setAuthMessage({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Could not send verification email.',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleReauthAndReset = async () => {
    setAuthBusy(true);
    setAuthMessage(null);
    try {
      await reauthenticateCurrentUser(reauthPassword || undefined);
      setReauthOpen(false);
      setReauthPassword('');
      onResetWorkspace();
      setAuthMessage({ tone: 'ok', text: 'Identity verified. Sample files reset.' });
    } catch (err) {
      setAuthMessage({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Reauthentication failed.',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const syncBadge = SYNC_LABELS[syncStatus] ?? SYNC_LABELS.local;

  return (
    <div className="h-full overflow-y-auto os-scroll bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4 sm:p-6">
      <div className="max-w-2xl mx-auto space-y-8">
        <div>
          <h2 className="font-display text-xl font-semibold">Settings</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Personalize SHADOW LEGION OS, manage account security, and control workspace recovery across devices.
          </p>
        </div>

        {/* Account & Sync */}
        <section className="space-y-4 pt-4 border-t border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Account & Cloud Recovery</h3>
            <span className={`text-xs font-medium ${syncBadge.className}`}>
              {syncBadge.label}
              {workspaceVersion > 0 ? ` · v${workspaceVersion}` : ''}
            </span>
          </div>

          {hasConflict && onResolveConflict && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-amber-700 dark:text-amber-300">
                <AlertTriangle size={14} />
                Workspace version conflict detected
              </div>
              <p className="text-slate-600 dark:text-slate-300">
                A newer desktop layout was saved on another session. Choose which layout to keep without silently losing changes.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onResolveConflict('server')}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-medium"
                >
                  Keep server layout
                </button>
                <button
                  type="button"
                  onClick={() => onResolveConflict('local')}
                  className="px-3 py-1.5 rounded-lg border border-amber-500/50 font-medium hover:bg-amber-500/10"
                >
                  Save my local layout
                </button>
              </div>
            </div>
          )}

          {authMessage && (
            <div
              className={`rounded-xl px-3 py-2 text-xs border ${
                authMessage.tone === 'ok'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              {authMessage.text}
            </div>
          )}

          {user ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-4 py-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-slate-200 dark:bg-slate-800 flex items-center justify-center overflow-hidden shrink-0">
                    {user.photoURL ? (
                      <img
                        src={user.photoURL}
                        alt={user.displayName ?? user.email}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Cloud size={18} className="text-slate-500" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">
                      {user.displayName || user.email}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
                      <span className="truncate">{user.email}</span>
                      {user.emailVerified ? (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                          <CheckCircle2 size={12} /> Verified
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={authBusy}
                          onClick={() => void handleSendVerification()}
                          className="text-amber-600 dark:text-amber-400 underline font-medium"
                        >
                          Verify email
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="min-h-[38px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <LogOut size={14} />
                  Sign out
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onSyncNow && (
                  <button
                    type="button"
                    onClick={onSyncNow}
                    className="min-h-[36px] px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <RefreshCw size={13} />
                    Sync Now
                  </button>
                )}
                {onSaveWorkspace && (
                  <button
                    type="button"
                    onClick={onSaveWorkspace}
                    className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <Save size={13} />
                    Save Workspace
                  </button>
                )}
                {onRestoreWorkspace && (
                  <button
                    type="button"
                    onClick={onRestoreWorkspace}
                    className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <RotateCcw size={13} />
                    Restore Previous Session
                  </button>
                )}
              </div>
              {lastSavedAt && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Last saved: {new Date(lastSavedAt).toLocaleString()}
                </p>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 w-fit">
                <button
                  type="button"
                  onClick={() => setAuthTab('google')}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                    authTab === 'google'
                      ? 'bg-white dark:bg-slate-800 shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  Google
                </button>
                <button
                  type="button"
                  onClick={() => setAuthTab('email')}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                    authTab === 'email'
                      ? 'bg-white dark:bg-slate-800 shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  Email & Password
                </button>
                <button
                  type="button"
                  onClick={() => setAuthTab('reset')}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                    authTab === 'reset'
                      ? 'bg-white dark:bg-slate-800 shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  Reset Password
                </button>
              </div>

              {authTab === 'google' && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Sign in to restore your desktop layout, authorized companies, files, and LISA history across devices.
                  </p>
                  <button
                    type="button"
                    onClick={onSignIn}
                    className="min-h-[40px] px-4 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium"
                  >
                    Sign in with Google
                  </button>
                </div>
              )}

              {authTab === 'email' && (
                <form onSubmit={(e) => void handleEmailAuth(e)} className="space-y-3">
                  <div className="flex gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => setEmailMode('signin')}
                      className={emailMode === 'signin' ? 'font-semibold text-sky-500 underline' : 'text-slate-500'}
                    >
                      Sign in
                    </button>
                    <button
                      type="button"
                      onClick={() => setEmailMode('signup')}
                      className={emailMode === 'signup' ? 'font-semibold text-sky-500 underline' : 'text-slate-500'}
                    >
                      Create account
                    </button>
                  </div>
                  {emailMode === 'signup' && (
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Full name"
                      className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-xs"
                    />
                  )}
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-xs"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password (min 6 characters)"
                    className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-xs"
                  />
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="min-h-[38px] px-4 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <Mail size={13} />
                    {emailMode === 'signup' ? 'Create account & send verification' : 'Sign in'}
                  </button>
                  <p className="text-[11px] text-slate-500">
                    Passwords are handled exclusively by Firebase Authentication and never stored in browser storage or app tables.
                  </p>
                </form>
              )}

              {authTab === 'reset' && (
                <form onSubmit={(e) => void handlePasswordReset(e)} className="space-y-3">
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Account email address"
                    className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-xs"
                  />
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="min-h-[38px] px-4 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <KeyRound size={13} />
                    Send reset email
                  </button>
                </form>
              )}

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-2">
                {onSaveWorkspace && (
                  <button
                    type="button"
                    onClick={onSaveWorkspace}
                    className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs inline-flex items-center gap-1.5"
                  >
                    <Save size={12} /> Save local layout
                  </button>
                )}
                {onRestoreWorkspace && (
                  <button
                    type="button"
                    onClick={onRestoreWorkspace}
                    className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs inline-flex items-center gap-1.5"
                  >
                    <RotateCcw size={12} /> Restore previous session
                  </button>
                )}
              </div>
            </div>
          )}

          {securityInfo && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 text-xs space-y-1">
              <div className="flex items-center gap-2 font-semibold">
                <Lock size={13} className="text-sky-500" />
                Backup Encryption Status
              </div>
              <div className="text-slate-600 dark:text-slate-400">
                Cipher: {securityInfo.algorithm} envelope encryption · Key version: {securityInfo.activeKeyVersion}
              </div>
              <div className={securityInfo.masterKeyConfigured ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                {securityInfo.masterKeyConfigured
                  ? 'Persistent server master key configured (WORKSPACE_MASTER_KEY).'
                  : 'Set WORKSPACE_MASTER_KEY in server Secrets for persistent backups across restarts.'}
              </div>
            </div>
          )}

          {user && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5 text-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  <Server size={14} className="text-sky-500" />
                  System Health &amp; Blocker Resolution Center
                  {healthReport && (
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-medium ${
                        healthReport.overallStatus === 'healthy'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                          : healthReport.overallStatus === 'action_required'
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                      }`}
                    >
                      {healthReport.overallStatus === 'healthy'
                        ? 'Healthy'
                        : healthReport.overallStatus === 'action_required'
                          ? 'Action required'
                          : 'Degraded'}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={healthLoading}
                    onClick={() => void fetchHealthReport(false)}
                    className="min-h-[30px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200/70 dark:hover:bg-slate-800 inline-flex items-center gap-1 text-[11px] font-medium disabled:opacity-60"
                  >
                    Refresh
                  </button>
                  <button
                    type="button"
                    disabled={healthLoading}
                    onClick={() => void fetchHealthReport(true)}
                    className="min-h-[30px] px-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white inline-flex items-center gap-1.5 text-[11px] font-medium disabled:opacity-60"
                  >
                    <RefreshCw size={12} className={healthLoading ? 'animate-spin' : ''} />
                    Retry Connection Test
                  </button>
                </div>
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Owner/admin diagnostic view. Secret values are never exposed or entered in the browser.
              </p>

              {healthError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-2 text-rose-700 dark:text-rose-300 text-[11px]">
                  {healthError}
                </div>
              )}

              {healthReport && (
                <div className="space-y-2">
                  {healthReport.integrations.map((item) => {
                    const badgeClass =
                      ACCEPTANCE_BADGES[item.acceptanceStatus] ?? ACCEPTANCE_BADGES['NOT TESTED'];
                    const catLabel =
                      item.blockerCategory !== 'none'
                        ? BLOCKER_CATEGORY_LABELS[item.blockerCategory]
                        : null;
                    return (
                      <div
                        key={item.id}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-2.5 space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-800 dark:text-slate-100">
                              {item.name}
                            </span>
                            {catLabel && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[10px] text-slate-600 dark:text-slate-300">
                                {catLabel}
                              </span>
                            )}
                          </div>
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${badgeClass}`}>
                            {item.acceptanceStatus}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                          {item.summary}
                        </p>
                        {item.lastError && item.acceptanceStatus !== 'PASS' && (
                          <div className="rounded bg-rose-500/10 border border-rose-500/25 px-2 py-1 text-[10px] text-rose-700 dark:text-rose-300">
                            Error: {item.lastError}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                          <span>Service: {item.service}</span>
                          <span>Configure in: {item.configureIn}</span>
                          {item.lastTestedAt && (
                            <span>Last test: {new Date(item.lastTestedAt).toLocaleString()}</span>
                          )}
                          {item.lastSuccessAt && (
                            <span>Last success: {new Date(item.lastSuccessAt).toLocaleString()}</span>
                          )}
                        </div>
                        {item.envVars.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {item.envVars.map((envName) => (
                              <code
                                key={envName}
                                className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[10px] text-slate-700 dark:text-slate-300"
                              >
                                {envName}
                              </code>
                            ))}
                          </div>
                        )}
                        {item.setupSteps.length > 0 && item.acceptanceStatus !== 'PASS' && (
                          <details className="pt-1">
                            <summary className="cursor-pointer text-[10px] font-medium text-sky-600 dark:text-sky-400 hover:underline">
                              Setup instructions ({item.setupSteps.length} steps)
                            </summary>
                            <ol className="mt-1 list-decimal pl-4 space-y-0.5 text-[10px] text-slate-600 dark:text-slate-400">
                              {item.setupSteps.map((step, i) => (
                                <li key={i}>{step}</li>
                              ))}
                            </ol>
                          </details>
                        )}
                      </div>
                    );
                  })}
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 pt-0.5">
                    Environment: {healthReport.environment} · Checked: {new Date(healthReport.generatedAt).toLocaleString()}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Appearance */}
        <section className="space-y-4 pt-4 border-t border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold">Appearance</h3>

          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium">Theme mode</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Switch between dark and light workspaces.
              </div>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => onUpdateSettings({ theme: 'dark' })}
                className={`min-h-[36px] px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 ${
                  settings.theme === 'dark'
                    ? 'bg-slate-800 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Moon size={13} />
                Dark
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ theme: 'light' })}
                className={`min-h-[36px] px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 ${
                  settings.theme === 'light'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                <Sun size={13} />
                Light
              </button>
            </div>
          </div>

          <div>
            <div className="text-sm font-medium mb-2.5">Wallpaper</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {WALLPAPERS.map((wp) => {
                const selected = settings.wallpaperId === wp.id;
                return (
                  <button
                    key={wp.id}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        wallpaperId: wp.id,
                        theme: wp.themeHint,
                      })
                    }
                    className={`relative rounded-xl overflow-hidden border-2 text-left transition-colors ${
                      selected
                        ? 'border-sky-500'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-400'
                    }`}
                  >
                    <div
                      className="h-24 w-full bg-slate-900"
                      style={{ backgroundImage: wp.fallbackGradient }}
                    >
                      <img
                        src={wp.src}
                        alt={wp.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="px-2.5 py-2 flex items-center justify-between text-xs bg-white dark:bg-slate-900">
                      <span className="font-medium truncate">{wp.name}</span>
                      {selected && <Check size={14} className="text-sky-500 shrink-0" />}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <CustomWallpaperManager
            current={settings.customWallpaper}
            files={files}
            ownerId={user?.uid ?? null}
            onFileRegistered={onFileRegistered}
            onApply={(customWallpaper) => onUpdateSettings({ customWallpaper })}
          />

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="text-sm font-medium">Accent color</div>
            <div className="flex items-center gap-2">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onUpdateSettings({ accentColor: a.id })}
                  className={`min-h-[38px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-2 ${
                    settings.accentColor === a.id
                      ? 'border-sky-500 bg-sky-500/10'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <span className={`w-3 h-3 rounded-full ${a.swatch}`} />
                  {a.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* LISA AI Defaults */}
        <section className="space-y-4 pt-4 border-t border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold">LISA Assistant</h3>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium">Default model mode</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Choose speed for quick commands or deeper reasoning for complex problems.
              </div>
            </div>
            <select
              value={settings.lisaModel}
              onChange={(e) =>
                onUpdateSettings({ lisaModel: e.target.value as LisaModelMode })
              }
              className="min-h-[40px] px-3 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs"
            >
              <option value="flash-lite">Flash Lite (Fast)</option>
              <option value="helium">Helium (Balanced)</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium">Language preference</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                English, Hinglish, or automatic matching.
              </div>
            </div>
            <select
              value={settings.lisaLanguage}
              onChange={(e) =>
                onUpdateSettings({
                  lisaLanguage: e.target.value as LisaLanguageMode,
                })
              }
              className="min-h-[40px] px-3 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs"
            >
              <option value="auto">Auto (English & Hinglish)</option>
              <option value="en">English</option>
              <option value="hinglish">Hinglish</option>
            </select>
          </div>
        </section>

        {/* Accessibility */}
        <section className="space-y-4 pt-4 border-t border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold">Accessibility & Display</h3>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="text-sm font-medium">Text size</div>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900">
              {(['compact', 'normal', 'large'] as const).map((scale) => (
                <button
                  key={scale}
                  type="button"
                  onClick={() => onUpdateSettings({ fontScale: scale })}
                  className={`min-h-[34px] px-3 rounded-md text-xs font-medium capitalize ${
                    settings.fontScale === scale
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  {scale}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <div className="text-sm font-medium">Reduce motion</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Minimize window transitions and animations.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.reducedMotion}
              onChange={(e) =>
                onUpdateSettings({ reducedMotion: e.target.checked })
              }
              className="w-5 h-5 accent-sky-500"
            />
          </label>
        </section>

        {/* About & Privacy */}
        <section className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2 text-slate-800 dark:text-slate-200 font-semibold text-sm">
            <Monitor size={15} />
            Active Layout: {deviceMode.charAt(0).toUpperCase() + deviceMode.slice(1)}
          </div>
          <div className="flex items-start gap-2 leading-relaxed">
            <Shield size={15} className="shrink-0 mt-0.5 text-sky-500" />
            <span>
              SHADOW LEGION OS runs inside your browser sandbox. Cloud backups use envelope encryption with integrity hashes, and sensitive actions require reauthentication when signed in.
            </span>
          </div>
          <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
            <span>SHADOW LEGION OS · Developed by SHADOW LEGION</span>
            {user ? (
              <button
                type="button"
                onClick={() => setReauthOpen((v) => !v)}
                className="text-rose-500 hover:underline font-medium"
              >
                Reset sample files
              </button>
            ) : (
              <button
                type="button"
                onClick={onResetWorkspace}
                className="text-rose-500 hover:underline font-medium"
              >
                Reset sample files
              </button>
            )}
          </div>
          {reauthOpen && user && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3 space-y-2">
              <p className="text-rose-600 dark:text-rose-400 font-medium">
                Reauthenticate before resetting workspace files
              </p>
              {user.providerIds?.includes('password') && (
                <input
                  type="password"
                  value={reauthPassword}
                  onChange={(e) => setReauthPassword(e.target.value)}
                  placeholder="Confirm your password"
                  className="w-full min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-xs"
                />
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void handleReauthAndReset()}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium"
                >
                  Verify & Reset
                </button>
                <button
                  type="button"
                  onClick={() => setReauthOpen(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
