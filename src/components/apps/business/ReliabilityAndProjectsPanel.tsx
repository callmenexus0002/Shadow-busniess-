import React, { useEffect, useState } from 'react';
import {
  Archive,
  Bot,
  CheckCircle2,
  Download,
  FolderKanban,
  Lock,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  UserCog,
} from 'lucide-react';
import type {
  OrgBackupMeta,
  OrgProject,
  OrgRoleKey,
  OrganizationSummary,
  WorkMode,
} from '../../../types/enterprise.ts';
import { authFetch } from '../../../lib/firebase.ts';
import { encryptExportWithPassphrase } from '../../../lib/clientCrypto.ts';
import {
  formatMinorUnits,
  getCurrencyDecimals,
  majorToMinorUnits,
} from '../../../lib/internationalCurrency.ts';
import { SOFT_DELETE_RETENTION_DAYS } from '../../../lib/startupLifecycle.ts';

export const WorkModeToggle: React.FC<{
  mode: WorkMode;
  onChange: (mode: WorkMode) => void;
}> = ({ mode, onChange }) => (
  <div
    className="inline-flex items-center p-0.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 text-[11px] font-medium"
    role="group"
    aria-label="Working mode"
  >
    <button
      type="button"
      onClick={() => onChange('manual')}
      className={`px-2.5 py-1 rounded-md inline-flex items-center gap-1 transition-colors ${
        mode === 'manual'
          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
          : 'text-slate-500'
      }`}
    >
      <UserCog size={12} /> Manual
    </button>
    <button
      type="button"
      onClick={() => onChange('ai_assisted')}
      className={`px-2.5 py-1 rounded-md inline-flex items-center gap-1 transition-colors ${
        mode === 'ai_assisted'
          ? 'bg-sky-600 text-white shadow-sm'
          : 'text-slate-500'
      }`}
    >
      <Bot size={12} /> AI-Assisted
    </button>
  </div>
);

export const ProjectsManagerPanel: React.FC<{
  projects: OrgProject[];
  currency: string;
  canWrite: boolean;
  onSaveProject: (project: OrgProject) => void;
  onDeleteProject: (id: string) => void;
}> = ({ projects, currency, canWrite, onSaveProject, onDeleteProject }) => {
  const [name, setName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [budget, setBudget] = useState('');
  const [notes, setNotes] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const now = new Date().toISOString();
    onSaveProject({
      id: `prj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim(),
      ownerName: ownerName.trim(),
      status: 'active',
      dueDate,
      budgetCents: Math.max(0, majorToMinorUnits(budget || '0', currency)),
      notes: notes.trim(),
      createdAt: now,
      updatedAt: now,
    });
    setName('');
    setOwnerName('');
    setDueDate('');
    setBudget('');
    setNotes('');
  };

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <FolderKanban size={15} className="text-sky-500" />
          Projects ({projects.length})
        </div>
      </div>

      {canWrite && (
        <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-5 gap-2">
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Project name *"
            className="sm:col-span-2 min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
          />
          <input
            value={ownerName}
            onChange={(e) => setOwnerName(e.target.value)}
            placeholder="Owner"
            className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
          />
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
          />
          <div className="flex gap-1.5">
            <input
              type="number"
              min="0"
              step={getCurrencyDecimals(currency) === 0 ? '1' : getCurrencyDecimals(currency) === 3 ? '0.001' : '0.01'}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              placeholder={`Budget (${currency})`}
              className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
            />
            <button
              type="submit"
              className="px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium shrink-0 inline-flex items-center gap-1"
            >
              <Plus size={13} />
            </button>
          </div>
        </form>
      )}

      {projects.length === 0 ? (
        <p className="text-slate-500 py-2">No projects tracked yet.</p>
      ) : (
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {projects.map((p) => (
            <div key={p.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 dark:text-slate-100">{p.name}</div>
                <div className="text-[11px] text-slate-500">
                  {p.ownerName || 'Unassigned'} · Due {p.dueDate || 'TBD'} · Budget {formatMinorUnits(p.budgetCents, currency)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {canWrite ? (
                  <select
                    value={p.status}
                    onChange={(e) =>
                      onSaveProject({ ...p, status: e.target.value as OrgProject['status'], updatedAt: new Date().toISOString() })
                    }
                    className="h-8 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-[11px]"
                  >
                    <option value="planned">Planned</option>
                    <option value="active">Active</option>
                    <option value="on_hold">On Hold</option>
                    <option value="completed">Completed</option>
                  </select>
                ) : (
                  <span className="text-[11px] capitalize text-slate-500">{p.status.replace('_', ' ')}</span>
                )}
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => onDeleteProject(p.id)}
                    aria-label={`Delete project ${p.name}`}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};

export const BackupsAndLifecyclePanel: React.FC<{
  orgId: number | null;
  orgName: string;
  currentRole: OrgRoleKey;
  isCloudActive: boolean;
  canManage: boolean;
  initialBackups: OrgBackupMeta[];
  onFlash: (msg: string, tone?: 'ok' | 'err') => void;
  onWorkspaceRestored: () => Promise<void>;
  onOrganizationsUpdated: (orgs: OrganizationSummary[]) => void;
}> = ({
  orgId,
  orgName,
  currentRole,
  isCloudActive,
  canManage,
  initialBackups,
  onFlash,
  onWorkspaceRestored,
  onOrganizationsUpdated,
}) => {
  const [backups, setBackups] = useState<OrgBackupMeta[]>(initialBackups);
  const [masterKeyConfigured, setMasterKeyConfigured] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [confirmDeleteText, setConfirmDeleteText] = useState('');
  const [confirmExported, setConfirmExported] = useState(false);
  const [secondConfirmDelete, setSecondConfirmDelete] = useState(false);

  useEffect(() => {
    setBackups(initialBackups);
  }, [initialBackups]);

  const loadBackups = async () => {
    if (!isCloudActive || !orgId || !canManage) return;
    try {
      const res = await authFetch(`/api/orgs/${orgId}/backups`);
      if (!res.ok) return;
      const json = await res.json();
      setBackups(json.backups || []);
      setMasterKeyConfigured(Boolean(json.masterKeyConfigured));
    } catch {
      // ignore transient load failure
    }
  };

  useEffect(() => {
    void loadBackups();
  }, [orgId, isCloudActive, canManage]);

  const handleCreateBackup = async () => {
    if (!orgId) return;
    setBusy(true);
    try {
      const res = await authFetch(`/api/orgs/${orgId}/backups`, {
        method: 'POST',
        body: JSON.stringify({ retentionDays: 90, backupType: 'manual' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onFlash(json.error || 'Could not create backup.', 'err');
        return;
      }
      setMasterKeyConfigured(Boolean(json.masterKeyConfigured));
      await loadBackups();
      onFlash('Encrypted backup created and verified.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyBackup = async (backupId: number) => {
    if (!orgId) return;
    setBusy(true);
    try {
      const res = await authFetch(`/api/orgs/${orgId}/backups/${backupId}/verify`, {
        method: 'POST',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onFlash(json.error || 'Backup verification failed.', 'err');
        return;
      }
      await loadBackups();
      onFlash(`Integrity verified (${json.counts?.orders ?? 0} orders, ${json.counts?.products ?? 0} products).`);
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreBackup = async (backupId: number) => {
    if (!orgId) return;
    setBusy(true);
    try {
      const res = await authFetch(`/api/orgs/${orgId}/backups/${backupId}/restore`, {
        method: 'POST',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onFlash(json.error || 'Restore failed.', 'err');
        return;
      }
      await onWorkspaceRestored();
      onFlash(`Restored ${json.restored} record(s) from verified backup.`);
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadExport = async (encrypted: boolean) => {
    if (!orgId) return;
    setBusy(true);
    try {
      const res = await authFetch(`/api/orgs/${orgId}/export`);
      if (!res.ok) {
        onFlash('Failed to export company data.', 'err');
        return;
      }
      const rawJson = await res.text();
      let output = rawJson;
      let filename = `${orgName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'company'}-export.json`;
      if (encrypted) {
        const pkg = await encryptExportWithPassphrase(rawJson, exportPassphrase);
        output = JSON.stringify(pkg, null, 2);
        filename = filename.replace(/\.json$/, '.encrypted.json');
        setExportPassphrase('');
      }
      const blob = new Blob([output], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      onFlash(encrypted ? 'Encrypted backup export downloaded.' : 'Company export downloaded.');
    } catch (err) {
      onFlash(err instanceof Error ? err.message : 'Export failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleArchive = async () => {
    if (!orgId) return;
    setBusy(true);
    try {
      const res = await authFetch(`/api/orgs/${orgId}/archive`, {
        method: 'POST',
        body: JSON.stringify({ unarchive: false }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onFlash(json.error || 'Archive failed.', 'err');
        return;
      }
      onOrganizationsUpdated(json.organizations || []);
      onFlash(`Archived "${orgName}". Data remains safely stored.`);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteOrg = async () => {
    if (!orgId) return;
    setBusy(true);
    try {
      const res = await authFetch(`/api/orgs/${orgId}`, {
        method: 'DELETE',
        body: JSON.stringify({
          confirmName: confirmDeleteText,
          exportConfirmed: confirmExported,
          secondConfirmation: secondConfirmDelete,
          mode: 'soft_delete',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onFlash(json.error || 'Deletion blocked by safety checks.', 'err');
        return;
      }
      setConfirmDeleteText('');
      setConfirmExported(false);
      setSecondConfirmDelete(false);
      onOrganizationsUpdated(json.organizations || []);
      onFlash(`Moved "${orgName}" to ${SOFT_DELETE_RETENTION_DAYS}-day recovery trash.`);
    } finally {
      setBusy(false);
    }
  };

  if (!isCloudActive || !orgId || !canManage) return null;

  return (
    <div className="space-y-4 mt-6">
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-semibold text-sm flex items-center gap-2">
              <Lock size={14} className="text-sky-500" />
              Encrypted Backups & Disaster Recovery
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              AES-256-GCM envelope encryption with SHA-256 integrity checks and 90-day retention policy metadata.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCreateBackup()}
            className="min-h-[36px] px-3.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white font-medium inline-flex items-center gap-1.5"
          >
            <ShieldCheck size={13} />
            Create Encrypted Backup
          </button>
        </div>

        {masterKeyConfigured === false && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-amber-800 dark:text-amber-300">
            WORKSPACE_MASTER_KEY is not configured in server Secrets. Backups currently use a temporary process key that will not persist across server restarts. Set WORKSPACE_MASTER_KEY for durable recovery.
          </div>
        )}

        {backups.length === 0 ? (
          <p className="text-slate-500 py-1">No backups recorded yet. Create one before major edits.</p>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {backups.map((b) => (
              <div key={b.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium flex flex-wrap items-center gap-2">
                    <span>{b.clientKey}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                      {b.keyVersion}
                    </span>
                    {b.verifiedAt && (
                      <span className="text-[10px] inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 size={11} /> Integrity verified
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {new Date(b.createdAt).toLocaleString()} · {(b.sizeBytes / 1024).toFixed(1)} KB · Retain {b.retentionDays}d · SHA-256 {b.sha256Hash.slice(0, 12)}…
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleVerifyBackup(b.id)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px]"
                  >
                    Verify
                  </button>
                  {(currentRole === 'owner' || currentRole === 'admin') && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRestoreBackup(b.id)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 dark:bg-slate-700 text-white hover:bg-slate-700 text-[11px] inline-flex items-center gap-1"
                    >
                      <RotateCcw size={11} /> Restore
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <div className="font-medium">Portable Export (User-Controlled Recovery)</div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDownloadExport(false)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1.5"
            >
              <Download size={12} /> Export JSON
            </button>
            <input
              type="password"
              value={exportPassphrase}
              onChange={(e) => setExportPassphrase(e.target.value)}
              placeholder="Passphrase (8+ chars) for encrypted export"
              className="min-w-[220px] flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
            />
            <button
              type="button"
              disabled={busy || exportPassphrase.length < 8}
              onClick={() => void handleDownloadExport(true)}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-medium inline-flex items-center gap-1.5"
            >
              <Lock size={12} /> Encrypted Export
            </button>
          </div>
        </div>
      </section>

      {currentRole === 'owner' && (
        <section className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold text-sm text-rose-700 dark:text-rose-300">
                Archive or Delete Startup Workspace
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Export or back up your records before permanent deletion. Archiving keeps all data intact.
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleArchive()}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium inline-flex items-center gap-1.5"
            >
              <Archive size={12} /> Archive Startup
            </button>
          </div>
          <div className="space-y-2 pt-2 border-t border-rose-500/20">
            <label className="flex items-start gap-2 text-[11px] cursor-pointer">
              <input
                type="checkbox"
                checked={confirmExported}
                onChange={(e) => setConfirmExported(e.target.checked)}
                className="mt-0.5"
              />
              <span>I have a verified backup or confirmed export of this startup&apos;s data.</span>
            </label>
            <label className="flex items-start gap-2 text-[11px] text-rose-700 dark:text-rose-300 cursor-pointer">
              <input
                type="checkbox"
                checked={secondConfirmDelete}
                onChange={(e) => setSecondConfirmDelete(e.target.checked)}
                className="mt-0.5"
              />
              <span>Confirm moving this startup into {SOFT_DELETE_RETENTION_DAYS}-day recovery trash.</span>
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                value={confirmDeleteText}
                onChange={(e) => setConfirmDeleteText(e.target.value)}
                placeholder={`Type "${orgName}" to move to trash`}
                className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded-lg border border-rose-500/40 bg-white dark:bg-slate-950"
              />
              <button
                type="button"
                disabled={
                  busy ||
                  confirmDeleteText.trim() !== orgName ||
                  !secondConfirmDelete ||
                  (!backups.some((b) => Boolean(b.verifiedAt)) && !confirmExported)
                }
                onClick={() => void handleDeleteOrg()}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-medium inline-flex items-center gap-1.5"
              >
                <Trash2 size={12} /> Move to {SOFT_DELETE_RETENTION_DAYS}-Day Trash
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
