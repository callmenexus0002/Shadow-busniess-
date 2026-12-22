import React, { useState } from 'react';
import {
  BookOpen,
  History,
  Link2,
  Plus,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  OrgAuditLog,
  OrgIntegration,
  OrgInvitation,
  OrgKnowledgeDoc,
  OrgMember,
  OrgRoleKey,
} from '../../../types/enterprise.ts';
import { ROLE_DEFINITIONS } from '../../../lib/rbac.ts';

interface KnowledgeBasePanelProps {
  docs: OrgKnowledgeDoc[];
  canWrite: boolean;
  actorEmail: string;
  onSaveDoc: (doc: OrgKnowledgeDoc) => void;
  onDeleteDoc: (id: string) => void;
}

const DOC_CATEGORIES: OrgKnowledgeDoc['category'][] = [
  'sop',
  'policy',
  'product',
  'service',
  'decision',
  'report',
  'spreadsheet',
];

export const KnowledgeBasePanel: React.FC<KnowledgeBasePanelProps> = ({
  docs,
  canWrite,
  actorEmail,
  onSaveDoc,
  onDeleteDoc,
}) => {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<OrgKnowledgeDoc['category']>('sop');
  const [sourceRef, setSourceRef] = useState('');
  const [content, setContent] = useState('');
  const [search, setSearch] = useState('');
  const [selectedDoc, setSelectedDoc] = useState<OrgKnowledgeDoc | null>(null);

  const filtered = docs.filter((d) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      d.title.toLowerCase().includes(q) ||
      d.category.toLowerCase().includes(q) ||
      d.content.toLowerCase().includes(q) ||
      d.sourceRef.toLowerCase().includes(q)
    );
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim() || !canWrite) return;
    const now = new Date().toISOString();
    const doc: OrgKnowledgeDoc = {
      id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: title.trim(),
      category,
      content: content.trim(),
      sourceRef: sourceRef.trim() || 'Internal entry',
      updatedBy: actorEmail || 'Workspace User',
      updatedAt: now,
    };
    onSaveDoc(doc);
    setTitle('');
    setSourceRef('');
    setContent('');
    setSelectedDoc(doc);
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2">
        <div className="font-semibold flex items-center gap-1.5">
          <BookOpen size={15} className="text-sky-500" />
          Company Knowledge Base &amp; SOPs
        </div>
        <p className="text-[11px] text-slate-500">
          Store policies, operating procedures, product specs, approved reports, and key decisions with source references and update timestamps.
        </p>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search policies, SOPs, reports, or source references..."
          className="w-full min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
        />
      </div>

      {canWrite && (
        <form
          onSubmit={handleSubmit}
          className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2.5"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Document title *"
              required
              className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as OrgKnowledgeDoc['category'])}
              className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            >
              {DOC_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  Category: {cat.toUpperCase()}
                </option>
              ))}
            </select>
            <input
              value={sourceRef}
              onChange={(e) => setSourceRef(e.target.value)}
              placeholder="Source reference (e.g. Ops Manual v2)"
              className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
          </div>
          <textarea
            rows={3}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Write policy details, SOP steps, product notes, or decision summary..."
            required
            className="w-full p-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
          />
          <button
            type="submit"
            className="min-h-[36px] px-4 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium inline-flex items-center gap-1.5"
          >
            <Plus size={14} /> Save Document
          </button>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="space-y-2">
          {filtered.length === 0 ? (
            <p className="text-slate-500 py-6 text-center border border-dashed border-slate-300 dark:border-slate-800 rounded-xl">
              No knowledge base documents match your view.
            </p>
          ) : (
            filtered.map((doc) => (
              <div
                key={doc.id}
                onClick={() => setSelectedDoc(doc)}
                className={`p-3 rounded-xl border cursor-pointer transition-colors ${
                  selectedDoc?.id === doc.id
                    ? 'border-sky-500 bg-sky-500/5'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/50'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{doc.title}</div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      {doc.category.toUpperCase()} · Source: {doc.sourceRef} · Updated{' '}
                      {doc.updatedAt.slice(0, 10)}
                    </div>
                  </div>
                  {canWrite && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteDoc(doc.id);
                        if (selectedDoc?.id === doc.id) setSelectedDoc(null);
                      }}
                      aria-label={`Delete ${doc.title}`}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2 mt-1.5">
                  {doc.content}
                </p>
              </div>
            ))
          )}
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 min-h-[160px]">
          {selectedDoc ? (
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="font-display text-sm font-semibold">{selectedDoc.title}</h4>
                  <div className="text-[10px] text-slate-500">
                    {selectedDoc.category.toUpperCase()} · Source: {selectedDoc.sourceRef} · By{' '}
                    {selectedDoc.updatedBy} · {selectedDoc.updatedAt.slice(0, 16).replace('T', ' ')}
                  </div>
                </div>
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 whitespace-pre-wrap leading-relaxed text-slate-700 dark:text-slate-200">
                {selectedDoc.content}
              </div>
            </div>
          ) : (
            <div className="h-full flex items-center justify-center text-slate-500 text-center">
              Select a document to inspect its full content, source reference, and revision date.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface IntegrationsPanelProps {
  integrations: OrgIntegration[];
  canManage: boolean;
  onUpdateIntegration: (item: OrgIntegration) => void;
}

const DEFAULT_INTEGRATION_CATALOG: OrgIntegration[] = [
  {
    id: 'int-shopify',
    providerKey: 'shopify',
    category: 'ecommerce',
    displayName: 'Shopify Storefront',
    status: 'not_configured',
    note: 'Requires official OAuth app authorization before syncing orders and inventory.',
  },
  {
    id: 'int-stripe',
    providerKey: 'stripe',
    category: 'payments',
    displayName: 'Stripe Payments',
    status: 'not_configured',
    note: 'Server-side official API connection only. Never paste private keys into the browser.',
  },
  {
    id: 'int-quickbooks',
    providerKey: 'quickbooks',
    category: 'accounting',
    displayName: 'QuickBooks / Accounting',
    status: 'not_configured',
    note: 'Planned OAuth connector for invoices, tax records, and ledger sync.',
  },
  {
    id: 'int-shipping',
    providerKey: 'carrier_api',
    category: 'shipping',
    displayName: 'Shipping Carrier APIs',
    status: 'not_configured',
    note: 'Live courier tracking requires authorized carrier API credentials on the server.',
  },
  {
    id: 'int-workspace',
    providerKey: 'google_workspace',
    category: 'email',
    displayName: 'Google Workspace (Gmail / Drive / Calendar)',
    status: 'not_configured',
    note: 'Uses official OAuth consent when enabled in this workspace.',
  },
  {
    id: 'int-slack',
    providerKey: 'slack',
    category: 'communication',
    displayName: 'Slack Alerts',
    status: 'not_configured',
    note: 'Webhook or OAuth bot notifications for low-stock and approval queue events.',
  },
];

export const IntegrationsPanel: React.FC<IntegrationsPanelProps> = ({
  integrations,
  canManage,
  onUpdateIntegration,
}) => {
  const list = integrations.length > 0 ? integrations : DEFAULT_INTEGRATION_CATALOG;

  return (
    <div className="space-y-4 text-xs">
      <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-1">
        <div className="font-semibold flex items-center gap-1.5">
          <Link2 size={15} className="text-sky-500" />
          External Integrations &amp; Connector Status
        </div>
        <p className="text-[11px] text-slate-500">
          Connectors rely on official OAuth or server-side API credentials. This screen never collects or stores private API keys in browser forms.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {list.map((item) => {
          const badgeClass =
            item.status === 'connected'
              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
              : item.status === 'pending_oauth'
                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                : item.status === 'error'
                  ? 'bg-rose-500/15 text-rose-500'
                  : 'bg-slate-500/15 text-slate-500';
          return (
            <div
              key={item.id}
              className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold">{item.displayName}</div>
                  <div className="text-[10px] uppercase text-slate-400">{item.category}</div>
                </div>
                <span className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${badgeClass}`}>
                  {item.status.replace(/_/g, ' ')}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">{item.note}</p>
              {item.lastSyncAt && (
                <div className="text-[10px] text-slate-400">
                  Last synced: {item.lastSyncAt.slice(0, 16).replace('T', ' ')}
                </div>
              )}
              {canManage && integrations.length > 0 && (
                <div className="pt-1 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateIntegration({
                        ...item,
                        status:
                          item.status === 'pending_oauth' ? 'not_configured' : 'pending_oauth',
                      })
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 text-[11px]"
                  >
                    {item.status === 'pending_oauth'
                      ? 'Reset Status'
                      : 'Request OAuth Setup'}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

interface MembersRolesPanelProps {
  members: OrgMember[];
  invitations?: OrgInvitation[];
  currentRole: OrgRoleKey;
  canManageMembers: boolean;
  isSignedIn: boolean;
  onAddOrUpdateMember: (email: string, roleKey: Exclude<OrgRoleKey, 'owner'>) => Promise<void>;
  onCreateInvitation?: (
    email: string,
    roleKey: Exclude<OrgRoleKey, 'owner'>,
  ) => Promise<string | null>;
  onRevokeInvitation?: (inviteId: string) => Promise<void>;
  onAcceptInvitation?: (inviteCode: string) => Promise<void>;
  onOpenSetupWizard: () => void;
}

const ASSIGNABLE_ROLES: Exclude<OrgRoleKey, 'owner'>[] = [
  'admin',
  'operations_manager',
  'finance_manager',
  'sales_manager',
  'inventory_manager',
  'marketing_manager',
  'analyst',
  'employee',
  'viewer',
];

export const MembersRolesPanel: React.FC<MembersRolesPanelProps> = ({
  members,
  invitations = [],
  currentRole,
  canManageMembers,
  isSignedIn,
  onAddOrUpdateMember,
  onCreateInvitation,
  onRevokeInvitation,
  onAcceptInvitation,
  onOpenSetupWizard,
}) => {
  const [email, setEmail] = useState('');
  const [roleKey, setRoleKey] = useState<Exclude<OrgRoleKey, 'owner'>>('employee');
  const [saving, setSaving] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<OrgRoleKey, 'owner'>>('employee');
  const [issuedCode, setIssuedCode] = useState<string | null>(null);
  const [acceptCode, setAcceptCode] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !canManageMembers || !isSignedIn) return;
    setSaving(true);
    try {
      await onAddOrUpdateMember(email.trim(), roleKey);
      setEmail('');
    } finally {
      setSaving(false);
    }
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim() || !onCreateInvitation) return;
    setSaving(true);
    try {
      const code = await onCreateInvitation(inviteEmail.trim(), inviteRole);
      if (code) {
        setIssuedCode(code);
        setInviteEmail('');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-semibold flex items-center gap-1.5">
            <ShieldCheck size={15} className="text-emerald-500" />
            Workspace Settings &amp; Role-Based Access
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Your active role: <strong>{ROLE_DEFINITIONS[currentRole]?.label ?? currentRole}</strong>. Permissions are enforced on the server for every organization route.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenSetupWizard}
          className="min-h-[36px] px-3.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium"
        >
          Edit Company Profile
        </button>
      </div>

      {canManageMembers && isSignedIn && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 grid grid-cols-1 sm:grid-cols-3 gap-2"
        >
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Team member email (signed in once)"
            className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
          />
          <select
            value={roleKey}
            onChange={(e) => setRoleKey(e.target.value as Exclude<OrgRoleKey, 'owner'>)}
            className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
          >
            {ASSIGNABLE_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_DEFINITIONS[r].label}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-medium inline-flex items-center justify-center gap-1.5"
          >
            <UserPlus size={14} /> {saving ? 'Saving...' : 'Assign Role'}
          </button>
        </form>
      )}

      <div className="space-y-2">
        <div className="font-semibold flex items-center gap-1.5">
          <Users size={14} className="text-sky-500" />
          Organization Members ({members.length})
        </div>
        {members.length === 0 ? (
          <p className="text-slate-500 p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-800 text-center">
            {isSignedIn
              ? 'No additional members found yet.'
              : 'Sign in via Settings to manage multi-user organization members and roles.'}
          </p>
        ) : (
          members.map((m) => (
            <div
              key={m.id}
              className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2"
            >
              <div>
                <div className="font-semibold">{m.displayName || m.email}</div>
                <div className="text-[11px] text-slate-500">{m.email}</div>
              </div>
              <span className="px-2.5 py-1 rounded-md bg-sky-500/10 text-sky-600 dark:text-sky-400 font-semibold text-[11px]">
                {ROLE_DEFINITIONS[m.roleKey]?.label ?? m.roleKey}
              </span>
            </div>
          ))
        )}
      </div>

      {/* Pending Invitations & Join Code */}
      {isSignedIn && (
        <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          {canManageMembers && onCreateInvitation && (
            <form
              onSubmit={(e) => void handleInviteSubmit(e)}
              className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2"
            >
              <div className="font-semibold text-[11px]">Invite New Member (Generates One-Time Code)</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="Invitee email address"
                  className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
                />
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as Exclude<OrgRoleKey, 'owner'>)}
                  className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
                >
                  {ASSIGNABLE_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_DEFINITIONS[r].label}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[36px] px-3 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-medium"
                >
                  Create Invite
                </button>
              </div>
              {issuedCode && (
                <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-[11px] break-all">
                  <strong>One-time invite code (copy now — stored hashed on server):</strong>{' '}
                  <code className="font-mono">{issuedCode}</code>
                </div>
              )}
            </form>
          )}

          {invitations.length > 0 && (
            <div className="space-y-1.5">
              <div className="font-semibold text-[11px]">Pending &amp; Recent Invitations</div>
              {invitations.map((inv) => (
                <div
                  key={inv.id}
                  className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                >
                  <div>
                    <span className="font-medium">{inv.email}</span> ·{' '}
                    <span className="text-slate-500">{ROLE_DEFINITIONS[inv.roleKey]?.label ?? inv.roleKey}</span> ·{' '}
                    <span className="uppercase font-semibold text-slate-400">{inv.status}</span>
                  </div>
                  {canManageMembers && inv.status === 'pending' && onRevokeInvitation && (
                    <button
                      type="button"
                      onClick={() => void onRevokeInvitation(inv.id)}
                      className="text-rose-500 hover:underline font-medium"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {onAcceptInvitation && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (acceptCode.trim()) {
                  void onAcceptInvitation(acceptCode.trim()).then(() => setAcceptCode(''));
                }
              }}
              className="flex flex-wrap gap-2 items-center"
            >
              <input
                value={acceptCode}
                onChange={(e) => setAcceptCode(e.target.value)}
                placeholder="Have an invite code? Paste to join another company..."
                className="flex-1 min-w-[200px] min-h-[34px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-[11px]"
              />
              <button
                type="submit"
                className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium"
              >
                Join Workspace
              </button>
            </form>
          )}
        </div>
      )}

      <div className="space-y-2">
        <div className="font-semibold">Role Permission Reference</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {(Object.keys(ROLE_DEFINITIONS) as OrgRoleKey[]).map((key) => {
            const def = ROLE_DEFINITIONS[key];
            return (
              <div
                key={key}
                className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/30"
              >
                <div className="font-semibold">{def.label}</div>
                <div className="text-[10px] text-slate-500 mt-0.5">{def.description}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

interface AuditLogsPanelProps {
  logs: OrgAuditLog[];
  isSignedIn: boolean;
}

export const AuditLogsPanel: React.FC<AuditLogsPanelProps> = ({ logs, isSignedIn }) => {
  const [filter, setFilter] = useState('');
  const filtered = logs.filter((l) => {
    const q = filter.trim().toLowerCase();
    if (!q) return true;
    return (
      l.action.toLowerCase().includes(q) ||
      l.actorEmail.toLowerCase().includes(q) ||
      l.entityType.toLowerCase().includes(q) ||
      l.summary.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-4 text-xs">
      <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2">
        <div className="font-semibold flex items-center gap-1.5">
          <History size={15} className="text-sky-500" />
          Immutable Organization Audit Log
        </div>
        <p className="text-[11px] text-slate-500">
          Tracks changes to company profile, member roles, inventory, orders, data imports, automation approvals, and AI runs. Entries are append-only in cloud storage.
        </p>
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by action, user email, module, or description..."
          className="w-full min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
        />
      </div>

      {filtered.length === 0 ? (
        <p className="text-slate-500 py-6 text-center border border-dashed border-slate-300 dark:border-slate-800 rounded-xl">
          {isSignedIn
            ? 'No audit events match your filter.'
            : 'Local preview mode logs actions inside this session only. Sign in via Settings for persistent cloud audit logs.'}
        </p>
      ) : (
        <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
          <table className="w-full text-left border-collapse text-[11px]">
            <thead className="bg-slate-100 dark:bg-slate-900">
              <tr>
                <th className="px-3 py-2 font-semibold whitespace-nowrap">Timestamp</th>
                <th className="px-3 py-2 font-semibold whitespace-nowrap">Actor</th>
                <th className="px-3 py-2 font-semibold whitespace-nowrap">Action</th>
                <th className="px-3 py-2 font-semibold">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {filtered.slice(0, 100).map((log) => (
                <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                  <td className="px-3 py-2 font-mono-num whitespace-nowrap text-slate-500">
                    {log.createdAt.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{log.actorEmail}</td>
                  <td className="px-3 py-2 font-mono-num text-sky-600 dark:text-sky-400 whitespace-nowrap">
                    {log.action}
                  </td>
                  <td className="px-3 py-2">{log.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
