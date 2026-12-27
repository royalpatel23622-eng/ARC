'use client';

import React, { useState } from 'react';
import { Clock, Target, BookOpen } from 'lucide-react';
import { Button, Input, Modal, Select, Textarea } from '@/components/ui/Primitives';
import { formatDurationCompact } from '@/lib/domain/growth-analytics';
import type { StudySession, Subject } from '@/lib/types';

export function CreateGoalModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => Promise<void> | void;
}) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Study');
  const [targetDate, setTargetDate] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/goals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          category: category.trim() || 'Personal',
          target_date: targetDate || null,
          description: description.trim(),
          status: 'active',
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'Could not create goal.');
        return;
      }
      setTitle('');
      setDescription('');
      setTargetDate('');
      await onCreated();
      onClose();
    } catch {
      setError('Network error while creating goal.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Create Goal">
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
        <div className="flex items-center gap-2 text-xs text-[var(--arc-text-muted)]">
          <Target className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
          Define a clear target. You can link milestones &amp; tasks anytime in Plan.
        </div>
        {error && (
          <p role="alert" className="rounded-lg bg-[var(--arc-danger-soft)] px-3 py-2 text-xs text-[var(--arc-danger)]">
            {error}
          </p>
        )}
        <div className="space-y-1">
          <label className="text-xs font-medium text-[var(--arc-text-secondary)]">Goal Title</label>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Finish Physics Mechanics PYQs"
            required
          />
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label className="text-xs font-medium text-[var(--arc-text-secondary)]">Category</label>
            <Input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Study, Health, Career..."
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-[var(--arc-text-secondary)]">Target Date</label>
            <Input
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-[var(--arc-text-secondary)]">Notes (optional)</label>
          <Textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            placeholder="What does completion look like?"
          />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" loading={saving}>
            Create goal
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function WriteReflectionModal({
  open,
  todayStr,
  onClose,
  onCreated,
}: {
  open: boolean;
  todayStr: string;
  onClose: () => void;
  onCreated: () => Promise<void> | void;
}) {
  const [entryType, setEntryType] = useState<'daily' | 'weekly_review' | 'monthly_review'>('daily');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [achievement, setAchievement] = useState('');
  const [obstacle, setObstacle] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!content.trim() && !achievement.trim() && !title.trim()) || saving) return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/personal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_journal_entry',
          entry_type: entryType,
          entry_date: todayStr || new Date().toISOString().slice(0, 10),
          title: title.trim(),
          content: content.trim(),
          biggest_achievement: achievement.trim(),
          biggest_obstacle: obstacle.trim(),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'Could not save reflection.');
        return;
      }
      setTitle('');
      setContent('');
      setAchievement('');
      setObstacle('');
      await onCreated();
      onClose();
    } catch {
      setError('Network error while saving reflection.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Write Reflection">
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
        <div className="flex items-center gap-2 text-xs text-[var(--arc-text-muted)]">
          <BookOpen className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
          Private reflection entries stay hidden from automated recaps unless you opt in.
        </div>
        {error && (
          <p role="alert" className="rounded-lg bg-[var(--arc-danger-soft)] px-3 py-2 text-xs text-[var(--arc-danger)]">
            {error}
          </p>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label className="text-xs font-medium text-[var(--arc-text-secondary)]">Type</label>
            <Select
              value={entryType}
              onChange={(e) => setEntryType(e.target.value as 'daily' | 'weekly_review' | 'monthly_review')}
            >
              <option value="daily">Daily Check-in</option>
              <option value="weekly_review">Weekly Review</option>
              <option value="monthly_review">Monthly Retrospective</option>
            </Select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-[var(--arc-text-secondary)]">Title</label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Solid Saturday momentum"
            />
          </div>
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-[var(--arc-text-secondary)]">Reflection</label>
          <Textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={4}
            placeholder="What worked well? What felt draining or distracting?"
            required={!achievement.trim()}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label className="text-xs font-medium text-[var(--arc-text-secondary)]">Key win (optional)</label>
            <Input
              value={achievement}
              onChange={(e) => setAchievement(e.target.value)}
              placeholder="Biggest achievement..."
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-[var(--arc-text-secondary)]">Main obstacle (optional)</label>
            <Input
              value={obstacle}
              onChange={(e) => setObstacle(e.target.value)}
              placeholder="What slowed you down..."
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" loading={saving}>
            Save reflection
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export interface SessionDrillDownPayload {
  title: string;
  subtitle?: string;
  sessions: StudySession[];
}

export function SessionDrillDownModal({
  payload,
  subjects,
  timeZone,
  onClose,
}: {
  payload: SessionDrillDownPayload | null;
  subjects: Subject[];
  timeZone: string;
  onClose: () => void;
}) {
  if (!payload) return null;
  const subjLookup = new Map(subjects.map((s) => [s.id, s]));
  const totalMins = payload.sessions.reduce((s, item) => s + Math.max(0, item.actual_minutes || 0), 0);

  return (
    <Modal open={Boolean(payload)} onClose={onClose} title={payload.title}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--arc-text-muted)]">
          <span>{payload.subtitle || `${payload.sessions.length} completed session(s)`}</span>
          <span className="arc-mono font-semibold text-[var(--arc-accent-text)]">
            {formatDurationCompact(totalMins)} total
          </span>
        </div>

        {payload.sessions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--arc-border)] py-8 text-center text-xs text-[var(--arc-text-muted)]">
            No completed study sessions recorded for this selection.
          </div>
        ) : (
          <ul className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {payload.sessions.map((s) => {
              const subj = s.subject_id ? subjLookup.get(s.subject_id) : undefined;
              const startTime = (() => {
                try {
                  return new Intl.DateTimeFormat('en-US', {
                    timeZone,
                    month: 'short',
                    day: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  }).format(new Date(s.started_at));
                } catch {
                  return s.started_at.slice(0, 16);
                }
              })();
              return (
                <li
                  key={s.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: subj?.color || '#FF6D1F' }}
                      />
                      <span className="text-xs font-semibold truncate">
                        {subj?.name || 'General'} · <span className="capitalize font-normal text-[var(--arc-text-muted)]">{s.mode}</span>
                      </span>
                    </div>
                    <div className="arc-mono mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--arc-text-muted)]">
                      <Clock className="h-3 w-3" />
                      {startTime}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="arc-mono text-sm font-bold text-[var(--arc-text)]">
                      {formatDurationCompact(s.actual_minutes)}
                    </div>
                    <div className="text-[10px] text-[var(--arc-text-muted)]">
                      planned {formatDurationCompact(s.planned_minutes)}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}
