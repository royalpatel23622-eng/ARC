'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  FolderKanban,
  Plus,
  Search,
  RefreshCw,
} from 'lucide-react';
import { ProjectHealthBadge } from '@/components/founder/ProjectHealthBadge';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  HatchedBar,
  Input,
  LoadingCards,
  Modal,
  Select,
  cn,
} from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import type {
  ProjectHealthReport,
  ProjectTemplateId,
} from '@/lib/domain/project-intelligence';
import type { Project } from '@/lib/types';

interface EnrichedProjectItem extends Project {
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
    totalRecordedMinutes: number;
    openTasksCount: number;
    lastActivityAt: string | null;
  };
}

export function ProjectsIndexClient() {
  const { showToast } = useToast();
  const [projects, setProjects] = useState<EnrichedProjectItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState('Software');
  const [newDescription, setNewDescription] = useState('');
  const [saving, setSaving] = useState(false);

  const loadProjects = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      const res = await fetch('/api/projects', { cache: 'no-store' });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || `Failed to load projects (HTTP ${res.status}).`);
      }
      const json = (await res.json()) as { projects?: EnrichedProjectItem[] };
      setProjects(Array.isArray(json.projects) ? json.projects : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load projects.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadProjects(), 0);
    return () => window.clearTimeout(timer);
  }, [loadProjects]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
      );
    });
  }, [projects, query, statusFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    if (projects.some((p) => p.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      showToast({
        title: `Project "${trimmed}" already exists`,
        description: 'Open the existing workspace instead of creating a duplicate.',
        tone: 'amber',
      });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmed,
          category: newCategory,
          description: newDescription.trim(),
          status: 'active',
        }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error || 'Could not create project.');
      }
      setNewName('');
      setNewDescription('');
      setCreateOpen(false);
      showToast({ title: `Project "${trimmed}" created`, tone: 'green' });
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      await loadProjects(true);
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : 'Could not create project',
        tone: 'red',
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingCards count={3} />;

  return (
    <div className="space-y-5 pb-10">
      <header className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 border-b border-[var(--arc-border)] pb-3">
        <div>
          <div className="arc-mono inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-[var(--arc-accent-text)]">
            <FolderKanban className="h-3.5 w-3.5" /> Workspaces · Ctrl+Alt+P
          </div>
          <h1 className="font-editorial mt-0.5 text-3xl sm:text-[34px] font-medium tracking-tight leading-tight">
            Projects
          </h1>
          <p className="text-xs text-[var(--arc-text-secondary)]">
            Dedicated project intelligence workspaces with health signals, roadmaps, GitHub activity, and integrations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="neutral">{projects.length} total</Badge>
          <Button
            size="sm"
            variant="secondary"
            disabled={refreshing}
            onClick={() => void loadProjects(true)}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} /> Refresh
          </Button>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> New Project
          </Button>
        </div>
      </header>

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--arc-text-muted)]" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter projects by name, category, or description…"
            className="pl-9"
          />
        </div>
        <Select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="sm:w-44"
          aria-label="Filter by status"
        >
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="planning">Planning</option>
          <option value="on_hold">On hold</option>
          <option value="completed">Completed</option>
          <option value="archived">Archived</option>
        </Select>
      </div>

      {error && (
        <Card className="border-red-500/40 bg-red-500/5 text-xs text-red-600 dark:text-red-400">
          {error}
        </Card>
      )}

      {filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon={<FolderKanban className="h-6 w-6" />}
            title={projects.length === 0 ? 'No projects yet' : 'No matching projects'}
            description={
              projects.length === 0
                ? 'Create your first workspace to track tasks, milestones, GitHub activity, and integrations.'
                : 'Try adjusting your search or status filter.'
            }
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((project) => (
            <Link
              key={project.id}
              href={`/projects/${encodeURIComponent(project.id)}`}
              className="group block focus:outline-none"
            >
              <Card className="h-full flex flex-col justify-between gap-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--arc-accent)]/50">
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--arc-border)]"
                        style={{ backgroundColor: `${project.color || '#FF681A'}20` }}
                      >
                        <FolderKanban
                          className="h-4 w-4"
                          style={{ color: project.color || '#FF681A' }}
                        />
                      </span>
                      <div className="min-w-0">
                        <h2 className="font-editorial text-xl font-medium truncate text-[var(--arc-text)] group-hover:text-[var(--arc-accent-text)] transition-colors">
                          {project.name}
                        </h2>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--arc-text-muted)]">
                          <span>{project.category || 'Workspace'}</span>
                          <span>·</span>
                          <span className="capitalize">{project.status.replace(/_/g, ' ')}</span>
                        </div>
                      </div>
                    </div>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-[var(--arc-text-muted)] group-hover:text-[var(--arc-accent-text)] transition-colors" />
                  </div>

                  {project.description && (
                    <p className="text-xs text-[var(--arc-text-secondary)] line-clamp-2">
                      {project.description}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5">
                    {project.health && <ProjectHealthBadge status={project.health.status} compact />}
                    {project.templateLabel && (
                      <Badge tone="neutral">{project.templateLabel}</Badge>
                    )}
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-[var(--arc-border)]/70">
                  <div className="flex items-center justify-between text-[11px] text-[var(--arc-text-muted)]">
                    <span>
                      {project.progress.completedTasks}/{project.progress.totalTasks} tasks ·{' '}
                      {project.progress.completedMilestones}/{project.progress.totalMilestones} milestones
                    </span>
                    <span className="arc-mono font-semibold text-[var(--arc-text)]">
                      {project.progress.percent}%
                    </span>
                  </div>
                  <HatchedBar percent={project.progress.percent} />
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Project Workspace"
      >
        <form onSubmit={handleCreate} className="space-y-3">
          <div>
            <label className="text-xs font-semibold block mb-1">Project name</label>
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. ARC Mobile"
              required
              autoFocus
            />
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Category</label>
            <Select value={newCategory} onChange={(e) => setNewCategory(e.target.value)}>
              <option value="Software">Software</option>
              <option value="SaaS">SaaS</option>
              <option value="Content">Content</option>
              <option value="Research">Research</option>
              <option value="Personal">Personal</option>
              <option value="Venture">Venture</option>
            </Select>
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Description</label>
            <Input
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              placeholder="Short goal or focus summary…"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? 'Creating…' : 'Create Project'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
