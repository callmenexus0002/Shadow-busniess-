import React, { useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Pause,
  Play,
  ShieldAlert,
  Sparkles,
  Workflow,
  XCircle,
} from 'lucide-react';
import type {
  EnterpriseWorkspaceData,
  OrchestrationJob,
  OrgAutomationRule,
} from '../../../types/enterprise.ts';

interface AutomationPanelProps {
  data: EnterpriseWorkspaceData;
  onToggleRule: (rule: OrgAutomationRule) => void;
  onRunRule: (rule: OrgAutomationRule) => void;
  onResolveExecution: (execId: string, decision: 'approve' | 'reject') => void;
}

export const AutomationEnginePanel: React.FC<AutomationPanelProps> = ({
  data,
  onToggleRule,
  onRunRule,
  onResolveExecution,
}) => {
  const pendingExecs = data.automationExecutions.filter((e) => e.status === 'awaiting_approval');

  return (
    <div className="space-y-5 text-xs">
      {/* Approval Queue */}
      <div className="space-y-2">
        <div className="font-semibold flex items-center gap-1.5">
          <ShieldAlert size={15} className="text-amber-500" />
          Human Approval Queue ({pendingExecs.length})
        </div>
        {pendingExecs.length === 0 ? (
          <p className="text-slate-500 p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-800 text-center">
            No pending actions require approval right now. Run a rule below to evaluate current business records.
          </p>
        ) : (
          pendingExecs.map((ex) => (
            <div key={ex.id} className="p-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 dark:bg-amber-950/30 space-y-2">
              <div className="font-semibold text-amber-800 dark:text-amber-300">{ex.ruleName}</div>
              <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{ex.analysisSummary}</p>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onResolveExecution(ex.id, 'approve')}
                  className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium"
                >
                  Approve &amp; Execute
                </button>
                <button
                  type="button"
                  onClick={() => onResolveExecution(ex.id, 'reject')}
                  className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800"
                >
                  Reject
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Rules / Templates */}
      <div className="space-y-2">
        <div className="font-semibold flex items-center gap-1.5">
          <Workflow size={15} className="text-sky-500" />
          Automation Rules (Trigger → Analysis → Proposal → Approval → Audit)
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {data.automationRules.map((rule) => (
            <div key={rule.id} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold">{rule.name}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{rule.description}</div>
                </div>
                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded shrink-0 ${rule.enabled ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : 'bg-slate-500/15 text-slate-500'}`}>
                  {rule.enabled ? 'Active' : 'Paused'}
                </span>
              </div>
              <div className="text-[10px] text-slate-400">
                Trigger: {rule.triggerType} · Condition: {rule.conditionSummary} · Approval required
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  disabled={!rule.enabled}
                  onClick={() => onRunRule(rule)}
                  className="min-h-[32px] px-3 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white font-medium inline-flex items-center gap-1"
                >
                  <Play size={12} /> Run Now
                </button>
                <button
                  type="button"
                  onClick={() => onToggleRule(rule)}
                  className="min-h-[32px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                >
                  {rule.enabled ? <Pause size={12} /> : <Play size={12} />}
                  {rule.enabled ? 'Pause' : 'Resume'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Execution History */}
      {data.automationExecutions.length > 0 && (
        <div className="space-y-2">
          <div className="font-semibold">Execution History</div>
          {data.automationExecutions.slice(0, 12).map((ex) => (
            <div key={ex.id} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="min-w-0 flex-1">
                <span className="font-semibold">{ex.ruleName}:</span>{' '}
                <span className="text-slate-500">{ex.analysisSummary}</span>
              </div>
              <span className="font-semibold uppercase text-[10px] text-slate-500 shrink-0">
                {ex.status.replace(/_/g, ' ')}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

interface MultiAgentPanelProps {
  jobs: OrchestrationJob[];
  isSignedIn: boolean;
  busy: boolean;
  error: string | null;
  quota?: { userUsed: number; userLimit: number; orgUsed: number; orgLimit: number } | null;
  onRunOrchestrator: (
    goal: string,
    preferredModel?: 'gemini-helium' | 'gemini-3.5-flash-lite',
  ) => Promise<void>;
}

const PRESET_GOALS = [
  'Analyze my entire business and tell me what needs improvement.',
  'Identify low-stock risks and reorder priorities.',
  'Analyze profit margins, expenses, and cash flow.',
  'Analyze carrier delays, logistics bottlenecks, and warehouse capacity.',
];

export const MultiAgentOrchestratorPanel: React.FC<MultiAgentPanelProps> = ({
  jobs,
  isSignedIn,
  busy,
  error,
  quota,
  onRunOrchestrator,
}) => {
  const [goal, setGoal] = useState(PRESET_GOALS[0]);
  const [preferredModel, setPreferredModel] = useState<'gemini-helium' | 'gemini-3.5-flash-lite'>('gemini-helium');

  return (
    <div className="space-y-4 text-xs">
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="font-semibold flex items-center gap-1.5">
              <Sparkles size={15} className="text-sky-500" />
              Multi-AI Intelligence Orchestrator (11 Specialist Agents)
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Includes Business, Finance, Inventory, Sales, Customer Intel, Operations, Logistics Analyst, Research, Data Analyst, Quality Verifier, and Report Agents.
            </p>
          </div>
          {quota && (
            <div className="text-[10px] font-mono text-slate-500 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1">
              Quota: {quota.userUsed}/{quota.userLimit} user · {quota.orgUsed}/{quota.orgLimit} org
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {PRESET_GOALS.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGoal(g)}
              className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:border-sky-500 text-[11px]"
            >
              {g.slice(0, 42)}...
            </button>
          ))}
        </div>

        <textarea
          rows={2}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder="Describe your business analysis goal..."
          className="w-full p-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
        />

        {!isSignedIn && (
          <div className="text-[11px] text-amber-600 dark:text-amber-400">
            Sign in inside Settings to run cloud multi-agent orchestration securely against your isolated organization workspace.
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={preferredModel}
            onChange={(e) =>
              setPreferredModel(e.target.value as 'gemini-helium' | 'gemini-3.5-flash-lite')
            }
            className="min-h-[38px] px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs"
          >
            <option value="gemini-helium">Model: Gemini Helium (Balanced)</option>
            <option value="gemini-3.5-flash-lite">Model: Gemini 3.5 Flash Lite (Fast)</option>
          </select>
          <button
            type="button"
            disabled={busy || !goal.trim() || !isSignedIn}
            onClick={() => void onRunOrchestrator(goal.trim(), preferredModel)}
            className="min-h-[38px] px-4 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white font-medium inline-flex items-center gap-2"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {busy ? 'Running Specialist Agents...' : 'Run Multi-Agent Analysis'}
          </button>
        </div>

        {error && (
          <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-500">
            {error}
          </div>
        )}
      </div>

      {/* Latest & Historical Jobs */}
      {jobs.map((job) => (
        <div key={job.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-sm">{job.goal}</div>
            <span className="text-[10px] uppercase font-semibold px-2 py-0.5 rounded bg-sky-500/10 text-sky-600 dark:text-sky-400">
              {job.status} · {job.agentsUsed.length} agents
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {job.agentsUsed.map((ag) => (
              <div key={ag.agentId} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="font-semibold truncate">{ag.agentName}</span>
                  {ag.status === 'completed' ? (
                    <CheckCircle2 size={13} className="text-emerald-500 shrink-0" />
                  ) : (
                    <XCircle size={13} className="text-rose-500 shrink-0" />
                  )}
                </div>
                <div className="text-[10px] text-slate-400">
                  {ag.modelUsed} · {ag.durationMs}ms
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-3">
                  {ag.summary}
                </p>
              </div>
            ))}
          </div>

          {job.verificationChecks.length > 0 && (
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-1">
              <div className="font-semibold text-[11px]">Quality Verification Checks (Deterministic)</div>
              {job.verificationChecks.map((chk, idx) => (
                <div key={idx} className="text-[11px] flex items-center gap-1.5">
                  <span className={chk.passed ? 'text-emerald-500 font-semibold' : 'text-amber-500 font-semibold'}>
                    {chk.passed ? 'PASS' : 'WARN'}
                  </span>
                  <span>{chk.label}: {chk.detail}</span>
                </div>
              ))}
            </div>
          )}

          {job.conflictAlerts && job.conflictAlerts.length > 0 && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 space-y-1.5">
              <div className="font-semibold text-[11px] text-amber-700 dark:text-amber-300">
                Cross-Agent Conflict Alerts ({job.conflictAlerts.length})
              </div>
              {job.conflictAlerts.map((ca) => (
                <div key={ca.id} className="text-[11px]">
                  <span className="font-semibold">{ca.agents.join(' vs ')}:</span> {ca.summary}{' '}
                  <span className="text-slate-500">({ca.resolutionHint})</span>
                </div>
              ))}
            </div>
          )}

          <div className="p-3.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 whitespace-pre-wrap leading-relaxed">
            {job.consolidatedReport}
          </div>

          <div className="text-[10px] text-slate-400">
            Limitations: {job.limitations.join(' ')}
          </div>
        </div>
      ))}
    </div>
  );
};
