'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, CheckCircle2, Circle, Compass, Plus, Trash2 } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  LoadingCards,
  Select,
  Textarea,
} from '@/components/ui/Primitives';
import type { Habit, HabitFrequency, JournalEntry, JournalEntryType } from '@/lib/types';

interface EnrichedHabit extends Habit {
  summary: {
    completedToday: boolean;
    thisWeekCount: number;
    weeklyTarget: number;
    weeklyAdherencePercent: number;
    last30DaysCount: number;
  };
}

export default function PersonalDevPage() {
  const [todayStr, setTodayStr] = useState('');
  const [habits, setHabits] = useState<EnrichedHabit[]>([]);
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const [habitName, setHabitName] = useState('');
  const [habitFreq, setHabitFreq] = useState<HabitFrequency>('daily');
  const [habitTarget, setHabitTarget] = useState('7');

  const [entryType, setEntryType] = useState<JournalEntryType>('daily');
  const [entryDate, setEntryDate] = useState('');
  const [entryTitle, setEntryTitle] = useState('');
  const [entryContent, setEntryContent] = useState('');
  const [planned, setPlanned] = useState('');
  const [completed, setCompleted] = useState('');
  const [missed, setMissed] = useState('');
  const [learned, setLearned] = useState('');
  const [achievement, setAchievement] = useState('');
  const [obstacle, setObstacle] = useState('');
  const [nextPriorities, setNextPriorities] = useState('');
  const [skillsStr, setSkillsStr] = useState('');

  const loadData = useCallback(async () => {
    try {
      const res = await fetch('/api/personal');
      if (res.ok) {
        const json = (await res.json()) as {
          todayStr: string;
          habits: EnrichedHabit[];
          journalEntries: JournalEntry[];
        };
        setTodayStr(json.todayStr);
        setEntryDate((prev) => prev || json.todayStr);
        setHabits(json.habits || []);
        setEntries(json.journalEntries || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleAddHabit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!habitName.trim()) return;
    await fetch('/api/personal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_habit',
        name: habitName.trim(),
        frequency: habitFreq,
        target_per_week: Math.min(7, Math.max(1, Number(habitTarget) || 7)),
      }),
    });
    setHabitName('');
    await loadData();
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    await fetch('/api/personal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_journal_entry',
        entry_type: entryType,
        entry_date: entryDate || todayStr,
        title: entryTitle.trim(),
        content: entryContent.trim(),
        planned_summary: planned.trim(),
        completed_summary: completed.trim(),
        missed_summary: missed.trim(),
        learned_summary: learned.trim(),
        biggest_achievement: achievement.trim(),
        biggest_obstacle: obstacle.trim(),
        next_week_priorities: nextPriorities
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        skills_practiced: skillsStr
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    });
    setEntryTitle('');
    setEntryContent('');
    setPlanned('');
    setCompleted('');
    setMissed('');
    setLearned('');
    setAchievement('');
    setObstacle('');
    setNextPriorities('');
    setSkillsStr('');
    await loadData();
  };

  if (loading) return <LoadingCards count={3} />;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight">Personal Development</h1>
        <p className="text-xs text-[var(--arc-text-muted)]">
          Routines, informative habit consistency, daily journaling, and structured weekly/monthly reviews.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Habit & Routine Tracker (Non-guilt informative analytics) */}
        <Card className="space-y-4">
          <div className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-[#527553] dark:text-[#EECAC1]" />
            <h2 className="text-sm font-semibold">Habits & Routines</h2>
          </div>

          <form onSubmit={handleAddHabit} className="grid grid-cols-1 sm:grid-cols-5 gap-2">
            <Input
              className="sm:col-span-2"
              value={habitName}
              onChange={(e) => setHabitName(e.target.value)}
              placeholder="New habit (e.g., 45m Workout)"
            />
            <Select
              value={habitFreq}
              onChange={(e) => setHabitFreq(e.target.value as HabitFrequency)}
            >
              <option value="daily">Daily</option>
              <option value="weekdays">Weekdays</option>
              <option value="weekly">Weekly</option>
              <option value="custom">Custom</option>
            </Select>
            <Input
              type="number"
              min={1}
              max={7}
              value={habitTarget}
              onChange={(e) => setHabitTarget(e.target.value)}
              placeholder="Days/wk"
              title="Target days per week"
            />
            <Button type="submit">
              <Plus className="h-4 w-4" /> Add
            </Button>
          </form>

          {habits.length === 0 ? (
            <EmptyState
              icon={<Compass className="h-5 w-5" />}
              title="No habits tracked yet"
              description="Track routines calmly with weekly target adherence instead of manipulative streak guilt."
            />
          ) : (
            <div className="space-y-2.5">
              {habits.map((h) => (
                <div
                  key={h.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[var(--arc-border)] p-3"
                >
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch('/api/personal', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          action: 'toggle_habit_log',
                          habit_id: h.id,
                          log_date: todayStr,
                        }),
                      });
                      await loadData();
                    }}
                    className="flex items-center gap-3 text-left min-w-0 flex-1 cursor-pointer"
                  >
                    {h.summary.completedToday ? (
                      <CheckCircle2 className="h-5 w-5 text-[#527553] dark:text-[#EECAC1] shrink-0" />
                    ) : (
                      <Circle className="h-5 w-5 text-slate-400 shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{h.name}</div>
                      <div className="text-[11px] text-[var(--arc-text-muted)]">
                        {h.summary.thisWeekCount}/{h.summary.weeklyTarget} this week ·{' '}
                        {h.summary.last30DaysCount} in last 30d
                      </div>
                      <div className="mt-1.5 h-1.5 w-full max-w-[180px] overflow-hidden rounded-full bg-[var(--arc-surface-muted)]">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#3C4D3E] to-[#527553] transition-all duration-500"
                          style={{ width: `${h.summary.weeklyAdherencePercent}%` }}
                        />
                      </div>
                    </div>
                  </button>
                  <Badge tone="blue">{h.summary.weeklyAdherencePercent}%</Badge>
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch(`/api/personal?entity=habits&id=${h.id}`, {
                        method: 'DELETE',
                      });
                      await loadData();
                    }}
                    className="text-slate-400 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Journal & Structured Reviews */}
        <Card className="space-y-4">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[#527553] dark:text-[#EECAC1]" />
            <h2 className="text-sm font-semibold">Daily Journal & Structured Reviews</h2>
          </div>

          <form onSubmit={handleSaveEntry} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Select
                value={entryType}
                onChange={(e) => setEntryType(e.target.value as JournalEntryType)}
              >
                <option value="daily">Daily Journal</option>
                <option value="weekly_review">Weekly Review</option>
                <option value="monthly_review">Monthly Review</option>
              </Select>
              <Input
                type="date"
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
              />
            </div>

            <Input
              value={entryTitle}
              onChange={(e) => setEntryTitle(e.target.value)}
              placeholder="Title (optional)"
            />

            {entryType === 'daily' ? (
              <Textarea
                rows={4}
                value={entryContent}
                onChange={(e) => setEntryContent(e.target.value)}
                placeholder="Thoughts, clarity, energy, and lessons today..."
              />
            ) : (
              <div className="space-y-2">
                <Textarea
                  rows={2}
                  value={planned}
                  onChange={(e) => setPlanned(e.target.value)}
                  placeholder="What was planned?"
                />
                <Textarea
                  rows={2}
                  value={completed}
                  onChange={(e) => setCompleted(e.target.value)}
                  placeholder="What was completed?"
                />
                <Textarea
                  rows={2}
                  value={missed}
                  onChange={(e) => setMissed(e.target.value)}
                  placeholder="What was missed?"
                />
                <Textarea
                  rows={2}
                  value={learned}
                  onChange={(e) => setLearned(e.target.value)}
                  placeholder="What was learned?"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Input
                    value={achievement}
                    onChange={(e) => setAchievement(e.target.value)}
                    placeholder="Biggest achievement"
                  />
                  <Input
                    value={obstacle}
                    onChange={(e) => setObstacle(e.target.value)}
                    placeholder="Biggest obstacle"
                  />
                </div>
                <Textarea
                  rows={2}
                  value={nextPriorities}
                  onChange={(e) => setNextPriorities(e.target.value)}
                  placeholder="Next week's priorities (one per line)"
                />
              </div>
            )}

            <Input
              value={skillsStr}
              onChange={(e) => setSkillsStr(e.target.value)}
              placeholder="Skills practiced (comma separated)"
            />

            <Button type="submit" className="w-full">
              Save {entryType.replace('_', ' ')}
            </Button>
          </form>
        </Card>
      </div>

      {/* History */}
      {entries.length > 0 && (
        <Card className="space-y-3">
          <h2 className="text-sm font-semibold">Journal & Review Archive</h2>
          <div className="space-y-2.5">
            {entries.map((e) => (
              <div
                key={e.id}
                className="rounded-xl border border-[var(--arc-border)] p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge tone="blue">{e.entry_type.replace('_', ' ')}</Badge>
                    <span className="text-sm font-semibold">
                      {e.title || e.entry_date}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-[var(--arc-text-muted)]">{e.entry_date}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch(`/api/personal?entity=journal_entries&id=${e.id}`, {
                          method: 'DELETE',
                        });
                        await loadData();
                      }}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                {e.content && (
                  <p className="text-xs text-[var(--arc-text-muted)] whitespace-pre-wrap">
                    {e.content}
                  </p>
                )}
                {e.biggest_achievement && (
                  <div className="text-xs">
                    <strong>Biggest achievement:</strong> {e.biggest_achievement}
                  </div>
                )}
                {e.learned_summary && (
                  <div className="text-xs text-[var(--arc-text-muted)]">
                    <strong>Learned:</strong> {e.learned_summary}
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
