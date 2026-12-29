'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Film,
  FolderKanban,
  Plus,
  Users,
} from 'lucide-react';
import {
  ConnectedAppsBoard,
  type RuntimeConnectionInfo,
} from '@/components/integrations/ConnectedAppsBoard';
import { FounderCommandPanel } from '@/components/founder/FounderCommandPanel';
import { LeadSenseStatusCard } from '@/components/founder/LeadSenseStatusCard';
import { ProjectHealthBadge } from '@/components/founder/ProjectHealthBadge';
import { AnimatedNumber } from '@/components/motion/MotionPrimitives';
import {
  Badge,
  Button,
  Card,
  CornerActionLink,
  EmptyState,
  FloatingCommandBar,
  HatchedBar,
  LoadingCards,
} from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import { QuickCaptureModal } from '@/components/QuickCaptureModal';
import type {
  ProjectHealthReport,
  ProjectTemplateId,
} from '@/lib/domain/project-intelligence';
import type { Contact, ContentItem, Project, Task } from '@/lib/types';

type EnrichedProject = Project & {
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
  finance?: {
    totalIncome: number;
    totalExpense: number;
    netCashflow: number;
  };
  totalIncome?: number;
  totalExpense?: number;
};

type BusinessTab = 'overview' | 'ventures' | 'contacts' | 'diaries';

export default function BusinessCommandPage() {
  const { showToast } = useToast();
  const [tab, setTab] = useState<BusinessTab>('overview');
  const [projects, setProjects] = useState<EnrichedProject[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [episodes, setEpisodes] = useState<ContentItem[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [runtime, setRuntime] = useState<RuntimeConnectionInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [quickOpen, setQuickOpen] = useState(false);

  // Interactive workflow stream filters
  const [pluggedFeeds, setPluggedFeeds] = useState<Record<'projects' | 'crm' | 'diaries', boolean>>({
    projects: true,
    crm: true,
    diaries: true,
  });
  const [expandedProjectIds, setExpandedProjectIds] = useState<Record<string, boolean>>({});

  const loadBusiness = useCallback(async () => {
    try {
      const [projRes, crmRes, contentRes, tasksRes, profileRes] = await Promise.all([
        fetch('/api/projects'),
        fetch('/api/contacts'),
        fetch('/api/content'),
        fetch('/api/tasks'),
        fetch('/api/profile'),
      ]);
      if (projRes.ok) {
        const j = (await projRes.json()) as { projects: EnrichedProject[] };
        setProjects(j.projects || []);
      }
      if (crmRes.ok) {
        const j = (await crmRes.json()) as { contacts: Contact[] };
        setContacts(j.contacts || []);
      }
      if (contentRes.ok) {
        const j = (await contentRes.json()) as { items: ContentItem[] };
        setEpisodes(j.items || []);
      }
      if (tasksRes.ok) {
        const j = (await tasksRes.json()) as { tasks: Task[] };
        setTasks(j.tasks || []);
      }
      if (profileRes.ok) {
        const j = (await profileRes.json()) as { runtime?: RuntimeConnectionInfo };
        if (j.runtime) setRuntime(j.runtime);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadBusiness(), 0);
    return () => window.clearTimeout(timer);
  }, [loadBusiness]);

  const toggleTask = async (task: Task) => {
    const nextStatus = task.status === 'done' ? 'todo' : 'done';
    const res = await fetch(`/api/tasks/${task.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok) {
      showToast({
        title: nextStatus === 'done' ? 'Deliverable completed' : 'Deliverable reopened',
        description: task.title,
        tone: nextStatus === 'done' ? 'green' : 'neutral',
      });
    }
    window.dispatchEvent(new CustomEvent('arc:data-updated'));
    await loadBusiness();
  };

  const togglePlug = (key: 'projects' | 'crm' | 'diaries') => {
    setPluggedFeeds((prev) => {
      const next = !prev[key];
      showToast({
        title: next ? 'Workflow stream connected' : 'Workflow stream paused',
        description:
          key === 'projects'
            ? 'Venture tasks & milestones'
            : key === 'crm'
            ? 'Network CRM follow-ups'
            : 'Startup Diaries pipeline',
        tone: next ? 'green' : 'neutral',
        durationMs: 2000,
      });
      return { ...prev, [key]: next };
    });
  };

  if (loading) return <LoadingCards count={6} />;

  const activeProjects = projects.filter((p) => p.status !== 'archived');
  const todayIso = new Date().toISOString().slice(0, 10);
  const dueFollowUps = contacts.filter(
    (c) => c.next_follow_up_date && c.next_follow_up_date <= todayIso
  );
  const activeEpisodes = episodes.filter((e) => e.stage !== 'published');
  const projectTaskQueue = tasks.filter(
    (t) => t.status !== 'done' && (t.project_id !== null || t.priority === 'urgent' || t.priority === 'high')
  );

  const connectedCount = Object.values(pluggedFeeds).filter(Boolean).length;

  const cableFeeds = [
    {
      key: 'projects' as const,
      title: 'Ventures',
      stat: `${activeProjects.length} active`,
      sub: `${projectTaskQueue.length} tasks queued`,
      icon: FolderKanban,
    },
    {
      key: 'crm' as const,
      title: 'Network CRM',
      stat: `${contacts.length} contacts`,
      sub: `${dueFollowUps.length} follow-ups due`,
      icon: Users,
    },
    {
      key: 'diaries' as const,
      title: 'Startup Diaries',
      stat: `${activeEpisodes.length} in flight`,
      sub: `${episodes.filter((e) => e.stage === 'published').length} published`,
      icon: Film,
    },
  ];

  return (
    <div className="space-y-5">
      {/* Executive Banner */}
      <Card accent className="p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="arc-mono inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#222222]/85">
              <Briefcase className="h-3.5 w-3.5" />
              Business · Command Desk
            </div>
            <h1 className="font-editorial text-3xl sm:text-4xl font-medium tracking-tight text-[#222222]">
              {dueFollowUps.length > 0
                ? `${dueFollowUps.length} follow-up${dueFollowUps.length > 1 ? 's' : ''} & ${projectTaskQueue.length} deliverables`
                : `${activeProjects.length} Active Ventures · ${projectTaskQueue.length} Deliverables`}
            </h1>
            <p className="text-xs sm:text-sm text-[#222222]/80">
              LeadSense, Startup Diaries production, relationship CRM, and project milestones.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setQuickOpen(true)}
              className="bg-[#222222] text-[#FAF3E1] border-[#222222] hover:bg-[#171717]"
            >
              <Plus className="h-4 w-4" /> Capture
            </Button>
            <Link href="/plan?tab=projects">
              <Button
                size="sm"
                variant="secondary"
                className="bg-[#FAF3E1] text-[#222222] border-[#222222]/25 hover:bg-[#F5E7C6]"
              >
                Workspaces
              </Button>
            </Link>
          </div>
        </div>
      </Card>

      {/* Segmented View Bar */}
      <div className="flex justify-start overflow-x-auto pb-1">
        <FloatingCommandBar>
          {(
            [
              { id: 'overview', label: 'Command Desk' },
              { id: 'ventures', label: `Ventures (${activeProjects.length})` },
              { id: 'contacts', label: `CRM & Leads (${contacts.length})` },
              { id: 'diaries', label: `Diaries (${episodes.length})` },
            ] as Array<{ id: BusinessTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`min-h-[34px] shrink-0 rounded px-3 text-xs font-medium transition-colors cursor-pointer ${
                tab === t.id
                  ? 'bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] font-semibold'
                  : 'text-[var(--arc-text-secondary)] hover:bg-[var(--arc-surface-elevated)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </FloatingCommandBar>
      </div>

      {/* Overview: Founder Command Intelligence + LeadSense Live Pipeline + Connected Apps */}
      {tab === 'overview' && (
        <div className="space-y-5">
          <FounderCommandPanel />
          <LeadSenseStatusCard />
          <ConnectedAppsBoard
            runtime={runtime}
            hubName="Business Desk"
            hubSummary="Live routing between cloud data, AI intelligence, and venture pipelines"
          />

          {/* Tactile Workspace Stream Switcher Pills */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-surface)] px-4 py-3">
            <div className="flex items-center gap-2 text-xs">
              <span className="h-2 w-2 rounded-full bg-[var(--arc-accent)]" />
              <span className="font-semibold">Live Desk Lanes:</span>
              <span className="text-[var(--arc-text-secondary)]">
                {connectedCount} active · {projectTaskQueue.length} deliverables · {dueFollowUps.length} follow-ups
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {cableFeeds.map((feed) => {
                const Icon = feed.icon;
                const active = pluggedFeeds[feed.key];
                return (
                  <button
                    key={feed.key}
                    type="button"
                    onClick={() => togglePlug(feed.key)}
                    aria-pressed={active}
                    className={`inline-flex min-h-[36px] items-center gap-2 rounded-full border px-3.5 text-xs font-medium cursor-pointer transition-colors ${
                      active
                        ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
                        : 'border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-[var(--arc-text-muted)]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{feed.title}</span>
                    <span className="arc-mono text-[10px] opacity-80">{feed.stat}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Filtered Active Command Lanes */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {pluggedFeeds.projects && (
              <Card interactive className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FolderKanban className="h-4 w-4 text-[var(--arc-accent-text)]" />
                    <h2 className="text-sm font-semibold">Active Deliverables</h2>
                  </div>
                  <CornerActionLink href="/plan" label="Open planner" />
                </div>
                {projectTaskQueue.length === 0 ? (
                  <EmptyState
                    icon={<CheckCircle2 className="h-5 w-5" />}
                    title="No venture deliverables queued"
                    description="Link tasks to a venture in Plan or capture one now."
                  />
                ) : (
                  <ul className="space-y-2">
                    {projectTaskQueue.slice(0, 6).map((t) => (
                      <li
                        key={t.id}
                        className="flex items-center gap-3 rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3"
                      >
                        <button
                          type="button"
                          onClick={() => void toggleTask(t)}
                          aria-label={`Complete ${t.title}`}
                          className="text-[var(--arc-text-secondary)] hover:text-[var(--arc-accent-text)] cursor-pointer shrink-0"
                        >
                          {t.status === 'done' ? (
                            <CheckCircle2 className="h-5 w-5 text-[var(--arc-success)]" />
                          ) : (
                            <Circle className="h-5 w-5" />
                          )}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium truncate">{t.title}</div>
                          {t.due_date && (
                            <div className="arc-mono text-[11px] text-[var(--arc-text-muted)]">
                              Due {t.due_date}
                            </div>
                          )}
                        </div>
                        <Badge withStatusIcon tone={t.priority === 'urgent' ? 'red' : 'amber'}>
                          {t.priority}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            )}

            {pluggedFeeds.crm && (
              <Card interactive className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-[var(--arc-accent-text)]" />
                    <h2 className="text-sm font-semibold">Relationship Radar</h2>
                  </div>
                  <CornerActionLink href="/network" label="Open Network CRM" />
                </div>
                {contacts.length === 0 ? (
                  <EmptyState
                    icon={<Users className="h-5 w-5" />}
                    title="CRM is empty"
                    description="Add founders, advisors, or leads in Network CRM."
                  />
                ) : (
                  <div className="space-y-2">
                    {(dueFollowUps.length > 0 ? dueFollowUps : contacts).slice(0, 6).map((c) => (
                      <Link
                        key={c.id}
                        href="/network"
                        className="flex items-center justify-between gap-2 rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 hover:border-[var(--arc-border-strong)] transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium truncate">{c.name}</div>
                          <div className="text-[11px] text-[var(--arc-text-muted)] truncate">
                            {[c.designation, c.company].filter(Boolean).join(' @ ') || c.category}
                          </div>
                        </div>
                        {c.next_follow_up_date ? (
                          <Badge
                            withStatusIcon
                            tone={c.next_follow_up_date <= todayIso ? 'amber' : 'neutral'}
                          >
                            {c.next_follow_up_date}
                          </Badge>
                        ) : (
                          <Badge tone="neutral">{c.category}</Badge>
                        )}
                      </Link>
                    ))}
                  </div>
                )}
              </Card>
            )}
          </div>
        </div>
      )}

      {/* Ventures Expandable Cards View */}
      {(tab === 'ventures' || (tab === 'overview' && activeProjects.length > 0)) && (
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-editorial text-lg font-medium">Project Workspaces</h2>
            <CornerActionLink href="/plan?tab=projects" label="Open workspace editor" />
          </div>
          {activeProjects.length === 0 ? (
            <EmptyState
              icon={<FolderKanban className="h-5 w-5" />}
              title="No active venture workspaces"
              description="Load LeadSense, Startup Diaries, or create a venture in Plan."
            />
          ) : (
            <div className="space-y-2.5">
              {activeProjects.map((p) => {
                const open = Boolean(expandedProjectIds[p.id]);
                return (
                  <div
                    key={p.id}
                    className="rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="text-sm font-semibold">{p.name}</div>
                          {p.templateLabel && <Badge tone="neutral">{p.templateLabel}</Badge>}
                          {p.health && <ProjectHealthBadge status={p.health.status} compact />}
                        </div>
                        <div className="arc-mono text-[11px] text-[var(--arc-text-muted)]">
                          {p.category} · {p.progress.completedTasks}/{p.progress.totalTasks} tasks ·{' '}
                          {p.progress.completedMilestones}/{p.progress.totalMilestones} milestones
                          {p.productivity && p.productivity.totalRecordedMinutes > 0
                            ? ` · ${p.productivity.totalRecordedMinutes}m logged`
                            : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge withStatusIcon tone={p.status === 'active' ? 'green' : 'amber'}>
                          {p.status.replace(/_/g, ' ')}
                        </Badge>
                        <span className="arc-mono text-xs font-bold text-[var(--arc-accent-text)]">
                          <AnimatedNumber value={p.progress.percent} suffix="%" />
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedProjectIds((prev) => ({ ...prev, [p.id]: !open }))
                          }
                          aria-label={`Toggle details for ${p.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded border border-[var(--arc-border)] bg-[var(--arc-surface)] cursor-pointer"
                        >
                          {open ? (
                            <ChevronUp className="h-4 w-4" />
                          ) : (
                            <ChevronDown className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>
                    <div className="mt-2.5">
                      <HatchedBar
                        percent={p.progress.percent}
                        color={p.progress.percent >= 75 ? 'green' : 'accent'}
                        heightClass="h-2"
                      />
                    </div>
                    {open && (
                      <div className="mt-3 border-t border-[var(--arc-border)] pt-3 space-y-2 text-xs text-[var(--arc-text-secondary)]">
                        {p.description && <p>{p.description}</p>}
                        {p.health && (
                          <div className="rounded-lg border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 p-2.5 space-y-1">
                            <div className="text-[11px] font-semibold text-[var(--arc-text)]">
                              Health evidence: {p.health.label}
                            </div>
                            <ul className="space-y-0.5 text-[11px]">
                              {p.health.evidence.map((ev, i) => (
                                <li key={`${ev.signal}-${i}`}>
                                  <span className="font-medium">{ev.signal}:</span> {ev.detail}
                                </li>
                              ))}
                            </ul>
                            <div className="text-[11px] font-medium text-[var(--arc-accent-text)]">
                              Next action: {p.health.nextAction}
                            </div>
                          </div>
                        )}
                        <div className="flex flex-wrap gap-3 arc-mono text-[11px]">
                          <span>Revenue: {p.finance?.totalIncome ?? p.totalIncome ?? 0}</span>
                          <span>Spend: {p.finance?.totalExpense ?? p.totalExpense ?? 0}</span>
                          {p.productivity && (
                            <span>Recorded time: {p.productivity.totalRecordedMinutes}m</span>
                          )}
                          {p.deadline && <span>Deadline: {p.deadline}</span>}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <Link
                            href={`/projects/${encodeURIComponent(p.id)}`}
                            className="text-[11px] font-semibold text-[var(--arc-accent-text)] hover:underline"
                          >
                            Open full workspace →
                          </Link>
                        </div>
                        {p.risks_blockers && (
                          <p className="text-[var(--arc-warning)]">Blockers: {p.risks_blockers}</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {/* CRM Contacts Tab */}
      {tab === 'contacts' && (
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-editorial text-lg font-medium">Contacts &amp; Follow-up Queue</h2>
            <CornerActionLink href="/network" label="Manage CRM" />
          </div>
          {contacts.length === 0 ? (
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title="No contacts logged yet"
              description="Track founder calls, leads, and follow-up dates in Network CRM."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {contacts.map((c) => (
                <Link
                  key={c.id}
                  href="/network"
                  className="flex items-center justify-between gap-2 rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 hover:border-[var(--arc-border-strong)] transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{c.name}</div>
                    <div className="text-[11px] text-[var(--arc-text-muted)] truncate">
                      {[c.designation, c.company, c.location].filter(Boolean).join(' · ') ||
                        c.category}
                    </div>
                  </div>
                  <Badge
                    withStatusIcon
                    tone={
                      c.next_follow_up_date && c.next_follow_up_date <= todayIso
                        ? 'amber'
                        : 'neutral'
                    }
                  >
                    {c.next_follow_up_date || c.category}
                  </Badge>
                </Link>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Startup Diaries Tab */}
      {(tab === 'diaries' || (tab === 'overview' && pluggedFeeds.diaries)) && (
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Film className="h-4 w-4 text-[var(--arc-accent-text)]" />
              <h2 className="font-editorial text-lg font-medium">Startup Diaries Pipeline</h2>
            </div>
            <CornerActionLink href="/content" label="Open Content Studio" />
          </div>
          {episodes.length === 0 ? (
            <EmptyState
              icon={<Film className="h-5 w-5" />}
              title="No episodes in pipeline"
              description="Manage guest research, interview questions, and shoot checklists in Content Studio."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {episodes.slice(0, 8).map((ep) => (
                <Link
                  key={ep.id}
                  href="/content"
                  className="flex items-center justify-between gap-2 rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 hover:border-[var(--arc-border-strong)] transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{ep.title}</div>
                    <div className="text-[11px] text-[var(--arc-text-muted)] truncate">
                      {ep.guest_name || ep.series}
                      {ep.recording_date ? ` · Shoot ${ep.recording_date}` : ''}
                    </div>
                  </div>
                  <Badge withStatusIcon tone={ep.stage === 'published' ? 'green' : 'accent'}>
                    {ep.stage}
                  </Badge>
                </Link>
              ))}
            </div>
          )}
        </Card>
      )}

      <QuickCaptureModal
        open={quickOpen}
        onClose={() => setQuickOpen(false)}
        onCaptured={() => {
          showToast({ title: 'Captured to Business Desk', tone: 'green' });
          void loadBusiness();
        }}
      />
    </div>
  );
}
