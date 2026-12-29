'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Calendar, CheckCircle2, Circle, FolderKanban } from 'lucide-react';
import { ArcCompanion } from '@/components/brand/ArcCompanion';
import { ProjectHealthBadge } from '@/components/founder/ProjectHealthBadge';
import {
  ProjectSectionRenderer,
  type ProjectDetailPayload,
  type ProjectTabActions,
} from '@/components/projects/ProjectWorkspaceTabs';
import { Badge, Button, Card, LoadingCards, cn } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import {
  ALL_PROJECT_WORKSPACE_SECTIONS,
  type ProjectWorkspaceSectionId,
} from '@/lib/domain/project-intelligence';
import type { Milestone, Task } from '@/lib/types';

export function ProjectWorkspaceClient({ projectId }: { projectId: string }) {
  const router = useRouter();
  const { showToast } = useToast();
  const [data, setData] = useState<ProjectDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<ProjectWorkspaceSectionId>('overview');

  const loadWorkspace = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || `Failed to load project (HTTP ${res.status}).`);
      }
      const json = (await res.json()) as ProjectDetailPayload;
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load project workspace.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadWorkspace(), 0);
    return () => window.clearTimeout(timer);
  }, [loadWorkspace]);

  const actions: ProjectTabActions = {
    async onCreateTask(title, priority, dueDate) {
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, priority, due_date: dueDate, project_id: projectId }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        showToast({ title: j?.error || 'Could not create task', tone: 'red' });
        return;
      }
      showToast({ title: 'Task added', tone: 'green' });
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      await loadWorkspace();
    },
    async onToggleTask(task: Task) {
      const nextStatus = task.status === 'done' ? 'todo' : 'done';
      const res = await fetch(`/api/tasks/${encodeURIComponent(task.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res.ok) {
        showToast({ title: nextStatus === 'done' ? 'Task completed' : 'Task reopened', tone: nextStatus === 'done' ? 'green' : 'neutral' });
        window.dispatchEvent(new CustomEvent('arc:data-updated'));
        await loadWorkspace();
      }
    },
    async onCreateMilestone(title, dueDate) {
      const res = await fetch('/api/milestones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_id: projectId, title, due_date: dueDate }),
      });
      if (res.ok) {
        showToast({ title: 'Milestone added', tone: 'green' });
        await loadWorkspace();
      } else {
        showToast({ title: 'Could not add milestone', tone: 'red' });
      }
    },
    async onToggleMilestone(m: Milestone) {
      const res = await fetch('/api/milestones', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: m.id, completed: !m.completed }),
      });
      if (res.ok) {
        showToast({ title: !m.completed ? 'Milestone completed' : 'Milestone reopened', tone: 'green' });
        await loadWorkspace();
      }
    },
    async onAddDocument(name, url) {
      const ok = await actions.onPatchProject({ add_document: { name, url, mime_type: 'link' } });
      if (ok) showToast({ title: 'Document attached', tone: 'green' });
    },
    async onAddTransaction(payload) {
      const res = await fetch('/api/finance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'transaction',
          ...payload,
          currency: data?.currency || 'INR',
          is_business: true,
          project_id: projectId,
        }),
      });
      if (res.ok) {
        showToast({ title: 'Transaction logged', tone: 'green' });
        await loadWorkspace();
      } else {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        showToast({ title: j?.error || 'Could not log transaction', tone: 'red' });
      }
    },
    async onPatchProject(patch) {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        showToast({ title: j?.error || 'Update failed', tone: 'red' });
        return false;
      }
      showToast({ title: 'Workspace saved', tone: 'green' });
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      await loadWorkspace();
      return true;
    },
    async onDeleteProject() {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        showToast({ title: 'Project deleted', tone: 'neutral' });
        window.dispatchEvent(new CustomEvent('arc:data-updated'));
        router.push('/plan?tab=projects');
      } else {
        showToast({ title: 'Failed to delete project', tone: 'red' });
      }
    },
  };

  if (loading) return <LoadingCards count={4} />;

  if (error || !data) {
    return (
      <Card className="space-y-3 p-6 text-center">
        <FolderKanban className="mx-auto h-7 w-7 text-[var(--arc-text-muted)]" />
        <p className="text-sm font-semibold">{error || 'Project workspace not found.'}</p>
        <div className="flex justify-center gap-2">
          <Link href="/projects"><Button size="sm" variant="secondary">Back to Projects</Button></Link>
          <Button size="sm" onClick={() => void loadWorkspace()}>Retry</Button>
        </div>
      </Card>
    );
  }

  const enabledDefs = ALL_PROJECT_WORKSPACE_SECTIONS.filter((s) =>
    data.enabledSections.includes(s.id)
  );
  const effectiveSection = enabledDefs.some((s) => s.id === activeSection)
    ? activeSection
    : 'overview';

  return (
    <div className="arc-project-workspace space-y-4" data-project-template={data.template}>
      {/* Header */}
      <Card className="arc-project-hero p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link href="/projects" className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--arc-text-muted)] hover:text-[var(--arc-text)]">
            <ArrowLeft className="h-3.5 w-3.5" /> Projects
          </Link>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="neutral">{data.templateLabel}</Badge>
            <ProjectHealthBadge status={data.health.status} compact />
          </div>
        </div>
        <div className="arc-project-hero-content flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div className="arc-project-identity flex items-center gap-4 min-w-0">
            {(data.template === 'software_dev' || data.template === 'saas_startup') && (
              <div className="arc-project-mascot" aria-hidden="true"><ArcCompanion animate={false} className="h-full w-full" /></div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <span className="h-3.5 w-3.5 rounded-full shrink-0" style={{ backgroundColor: data.project.color || '#FF6D1F' }} />
                <h1 className="font-editorial text-3xl sm:text-4xl font-medium break-words">{data.project.name}</h1>
              </div>
              {(data.template === 'software_dev' || data.template === 'saas_startup') && (
                <p className="font-editorial text-xl sm:text-2xl font-medium">{data.template === 'software_dev' ? 'Product Foundry' : 'Signal Room'}</p>
              )}
              {data.project.description && (
                <p className="mt-1 text-xs sm:text-sm text-[var(--arc-text-secondary)]">{data.project.description}</p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs arc-mono text-[var(--arc-text-muted)] shrink-0">
            {data.project.deadline && (
              <span className="inline-flex items-center gap-1">
                <Calendar className="h-3.5 w-3.5" /> {data.project.deadline}
              </span>
            )}
          </div>
        </div>
        {effectiveSection === 'overview' && data.enabledSections.includes('roadmap') && (
          <div className="arc-project-roadmap">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">{data.template === 'software_dev' ? 'Release roadmap' : 'Milestone roadmap'}</h2>
              <Button size="sm" variant="secondary" onClick={() => setActiveSection('roadmap')}>Open roadmap</Button>
            </div>
            {data.milestones.length ? (
              <ol className="arc-roadmap-track">
                {data.milestones.slice(0, 4).map((milestone) => (
                  <li key={milestone.id} className="arc-roadmap-node">
                    {milestone.completed
                      ? <CheckCircle2 aria-label="Completed" className="h-5 w-5 shrink-0 text-[var(--arc-success)]" />
                      : <Circle aria-label="Not complete" className="h-5 w-5 shrink-0 text-[var(--arc-text-muted)]" />}
                    <div className="min-w-0">
                      <p className="text-xs font-semibold break-words">{milestone.title}</p>
                      <p className="text-[11px] text-[var(--arc-text-muted)]">{milestone.due_date || 'No due date'}</p>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-xs text-[var(--arc-text-muted)]">No milestones yet. Add your first milestone in the roadmap.</p>
            )}
          </div>
        )}
        {effectiveSection === 'overview' && data.template === 'saas_startup' && data.enabledSections.includes('business_metrics') && (
          <div className="arc-signal-room-preview">
            <div className="arc-signal-prism" aria-hidden="true" />
            <div className="relative flex-1">
              <h2 className="text-sm font-semibold">Business signals</h2>
              <p className="text-xs text-[var(--arc-text-muted)] mt-1">{data.contacts.length} linked CRM {data.contacts.length === 1 ? 'contact' : 'contacts'}</p>
            </div>
            <Button size="sm" variant="secondary" onClick={() => setActiveSection('business_metrics')}>Open business metrics</Button>
          </div>
        )}
        <div className="arc-project-progress-strip">
          <div className="arc-project-metric">
            <span className="text-xs text-[var(--arc-text-muted)]">Milestones</span>
            <strong className="tabular-nums">{data.progress.completedMilestones}<span className="text-[var(--arc-text-muted)] font-normal"> / {data.progress.totalMilestones}</span></strong>
          </div>
          <div className="arc-project-metric">
            <span className="text-xs text-[var(--arc-text-muted)]">Tasks completed</span>
            <strong className="tabular-nums">{data.progress.completedTasks}<span className="text-[var(--arc-text-muted)] font-normal"> / {data.progress.totalTasks}</span></strong>
          </div>
          <div className="arc-project-metric arc-project-progress">
            <span className="text-xs text-[var(--arc-text-muted)]">Project progress · {data.progress.percent}%</span>
            <progress aria-label="Project progress" max={100} value={Math.min(100, Math.max(0, data.progress.percent))} />
          </div>
        </div>
      </Card>

      {/* Mobile scrollable section pills + Desktop left rail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <nav aria-label="Project workspace sections" className="arc-project-section-rail lg:col-span-3 flex lg:flex-col gap-1.5 overflow-x-auto pb-1 lg:pb-0 lg:sticky lg:top-20">
          {enabledDefs.map((sec) => (
            <button
              key={sec.id}
              type="button"
              onClick={() => setActiveSection(sec.id)}
              className={cn(
                'shrink-0 lg:w-full text-left rounded-xl border px-3 py-2 min-h-[44px] text-xs font-medium transition-colors cursor-pointer',
                effectiveSection === sec.id
                  ? 'border-[var(--arc-accent)] bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] font-semibold'
                  : 'border-[var(--arc-border)] bg-[var(--arc-surface)] text-[var(--arc-text-secondary)] hover:border-[var(--arc-accent)]/40 hover:text-[var(--arc-text)]'
              )}
            >
              {sec.label}
            </button>
          ))}
        </nav>

        <div className="lg:col-span-9 min-w-0">
          <ProjectSectionRenderer section={effectiveSection} data={data} actions={actions} />
        </div>
      </div>
    </div>
  );
}
