'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  BellOff,
  Brain,
  CalendarClock,
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  FileText,
  Inbox,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Workflow,
  Zap,
} from 'lucide-react';
import { Badge, Button, Card, EmptyState, Input, LoadingCards, Select, cn } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import type {
  ChiefOfStaffSettingsRecord,
  CustomRoutineDef,
  IntelligenceInsightRecord,
  WorkflowRunRecord,
  AutomationRuleRecord,
  AgentApprovalRecord,
} from '@/lib/types';
import type { UnifiedContextBundle } from '@/lib/chief-of-staff/context-engine';
import { formatPlanBlockTime, type DailyPlanPreview, type FounderIntelligenceReport } from '@/lib/chief-of-staff/planning-and-reports';
import { WORKFLOW_ACTIONS, WORKFLOW_TRIGGERS } from '@/lib/chief-of-staff/workflow-engine';

type CosTab = 'overview' | 'inbox' | 'plan' | 'workflows' | 'reports' | 'memory' | 'usage';

interface CosPayload {
  todayStr: string;
  settings: ChiefOfStaffSettingsRecord;
  emergencyStop: boolean;
  insights: IntelligenceInsightRecord[];
  openInsightsCount: number;
  context: UnifiedContextBundle;
  dailyPlan: DailyPlanPreview;
  workflows: AutomationRuleRecord[];
  workflowRuns: WorkflowRunRecord[];
  routines: CustomRoutineDef[];
  pendingApprovals: AgentApprovalRecord[];
  aiUsage: {
    scope?: string;
    totalRequests: number;
    totalTokens: number;
    estimatedCostUsd: number;
    historyLimit: number;
    dailyBudget?: {
      maxRequests: number;
      maxTokens: number;
      usedRequestsToday: number;
      usedTokensToday: number;
    };
    byModel: Array<{ provider: string; model: string; requests: number; totalTokens: number; estimatedCostUsd: number }>;
    configuredProviders: string[];
  };
  projects: Array<{ id: string; name: string; status: string }>;
}

const URGENCY_TONE: Record<string, 'red' | 'amber' | 'accent' | 'neutral'> = {
  critical: 'red',
  high: 'amber',
  medium: 'accent',
  low: 'neutral',
};

export function ChiefOfStaffClient() {
  const { showToast } = useToast();
  const [tab, setTab] = useState<CosTab>('overview');
  const [data, setData] = useState<CosPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Workflow builder form state
  const [wfName, setWfName] = useState('');
  const [wfTrigger, setWfTrigger] = useState<string>('new_github_issue');
  const [wfAction, setWfAction] = useState<string>('suggest_task');
  const [wfProject, setWfProject] = useState('');
  const [wfCommand, setWfCommand] = useState('');
  const [wfCooldown, setWfCooldown] = useState(60);
  const [wfRequireApproval, setWfRequireApproval] = useState(true);

  // Reports
  const [reportPeriod, setReportPeriod] = useState<'weekly' | 'monthly'>('weekly');
  const [report, setReport] = useState<FounderIntelligenceReport | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);

  // Settings
  const [briefShortcut, setBriefShortcut] = useState('Ctrl+Alt+B');
  const [inboxShortcut, setInboxShortcut] = useState('Ctrl+Alt+J');
  const [tokenBudget, setTokenBudget] = useState(3000);
  const [allowReversible, setAllowReversible] = useState(false);

  const loadData = useCallback(async (showSpin = false) => {
    if (showSpin) setRefreshing(true);
    try {
      const res = await fetch('/api/chief-of-staff');
      if (res.ok) {
        const json = (await res.json()) as CosPayload;
        setData(json);
        setBriefShortcut(json.settings.daily_briefing_shortcut);
        setInboxShortcut(json.settings.intelligence_inbox_shortcut);
        setTokenBudget(json.settings.context_token_budget);
        setAllowReversible(json.settings.allow_reversible_internal_actions);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void loadData(), 0);
    return () => window.clearTimeout(t);
  }, [loadData]);

  const loadReport = useCallback(async (period: 'weekly' | 'monthly') => {
    setLoadingReport(true);
    try {
      const res = await fetch(`/api/chief-of-staff/report?period=${period}`);
      if (res.ok) {
        const json = (await res.json()) as { report: FounderIntelligenceReport };
        setReport(json.report);
      }
    } finally {
      setLoadingReport(false);
    }
  }, []);

  useEffect(() => {
    if (tab !== 'reports') return;
    const t = window.setTimeout(() => void loadReport(reportPeriod), 0);
    return () => window.clearTimeout(t);
  }, [loadReport, reportPeriod, tab]);

  const handleInsightOp = async (
    insightId: string,
    op: 'accept' | 'create_task' | 'snooze' | 'dismiss' | 'resolve' | 'disable_similar'
  ) => {
    const res = await fetch('/api/chief-of-staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'insight_action', insight_id: insightId, op }),
    });
    if (res.ok) {
      showToast({
        title:
          op === 'create_task'
            ? 'Linked task created'
            : op === 'disable_similar'
              ? 'Similar recommendations disabled'
              : `Insight marked ${op}`,
        tone: 'green',
        durationMs: 2000,
      });
      await loadData();
    } else {
      showToast({ title: 'Could not update insight', tone: 'red' });
    }
  };

  const handleCreateWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wfName.trim()) return;
    const res = await fetch('/api/chief-of-staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_workflow',
        name: wfName.trim(),
        trigger: wfTrigger,
        workflow_action: wfAction,
        project_id: wfProject || null,
        command_template: wfCommand.trim() || wfName.trim(),
        cooldown_minutes: wfCooldown,
        require_approval: wfRequireApproval,
        enabled: false,
      }),
    });
    if (res.ok) {
      setWfName('');
      setWfCommand('');
      showToast({ title: 'Workflow created (disabled until you opt in)', tone: 'green' });
      await loadData();
    } else {
      showToast({ title: 'Could not create workflow', tone: 'red' });
    }
  };

  const handleWorkflowOp = async (
    body: Record<string, unknown>,
    successMsg: string
  ) => {
    const res = await fetch('/api/chief-of-staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as { reason?: string; error?: string };
    if (res.ok) {
      showToast({ title: successMsg, description: json.reason, tone: 'green' });
      await loadData();
    } else {
      showToast({ title: 'Workflow action failed', description: json.error, tone: 'red' });
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/chief-of-staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'save_settings',
        daily_briefing_shortcut: briefShortcut,
        intelligence_inbox_shortcut: inboxShortcut,
        context_token_budget: tokenBudget,
        allow_reversible_internal_actions: allowReversible,
      }),
    });
    if (res.ok) {
      showToast({ title: 'Chief of Staff preferences saved', tone: 'green' });
      await loadData();
    }
  };

  if (loading || !data) return <LoadingCards count={4} />;

  const openInsights = data.insights.filter((i) => i.status === 'open');

  return (
    <div className="space-y-4 pb-10">
      {/* Compact Header */}
      <header className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-3 border-b border-[var(--arc-border)] pb-3">
        <div>
          <div className="arc-mono inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-[var(--arc-accent-text)]">
            <Sparkles className="h-3.5 w-3.5" /> ARC 2.0 · Proactive OS
          </div>
          <h1 className="font-editorial mt-0.5 text-3xl sm:text-[34px] font-medium tracking-tight leading-tight">
            Chief of Staff
          </h1>
          <p className="text-xs text-[var(--arc-text-secondary)]">
            Unified intelligence inbox, capacity-bounded planning, guarded workflows, founder reports &amp; AI usage.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {data.emergencyStop && (
            <Badge tone="red">
              <ShieldAlert className="h-3 w-3 mr-1 inline" /> Emergency Stop Active
            </Badge>
          )}
          <Badge tone={openInsights.length > 0 ? 'amber' : 'green'}>
            {openInsights.length} open insight(s)
          </Badge>
          <Badge tone={data.pendingApprovals.length > 0 ? 'amber' : 'neutral'}>
            {data.pendingApprovals.length} pending approval(s)
          </Badge>
          <Button size="sm" variant="secondary" disabled={refreshing} onClick={() => void loadData(true)}>
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} /> Refresh Intelligence
          </Button>
          <Link href="/briefings">
            <Button size="sm">
              <FileText className="h-3.5 w-3.5" /> Daily Briefing
            </Button>
          </Link>
        </div>
      </header>

      {/* Tabs */}
      <nav className="flex flex-wrap items-center gap-1">
        {(
          [
            { id: 'overview', label: 'Overview', icon: Sparkles },
            { id: 'inbox', label: `Inbox (${openInsights.length})`, icon: Inbox },
            { id: 'plan', label: 'Daily Plan', icon: CalendarClock },
            { id: 'workflows', label: `Workflows (${data.workflows.length})`, icon: Workflow },
            { id: 'reports', label: 'Founder Reports', icon: FileText },
            { id: 'memory', label: `Context & Memory (${data.context.memoryLinks.length})`, icon: Brain },
            { id: 'usage', label: 'AI Usage & Settings', icon: Cpu },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={cn(
              'arc-spring-btn inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer',
              tab === id
                ? 'border border-[var(--arc-accent)]/35 bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
                : 'text-[var(--arc-text-secondary)] hover:bg-[var(--arc-surface-elevated)]'
            )}
          >
            <Icon className="h-3.5 w-3.5" /> {label}
          </button>
        ))}
      </nav>

      {/* OVERVIEW */}
      {tab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="lg:col-span-2 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold">Priority Proactive Insights</h2>
                <button
                  type="button"
                  onClick={() => setTab('inbox')}
                  className="text-xs font-semibold text-[var(--arc-accent-text)] hover:underline cursor-pointer"
                >
                  Open full inbox →
                </button>
              </div>
              {openInsights.length === 0 ? (
                <EmptyState
                  icon={<CheckCircle2 className="h-5 w-5" />}
                  title="All clear"
                  description="No urgent proactive alerts detected right now."
                />
              ) : (
                <ul className="space-y-2">
                  {openInsights.slice(0, 5).map((item) => (
                    <li key={item.id} className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/55 p-3 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Badge tone={URGENCY_TONE[item.urgency] || 'neutral'}>{item.urgency}</Badge>
                          <span className="text-xs font-bold">{item.title}</span>
                        </div>
                        <span className="arc-mono text-[10px] text-[var(--arc-text-muted)]">{item.affected_area} · {item.source_freshness}</span>
                      </div>
                      <p className="text-xs text-[var(--arc-text-secondary)]">{item.what_happened} — {item.recommended_action}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card className="space-y-3">
              <h2 className="text-sm font-bold flex items-center gap-1.5">
                <Zap className="h-4 w-4 text-[var(--arc-accent-text)]" /> Contextual Work Routines
              </h2>
              <ul className="space-y-2">
                {data.routines.map((r) => (
                  <li key={r.id} className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/50 p-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">{r.name}</span>
                      <Link
                        href={r.href}
                        className="inline-flex items-center gap-1 rounded-full bg-[var(--arc-accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--arc-accent-text)]"
                      >
                        Launch <ExternalLink className="h-2.5 w-2.5" />
                      </Link>
                    </div>
                    <p className="text-[11px] text-[var(--arc-text-muted)]">{r.description}</p>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      )}

      {/* INTELLIGENCE INBOX */}
      {tab === 'inbox' && (
        <div className="space-y-3">
          {data.insights.length === 0 ? (
            <Card>
              <EmptyState icon={<Inbox className="h-5 w-5" />} title="Inbox empty" description="Proactive alerts appear here as ARC monitors your modules." />
            </Card>
          ) : (
            data.insights.map((ins) => (
              <Card key={ins.id} className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={URGENCY_TONE[ins.urgency] || 'neutral'}>{ins.urgency}</Badge>
                    <Badge tone="neutral">{ins.affected_area}</Badge>
                    <Badge tone="neutral">confidence: {ins.confidence}</Badge>
                    <Badge tone={ins.source_freshness === 'live' ? 'green' : 'amber'}>{ins.source_freshness}</Badge>
                    <Badge tone={ins.status === 'open' ? 'accent' : 'neutral'}>{ins.status}</Badge>
                  </div>
                </div>
                <div>
                  <h3 className="text-sm font-bold">{ins.title}</h3>
                  <p className="text-xs text-[var(--arc-text-secondary)] mt-0.5">
                    <strong>What happened:</strong> {ins.what_happened}
                  </p>
                  <p className="text-xs text-[var(--arc-text-secondary)]">
                    <strong>Why it matters:</strong> {ins.why_it_matters}
                  </p>
                  <p className="text-xs text-[var(--arc-accent-text)] mt-1">
                    <strong>Recommended next action:</strong> {ins.recommended_action}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <Button size="sm" onClick={() => void handleInsightOp(ins.id, 'create_task')}>
                    <Plus className="h-3 w-3" /> Create Task
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => void handleInsightOp(ins.id, 'accept')}>Accept</Button>
                  <Button size="sm" variant="secondary" onClick={() => void handleInsightOp(ins.id, 'snooze')}>Snooze 24h</Button>
                  <Button size="sm" variant="secondary" onClick={() => void handleInsightOp(ins.id, 'resolve')}>Resolve</Button>
                  <Button size="sm" variant="secondary" onClick={() => void handleInsightOp(ins.id, 'dismiss')}>Dismiss</Button>
                  <Button size="sm" variant="secondary" onClick={() => void handleInsightOp(ins.id, 'disable_similar')}>
                    <BellOff className="h-3 w-3" /> Disable Similar
                  </Button>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* DAILY PLAN */}
      {tab === 'plan' && (
        <div className="space-y-4">
          <Card className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold">Daily Plan Preview ({data.dailyPlan.date})</h2>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="neutral">Window: {data.dailyPlan.availableMinutes}m</Badge>
                <Badge tone={data.dailyPlan.overCapacity ? 'red' : 'green'}>
                  Allocated: {data.dailyPlan.allocatedMinutes}m
                </Badge>
                <Badge tone="amber">Requires Approval Before Rescheduling</Badge>
                {data.dailyPlan.blocks.some((b) => !b.fixed && b.taskId) && (
                  <Button
                    size="sm"
                    onClick={() =>
                      void handleWorkflowOp(
                        {
                          action: 'apply_daily_plan',
                          approved: true,
                          date: data.dailyPlan.date,
                          blocks: data.dailyPlan.blocks
                            .filter((b): b is typeof b & { taskId: string } => !b.fixed && Boolean(b.taskId))
                            .map((b) => ({
                              taskId: b.taskId,
                              startMinute: b.startMinute,
                              endMinute: b.endMinute,
                            })),
                        },
                        'Approved daily plan applied to task schedule'
                      )
                    }
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Apply Plan (Approve)
                  </Button>
                )}
              </div>
            </div>
            <ul className="space-y-1.5 pt-1">
              {data.dailyPlan.blocks.map((b) => (
                <li
                  key={b.id}
                  className={cn(
                    'flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs',
                    b.fixed ? 'border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)]' : 'border-[var(--arc-border)] bg-[var(--arc-bg)]/50'
                  )}
                >
                  <div className="min-w-0">
                    <span className="arc-mono font-bold text-[var(--arc-accent-text)] mr-2">
                      {formatPlanBlockTime(b)}
                    </span>
                    <span className="font-semibold">{b.title}</span>
                    <div className="text-[11px] text-[var(--arc-text-muted)]">{b.rationale}</div>
                  </div>
                  <Badge tone={b.fixed ? 'neutral' : b.kind === 'study_goal' ? 'green' : 'accent'}>
                    {b.kind.replace(/_/g, ' ')}
                  </Badge>
                </li>
              ))}
            </ul>
            {data.dailyPlan.unscheduledTasks.length > 0 && (
              <div className="pt-2 text-xs text-[var(--arc-text-secondary)]">
                <strong>Deferred to protect capacity ({data.dailyPlan.unscheduledTasks.length}):</strong>{' '}
                {data.dailyPlan.unscheduledTasks.map((u) => u.title).join(', ')}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* WORKFLOWS & HISTORY */}
      {tab === 'workflows' && (
        <div className="space-y-4">
          <Card>
            <form onSubmit={handleCreateWorkflow} className="space-y-2.5">
              <h2 className="text-sm font-bold">Visual Workflow Builder (Opt-In Trigger → Action)</h2>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <Input value={wfName} onChange={(e) => setWfName(e.target.value)} placeholder="Workflow name…" className="sm:col-span-3" />
                <Select value={wfTrigger} onChange={(e) => setWfTrigger(e.target.value)} className="sm:col-span-3">
                  {WORKFLOW_TRIGGERS.map((t) => (
                    <option key={t} value={t}>Trigger: {t.replace(/_/g, ' ')}</option>
                  ))}
                </Select>
                <Select value={wfAction} onChange={(e) => setWfAction(e.target.value)} className="sm:col-span-3">
                  {WORKFLOW_ACTIONS.map((a) => (
                    <option key={a} value={a}>Action: {a.replace(/_/g, ' ')}</option>
                  ))}
                </Select>
                <Select value={wfProject} onChange={(e) => setWfProject(e.target.value)} className="sm:col-span-3">
                  <option value="">All projects</option>
                  {data.projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </Select>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input value={wfCommand} onChange={(e) => setWfCommand(e.target.value)} placeholder="Task/insight template…" className="flex-1 min-w-[200px]" />
                <Input type="number" min={0} max={10080} value={wfCooldown} onChange={(e) => setWfCooldown(Number(e.target.value) || 60)} className="w-28" aria-label="Cooldown minutes" />
                <label className="text-xs inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={wfRequireApproval} onChange={(e) => setWfRequireApproval(e.target.checked)} />
                  Require Approval
                </label>
                <Button type="submit" size="sm"><Plus className="h-3.5 w-3.5" /> Add Workflow</Button>
              </div>
            </form>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
                Configured Workflows ({data.workflows.length})
              </h3>
              {data.workflows.length === 0 ? (
                <p className="text-xs text-[var(--arc-text-muted)]">No workflows configured yet.</p>
              ) : (
                <ul className="space-y-2">
                  {data.workflows.map((wf) => (
                    <li key={wf.id} className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/50 p-3 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold">{wf.name}</span>
                        <Badge tone={wf.enabled ? 'green' : 'neutral'}>{wf.enabled ? 'Enabled' : 'Disabled'}</Badge>
                      </div>
                      <div className="text-[11px] text-[var(--arc-text-muted)]">
                        {wf.condition_summary} · last: {wf.last_status || 'never'}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <Button size="sm" variant="secondary" onClick={() => void handleWorkflowOp({ action: 'toggle_workflow', rule_id: wf.id, enabled: !wf.enabled }, wf.enabled ? 'Workflow disabled' : 'Workflow enabled')}>
                          {wf.enabled ? 'Disable' : 'Enable'}
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => void handleWorkflowOp({ action: 'run_workflow', rule_id: wf.id, dry_run: true }, 'Dry-run preview complete')}>
                          Preview
                        </Button>
                        <Button size="sm" onClick={() => void handleWorkflowOp({ action: 'run_workflow', rule_id: wf.id }, 'Workflow executed')}>
                          <Play className="h-3 w-3" /> Test Run
                        </Button>
                        <button type="button" onClick={() => void handleWorkflowOp({ action: 'delete_workflow', rule_id: wf.id }, 'Workflow deleted')} className="text-red-500 ml-auto cursor-pointer" aria-label="Delete workflow">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card className="space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
                Execution History ({data.workflowRuns.length})
              </h3>
              {data.workflowRuns.length === 0 ? (
                <p className="text-xs text-[var(--arc-text-muted)]">No workflow runs recorded yet.</p>
              ) : (
                <ul className="space-y-1.5 text-xs">
                  {data.workflowRuns.map((run) => (
                    <li key={run.id} className="flex items-center justify-between gap-2 rounded-lg bg-[var(--arc-bg)]/60 px-3 py-2">
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{run.rule_name}</div>
                        <div className="text-[11px] text-[var(--arc-text-muted)] truncate">{run.summary}</div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {run.status === 'awaiting_approval' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              void handleWorkflowOp(
                                { action: 'resume_approved_run', run_id: run.id },
                                'Resumed approved workflow run'
                              )
                            }
                          >
                            Resume
                          </Button>
                        )}
                        {run.status === 'running' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              void handleWorkflowOp(
                                { action: 'cancel_run', run_id: run.id },
                                'Workflow run cancelled'
                              )
                            }
                          >
                            Cancel
                          </Button>
                        )}
                        <Badge tone={run.status === 'completed' ? 'green' : run.status === 'failed' ? 'red' : 'amber'}>
                          {run.status}
                        </Badge>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* FOUNDER REPORTS */}
      {tab === 'reports' && (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button size="sm" variant={reportPeriod === 'weekly' ? 'primary' : 'secondary'} onClick={() => setReportPeriod('weekly')}>Weekly</Button>
              <Button size="sm" variant={reportPeriod === 'monthly' ? 'primary' : 'secondary'} onClick={() => setReportPeriod('monthly')}>Monthly</Button>
            </div>
            <div className="flex flex-wrap gap-2">
              <a href={`/api/chief-of-staff/report?period=${reportPeriod}&format=json`} className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--arc-border-strong)] px-3 text-xs font-semibold">
                <Download className="h-3.5 w-3.5" /> JSON
              </a>
              <a href={`/api/chief-of-staff/report?period=${reportPeriod}&format=csv`} className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--arc-border-strong)] px-3 text-xs font-semibold">
                <Download className="h-3.5 w-3.5" /> CSV
              </a>
              <a href={`/api/chief-of-staff/report?period=${reportPeriod}&format=markdown`} className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--arc-border-strong)] px-3 text-xs font-semibold">
                <Download className="h-3.5 w-3.5" /> Markdown
              </a>
            </div>
          </div>
          {loadingReport || !report ? (
            <p className="text-xs text-[var(--arc-text-muted)]">Generating report…</p>
          ) : (
            <pre className="whitespace-pre-wrap rounded-xl bg-[var(--arc-bg)]/70 p-4 text-xs leading-relaxed text-[var(--arc-text)]">
              {report.markdown}
            </pre>
          )}
        </Card>
      )}

      {/* CONTEXT & MEMORY LINKS */}
      {tab === 'memory' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="space-y-2.5">
            <h3 className="text-sm font-bold">Bounded Unified Context (~{data.context.approxTokensUsed}/{data.context.tokenBudget} tokens)</h3>
            <p className="text-[11px] text-[var(--arc-text-muted)]">
              Privacy mode: {data.context.privacyMode} · Missing/unconfigured: {data.context.missingSources.join(', ') || 'none'}
            </p>
            <ul className="space-y-1.5 text-xs">
              {data.context.snippets.map((s) => (
                <li key={s.id} className="rounded-lg bg-[var(--arc-bg)]/60 p-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold">{s.title}</span>
                    <Badge tone={s.trustLevel === 'observed_fact' ? 'green' : 'amber'}>{s.trustLevel}</Badge>
                  </div>
                  <p className="text-[11px] text-[var(--arc-text-secondary)] mt-0.5">{s.summary}</p>
                  <div className="arc-mono text-[10px] text-[var(--arc-text-muted)]">{s.evidenceRef}</div>
                </li>
              ))}
            </ul>
          </Card>

          <Card className="space-y-2.5">
            <h3 className="text-sm font-bold">Memory Relationship Links ({data.context.memoryLinks.length})</h3>
            {data.context.memoryLinks.length === 0 ? (
              <p className="text-xs text-[var(--arc-text-muted)]">No cross-entity memory links matched yet.</p>
            ) : (
              <ul className="space-y-1.5 text-xs">
                {data.context.memoryLinks.map((lnk, idx) => (
                  <li key={`${lnk.memoryId}-${idx}`} className="rounded-lg bg-[var(--arc-bg)]/60 p-2.5">
                    <div className="flex items-center gap-1.5">
                      <strong>{lnk.memoryTitle}</strong>
                      <span className="text-[var(--arc-text-muted)]">→ {lnk.linkedType}: {lnk.linkedLabel}</span>
                    </div>
                    <div className="text-[11px] text-[var(--arc-text-muted)]">{lnk.evidenceReason} · {lnk.trustLevel}</div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      {/* AI USAGE & SETTINGS */}
      {tab === 'usage' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="space-y-3">
            <h3 className="text-sm font-bold">AI Usage Dashboard (Zero-Cost Routing)</h3>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-[var(--arc-bg)] p-3">
                <div className="arc-mono text-[10px] uppercase text-[var(--arc-text-muted)]">Requests</div>
                <div className="font-editorial text-2xl">{data.aiUsage.totalRequests}</div>
              </div>
              <div className="rounded-xl bg-[var(--arc-bg)] p-3">
                <div className="arc-mono text-[10px] uppercase text-[var(--arc-text-muted)]">Tokens</div>
                <div className="font-editorial text-2xl">{data.aiUsage.totalTokens}</div>
              </div>
              <div className="rounded-xl bg-[var(--arc-bg)] p-3">
                <div className="arc-mono text-[10px] uppercase text-[var(--arc-text-muted)]">Est. Cost</div>
                <div className="font-editorial text-2xl">${data.aiUsage.estimatedCostUsd.toFixed(4)}</div>
              </div>
            </div>
            <p className="text-xs text-[var(--arc-text-secondary)]">
              Configured providers: <strong>{data.aiUsage.configuredProviders.join(', ') || 'None (deterministic offline fallback active)'}</strong>
            </p>
            {data.aiUsage.dailyBudget && (
              <p className="text-[11px] text-[var(--arc-text-muted)]">
                Daily user budget: {data.aiUsage.dailyBudget.usedRequestsToday}/{data.aiUsage.dailyBudget.maxRequests} requests ·{' '}
                {data.aiUsage.dailyBudget.usedTokensToday}/{data.aiUsage.dailyBudget.maxTokens} tokens
                {data.aiUsage.scope ? ` (scope: ${data.aiUsage.scope})` : ''}
              </p>
            )}
            {data.aiUsage.byModel.length > 0 && (
              <ul className="space-y-1 text-xs">
                {data.aiUsage.byModel.map((m) => (
                  <li key={`${m.provider}/${m.model}`} className="flex justify-between rounded-lg bg-[var(--arc-bg)]/60 px-3 py-1.5">
                    <span>{m.provider}/{m.model}</span>
                    <span className="arc-mono">{m.requests} req · {m.totalTokens} tok</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <form onSubmit={handleSaveSettings} className="space-y-3">
              <h3 className="text-sm font-bold">Chief of Staff Shortcuts &amp; Guardrails</h3>
              <div>
                <label className="text-[11px] text-[var(--arc-text-muted)] block mb-1">Daily Briefing Shortcut</label>
                <Input value={briefShortcut} onChange={(e) => setBriefShortcut(e.target.value)} />
              </div>
              <div>
                <label className="text-[11px] text-[var(--arc-text-muted)] block mb-1">Intelligence Inbox Shortcut</label>
                <Input value={inboxShortcut} onChange={(e) => setInboxShortcut(e.target.value)} />
              </div>
              <div>
                <label className="text-[11px] text-[var(--arc-text-muted)] block mb-1">Context Token Budget (500–16000)</label>
                <Input type="number" min={500} max={16000} value={tokenBudget} onChange={(e) => setTokenBudget(Number(e.target.value) || 3000)} />
              </div>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input type="checkbox" checked={allowReversible} onChange={(e) => setAllowReversible(e.target.checked)} />
                Allow opt-in reversible internal actions (external/destructive actions stay strictly gated)
              </label>
              <Button type="submit" size="sm">Save Preferences</Button>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
