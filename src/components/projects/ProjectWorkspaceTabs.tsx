'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Circle,
  Clock,
  ExternalLink,
  FileText,
  GitBranch,
  History,
  Link2,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { FormattedChatMessage } from '@/components/ai/FormattedChatMessage';
import { LeadSenseStatusCard } from '@/components/founder/LeadSenseStatusCard';
import { ProjectProductivityCard } from '@/components/productivity/ProjectProductivityCard';
import { ProjectHealthBadge } from '@/components/founder/ProjectHealthBadge';
import { ProjectLiveIntegrationsPanel } from '@/components/projects/ProjectLiveIntelligence';
import { Badge, Button, Card, EmptyState, HatchedBar, Input, Select, Textarea, cn } from '@/components/ui/Primitives';
import { formatCurrency } from '@/lib/domain/calculations';
import {
  ALL_PROJECT_WORKSPACE_SECTIONS,
  PROJECT_WORKSPACE_TEMPLATES,
  type PrioritizedTaskRecommendation,
  type ProjectHealthReport,
  type ProjectTemplateId,
  type ProjectWorkspaceSectionId,
} from '@/lib/domain/project-intelligence';
import type {
  Contact,
  ContentItem,
  Milestone,
  Note,
  Project,
  ProjectDocument,
  Task,
  Transaction,
} from '@/lib/types';

export interface ProjectDetailPayload {
  project: Project;
  template: ProjectTemplateId;
  templateLabel: string;
  enabledSections: ProjectWorkspaceSectionId[];
  health: ProjectHealthReport;
  progress: {
    percent: number;
    completedMilestones: number;
    totalMilestones: number;
    completedTasks: number;
    totalTasks: number;
  };
  productivity: {
    recordedTaskMinutes: number;
    recordedSessionMinutes: number;
    totalRecordedMinutes: number;
    openTasksCount: number;
    lastActivityAt: string | null;
  };
  finance: {
    totalIncome: number;
    totalExpense: number;
    netCashflow: number;
  };
  tasks: Task[];
  milestones: Milestone[];
  documents: ProjectDocument[];
  transactions: Transaction[];
  notes: Note[];
  contacts: Contact[];
  contentItems: ContentItem[];
  topNextTasks: PrioritizedTaskRecommendation[];
  activityTimeline: Array<{
    id: string;
    kind: string;
    timestamp: string;
    title: string;
    detail: string;
  }>;
  integrations: Array<{
    id: string;
    name: string;
    status: 'connected' | 'degraded' | 'unavailable' | 'unconfigured';
    note: string;
  }>;
  currency: string;
  todayStr: string;
}

export interface ProjectTabActions {
  onCreateTask: (title: string, priority: Task['priority'], dueDate: string | null) => Promise<void>;
  onToggleTask: (task: Task) => Promise<void>;
  onCreateMilestone: (title: string, dueDate: string | null) => Promise<void>;
  onToggleMilestone: (milestone: Milestone) => Promise<void>;
  onAddDocument: (name: string, url: string) => Promise<void>;
  onAddTransaction: (payload: {
    type: 'income' | 'expense';
    amount: number;
    category: string;
    description: string;
    transaction_date: string;
  }) => Promise<void>;
  onPatchProject: (patch: Record<string, unknown>) => Promise<boolean>;
  onDeleteProject: () => Promise<void>;
}

const SUGGESTED_ANALYST_QUESTIONS = [
  'What should I work on next in this project?',
  'What is blocking progress or hurting health?',
  'How much have I spent and earned here?',
  'Give me a concise status briefing.',
];

export function ProjectSectionRenderer({
  section,
  data,
  actions,
}: {
  section: ProjectWorkspaceSectionId;
  data: ProjectDetailPayload;
  actions: ProjectTabActions;
}) {
  switch (section) {
    case 'overview':
      return <OverviewTab data={data} actions={actions} />;
    case 'roadmap':
      return <RoadmapTab data={data} actions={actions} />;
    case 'engineering':
      return <EngineeringTab data={data} actions={actions} />;
    case 'tasks':
      return <TasksTab data={data} actions={actions} />;
    case 'milestones':
      return <MilestonesTab data={data} actions={actions} />;
    case 'analytics':
      return <AnalyticsTab data={data} />;
    case 'business_metrics':
      return <BusinessMetricsTab data={data} />;
    case 'finance':
      return <FinanceTab data={data} actions={actions} />;
    case 'documents':
      return <DocumentsTab data={data} actions={actions} />;
    case 'decisions':
      return <DecisionsTab data={data} actions={actions} />;
    case 'activity':
      return <ActivityTab data={data} />;
    case 'ai_analyst':
      return <AiAnalystTab projectId={data.project.id} />;
    case 'integrations':
      return <IntegrationsTab data={data} />;
    case 'settings':
      return <SettingsTab data={data} actions={actions} />;
  }
}

function OverviewTab({ data, actions }: { data: ProjectDetailPayload; actions: ProjectTabActions }) {
  const topTask = data.topNextTasks[0] || null;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label="Progress" value={`${data.progress.percent}%`} sub={`${data.progress.completedTasks}/${data.progress.totalTasks} tasks · ${data.progress.completedMilestones}/${data.progress.totalMilestones} milestones`} />
        <StatCard label="Open tasks" value={`${data.productivity.openTasksCount}`} sub={`${data.health.overdueTasksCount} overdue`} />
        <StatCard label="Logged time" value={`${data.productivity.totalRecordedMinutes}m`} sub={`Tasks ${data.productivity.recordedTaskMinutes}m · Focus ${data.productivity.recordedSessionMinutes}m`} />
        <StatCard label="Net cashflow" value={formatCurrency(data.finance.netCashflow, data.currency)} sub={`In ${formatCurrency(data.finance.totalIncome, data.currency)}`} />
      </div>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold">Explainable Health Report</h2>
          <ProjectHealthBadge status={data.health.status} />
        </div>
        <HatchedBar percent={data.progress.percent} color={data.progress.percent >= 70 ? 'green' : 'accent'} heightClass="h-2.5" />
        <ul className="space-y-1.5 text-xs text-[var(--arc-text-secondary)]">
          {data.health.evidence.map((ev, idx) => (
            <li key={`${ev.signal}-${idx}`} className="flex items-start gap-2">
              <span className={cn('mt-1 h-2 w-2 rounded-full shrink-0', ev.severity === 'critical' ? 'bg-red-500' : ev.severity === 'warning' ? 'bg-amber-500' : 'bg-emerald-500')} />
              <span><strong className="text-[var(--arc-text)]">{ev.signal}:</strong> {ev.detail}</span>
            </li>
          ))}
        </ul>
        <div className="rounded-xl border border-[var(--arc-accent)]/30 bg-[var(--arc-accent-soft)]/50 px-3.5 py-2.5 text-xs">
          <span className="font-bold text-[var(--arc-accent-text)]">Recommended next step: </span>
          <span>{data.health.nextAction}</span>
        </div>
      </Card>

      {topTask && (
        <Card className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 arc-mono text-[10px] font-bold uppercase tracking-wider text-[var(--arc-accent-text)]">
              <Sparkles className="h-3.5 w-3.5" /> Next Best Task (Score {topTask.score})
            </div>
            <Button size="sm" variant="secondary" onClick={() => void actions.onToggleTask(topTask.task)}>
              Mark Done
            </Button>
          </div>
          <div className="text-sm font-semibold">{topTask.task.title}</div>
          <p className="text-xs text-[var(--arc-text-secondary)]">Why: {topTask.explanation}</p>
        </Card>
      )}

      {(data.project.objectives || data.project.description || data.project.risks_blockers) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {(data.project.objectives || data.project.description) && (
            <Card className="space-y-1.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">Objectives &amp; Scope</h3>
              <p className="text-xs whitespace-pre-wrap text-[var(--arc-text-secondary)]">
                {data.project.objectives || data.project.description}
              </p>
            </Card>
          )}
          {data.project.risks_blockers && (
            <Card className="space-y-1.5 border-amber-500/35">
              <h3 className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300 inline-flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" /> Recorded Blockers
              </h3>
              <p className="text-xs whitespace-pre-wrap text-[var(--arc-text-secondary)]">{data.project.risks_blockers}</p>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

function RoadmapTab({ data, actions }: { data: ProjectDetailPayload; actions: ProjectTabActions }) {
  const overdue = data.milestones.filter((m) => !m.completed && m.due_date && m.due_date < data.todayStr);
  const upcoming = data.milestones.filter((m) => !m.completed && m.due_date && m.due_date >= data.todayStr);
  const undated = data.milestones.filter((m) => !m.completed && !m.due_date);
  const done = data.milestones.filter((m) => m.completed);

  const groups = [
    { label: 'Overdue', items: overdue, tone: 'red' as const },
    { label: 'Upcoming', items: upcoming, tone: 'amber' as const },
    { label: 'Backlog (Undated)', items: undated, tone: 'neutral' as const },
    { label: 'Completed', items: done, tone: 'green' as const },
  ];

  return (
    <div className="space-y-4">
      <AddMilestoneInline onAdd={actions.onCreateMilestone} />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {groups.map((g) => (
          <Card key={g.label} className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">{g.label}</h3>
              <Badge tone={g.tone}>{g.items.length}</Badge>
            </div>
            {g.items.length === 0 ? (
              <p className="text-xs text-[var(--arc-text-muted)]">No milestones here.</p>
            ) : (
              <ul className="space-y-1.5">
                {g.items.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-2 rounded-lg bg-[var(--arc-bg)]/60 px-2.5 py-2 text-xs">
                    <button type="button" onClick={() => void actions.onToggleMilestone(m)} className="flex items-center gap-2 min-w-0 text-left cursor-pointer">
                      {m.completed ? <CheckCircle2 className="h-4 w-4 text-[var(--arc-success)] shrink-0" /> : <Circle className="h-4 w-4 text-[var(--arc-text-muted)] shrink-0" />}
                      <span className={cn('truncate', m.completed && 'line-through text-[var(--arc-text-muted)]')}>{m.title}</span>
                    </button>
                    {m.due_date && <span className="arc-mono text-[10px] text-[var(--arc-text-muted)] shrink-0">{m.due_date}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ))}
      </div>
    </div>
  );
}

function EngineeringTab({ data, actions }: { data: ProjectDetailPayload; actions: ProjectTabActions }) {
  const [repoDraft, setRepoDraft] = useState(data.project.repo_url || '');
  const techTasks = data.tasks.filter((t) => t.status !== 'done');
  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-[var(--arc-accent-text)]" />
            <h2 className="text-sm font-bold">Repository URL</h2>
          </div>
          <Badge tone={data.project.repo_url ? 'green' : 'neutral'}>
            {data.project.repo_url ? 'Repo Configured' : 'Optional Link'}
          </Badge>
        </div>
        <p className="text-xs text-[var(--arc-text-secondary)]">
          Live read-only GitHub commits, PRs, issues, releases, and workflow runs appear in the panel below when connected.
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await actions.onPatchProject({ repo_url: repoDraft.trim() });
          }}
          className="flex flex-wrap gap-2"
        >
          <Input value={repoDraft} onChange={(e) => setRepoDraft(e.target.value)} placeholder="https://github.com/owner/repo" className="flex-1 min-w-[220px]" />
          <Button type="submit" size="sm" variant="secondary">Save Repo URL</Button>
        </form>
      </Card>

      <ProjectLiveIntegrationsPanel projectId={data.project.id} mode="engineering" />

      <Card className="space-y-2.5">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">Open Engineering &amp; Delivery Tasks ({techTasks.length})</h3>
        {techTasks.length === 0 ? (
          <EmptyState icon={<CheckCircle2 className="h-5 w-5" />} title="No open tasks" description="All recorded tasks for this workspace are done." />
        ) : (
          <ul className="space-y-1.5">
            {techTasks.slice(0, 12).map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-2 text-xs">
                <button type="button" onClick={() => void actions.onToggleTask(t)} className="flex items-center gap-2 min-w-0 text-left cursor-pointer">
                  <Circle className="h-4 w-4 text-[var(--arc-text-muted)] shrink-0" />
                  <span className="truncate font-medium">{t.title}</span>
                </button>
                <Badge tone={t.priority === 'urgent' ? 'red' : t.priority === 'high' ? 'amber' : 'neutral'}>{t.priority}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function TasksTab({ data, actions }: { data: ProjectDetailPayload; actions: ProjectTabActions }) {
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<Task['priority']>('medium');
  const [dueDate, setDueDate] = useState('');
  const scoreMap = new Map(data.topNextTasks.map((r) => [r.task.id, r]));

  return (
    <div className="space-y-4">
      <Card>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!title.trim()) return;
            await actions.onCreateTask(title.trim(), priority, dueDate || null);
            setTitle('');
            setDueDate('');
          }}
          className="grid grid-cols-1 sm:grid-cols-12 gap-2"
        >
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add task to this project..." className="sm:col-span-6" />
          <Select value={priority} onChange={(e) => setPriority(e.target.value as Task['priority'])} className="sm:col-span-2">
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </Select>
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="sm:col-span-2" />
          <Button type="submit" size="sm" className="sm:col-span-2"><Plus className="h-4 w-4" /> Add</Button>
        </form>
      </Card>

      <Card className="space-y-2">
        {data.tasks.length === 0 ? (
          <EmptyState icon={<CheckCircle2 className="h-5 w-5" />} title="No linked tasks" description="Add a task above to track deliverables and calculate health signals." />
        ) : (
          <ul className="space-y-2">
            {data.tasks.map((t) => {
              const rec = scoreMap.get(t.id);
              const overdue = t.status !== 'done' && Boolean(t.due_date && t.due_date < data.todayStr);
              return (
                <li key={t.id} className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button type="button" onClick={() => void actions.onToggleTask(t)} className="flex items-center gap-2 min-w-0 text-left cursor-pointer">
                      {t.status === 'done' ? <CheckCircle2 className="h-4 w-4 text-[var(--arc-success)] shrink-0" /> : <Circle className="h-4 w-4 text-[var(--arc-text-muted)] shrink-0" />}
                      <span className={cn('text-xs font-semibold truncate', t.status === 'done' && 'line-through text-[var(--arc-text-muted)]')}>{t.title}</span>
                    </button>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {overdue && <Badge tone="red">Overdue</Badge>}
                      {t.due_date && <span className="arc-mono text-[10.5px] text-[var(--arc-text-muted)]">{t.due_date}</span>}
                      <Badge tone={t.priority === 'urgent' ? 'red' : t.priority === 'high' ? 'amber' : 'neutral'}>{t.priority}</Badge>
                    </div>
                  </div>
                  {rec && <p className="text-[11px] text-[var(--arc-text-muted)] pl-6">Priority score {rec.score}: {rec.explanation}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

function MilestonesTab({ data, actions }: { data: ProjectDetailPayload; actions: ProjectTabActions }) {
  return (
    <div className="space-y-4">
      <AddMilestoneInline onAdd={actions.onCreateMilestone} />
      <Card className="space-y-2">
        {data.milestones.length === 0 ? (
          <EmptyState icon={<CheckCircle2 className="h-5 w-5" />} title="No milestones yet" description="Define dated milestones to track delivery on the Roadmap." />
        ) : (
          <ul className="space-y-2">
            {data.milestones.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 text-xs">
                <button type="button" onClick={() => void actions.onToggleMilestone(m)} className="flex items-center gap-2 min-w-0 text-left cursor-pointer">
                  {m.completed ? <CheckCircle2 className="h-4 w-4 text-[var(--arc-success)] shrink-0" /> : <Circle className="h-4 w-4 text-[var(--arc-text-muted)] shrink-0" />}
                  <span className={cn('font-medium truncate', m.completed && 'line-through text-[var(--arc-text-muted)]')}>{m.title}</span>
                </button>
                <Badge tone={m.completed ? 'green' : m.due_date && m.due_date < data.todayStr ? 'red' : 'neutral'}>
                  {m.completed ? 'Completed' : m.due_date || 'Undated'}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function AddMilestoneInline({ onAdd }: { onAdd: (title: string, dueDate: string | null) => Promise<void> }) {
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState('');
  return (
    <Card>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!title.trim()) return;
          await onAdd(title.trim(), dueDate || null);
          setTitle('');
          setDueDate('');
        }}
        className="flex flex-wrap gap-2"
      >
        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New milestone title..." className="flex-1 min-w-[200px]" />
        <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="w-40" />
        <Button type="submit" size="sm"><Plus className="h-4 w-4" /> Add Milestone</Button>
      </form>
    </Card>
  );
}

function AnalyticsTab({ data }: { data: ProjectDetailPayload }) {
  const statusData = [
    { name: 'To Do', count: data.tasks.filter((t) => t.status === 'todo').length },
    { name: 'In Progress', count: data.tasks.filter((t) => t.status === 'in_progress').length },
    { name: 'Done', count: data.tasks.filter((t) => t.status === 'done').length },
  ];
  const priorityData = [
    { name: 'Urgent', count: data.tasks.filter((t) => t.priority === 'urgent').length },
    { name: 'High', count: data.tasks.filter((t) => t.priority === 'high').length },
    { name: 'Medium', count: data.tasks.filter((t) => t.priority === 'medium').length },
    { name: 'Low', count: data.tasks.filter((t) => t.priority === 'low').length },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <StatCard label="Task completion" value={`${data.progress.percent}%`} sub="Real completed units / total units" />
        <StatCard label="Recorded task time" value={`${data.productivity.recordedTaskMinutes}m`} sub="From task actual_minutes" />
        <StatCard label="Focus session time" value={`${data.productivity.recordedSessionMinutes}m`} sub="From completed study_sessions" />
      </div>
      <ProjectProductivityCard projectId={data.project.id} projectName={data.project.name} />
      {data.tasks.length === 0 ? (
        <Card>
          <EmptyState icon={<BarChart3 className="h-5 w-5" />} title="No analytics data yet" description="Link tasks or log focus sessions to generate real project charts." />
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">Tasks by Status</h3>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={statusData}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#FF6D1F" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
          <Card className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">Tasks by Priority</h3>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={priorityData}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#222222" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

function BusinessMetricsTab({ data }: { data: ProjectDetailPayload }) {
  const showLeadSense = data.template === 'saas_startup' || data.project.name.toLowerCase().includes('leadsense');
  return (
    <div className="space-y-4">
      {showLeadSense && <LeadSenseStatusCard />}
      <Card className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold">Linked CRM Contacts ({data.contacts.length})</h3>
          <Link href="/network" className="text-xs font-semibold text-[var(--arc-accent-text)] hover:underline">Open CRM →</Link>
        </div>
        {data.contacts.length === 0 ? (
          <p className="text-xs text-[var(--arc-text-muted)]">No contacts linked to this project yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {data.contacts.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 rounded-lg bg-[var(--arc-bg)]/60 px-3 py-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold truncate">{c.name}</div>
                  <div className="text-[11px] text-[var(--arc-text-muted)] truncate">{c.company || c.category}</div>
                </div>
                {c.next_follow_up_date && <Badge tone="amber">{c.next_follow_up_date}</Badge>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function FinanceTab({ data, actions }: { data: ProjectDetailPayload; actions: ProjectTabActions }) {
  const [type, setType] = useState<'income' | 'expense'>('expense');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Infrastructure');
  const [description, setDescription] = useState('');
  const [txDate, setTxDate] = useState(data.todayStr);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <StatCard label="Revenue / Income" value={formatCurrency(data.finance.totalIncome, data.currency)} sub={`${data.transactions.filter((t) => t.type === 'income').length} entries`} />
        <StatCard label="Total Spend" value={formatCurrency(data.finance.totalExpense, data.currency)} sub={`${data.transactions.filter((t) => t.type === 'expense').length} entries`} />
        <StatCard label="Net Cashflow" value={formatCurrency(data.finance.netCashflow, data.currency)} sub="Real linked transactions" />
      </div>

      <Card>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const num = Number(amount);
            if (!Number.isFinite(num) || num <= 0) return;
            await actions.onAddTransaction({
              type,
              amount: num,
              category: category.trim() || 'General',
              description: description.trim(),
              transaction_date: txDate || data.todayStr,
            });
            setAmount('');
            setDescription('');
          }}
          className="grid grid-cols-1 sm:grid-cols-12 gap-2"
        >
          <Select value={type} onChange={(e) => setType(e.target.value as 'income' | 'expense')} className="sm:col-span-2">
            <option value="expense">Expense</option>
            <option value="income">Income</option>
          </Select>
          <Input type="number" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount" className="sm:col-span-2" />
          <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Category" className="sm:col-span-2" />
          <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description" className="sm:col-span-3" />
          <Input type="date" value={txDate} onChange={(e) => setTxDate(e.target.value)} className="sm:col-span-2" />
          <Button type="submit" size="sm" className="sm:col-span-1">Log</Button>
        </form>
      </Card>

      <Card className="space-y-2">
        {data.transactions.length === 0 ? (
          <EmptyState icon={<Wallet className="h-5 w-5" />} title="No transactions linked" description="Log project revenue or expenses above to track real burn and cashflow." />
        ) : (
          <ul className="space-y-1.5">
            {data.transactions.map((tx) => (
              <li key={tx.id} className="flex items-center justify-between gap-2 rounded-lg bg-[var(--arc-bg)]/60 px-3 py-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold truncate">{tx.category}{tx.description ? ` · ${tx.description}` : ''}</div>
                  <div className="arc-mono text-[10.5px] text-[var(--arc-text-muted)]">{tx.transaction_date}</div>
                </div>
                <span className={cn('arc-mono font-bold shrink-0', tx.type === 'income' ? 'text-[var(--arc-success)]' : 'text-[var(--arc-text)]')}>
                  {tx.type === 'income' ? '+' : '-'}{formatCurrency(tx.amount, tx.currency || data.currency)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function DocumentsTab({ data, actions }: { data: ProjectDetailPayload; actions: ProjectTabActions }) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  return (
    <div className="space-y-4">
      <Card>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim()) return;
            await actions.onAddDocument(name.trim(), url.trim());
            setName('');
            setUrl('');
          }}
          className="flex flex-wrap gap-2"
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Document or spec title..." className="flex-1 min-w-[180px]" />
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://..." className="flex-1 min-w-[180px]" />
          <Button type="submit" size="sm"><Plus className="h-4 w-4" /> Attach</Button>
        </form>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <Card className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)] inline-flex items-center gap-1.5">
            <FileText className="h-3.5 w-3.5" /> Project Links ({data.documents.length})
          </h3>
          {data.documents.length === 0 ? (
            <p className="text-xs text-[var(--arc-text-muted)]">No documents attached yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {data.documents.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2 rounded-lg bg-[var(--arc-bg)]/60 px-3 py-2 text-xs">
                  <span className="truncate font-medium">{d.name}</span>
                  {d.url && (
                    <a href={d.url} target="_blank" rel="noreferrer" className="text-[var(--arc-accent-text)] inline-flex items-center gap-1 shrink-0 hover:underline">
                      Open <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)] inline-flex items-center gap-1.5">
              <BookOpen className="h-3.5 w-3.5" /> Linked Vault Notes ({data.notes.length})
            </h3>
            <Link href="/vault" className="text-[11px] font-semibold text-[var(--arc-accent-text)] hover:underline">Vault →</Link>
          </div>
          {data.notes.length === 0 ? (
            <p className="text-xs text-[var(--arc-text-muted)]">No Vault notes linked to this project.</p>
          ) : (
            <ul className="space-y-1.5">
              {data.notes.map((n) => (
                <li key={n.id} className="rounded-lg bg-[var(--arc-bg)]/60 px-3 py-2 text-xs">
                  <div className="font-semibold truncate">{n.title}</div>
                  <div className="text-[11px] text-[var(--arc-text-muted)] truncate">{n.record_type} · {n.folder}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function DecisionsTab({ data, actions }: { data: ProjectDetailPayload; actions: ProjectTabActions }) {
  const [entry, setEntry] = useState('');
  return (
    <div className="space-y-4">
      <Card>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!entry.trim()) return;
            const ok = await actions.onPatchProject({ append_decision: entry.trim() });
            if (ok) setEntry('');
          }}
          className="flex flex-wrap gap-2"
        >
          <Input value={entry} onChange={(e) => setEntry(e.target.value)} placeholder="Log a decision and rationale..." className="flex-1 min-w-[220px]" />
          <Button type="submit" size="sm"><Plus className="h-4 w-4" /> Record Decision</Button>
        </form>
      </Card>
      <Card className="space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">Decision History</h3>
        {data.project.decisions_log.trim() ? (
          <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[var(--arc-text-secondary)]">
            {data.project.decisions_log}
          </pre>
        ) : (
          <p className="text-xs text-[var(--arc-text-muted)]">No decisions recorded yet. Adding one timestamps it at the top of the log.</p>
        )}
      </Card>
    </div>
  );
}

function ActivityTab({ data }: { data: ProjectDetailPayload }) {
  return (
    <Card className="space-y-3">
      <div className="flex items-center gap-2">
        <History className="h-4 w-4 text-[var(--arc-accent-text)]" />
        <h3 className="text-sm font-bold">Chronological Activity Timeline</h3>
      </div>
      {data.activityTimeline.length === 0 ? (
        <p className="text-xs text-[var(--arc-text-muted)]">No activity recorded yet.</p>
      ) : (
        <ul className="space-y-2">
          {data.activityTimeline.map((ev) => (
            <li key={ev.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-[var(--arc-bg)]/60 px-3 py-2 text-xs">
              <div className="min-w-0">
                <div className="font-semibold">{ev.title}</div>
                <div className="text-[11px] text-[var(--arc-text-muted)]">{ev.detail}</div>
              </div>
              <span className="arc-mono text-[10px] text-[var(--arc-text-muted)] shrink-0">
                {new Date(ev.timestamp).toLocaleDateString()}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function AiAnalystTab({ projectId }: { projectId: string }) {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<Array<{
    q: string;
    answer: string;
    mode: string;
    note: string;
    citations: Array<{ type: string; id: string; label: string }>;
  }>>([]);

  const ask = async (text: string) => {
    const clean = text.trim();
    if (!clean || busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: clean }),
      });
      const json = (await res.json().catch(() => null)) as {
        answer?: string;
        mode?: string;
        note?: string;
        citations?: Array<{ type: string; id: string; label: string }>;
        error?: string;
      } | null;
      if (!res.ok || !json?.answer) {
        throw new Error(json?.error || `Analyst returned HTTP ${res.status}.`);
      }
      setHistory((prev) => [{ q: clean, answer: json.answer!, mode: json.mode || 'deterministic_grounded', note: json.note || '', citations: json.citations || [] }, ...prev]);
      setQuestion('');
    } catch (err) {
      setHistory((prev) => [{ q: clean, answer: err instanceof Error ? err.message : 'Unable to run analyst.', mode: 'error', note: '', citations: [] }, ...prev]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[var(--arc-accent-text)]" />
          <h3 className="text-sm font-bold">Project Analyst (Grounded in Saved Records)</h3>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {SUGGESTED_ANALYST_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => void ask(q)}
              className="rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)]/70 px-3 py-1 text-[11px] font-medium hover:border-[var(--arc-accent)] cursor-pointer"
            >
              {q}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void ask(question);
          }}
          className="flex gap-2"
        >
          <Input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask about blockers, spend, priorities, or status..." className="flex-1" />
          <Button type="submit" size="sm" disabled={busy || !question.trim()}>
            <Send className="h-3.5 w-3.5" /> {busy ? 'Analyzing…' : 'Ask'}
          </Button>
        </form>
      </Card>

      {history.map((item, idx) => (
        <Card key={`${item.q}-${idx}`} className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold">{item.q}</div>
            <Badge tone={item.mode === 'ai_grounded' ? 'accent' : item.mode === 'error' ? 'red' : 'neutral'}>
              {item.mode === 'ai_grounded' ? 'AI Grounded' : item.mode === 'error' ? 'Error' : 'Deterministic'}
            </Badge>
          </div>
          <div className="text-xs leading-relaxed">
            <FormattedChatMessage content={item.answer} />
          </div>
          {item.citations.length > 0 && (
            <div className="flex flex-wrap gap-1.5 border-t border-[var(--arc-border)] pt-2">
              {item.citations.map((c) => (
                <span key={`${c.type}-${c.id}`} className="arc-mono rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 px-2 py-0.5 text-[10px] text-[var(--arc-text-muted)]">
                  {c.type}: {c.label}
                </span>
              ))}
            </div>
          )}
          {item.note && <p className="text-[10.5px] text-[var(--arc-text-muted)]">{item.note}</p>}
        </Card>
      ))}
    </div>
  );
}

function IntegrationsTab({ data }: { data: ProjectDetailPayload }) {
  return (
    <div className="space-y-4">
      <ProjectLiveIntegrationsPanel projectId={data.project.id} mode="all" />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {data.integrations.map((item) => (
          <Card key={item.id} className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-sm font-bold">
                <Link2 className="h-4 w-4 text-[var(--arc-accent-text)]" />
                <span>{item.name}</span>
              </div>
              <Badge tone={item.status === 'connected' ? 'green' : item.status === 'degraded' ? 'amber' : item.status === 'unavailable' ? 'red' : 'neutral'}>
                {item.status}
              </Badge>
            </div>
            <p className="text-xs text-[var(--arc-text-secondary)]">{item.note}</p>
          </Card>
        ))}
      </div>
    </div>
  );
}

function SettingsTab({ data, actions }: { data: ProjectDetailPayload; actions: ProjectTabActions }) {
  const [name, setName] = useState(data.project.name);
  const [description, setDescription] = useState(data.project.description);
  const [category, setCategory] = useState(data.project.category);
  const [status, setStatus] = useState(data.project.status);
  const [deadline, setDeadline] = useState(data.project.deadline || '');
  const [risks, setRisks] = useState(data.project.risks_blockers);
  const [objectives, setObjectives] = useState(data.project.objectives || '');
  const [template, setTemplate] = useState<ProjectTemplateId>(data.template);
  const [sections, setSections] = useState<Set<ProjectWorkspaceSectionId>>(new Set(data.enabledSections));
  const [confirmDelete, setConfirmDelete] = useState(false);

  const toggleSection = (id: ProjectWorkspaceSectionId) => {
    if (id === 'overview' || id === 'settings') return;
    setSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <h3 className="text-sm font-bold">Workspace Details</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Project name" />
          <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Category" />
          <Select value={status} onChange={(e) => setStatus(e.target.value as Project['status'])}>
            <option value="planning">Planning</option>
            <option value="active">Active</option>
            <option value="on_hold">On Hold</option>
            <option value="completed">Completed</option>
            <option value="archived">Archived</option>
          </Select>
          <Input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </div>
        <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Project description" rows={2} />
        <Textarea value={objectives} onChange={(e) => setObjectives(e.target.value)} placeholder="Key objectives & success criteria" rows={2} />
        <Textarea value={risks} onChange={(e) => setRisks(e.target.value)} placeholder="Current risks & blockers" rows={2} />

        <div className="space-y-2 border-t border-[var(--arc-border)] pt-3">
          <div className="text-xs font-bold">Workspace Template</div>
          <Select
            value={template}
            onChange={(e) => {
              const next = e.target.value as ProjectTemplateId;
              setTemplate(next);
              setSections(new Set(PROJECT_WORKSPACE_TEMPLATES[next].defaultSections));
            }}
          >
            {Object.values(PROJECT_WORKSPACE_TEMPLATES).map((tpl) => (
              <option key={tpl.id} value={tpl.id}>{tpl.label} — {tpl.description}</option>
            ))}
          </Select>
        </div>

        <div className="space-y-2 border-t border-[var(--arc-border)] pt-3">
          <div className="text-xs font-bold">Enabled Sections</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {ALL_PROJECT_WORKSPACE_SECTIONS.map((s) => {
              const locked = s.id === 'overview' || s.id === 'settings';
              const checked = sections.has(s.id);
              return (
                <label
                  key={s.id}
                  className={cn(
                    'flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs',
                    checked ? 'border-[var(--arc-accent)]/50 bg-[var(--arc-accent-soft)]/50' : 'border-[var(--arc-border)] bg-[var(--arc-bg)]/50',
                    locked ? 'opacity-70' : 'cursor-pointer'
                  )}
                >
                  <input type="checkbox" checked={checked} disabled={locked} onChange={() => toggleSection(s.id)} />
                  <span className="truncate font-medium">{s.label}</span>
                </label>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <Button
            size="sm"
            onClick={() =>
              void actions.onPatchProject({
                name: name.trim(),
                description,
                category: category.trim() || 'Venture',
                status,
                deadline: deadline || null,
                risks_blockers: risks,
                objectives,
                workspace_template: template,
                enabled_sections: Array.from(sections),
              })
            }
          >
            Save Workspace Settings
          </Button>
          {confirmDelete ? (
            <div className="flex items-center gap-2">
              <Button size="sm" variant="secondary" onClick={() => setConfirmDelete(false)}>Cancel</Button>
              <Button size="sm" variant="danger" onClick={() => void actions.onDeleteProject()}>
                Confirm Delete
              </Button>
            </div>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="h-3.5 w-3.5 text-[var(--arc-danger)]" /> Delete Project
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
}

function StatCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <Card className="p-3.5 space-y-0.5">
      <div className="arc-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)] inline-flex items-center gap-1">
        <Clock className="h-3 w-3 opacity-70" />
        <span>{label}</span>
      </div>
      <div className="arc-mono text-xl font-bold text-[var(--arc-text)]">{value}</div>
      <div className="text-[11px] text-[var(--arc-text-muted)] truncate">{sub}</div>
    </Card>
  );
}
