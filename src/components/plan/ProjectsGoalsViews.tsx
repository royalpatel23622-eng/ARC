'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Circle,
  Columns3,
  FileText,
  Flag,
  FolderKanban,
  List,
  Plus,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react';
import { ProjectHealthBadge } from '@/components/founder/ProjectHealthBadge';
import { Badge, Button, HatchedBar, Input, cn } from '@/components/ui/Primitives';
import { formatCurrency } from '@/lib/domain/calculations';
import type {
  ProjectHealthReport,
  ProjectTemplateId,
} from '@/lib/domain/project-intelligence';
import type { Goal, Milestone, Project, ProjectDocument, Task } from '@/lib/types';

export interface EnrichedProject extends Project {
  template?: ProjectTemplateId;
  templateLabel?: string;
  health?: ProjectHealthReport;
  progress: {
    percent: number;
    completedMilestones: number;
    totalMilestones: number;
    completedTasks: number;
    totalTasks: number;
  };
  productivity?: {
    recordedTaskMinutes: number;
    recordedSessionMinutes: number;
    totalRecordedMinutes: number;
    openTasksCount: number;
    lastActivityAt: string | null;
  };
  milestones: Milestone[];
  documents: ProjectDocument[];
  finance: { totalIncome: number; totalExpense: number; netCashflow?: number };
}

export interface EnrichedGoal extends Goal {
  progress: number;
  milestones: Milestone[];
  linkedTasksCount: number;
}

export function ProjectsView({
  projects,
  selectedProjectId,
  onSelectProject,
  onCreateProject,
  onLoadStarters,
  onAddMilestone,
  onToggleMilestone,
  onAddDocument,
  onDeleteProject,
}: {
  projects: EnrichedProject[];
  selectedProjectId: string | null;
  onSelectProject: (id: string | null) => void;
  onCreateProject: () => void;
  onLoadStarters: () => Promise<void>;
  onAddMilestone: (opts: { project_id: string; title: string }) => Promise<void>;
  onToggleMilestone: (m: Milestone) => Promise<void>;
  onAddDocument: (projectId: string, name: string, url: string) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
}) {
  const [viewMode, setViewMode] = useState<'list' | 'board'>('list');
  const [milestoneTitle, setMilestoneTitle] = useState('');
  const [docName, setDocName] = useState('');
  const [docUrl, setDocUrl] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const selected = projects.find((p) => p.id === selectedProjectId) || null;

  if (projects.length === 0) {
    return (
      <div className="arc-bento-card p-10 text-center space-y-3.5">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]">
          <FolderKanban className="h-7 w-7" />
        </div>
        <h2 className="font-editorial text-2xl font-medium">No projects yet</h2>
        <p className="text-xs sm:text-sm text-[var(--arc-text-muted)] max-w-md mx-auto">
          Group related tasks, milestones, reference docs, and finances into compact project workspaces.
        </p>
        <div className="flex flex-wrap justify-center gap-2 pt-1">
          <Button size="sm" onClick={onCreateProject}>
            <Plus className="h-4 w-4" /> Create project
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void onLoadStarters()}>
            <Sparkles className="h-4 w-4" /> Load starter projects
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--arc-text-muted)]">
          {projects.length} project workspace{projects.length === 1 ? '' : 's'}
        </p>
        <div className="inline-flex rounded-full border border-[var(--arc-border)] p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            aria-label="List view"
            className={cn(
              'inline-flex h-7 w-8 items-center justify-center rounded-full cursor-pointer',
              viewMode === 'list' ? 'bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]' : 'text-[var(--arc-text-muted)]'
            )}
          >
            <List className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('board')}
            aria-label="Board view"
            className={cn(
              'inline-flex h-7 w-8 items-center justify-center rounded-full cursor-pointer',
              viewMode === 'board' ? 'bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]' : 'text-[var(--arc-text-muted)]'
            )}
          >
            <Columns3 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className={cn('grid gap-4 items-start', selected ? 'lg:grid-cols-12' : 'grid-cols-1')}>
        <div className={cn(selected ? 'lg:col-span-7' : 'col-span-1')}>
          {viewMode === 'board' ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {(['planning', 'active', 'completed'] as const).map((status) => {
                const items = projects.filter((p) => p.status === status || (status === 'active' && !['planning', 'completed', 'paused', 'archived'].includes(p.status)));
                return (
                  <div key={status} className="rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/55 p-3 space-y-2.5">
                    <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
                      <span>{status}</span>
                      <span className="arc-mono text-[10px]">{items.length}</span>
                    </div>
                    {items.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onSelectProject(p.id)}
                        className={cn(
                          'w-full text-left rounded-xl border bg-[var(--arc-surface-elevated)] p-3 space-y-2 cursor-pointer transition-all hover:border-[var(--arc-accent)]/60',
                          selectedProjectId === p.id ? 'border-[var(--arc-accent)]' : 'border-[var(--arc-border)]'
                        )}
                      >
                        <div className="text-xs font-semibold truncate">{p.name}</div>
                        <HatchedBar percent={p.progress.percent} color={p.progress.percent >= 70 ? 'green' : 'accent'} heightClass="h-1.5" />
                        <div className="arc-mono flex justify-between text-[10px] text-[var(--arc-text-muted)]">
                          <span>{p.progress.completedTasks}/{p.progress.totalTasks} tasks</span>
                          <span>{p.progress.percent}%</span>
                        </div>
                      </button>
                    ))}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectProject(p.id === selectedProjectId ? null : p.id)}
                  className={cn(
                    'arc-bento-card w-full text-left p-4 space-y-2.5 cursor-pointer',
                    selectedProjectId === p.id && 'border-[var(--arc-accent)] ring-1 ring-[var(--arc-accent)]/30'
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold truncate">{p.name}</h3>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        <Badge tone="neutral">{p.templateLabel || p.category}</Badge>
                        {p.health ? (
                          <ProjectHealthBadge status={p.health.status} compact />
                        ) : (
                          <Badge tone={p.status === 'completed' ? 'green' : 'accent'}>{p.status}</Badge>
                        )}
                      </div>
                    </div>
                    <span className="arc-mono text-sm font-bold text-[var(--arc-accent-text)]">
                      {p.progress.percent}%
                    </span>
                  </div>
                  <HatchedBar percent={p.progress.percent} color={p.progress.percent >= 70 ? 'green' : 'accent'} heightClass="h-1.5" />
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--arc-text-muted)] arc-mono">
                    <span>{p.progress.completedTasks}/{p.progress.totalTasks} tasks · {p.progress.completedMilestones}/{p.progress.totalMilestones} milestones</span>
                    {p.deadline && (
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3 w-3" /> {p.deadline}
                      </span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {selected && (
          <div className="arc-bento-card lg:col-span-5 p-4 sm:p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-bold truncate">{selected.name}</h3>
                {selected.description && (
                  <p className="mt-0.5 text-xs text-[var(--arc-text-secondary)]">{selected.description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => onSelectProject(null)}
                className="text-xs font-medium text-[var(--arc-text-muted)] hover:text-[var(--arc-text)] cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="rounded-xl bg-[var(--arc-bg)]/65 p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[var(--arc-text-muted)]">Income</div>
                <div className="arc-mono font-bold text-[var(--arc-success)]">
                  {formatCurrency(selected.finance.totalIncome)}
                </div>
              </div>
              <div className="rounded-xl bg-[var(--arc-bg)]/65 p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[var(--arc-text-muted)]">Expense</div>
                <div className="arc-mono font-bold text-[var(--arc-text)]">
                  {formatCurrency(selected.finance.totalExpense)}
                </div>
              </div>
              <div className="rounded-xl bg-[var(--arc-bg)]/65 p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[var(--arc-text-muted)]">Logged</div>
                <div className="arc-mono font-bold text-[var(--arc-text)]">
                  {selected.productivity?.totalRecordedMinutes ?? 0}m
                </div>
              </div>
            </div>

            {selected.health && (
              <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/55 p-3 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-[var(--arc-text)]">
                    Explainable Health
                  </span>
                  <ProjectHealthBadge status={selected.health.status} compact />
                </div>
                <ul className="space-y-0.5 text-[11px] text-[var(--arc-text-secondary)]">
                  {selected.health.evidence.map((ev, idx) => (
                    <li key={`${ev.signal}-${idx}`}>
                      <span className="font-medium text-[var(--arc-text)]">{ev.signal}:</span>{' '}
                      {ev.detail}
                    </li>
                  ))}
                </ul>
                <p className="text-[11px] font-medium text-[var(--arc-accent-text)]">
                  Next: {selected.health.nextAction}
                </p>
              </div>
            )}

            {/* Milestones */}
            <div className="space-y-2 border-t border-[var(--arc-border)]/70 pt-3">
              <div className="text-xs font-bold">Milestones</div>
              <ul className="space-y-1.5">
                {selected.milestones.map((m) => (
                  <li key={m.id} className="flex items-center gap-2 text-xs rounded-lg bg-[var(--arc-bg)]/60 px-2.5 py-1.5">
                    <button
                      type="button"
                      onClick={() => void onToggleMilestone(m)}
                      className="cursor-pointer shrink-0"
                    >
                      {m.completed ? (
                        <CheckCircle2 className="h-4 w-4 text-[var(--arc-success)]" />
                      ) : (
                        <Circle className="h-4 w-4 text-[var(--arc-text-muted)]" />
                      )}
                    </button>
                    <span className={cn('truncate', m.completed && 'line-through text-[var(--arc-text-muted)]')}>
                      {m.title}
                    </span>
                  </li>
                ))}
              </ul>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!milestoneTitle.trim()) return;
                  await onAddMilestone({ project_id: selected.id, title: milestoneTitle.trim() });
                  setMilestoneTitle('');
                }}
                className="flex gap-1.5"
              >
                <Input
                  value={milestoneTitle}
                  onChange={(e) => setMilestoneTitle(e.target.value)}
                  placeholder="Add milestone..."
                  className="min-h-[34px] text-xs py-1"
                />
                <Button type="submit" size="sm">Add</Button>
              </form>
            </div>

            {/* Documents */}
            <div className="space-y-2 border-t border-[var(--arc-border)]/70 pt-3">
              <div className="text-xs font-bold inline-flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" /> Docs &amp; Links
              </div>
              {selected.documents.map((doc) => (
                <a
                  key={doc.id}
                  href={doc.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block rounded-lg bg-[var(--arc-bg)]/60 px-2.5 py-1.5 text-xs font-medium text-[var(--arc-accent-text)] hover:underline truncate"
                >
                  {doc.name}
                </a>
              ))}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!docName.trim() || !docUrl.trim()) return;
                  await onAddDocument(selected.id, docName.trim(), docUrl.trim());
                  setDocName('');
                  setDocUrl('');
                }}
                className="grid grid-cols-2 gap-1.5"
              >
                <Input value={docName} onChange={(e) => setDocName(e.target.value)} placeholder="Doc title" className="min-h-[32px] text-xs py-1" />
                <Input value={docUrl} onChange={(e) => setDocUrl(e.target.value)} placeholder="https://..." className="min-h-[32px] text-xs py-1" />
                <Button type="submit" size="sm" variant="secondary" className="col-span-2">Attach link</Button>
              </form>
            </div>

            <div className="border-t border-[var(--arc-border)]/70 pt-3 flex flex-wrap items-center justify-between gap-2">
              <Link
                href={`/projects/${encodeURIComponent(selected.id)}`}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-accent)]/40 bg-[var(--arc-accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--arc-accent-text)] hover:border-[var(--arc-accent)]"
              >
                Open 14-section workspace →
              </Link>
              {confirmDeleteId === selected.id ? (
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setConfirmDeleteId(null)}>Cancel</Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={async () => {
                      await onDeleteProject(selected.id);
                      setConfirmDeleteId(null);
                    }}
                  >
                    Confirm delete
                  </Button>
                </div>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => setConfirmDeleteId(selected.id)}>
                  <Trash2 className="h-3.5 w-3.5 text-[var(--arc-danger)]" /> Delete project
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function GoalsView({
  goals,
  tasks,
  todayStr,
  onCreateGoal,
  onAddMilestone,
  onToggleMilestone,
  onDeleteGoal,
}: {
  goals: EnrichedGoal[];
  tasks: Task[];
  todayStr: string;
  onCreateGoal: () => void;
  onAddMilestone: (opts: { goal_id: string; title: string }) => Promise<void>;
  onToggleMilestone: (m: Milestone) => Promise<void>;
  onDeleteGoal: (goalId: string) => Promise<void>;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  if (goals.length === 0) {
    return (
      <div className="arc-bento-card p-10 text-center space-y-3.5">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]">
          <Flag className="h-7 w-7" />
        </div>
        <h2 className="font-editorial text-2xl font-medium">No goals created yet</h2>
        <p className="text-xs sm:text-sm text-[var(--arc-text-muted)] max-w-md mx-auto">
          Define long-range goals with dated milestones and linked tasks to keep every week pointed at what matters.
        </p>
        <Button size="sm" onClick={onCreateGoal}>
          <Target className="h-4 w-4" /> Create goal
        </Button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {goals.map((g) => {
        const linkedTasks = tasks.filter((t) => t.goal_id === g.id);
        const doneTasks = linkedTasks.filter((t) => t.status === 'done').length;
        const overdueMs = g.milestones.filter((m) => !m.completed && m.due_date && m.due_date < todayStr);
        const nextAction = g.milestones.find((m) => !m.completed)?.title || linkedTasks.find((t) => t.status !== 'done')?.title || null;

        return (
          <section key={g.id} className="arc-bento-card p-4 sm:p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-bold truncate">{g.title}</h3>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <Badge tone="neutral">{g.category}</Badge>
                  {g.target_date && (
                    <span className="arc-mono text-[10.5px] text-[var(--arc-text-muted)]">
                      Target {g.target_date}
                    </span>
                  )}
                </div>
              </div>
              <span className="arc-mono text-lg font-bold text-[var(--arc-accent-text)]">
                {g.progress}%
              </span>
            </div>

            <HatchedBar percent={g.progress} color={g.progress >= 70 ? 'green' : 'accent'} heightClass="h-2" />

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--arc-text-muted)]">
              <span className="arc-mono">{doneTasks}/{linkedTasks.length} linked tasks</span>
              {overdueMs.length > 0 && (
                <span className="inline-flex items-center gap-1 font-semibold text-[var(--arc-warning)]">
                  <AlertTriangle className="h-3.5 w-3.5" /> {overdueMs.length} overdue milestone(s)
                </span>
              )}
            </div>

            {nextAction && (
              <div className="rounded-xl bg-[var(--arc-bg)]/65 px-3 py-2 text-xs">
                <span className="arc-mono text-[9.5px] uppercase tracking-wider text-[var(--arc-accent-text)] font-bold">
                  Next action:{' '}
                </span>
                <span className="font-medium text-[var(--arc-text)]">{nextAction}</span>
              </div>
            )}

            {/* Milestone Timeline */}
            <div className="space-y-1.5 border-t border-[var(--arc-border)]/70 pt-2.5">
              {g.milestones.map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-2 text-xs rounded-lg bg-[var(--arc-bg)]/55 px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => void onToggleMilestone(m)}
                    className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
                  >
                    {m.completed ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--arc-success)]" />
                    ) : (
                      <Circle className="h-3.5 w-3.5 shrink-0 text-[var(--arc-text-muted)]" />
                    )}
                    <span className={cn('truncate', m.completed && 'line-through text-[var(--arc-text-muted)]')}>
                      {m.title}
                    </span>
                  </button>
                  <span className="arc-mono text-[10px] text-[var(--arc-text-muted)] shrink-0">
                    {m.completed ? 'Done' : m.due_date || 'Undated'}
                  </span>
                </div>
              ))}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const title = (drafts[g.id] || '').trim();
                  if (!title) return;
                  await onAddMilestone({ goal_id: g.id, title });
                  setDrafts((prev) => ({ ...prev, [g.id]: '' }));
                }}
                className="flex gap-1.5 pt-1"
              >
                <Input
                  value={drafts[g.id] || ''}
                  onChange={(e) => setDrafts((prev) => ({ ...prev, [g.id]: e.target.value }))}
                  placeholder="Add milestone..."
                  className="min-h-[34px] text-xs py-1"
                />
                <Button type="submit" size="sm">Add</Button>
              </form>
            </div>

            <div className="flex justify-end pt-1">
              {confirmDeleteId === g.id ? (
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setConfirmDeleteId(null)}>Cancel</Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={async () => {
                      await onDeleteGoal(g.id);
                      setConfirmDeleteId(null);
                    }}
                  >
                    Confirm delete
                  </Button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(g.id)}
                  className="text-[11px] text-[var(--arc-text-muted)] hover:text-[var(--arc-danger)] cursor-pointer"
                >
                  Delete goal
                </button>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
