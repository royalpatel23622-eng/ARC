'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Activity, Clock, Play } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Badge, Card } from '@/components/ui/Primitives';
import type { ProjectProductivitySnapshot } from '@/lib/domain/productivity-intelligence';

function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="p-3">
      <div className="arc-mono text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
        {label}
      </div>
      <div className="mt-1 font-editorial text-2xl font-medium tabular-nums leading-none">{value}</div>
      {sub && <div className="mt-1 text-[11px] text-[var(--arc-text-secondary)] truncate">{sub}</div>}
    </Card>
  );
}

export function ProjectProductivityCard({ projectId, projectName }: { projectId: string; projectName: string }) {
  const [data, setData] = useState<ProjectProductivitySnapshot | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const t = window.setTimeout(() => {
      fetch(`/api/productivity?scope=project&projectId=${encodeURIComponent(projectId)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { projectProductivity?: ProjectProductivitySnapshot } | null) => {
          if (active && j?.projectProductivity) setData(j.projectProductivity);
        })
        .catch(() => null)
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(t);
    };
  }, [projectId]);

  if (loading) {
    return (
      <Card className="p-4 text-xs text-[var(--arc-text-muted)]">
        Loading deduplicated productivity analytics for {projectName}…
      </Card>
    );
  }
  if (!data) return null;

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-[var(--arc-accent-text)]" />
          <h3 className="text-sm font-bold">Project Productivity Intelligence (30d)</h3>
          <Badge tone={data.recordedActiveMinutes > 0 ? 'green' : 'neutral'}>
            {data.recordedActiveMinutes > 0 ? 'Recorded' : 'No Sessions Yet'}
          </Badge>
        </div>
        <Link
          href={`/?focus=1&projectId=${encodeURIComponent(projectId)}`}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--arc-accent)] px-3 py-1.5 text-xs font-semibold text-[var(--arc-accent-ink)] hover:bg-[var(--arc-accent-hover)]"
        >
          <Play className="h-3 w-3 fill-current" /> Focus on {projectName}
        </Link>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label="Active (dedup)" value={`${data.recordedActiveMinutes}m`} sub="Overlap removed" />
        <StatCard label="Focused sessions" value={`${data.focusedMinutes}m`} sub={`${data.sessionCount} session(s)`} />
        <StatCard label="Planned estimate" value={`${data.plannedMinutes}m`} sub="Linked tasks" />
        <StatCard label="Deliverables" value={`${data.completedDeliverables}/${data.completedDeliverables + data.openDeliverables}`} sub="Completed tasks" />
      </div>

      {data.trend7d.some((d) => d.minutes > 0) && (
        <div className="h-44 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.trend7d.map((d) => ({ ...d, label: d.date.slice(5) }))}>
              <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Bar dataKey="minutes" name="Active min" fill="#FF6D1F" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {data.observations.length > 0 && (
        <ul className="space-y-1.5 text-xs text-[var(--arc-text-secondary)]">
          {data.observations.map((obs, idx) => (
            <li key={idx} className="flex items-start gap-2">
              <Clock className="h-3.5 w-3.5 mt-0.5 text-[var(--arc-accent-text)] shrink-0" />
              <span>{obs}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
