import React, { useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Building2,
  Download,
  ExternalLink,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { DeletionPreview, OrganizationSummary } from '../../../types/enterprise.ts';
import { authFetch } from '../../../lib/firebase.ts';
import {
  filterActiveStartups,
  filterArchivedStartups,
  filterPendingDeletionStartups,
  SOFT_DELETE_RETENTION_DAYS,
} from '../../../lib/startupLifecycle.ts';
import { getCountryMeta, getCurrencyMeta } from '../../../lib/internationalCurrency.ts';

interface StartupManagementPanelProps {
  organizations: OrganizationSummary[];
  activeOrgId: number | null;
  onOpenStartup: (orgId: number) => void;
  onCreateStartup: () => void;
  onEditStartup: (orgId: number) => void;
  onOrganizationsUpdated: (orgs: OrganizationSummary[]) => void;
  onFlash: (msg: string, tone?: 'ok' | 'err') => void;
}

export const StartupManagementPanel: React.FC<StartupManagementPanelProps> = ({
  organizations,
  activeOrgId,
  onOpenStartup,
  onCreateStartup,
  onEditStartup,
  onOrganizationsUpdated,
  onFlash,
}) => {
  const [busyId, setBusyId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OrganizationSummary | null>(null);
  const [preview, setPreview] = useState<DeletionPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [exportConfirmed, setExportConfirmed] = useState(false);
  const [secondConfirm, setSecondConfirm] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteMode, setDeleteMode] = useState<'soft_delete' | 'purge'>('soft_delete');

  const activeList = filterActiveStartups(organizations);
  const archivedList = filterArchivedStartups(organizations);
  const trashList = filterPendingDeletionStartups(organizations);

  const handleArchiveToggle = async (org: OrganizationSummary, unarchive: boolean) => {
    setBusyId(org.id);
    try {
      const res = await authFetch(`/api/orgs/${org.id}/archive`, {
        method: 'POST',
        body: JSON.stringify({ unarchive }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onFlash(json.error || 'Could not update archive state.', 'err');
        return;
      }
      if (Array.isArray(json.organizations)) {
        onOrganizationsUpdated(json.organizations);
      }
      onFlash(unarchive ? `Restored "${org.name}".` : `Archived "${org.name}". All records preserved.`);
    } finally {
      setBusyId(null);
    }
  };

  const handleRestoreDeleted = async (org: OrganizationSummary) => {
    setBusyId(org.id);
    try {
      const res = await authFetch(`/api/orgs/${org.id}/restore-deleted`, {
        method: 'POST',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onFlash(json.error || 'Could not restore startup from trash.', 'err');
        return;
      }
      if (Array.isArray(json.organizations)) {
        onOrganizationsUpdated(json.organizations);
      }
      onFlash(`Restored "${org.name}" from pending deletion.`);
    } finally {
      setBusyId(null);
    }
  };

  const handleExport = async (org: OrganizationSummary) => {
    setBusyId(org.id);
    try {
      const res = await authFetch(`/api/orgs/${org.id}/export`);
      if (!res.ok) {
        onFlash('Failed to export company data.', 'err');
        return;
      }
      const rawJson = await res.text();
      const blob = new Blob([rawJson], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${org.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'startup'}-export.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportConfirmed(true);
      onFlash(`Downloaded portable JSON export for "${org.name}".`);
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateBackup = async (org: OrganizationSummary) => {
    setBusyId(org.id);
    try {
      const res = await authFetch(`/api/orgs/${org.id}/backups`, {
        method: 'POST',
        body: JSON.stringify({ retentionDays: 90, backupType: 'pre_delete' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onFlash(json.error || 'Backup creation failed.', 'err');
        return;
      }
      onFlash(`Created encrypted backup for "${org.name}".`);
      if (deleteTarget?.id === org.id) {
        await openDeleteModal(org, deleteMode);
      }
    } finally {
      setBusyId(null);
    }
  };

  const openDeleteModal = async (
    org: OrganizationSummary,
    mode: 'soft_delete' | 'purge',
  ) => {
    setDeleteTarget(org);
    setDeleteMode(mode);
    setConfirmName('');
    setExportConfirmed(false);
    setSecondConfirm(false);
    setDeleteReason('');
    setPreviewLoading(true);
    try {
      const res = await authFetch(`/api/orgs/${org.id}/deletion-preview`);
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.preview) {
        setPreview(json.preview as DeletionPreview);
      } else {
        setPreview(null);
        onFlash(json.error || 'Could not load deletion impact preview.', 'err');
      }
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    try {
      const res = await authFetch(`/api/orgs/${deleteTarget.id}`, {
        method: 'DELETE',
        body: JSON.stringify({
          confirmName,
          exportConfirmed,
          secondConfirmation: secondConfirm,
          reason: deleteReason,
          mode: deleteMode,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onFlash(json.error || 'Deletion blocked by safety guard.', 'err');
        return;
      }
      if (Array.isArray(json.organizations)) {
        onOrganizationsUpdated(json.organizations);
      }
      onFlash(
        deleteMode === 'purge'
          ? `Permanently purged "${deleteTarget.name}" and its cloud files.`
          : `Moved "${deleteTarget.name}" to ${SOFT_DELETE_RETENTION_DAYS}-day recovery trash.`,
      );
      setDeleteTarget(null);
      setPreview(null);
    } finally {
      setBusyId(null);
    }
  };

  const renderCard = (
    org: OrganizationSummary,
    section: 'active' | 'archived' | 'trash',
  ) => {
    const isOwner = org.roleKey === 'owner';
    const isActive = org.id === activeOrgId;
    const isBusy = busyId === org.id;
    const curMeta = getCurrencyMeta(org.currency);
    const countryMeta = getCountryMeta(org.countryCode || org.country);
    const initials = (org.brandName || org.name || 'S')
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || '')
      .join('');
    const purgeDate = org.scheduledPurgeAt ? new Date(org.scheduledPurgeAt) : null;
    const purgeReady = purgeDate ? purgeDate.getTime() <= Date.now() : false;

    return (
      <div
        key={org.id}
        className={`rounded-xl border p-4 space-y-3 transition-colors ${
          isActive && section === 'active'
            ? 'border-sky-500/60 bg-sky-500/5'
            : section === 'trash'
              ? 'border-rose-500/35 bg-rose-500/5'
              : section === 'archived'
                ? 'border-amber-500/35 bg-amber-500/5'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60'
        }`}
      >
        <div className="flex items-start gap-3">
          {org.logoUrl ? (
            <img
              src={org.logoUrl}
              alt={`${org.name} logo`}
              className="w-11 h-11 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0 bg-white"
            />
          ) : (
            <div className="w-11 h-11 rounded-xl bg-slate-900 dark:bg-slate-800 text-sky-400 font-display font-bold text-sm flex items-center justify-center shrink-0">
              {initials}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="font-semibold text-sm truncate">{org.name}</h4>
              {isActive && section === 'active' && (
                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300">
                  Open
                </span>
              )}
              <span className="text-[10px] uppercase font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                {org.roleLabel}
              </span>
            </div>
            {org.brandName && org.brandName !== org.name && (
              <div className="text-[11px] text-slate-500 truncate">Brand: {org.brandName}</div>
            )}
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
              <span>{org.industry || org.businessType.replace(/_/g, ' ')}</span>
              <span>{countryMeta ? `${countryMeta.name} (${countryMeta.code})` : org.country || 'Country not set'}</span>
              <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                {curMeta.code} ({curMeta.symbol})
              </span>
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-slate-400">
              {org.createdAt && <span>Created {org.createdAt.slice(0, 10)}</span>}
              {org.updatedAt && <span>Updated {org.updatedAt.slice(0, 10)}</span>}
              {org.archivedAt && (
                <span className="text-amber-600 dark:text-amber-400 font-medium">
                  Archived {org.archivedAt.slice(0, 10)}
                </span>
              )}
              {org.deletedAt && purgeDate && (
                <span className="text-rose-600 dark:text-rose-400 font-medium">
                  Pending deletion · Scheduled purge {purgeDate.toISOString().slice(0, 10)}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-200/70 dark:border-slate-800/70 text-[11px]">
          {section === 'active' && (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onOpenStartup(org.id)}
                className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium inline-flex items-center gap-1"
              >
                <ExternalLink size={12} /> Open
              </button>
              {isOwner && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onEditStartup(org.id)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                >
                  <Pencil size={12} /> Edit Profile
                </button>
              )}
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleExport(org)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
              >
                <Download size={12} /> Export
              </button>
              {isOwner && (
                <>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleCreateBackup(org)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                  >
                    <ShieldCheck size={12} /> Backup
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleArchiveToggle(org, false)}
                    className="px-2.5 py-1.5 rounded-lg border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 inline-flex items-center gap-1"
                  >
                    <Archive size={12} /> Archive
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void openDeleteModal(org, 'soft_delete')}
                    className="px-2.5 py-1.5 rounded-lg border border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 inline-flex items-center gap-1 ml-auto"
                  >
                    <Trash2 size={12} /> Delete
                  </button>
                </>
              )}
            </>
          )}

          {section === 'archived' && isOwner && (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleArchiveToggle(org, true)}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium inline-flex items-center gap-1"
              >
                <RotateCcw size={12} /> Restore Startup
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleExport(org)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1"
              >
                <Download size={12} /> Export
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void openDeleteModal(org, 'soft_delete')}
                className="px-2.5 py-1.5 rounded-lg border border-rose-500/40 text-rose-700 dark:text-rose-300 inline-flex items-center gap-1 ml-auto"
              >
                <Trash2 size={12} /> Delete
              </button>
            </>
          )}

          {section === 'trash' && isOwner && (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleRestoreDeleted(org)}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium inline-flex items-center gap-1"
              >
                <RotateCcw size={12} /> Restore from Trash
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleExport(org)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1"
              >
                <Download size={12} /> Export
              </button>
              <button
                type="button"
                disabled={isBusy || !purgeReady}
                title={
                  purgeReady
                    ? 'Retention period expired — permanently purge startup'
                    : `Locked during ${SOFT_DELETE_RETENTION_DAYS}-day recovery window`
                }
                onClick={() => void openDeleteModal(org, 'purge')}
                className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-medium inline-flex items-center gap-1 ml-auto"
              >
                <Trash2 size={12} /> {purgeReady ? 'Purge Permanently' : 'Retention Locked'}
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-bold flex items-center gap-2">
            <Building2 size={16} className="text-sky-500" />
            Startup Management Center
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Manage all companies, country/currency profiles, archives, backups, exports, and {SOFT_DELETE_RETENTION_DAYS}-day safe deletion recovery.
          </p>
        </div>
        <button
          type="button"
          onClick={onCreateStartup}
          className="min-h-[36px] px-3.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium inline-flex items-center gap-1.5"
        >
          <Plus size={14} /> Create New Startup
        </button>
      </div>

      <section className="space-y-2.5">
        <h4 className="font-semibold text-xs uppercase tracking-wider text-slate-500">
          Active Startups ({activeList.length})
        </h4>
        {activeList.length === 0 ? (
          <p className="text-slate-500 py-3">No active startups. Create a new startup to begin.</p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {activeList.map((org) => renderCard(org, 'active'))}
          </div>
        )}
      </section>

      <section className="space-y-2.5">
        <h4 className="font-semibold text-xs uppercase tracking-wider text-amber-600 dark:text-amber-400">
          Archived Startups ({archivedList.length})
        </h4>
        {archivedList.length === 0 ? (
          <p className="text-slate-500 py-1">No archived startups. Archived companies are hidden from the active switcher while preserving all records.</p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {archivedList.map((org) => renderCard(org, 'archived'))}
          </div>
        )}
      </section>

      {trashList.length > 0 && (
        <section className="space-y-2.5">
          <h4 className="font-semibold text-xs uppercase tracking-wider text-rose-600 dark:text-rose-400">
            Pending Deletion — {SOFT_DELETE_RETENTION_DAYS}-Day Recovery Trash ({trashList.length})
          </h4>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {trashList.map((org) => renderCard(org, 'trash'))}
          </div>
        </section>
      )}

      {/* Safe Deletion Preview & Double-Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[80] bg-black/65 backdrop-blur-sm flex items-center justify-center p-3">
          <div className="w-full max-w-lg rounded-2xl border border-rose-500/40 bg-white dark:bg-slate-950 shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-rose-500/10">
              <div className="flex items-center gap-2 font-semibold text-sm text-rose-700 dark:text-rose-300">
                <AlertTriangle size={16} />
                {deleteMode === 'purge'
                  ? `Permanently Purge "${deleteTarget.name}"`
                  : `Delete "${deleteTarget.name}" (${SOFT_DELETE_RETENTION_DAYS}-Day Trash)`}
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                aria-label="Close deletion modal"
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800"
              >
                <X size={15} />
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs">
              {previewLoading ? (
                <div className="py-4 text-center text-slate-500">Loading affected record counts…</div>
              ) : preview ? (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                  <div className="font-semibold">Affected Data &amp; Cloud Files</div>
                  <div className="grid grid-cols-3 gap-2 text-[11px]">
                    <div>Products: <strong>{preview.counts.products}</strong></div>
                    <div>Orders: <strong>{preview.counts.orders}</strong></div>
                    <div>Customers: <strong>{preview.counts.customers}</strong></div>
                    <div>Expenses: <strong>{preview.counts.expenses}</strong></div>
                    <div>Employees: <strong>{preview.counts.employees}</strong></div>
                    <div>Tasks: <strong>{preview.counts.tasks}</strong></div>
                    <div>Projects: <strong>{preview.counts.projects}</strong></div>
                    <div>Backups: <strong>{preview.counts.backups}</strong></div>
                    <div>Cloud Files: <strong>{preview.counts.storedFiles}</strong></div>
                  </div>
                  <div className="pt-1 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                    <span>
                      Verified Backup:{' '}
                      <strong
                        className={
                          preview.hasVerifiedBackup
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }
                      >
                        {preview.hasVerifiedBackup
                          ? `Yes (${preview.latestBackupAt?.slice(0, 10)})`
                          : 'Not yet created'}
                      </strong>
                    </span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        disabled={busyId === deleteTarget.id}
                        onClick={() => void handleCreateBackup(deleteTarget)}
                        className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Backup Now
                      </button>
                      <button
                        type="button"
                        disabled={busyId === deleteTarget.id}
                        onClick={() => void handleExport(deleteTarget)}
                        className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Export JSON
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              {deleteMode === 'soft_delete' && (
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  This startup will be moved to Trash for <strong>{SOFT_DELETE_RETENTION_DAYS} days</strong>. You can restore all records during the recovery window. Permanent purge is only permitted after retention expires.
                </p>
              )}

              <label className="flex items-start gap-2 cursor-pointer text-[11px]">
                <input
                  type="checkbox"
                  checked={exportConfirmed}
                  onChange={(e) => setExportConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I confirm I have exported or backed up any important records I need to keep.
                </span>
              </label>

              <label className="block space-y-1">
                <span className="font-medium">Reason (optional, saved in deletion audit log)</span>
                <input
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="e.g. Company closed / test workspace cleanup"
                  className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-medium">
                  Type <strong>{deleteTarget.name}</strong> exactly to confirm
                </span>
                <input
                  value={confirmName}
                  onChange={(e) => setConfirmName(e.target.value)}
                  placeholder={deleteTarget.name}
                  className="w-full min-h-[36px] px-2.5 rounded-lg border border-rose-500/40 bg-transparent"
                />
              </label>

              <label className="flex items-start gap-2 cursor-pointer text-[11px] text-rose-700 dark:text-rose-300 font-medium">
                <input
                  type="checkbox"
                  checked={secondConfirm}
                  onChange={(e) => setSecondConfirm(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  {deleteMode === 'purge'
                    ? 'Second confirmation: permanently purge this startup and delete all tenant cloud files.'
                    : 'Second confirmation: move this startup into 30-day pending-deletion trash.'}
                </span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  busyId === deleteTarget.id ||
                  confirmName.trim() !== deleteTarget.name ||
                  !secondConfirm ||
                  (!preview?.hasVerifiedBackup && !exportConfirmed)
                }
                onClick={() => void handleConfirmDelete()}
                className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-medium inline-flex items-center gap-1.5"
              >
                <Trash2 size={13} />
                {deleteMode === 'purge' ? 'Confirm Permanent Purge' : 'Move to 30-Day Trash'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
