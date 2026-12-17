'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { History, RefreshCw, XCircle } from 'lucide-react';
import { Badge, Button, Card, LoadingCards } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import type { AgentTaskRecord } from '@/lib/types';

export default function AgentTasksHistoryPage() {
  const { showToast } = useToast();
  const [tasks, setTasks] = useState<AgentTaskRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/agent/tasks');
      if (res.ok) {
        const json = await res.json();
        setTasks(json.tasks || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/agent/tasks')
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (active && json) setTasks(json.tasks || []);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const cancelTask = async (taskId: string) => {
    const res = await fetch('/api/agent/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'cancel', taskId, reason: 'Cancelled from Task History.' }),
    });
    if (res.ok) {
      showToast({ title: 'Task cancelled.', tone: 'green' });
      void load();
    } else {
      const j = await res.json();
      showToast({ title: j.error || 'Could not cancel task.', tone: 'red' });
    }
  };

  if (loading) return <LoadingCards count={3} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
            <History className="h-5 w-5 text-[#FF6D1F]" />
            ARC OS Task History
          </h1>
          <p className="text-xs text-[var(--arc-text-muted)]">
            Traceable execution lifecycle, selected skill/model, risk tier, and verification results.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            <RefreshCw className="h-3.5 w-3.5 mr-1" /> Refresh
          </Button>
          <Link href="/agent">
            <Button size="sm">Live Agent</Button>
          </Link>
        </div>
      </div>

      {tasks.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--arc-text-muted)]">No ARC OS agent tasks recorded yet.</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {tasks.map((t) => (
            <Card key={t.id} className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold">{t.title}</p>
                  <p className="text-[11px] text-[var(--arc-text-muted)]">
                    Skill: {t.skill_id || 'auto'} · Domain: {t.domain} · Model: {t.selected_provider ? `${t.selected_provider}/${t.selected_model}` : 'deterministic'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone="amber">{t.risk_level}</Badge>
                  <Badge tone={t.status === 'completed' ? 'green' : t.status === 'failed' ? 'red' : 'neutral'}>
                    {t.status}
                  </Badge>
                  {!['completed', 'cancelled'].includes(t.status) ? (
                    <Button size="sm" variant="secondary" onClick={() => void cancelTask(t.id)}>
                      <XCircle className="h-3.5 w-3.5 mr-1" /> Cancel
                    </Button>
                  ) : null}
                </div>
              </div>

              {t.plan_steps?.length ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                  {t.plan_steps.map((s) => (
                    <div key={s.id} className="rounded border border-[var(--arc-border)] px-2.5 py-1.5 text-[11px]">
                      <span className="font-semibold">{s.title}</span>
                      <span className="ml-1.5 opacity-70">({s.status})</span>
                    </div>
                  ))}
                </div>
              ) : null}

              {t.error_message ? (
                <p className="text-xs text-red-500">Error: {t.error_message}</p>
              ) : null}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
