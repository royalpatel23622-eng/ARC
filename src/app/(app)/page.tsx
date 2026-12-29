'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  BarChart2,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  GraduationCap,
  Layers,
  ListTodo,
  Play,
  Plus,
  Quote as QuoteIcon,
  Sparkles,
  Target,
  TrendingUp,
} from 'lucide-react';
import { QuickCaptureModal } from '@/components/QuickCaptureModal';
import { ArcCompanion, type ArcCompanionState } from '@/components/brand/ArcCompanion';
import { FocusModeOverlay } from '@/components/dashboard/FocusModeOverlay';
import { FounderCommandPanel } from '@/components/founder/FounderCommandPanel';
import {
  CommandTickGauge,
  formatMinutesCompact,
  StudyProgressRing,
} from '@/components/dashboard/HomeGauges';
import { Badge, Button, Card, cn } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import { TaskMutationTracker } from '@/lib/domain/task-optimistic';
import type { Profile, Quote, Task, TaskStatus } from '@/lib/types';

interface TimelineItem {
  id: string;
  recordId?: string;
  kind: 'session' | 'task' | 'revision';
  timeLabel: string;
  sortMinutes: number;
  title: string;
  status: 'completed' | 'active' | 'upcoming' | 'overdue';
  href: string;
  meta: string;
}

interface SubjectBreakdownItem {
  subjectId: string;
  name: string;
  code: string;
  color: string;
  minutesToday: number;
  targetMinutesPerDay: number;
  syllabusPercent: number;
}

interface MomentumDay {
  date: string;
  label: string;
  studyMinutes: number;
  completedTasks: number;
  percent: number;
  isToday: boolean;
  hasActivity: boolean;
}

interface RadarItem {
  id: string;
  title: string;
  date: string;
  daysRemaining: number;
  urgency: 'overdue' | 'today' | 'soon' | 'upcoming';
  kind: string;
  href: string;
}

interface ActiveExamSummary {
  id: string;
  name: string;
  examDate: string | null;
  daysRemaining: number | null;
  targetScore: number | null;
  maxScore: number | null;
  syllabusPercent: number;
  completedItems: number;
  totalItems: number;
  nextRevisionTitle: string | null;
  nextMockName: string | null;
  nextMockDate: string | null;
}

interface DashboardPayload {
  greeting: string;
  todayStr: string;
  timeZone: string;
  profile: Profile;
  runtime: {
    mode: 'supabase' | 'local';
    aiConfigured: boolean;
  };
  metrics: {
    studyMinutesToday: number;
    studyTargetMinutes: number;
    openTasksCount: number;
    completedTodayCount: number;
    overdueTasksCount: number;
    revisionsDueCount: number;
    dailyProgressPercent: number;
  };
  commandScore: {
    score: number;
    studyScore: number;
    taskScore: number;
    consistencyScore: number;
    activeDaysLast7: number;
    hasActivity: boolean;
  };
  activeSession: {
    id: string;
    mode: string;
    status: string;
    startedAt: string;
    plannedMinutes: number;
    actualMinutes: number;
    subjectName: string | null;
    taskTitle: string | null;
  } | null;
  hasPinnedPriorities: boolean;
  topThreeTasks: Task[];
  todayTasks: Task[];
  subjectStudyBreakdown: SubjectBreakdownItem[];
  todayTimeline: TimelineItem[];
  dailyMomentum: MomentumDay[];
  streakDays: number;
  activeExam: ActiveExamSummary | null;
  radarItems: RadarItem[];
  dailyQuote: Quote | null;
}

function getCurrentMinutesInTimezone(timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    return h * 60 + m;
  } catch {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  }
}

function formatShortDate(dateStr: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
    }).format(new Date(`${dateStr}T12:00:00`));
  } catch {
    return dateStr;
  }
}

function HomeSkeleton() {
  return (
    <div className="space-y-5 animate-pulse" aria-label="Loading Today command center">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-2.5">
          <div className="h-5 w-52 rounded-full bg-[var(--arc-surface-muted)]" />
          <div className="h-10 w-72 rounded-xl bg-[var(--arc-surface-muted)]" />
          <div className="h-4 w-56 rounded bg-[var(--arc-surface-muted)]" />
        </div>
        <div className="h-24 w-64 rounded-2xl bg-[var(--arc-surface-muted)]" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 h-60 rounded-[22px] bg-[var(--arc-surface)] border border-[var(--arc-border)]" />
        <div className="lg:col-span-4 h-60 rounded-[22px] bg-[var(--arc-surface)] border border-[var(--arc-border)]" />
        <div className="lg:col-span-4 h-60 rounded-[22px] bg-[var(--arc-surface)] border border-[var(--arc-border)]" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-48 rounded-[22px] bg-[var(--arc-surface)] border border-[var(--arc-border)]"
          />
        ))}
      </div>
    </div>
  );
}

export default function HomeCommandCenterPage() {
  const { showToast } = useToast();
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [quickOpen, setQuickOpen] = useState(false);
  const [copiedQuote, setCopiedQuote] = useState(false);
  const [mascotReaction, setMascotReaction] = useState<ArcCompanionState | null>(null);
  const [mascotQuote, setMascotQuote] = useState<string | null>(null);
  const [idleMood, setIdleMood] = useState<ArcCompanionState>('idle');
  const tapIndexRef = useRef(0);
  const roamStageRef = useRef<HTMLDivElement | null>(null);
  const roamWalkTimerRef = useRef<number | null>(null);
  const [roamMaxX, setRoamMaxX] = useState(0);
  const [roamX, setRoamX] = useState(0);
  const [roamDurationMs, setRoamDurationMs] = useState(1100);
  const [isWalking, setIsWalking] = useState(false);
  const [roamDir, setRoamDir] = useState<-1 | 1>(1);
  const roamXRef = useRef(0);
  const roamMaxXRef = useRef(0);
  useEffect(() => {
    roamXRef.current = roamX;
  }, [roamX]);
  useEffect(() => {
    roamMaxXRef.current = roamMaxX;
  }, [roamMaxX]);
  const [recentlyDoneIds, setRecentlyDoneIds] = useState<Set<string>>(new Set());
  const [collapsingMissionIds, setCollapsingMissionIds] = useState<Set<string>>(new Set());
  const [collapsedMissionIds, setCollapsedMissionIds] = useState<Set<string>>(new Set());
  const [focusModeOpen, setFocusModeOpen] = useState(false);
  const [barsReady, setBarsReady] = useState(false);
  const [hoveredMomentumIdx, setHoveredMomentumIdx] = useState<number | null>(null);
  const [nowMinutes, setNowMinutes] = useState<number>(0);
  const taskTrackerRef = useRef(new TaskMutationTracker());
  const reactionTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const id = requestAnimationFrame(() => setBarsReady(true));
    return () => cancelAnimationFrame(id);
  }, []);

  // Open Focus Mode cleanly from Ctrl+K command palette or /?focus=1
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('focus') === '1') {
      queueMicrotask(() => setFocusModeOpen(true));
    }
    const onStartFocus = () => setFocusModeOpen(true);
    window.addEventListener('arc:start-focus', onStartFocus);
    return () => window.removeEventListener('arc:start-focus', onStartFocus);
  }, []);

  const flashMascot = useCallback((state: ArcCompanionState, durationMs = 2200, quote?: string) => {
    setMascotReaction(state);
    setMascotQuote(quote ?? null);
    if (reactionTimerRef.current !== null) window.clearTimeout(reactionTimerRef.current);
    reactionTimerRef.current = window.setTimeout(() => {
      setMascotReaction(null);
      setMascotQuote(null);
      reactionTimerRef.current = null;
    }, durationMs);
  }, []);

  const walkTo = useCallback((targetX: number, landingMood?: ArcCompanionState) => {
    if (typeof window === 'undefined') return;
    const clamped = Math.max(0, Math.min(roamMaxXRef.current, Math.round(targetX)));
    const dist = Math.abs(clamped - roamXRef.current);
    if (dist < 8 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setRoamX(clamped);
      return;
    }
    const duration = Math.min(2000, Math.max(700, Math.round(dist * 5.2)));
    setRoamDir(clamped >= roamXRef.current ? 1 : -1);
    setRoamDurationMs(duration);
    setIsWalking(true);
    setRoamX(clamped);
    if (roamWalkTimerRef.current !== null) window.clearTimeout(roamWalkTimerRef.current);
    roamWalkTimerRef.current = window.setTimeout(() => {
      setIsWalking(false);
      if (landingMood) setIdleMood(landingMood);
      roamWalkTimerRef.current = null;
    }, duration + 60);
  }, []);

  // Measure the open horizontal runway between greeting and speech bubble
  useEffect(() => {
    const el = roamStageRef.current;
    if (!el || typeof window === 'undefined') return;
    const update = () => {
      const w = el.clientWidth;
      const mascotW = 116;
      const nextMax = window.innerWidth >= 1024 ? Math.max(0, Math.floor(w - mascotW)) : 0;
      setRoamMaxX(nextMax);
      setRoamX((prev) => (prev === 0 && nextMax > 0 ? nextMax : Math.min(prev, nextMax)));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [loading, data?.todayStr]);

  const cycleMascotExpression = useCallback(() => {
    const cycle: Array<{ state: ArcCompanionState; line: string }> = [
      { state: 'wink', line: "Heh. Let's crush it." },
      { state: 'excited', line: 'Big energy today!' },
      { state: 'curious', line: "Oho, what's next?" },
      { state: 'focused', line: 'Locked in, Boss.' },
      { state: 'thinking', line: 'Plotting the win…' },
      { state: 'success', line: 'Smooth operator.' },
      { state: 'sleepy', line: '5 more minutes?' },
    ];
    const pick = cycle[tapIndexRef.current % cycle.length];
    tapIndexRef.current += 1;
    flashMascot(pick.state, 3000, pick.line);
    // Also scurry happily to another spot in the runway when space is available
    if (roamMaxXRef.current > 70) {
      const current = roamXRef.current;
      const target =
        current > roamMaxXRef.current * 0.5
          ? Math.round(roamMaxXRef.current * (0.06 + Math.random() * 0.28))
          : Math.round(roamMaxXRef.current * (0.65 + Math.random() * 0.3));
      walkTo(target);
    }
  }, [flashMascot, walkTo]);

  // Autonomous playful roaming + varied expressions across the free hero space
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const moods: ArcCompanionState[] = [
      'wink',
      'curious',
      'idle',
      'excited',
      'focused',
      'thinking',
      'idle',
    ];
    let idx = 0;
    const tick = () => {
      const hour = Math.floor(nowMinutes / 60);
      const isNight = hour >= 22 || hour < 5;
      const nextMood = isNight ? (idx % 2 === 0 ? 'sleepy' : 'idle') : moods[idx % moods.length];
      idx += 1;
      if (roamMaxXRef.current > 60) {
        // Explore across left, middle, and right spots (avoiding tiny shuffles)
        let candidate = Math.random() * roamMaxXRef.current;
        if (Math.abs(candidate - roamXRef.current) < roamMaxXRef.current * 0.28) {
          candidate =
            roamXRef.current > roamMaxXRef.current / 2
              ? roamMaxXRef.current * 0.08
              : roamMaxXRef.current * 0.92;
        }
        walkTo(candidate, nextMood);
      } else {
        setIdleMood(nextMood);
      }
    };
    const interval = window.setInterval(tick, 5200);
    return () => window.clearInterval(interval);
  }, [nowMinutes, walkTo]);

  useEffect(() => {
    return () => {
      if (reactionTimerRef.current !== null) window.clearTimeout(reactionTimerRef.current);
      if (roamWalkTimerRef.current !== null) window.clearTimeout(roamWalkTimerRef.current);
    };
  }, []);

  const loadDashboard = useCallback(async () => {
    try {
      const res = await fetch('/api/dashboard');
      if (!res.ok) {
        setError('Unable to load command center data.');
        return;
      }
      const json = (await res.json()) as DashboardPayload;
      setData(json);
      setNowMinutes(getCurrentMinutesInTimezone(json.timeZone || 'Asia/Kolkata'));
      setError('');
    } catch {
      setError('Network error while loading dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadDashboard(), 0);
    const onUpdated = () => void loadDashboard();
    window.addEventListener('arc:data-updated', onUpdated);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('arc:data-updated', onUpdated);
    };
  }, [loadDashboard]);

  // Keep current-time timeline indicator live without reloading
  useEffect(() => {
    const tz = data?.timeZone || 'Asia/Kolkata';
    const interval = window.setInterval(() => {
      setNowMinutes(getCurrentMinutesInTimezone(tz));
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [data?.timeZone]);

  const toggleTaskDone = async (task: Task) => {
    if (!data) return;
    const tracker = taskTrackerRef.current;
    const beg = tracker.begin(task.id, 'toggle', task);
    if (!beg.accepted || !beg.snapshot) return;

    const nextStatus: TaskStatus = task.status === 'done' ? 'todo' : 'done';
    const nextCompletedAt = nextStatus === 'done' ? new Date().toISOString() : null;
    const prevSnapshot = {
      topThreeTasks: data.topThreeTasks,
      todayTasks: data.todayTasks,
      metrics: data.metrics,
      commandScore: data.commandScore,
    };

    if (nextStatus === 'done') {
      flashMascot('success', 2200, 'Proud of you, Boss.');
      setRecentlyDoneIds((prev) => new Set(prev).add(task.id));
      window.setTimeout(() => {
        setRecentlyDoneIds((prev) => {
          const next = new Set(prev);
          next.delete(task.id);
          return next;
        });
      }, 650);
      // Let checkmark pop finish, then collapse completed mission row smoothly
      window.setTimeout(() => {
        setCollapsingMissionIds((prev) => new Set(prev).add(task.id));
      }, 420);
      window.setTimeout(() => {
        setCollapsedMissionIds((prev) => new Set(prev).add(task.id));
      }, 720);
    } else {
      setCollapsingMissionIds((prev) => {
        const next = new Set(prev);
        next.delete(task.id);
        return next;
      });
      setCollapsedMissionIds((prev) => {
        const next = new Set(prev);
        next.delete(task.id);
        return next;
      });
    }

    setData((prev) => {
      if (!prev) return prev;
      const updateRow = (row: Task) =>
        row.id === task.id
          ? { ...row, status: nextStatus, completed_at: nextCompletedAt }
          : row;
      const nextTopThree = prev.topThreeTasks.map(updateRow);
      const nextToday =
        nextStatus === 'done'
          ? prev.todayTasks.filter((t) => t.id !== task.id)
          : prev.todayTasks.some((t) => t.id === task.id)
            ? prev.todayTasks.map(updateRow)
            : prev.todayTasks;
      const deltaDone = nextStatus === 'done' ? 1 : -1;
      const completedTodayCount = Math.max(0, prev.metrics.completedTodayCount + deltaDone);
      const openTasksCount = Math.max(0, prev.metrics.openTasksCount - deltaDone);
      const totalToday = nextToday.length + completedTodayCount;
      const taskRatio = totalToday > 0 ? completedTodayCount / totalToday : 0;
      const taskScore = Math.round(taskRatio * 30);

      return {
        ...prev,
        topThreeTasks: nextTopThree,
        todayTasks: nextToday,
        metrics: {
          ...prev.metrics,
          completedTodayCount,
          openTasksCount,
        },
        commandScore: {
          ...prev.commandScore,
          taskScore,
          score: prev.commandScore.studyScore + taskScore + prev.commandScore.consistencyScore,
          hasActivity: true,
        },
      };
    });

    showToast({
      title: nextStatus === 'done' ? 'Mission checked off' : 'Task reopened',
      description: task.title,
      tone: nextStatus === 'done' ? 'green' : 'neutral',
      durationMs: 1800,
    });

    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!res.ok) {
        const { shouldRollback } = tracker.finishError(task.id, 'toggle', beg.seq);
        if (shouldRollback) {
          setData((prev) => (prev ? { ...prev, ...prevSnapshot } : prev));
        }
        flashMascot('error', 2000);
        showToast({ title: 'Update failed — reverted', tone: 'red' });
        return;
      }
      tracker.finishSuccess(task.id, 'toggle', beg.seq);
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
    } catch {
      const { shouldRollback } = tracker.finishError(task.id, 'toggle', beg.seq);
      if (shouldRollback) {
        setData((prev) => (prev ? { ...prev, ...prevSnapshot } : prev));
      }
      flashMascot('error', 2000);
      showToast({ title: 'Network error — reverted', tone: 'red' });
    }
  };

  const toggleTimelineItem = async (item: TimelineItem) => {
    if (!data || !item.recordId) return;
    if (item.kind === 'session') return;

    const isDone = item.status === 'completed';
    if (item.kind === 'revision' && isDone) {
      // Completed revisions already scheduled their next review — don't silently undo
      return;
    }

    const nextStatus = isDone ? 'upcoming' : 'completed';
    const prevTimeline = data.todayTimeline;
    const prevMetrics = data.metrics;

    if (!isDone) {
      flashMascot('success', 2200, 'Nice one, Boss!');
      setRecentlyDoneIds((prev) => new Set(prev).add(item.id));
      window.setTimeout(() => {
        setRecentlyDoneIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
      }, 650);
    }

    setData((prev) => {
      if (!prev) return prev;
      const nextTimeline = prev.todayTimeline.map((row) =>
        row.id === item.id ? { ...row, status: nextStatus as TimelineItem['status'] } : row
      );
      const nextRevs =
        item.kind === 'revision' && !isDone
          ? Math.max(0, prev.metrics.revisionsDueCount - 1)
          : prev.metrics.revisionsDueCount;
      const deltaTask = item.kind === 'task' ? (isDone ? -1 : 1) : 0;
      return {
        ...prev,
        todayTimeline: nextTimeline,
        metrics: {
          ...prev.metrics,
          revisionsDueCount: nextRevs,
          completedTodayCount: Math.max(0, prev.metrics.completedTodayCount + deltaTask),
          openTasksCount: Math.max(0, prev.metrics.openTasksCount - deltaTask),
        },
      };
    });

    try {
      if (item.kind === 'task') {
        const res = await fetch(`/api/tasks/${item.recordId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: isDone ? 'todo' : 'done' }),
        });
        if (!res.ok) throw new Error('task_patch_failed');
        showToast({
          title: isDone ? 'Task reopened' : 'Completed!',
          description: item.title,
          tone: isDone ? 'neutral' : 'green',
          durationMs: 1800,
        });
      } else if (item.kind === 'revision') {
        const res = await fetch('/api/study', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'complete_revision',
            id: item.recordId,
            confidence_after: 4,
            schedule_next: true,
          }),
        });
        if (!res.ok) throw new Error('revision_complete_failed');
        showToast({
          title: 'Revision completed',
          description: item.title,
          tone: 'green',
          durationMs: 1800,
        });
      }
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
    } catch {
      setData((prev) =>
        prev ? { ...prev, todayTimeline: prevTimeline, metrics: prevMetrics } : prev
      );
      flashMascot('error', 2000);
      showToast({ title: 'Could not update item — reverted', tone: 'red' });
    }
  };

  // Real contextual briefing derived purely from actual ARC data (no invented facts, no AI call)
  const contextualBrief = useMemo(() => {
    if (!data) return '';
    if (data.activeSession) {
      const who = data.activeSession.subjectName || data.activeSession.taskTitle || 'Deep focus';
      return `${who} session is ${data.activeSession.status === 'paused' ? 'paused' : 'live'} right now.`;
    }
    const parts: string[] = [];
    if (data.metrics.overdueTasksCount > 0) {
      parts.push(`${data.metrics.overdueTasksCount} overdue`);
    }
    if (data.todayTasks.length > 0) {
      parts.push(`${data.todayTasks.length} due today`);
    }
    if (data.metrics.revisionsDueCount > 0) {
      parts.push(`${data.metrics.revisionsDueCount} revision${data.metrics.revisionsDueCount === 1 ? '' : 's'} ready`);
    }
    if (parts.length > 0) return `Today's board: ${parts.join(' · ')}.`;
    if (data.metrics.studyMinutesToday > 0) {
      return `${formatMinutesCompact(data.metrics.studyMinutesToday)} logged so far — momentum is building.`;
    }
    return 'Your mission is ready. Pin priorities or launch a focus block.';
  }, [data]);

  const isLateNight = useMemo(() => {
    const hour = Math.floor(nowMinutes / 60);
    return nowMinutes > 0 && (hour >= 22 || hour < 5);
  }, [nowMinutes]);

  const statusBubbleText = useMemo(() => {
    if (!data) return 'Loading…';
    if (focusModeOpen) return 'Locked in, Boss. No distractions.';
    if (data.activeSession) {
      const name = data.activeSession.subjectName || 'Focus';
      return data.activeSession.status === 'paused'
        ? `Paused: ${name}`
        : `Live: ${name}`;
    }
    const goalHit =
      data.metrics.studyTargetMinutes > 0 &&
      data.metrics.studyMinutesToday >= data.metrics.studyTargetMinutes;
    if (isLateNight) {
      const nextUpcoming = data.todayTimeline.find(
        (i) => i.status === 'upcoming' && i.sortMinutes > nowMinutes
      );
      if (goalHit) return 'Goal hit, Boss — wind down and rest.';
      if (nextUpcoming) {
        return `Late hour, Boss — wind down before ${nextUpcoming.timeLabel}.`;
      }
      return 'Good time to wind down, Boss.';
    }
    if (goalHit) {
      return 'Target crushed today, Boss!';
    }
    const nextUpcoming = data.todayTimeline.find(
      (i) => i.status === 'upcoming' && i.sortMinutes > nowMinutes
    );
    if (nextUpcoming) {
      return `Next up: ${nextUpcoming.title.split('·')[0].trim()} · ${nextUpcoming.timeLabel}`;
    }
    if (data.metrics.overdueTasksCount > 0) {
      return `${data.metrics.overdueTasksCount} overdue — clear one first, Boss.`;
    }
    if (data.topThreeTasks[0]) {
      return `Next: ${data.topThreeTasks[0].title.slice(0, 26)}`;
    }
    if (data.metrics.revisionsDueCount > 0) {
      return `${data.metrics.revisionsDueCount} revision${data.metrics.revisionsDueCount === 1 ? '' : 's'} due`;
    }
    return 'All clear today, Boss.';
  }, [data, focusModeOpen, isLateNight, nowMinutes]);

  const bubbleFullText = mascotQuote || statusBubbleText;
  const [typedBubble, setTypedBubble] = useState('');
  const [isTypingBubble, setIsTypingBubble] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const id = requestAnimationFrame(() => {
        setTypedBubble(bubbleFullText);
        setIsTypingBubble(false);
      });
      return () => cancelAnimationFrame(id);
    }

    let index = 0;
    const startId = requestAnimationFrame(() => {
      setTypedBubble('');
      setIsTypingBubble(true);
    });
    const timer = window.setInterval(() => {
      index += 1;
      setTypedBubble(bubbleFullText.slice(0, index));
      if (index >= bubbleFullText.length) {
        window.clearInterval(timer);
        setIsTypingBubble(false);
      }
    }, 20);

    return () => {
      cancelAnimationFrame(startId);
      window.clearInterval(timer);
    };
  }, [bubbleFullText]);

  const mascotState: ArcCompanionState = useMemo(() => {
    if (focusModeOpen) return 'focused';
    if (mascotReaction) return mascotReaction;
    if (error) return 'error';
    if (data?.activeSession?.status === 'active') return 'focused';
    const goalHit =
      data &&
      data.metrics.studyTargetMinutes > 0 &&
      data.metrics.studyMinutesToday >= data.metrics.studyTargetMinutes;
    const missionAllDone =
      data &&
      data.topThreeTasks.length > 0 &&
      data.topThreeTasks.every((t) => t.status === 'done');
    if (goalHit || missionAllDone) return 'success';
    if (isLateNight) return 'sleepy';
    if (data && data.metrics.overdueTasksCount > 0 && data.metrics.studyMinutesToday === 0) {
      return 'error';
    }
    return idleMood;
  }, [data, error, focusModeOpen, idleMood, isLateNight, mascotReaction]);

  if (loading) return <HomeSkeleton />;

  if (!data) {
    return (
      <Card className="p-6 flex flex-col items-center text-center gap-3 max-w-md mx-auto mt-12">
        <ArcCompanion state="error" className="h-20 w-20" />
        <h1 className="font-editorial text-2xl font-medium">Couldn&apos;t load Today</h1>
        <p className="text-sm text-[var(--arc-text-muted)]">
          {error || 'Connection error while fetching your command center.'}
        </p>
        <Button onClick={() => void loadDashboard()}>Retry</Button>
      </Card>
    );
  }

  const formattedDate = new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  })
    .format(new Date(`${data.todayStr}T12:00:00`))
    .toUpperCase();

  const missionDoneCount = data.topThreeTasks.filter((t) => t.status === 'done').length;
  const missionTotalCount = data.topThreeTasks.length;
  const missionPct =
    missionTotalCount > 0 ? Math.round((missionDoneCount / missionTotalCount) * 100) : 0;

  const primaryCta = data.activeSession
    ? { label: 'Resume focus', action: 'focus' as const, href: '/study?tab=focus', icon: Play }
    : data.topThreeTasks.length > 0 || data.metrics.revisionsDueCount > 0
      ? { label: 'Start focus', action: 'focus' as const, href: '/study?tab=focus', icon: Play }
      : { label: 'Plan my day', action: 'link' as const, href: '/arc', icon: Sparkles };
  const PrimaryIcon = primaryCta.icon;

  // Distinguish truly live "Now" sessions from upcoming future "Next" blocks
  const liveTimelineId =
    data.todayTimeline.find((i) => i.status === 'active')?.id ||
    data.todayTimeline.find(
      (i) =>
        i.status !== 'completed' &&
        nowMinutes > 0 &&
        i.sortMinutes <= nowMinutes &&
        nowMinutes < i.sortMinutes + 60
    )?.id ||
    null;

  const nextTimelineId = !liveTimelineId
    ? data.todayTimeline.find((i) => i.status !== 'completed' && i.sortMinutes > nowMinutes)?.id ||
      null
    : null;

  const liveMarkerInsertIndex = data.todayTimeline.findIndex(
    (i) => i.sortMinutes > nowMinutes
  );

  const nextFocusItem =
    data.todayTimeline.find((i) => i.status === 'active' || (i.status === 'upcoming' && i.sortMinutes > nowMinutes)) ||
    data.todayTimeline.find((i) => i.status === 'upcoming') ||
    null;

  return (
    <div className="space-y-4 pb-4">
      {/* ==================== 1. HERO & LIVING MASCOT ==================== */}
      <section className="arc-stagger-enter flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pt-1 pb-1">
        <div className="space-y-1.5 min-w-0">
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] px-3 py-1">
            <span className="h-2 w-2 rounded-full bg-[var(--arc-accent)]" aria-hidden="true" />
            <span className="arc-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--arc-text-secondary)]">
              Mission Control · {formattedDate}
            </span>
          </div>

          <h1 className="font-editorial text-3xl sm:text-4xl lg:text-[42px] font-medium tracking-tight leading-[1.08] text-[var(--arc-text)]">
            {data.greeting}, Boss.
          </h1>

          <p className="text-sm sm:text-[15px] text-[var(--arc-text-secondary)] max-w-xl">
            {contextualBrief}
          </p>
        </div>

        {/* Living Mascot Roaming Runway + Speech Bubble + Prominent Primary CTA */}
        <div className="flex flex-1 items-center gap-3 sm:gap-5 min-w-0 w-full lg:w-auto">
          {/* Open horizontal stage where the ARC companion hops, waddles, and expresses freely */}
          <div
            ref={roamStageRef}
            className="relative flex-1 min-w-[96px] h-[116px] sm:h-[126px] flex items-center"
          >
            <div
              className="absolute bottom-2 left-0 flex flex-col items-center will-change-transform"
              style={{
                transform: `translate3d(${roamX}px, 0, 0)`,
                transition: `transform ${roamDurationMs}ms cubic-bezier(0.36, 0, 0.25, 1)`,
              }}
            >
              <button
                type="button"
                onClick={cycleMascotExpression}
                aria-label={`ARC companion (${mascotState}). Tap to change expression and move.`}
                title="Tap me for a new expression!"
                style={{ '--roam-lean': `${roamDir * 5}deg` } as React.CSSProperties}
                className={cn(
                  'group relative flex items-center rounded-full cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--arc-accent)] active:scale-95',
                  isWalking ? 'arc-roam-walk' : 'arc-roam-float'
                )}
              >
                {/* Subtle warm spark rays reacting to live mascot mood */}
                <svg
                  aria-hidden="true"
                  viewBox="0 0 32 36"
                  className={cn(
                    'pointer-events-none absolute -top-1 -left-4 h-8 w-7 text-[var(--arc-accent)] transition-all duration-300',
                    mascotState === 'excited' || mascotState === 'wink' || mascotState === 'success' || isWalking
                      ? 'scale-115 opacity-100 -rotate-6'
                      : mascotState === 'sleepy'
                        ? 'scale-75 opacity-30'
                        : 'opacity-85 group-hover:scale-110'
                  )}
                  fill="none"
                >
                  <path d="M22 10 L10 3" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
                  <path d="M18 19 L5 18" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
                  <path d="M22 27 L11 33" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
                </svg>
                <ArcCompanion
                  state={mascotState}
                  followCursor
                  className="h-22 w-22 sm:h-28 sm:w-28 drop-shadow-[0_14px_24px_rgba(238,89,81,0.28)]"
                />
              </button>
              {/* Soft ground contact shadow synchronized with float & hop */}
              <div
                aria-hidden="true"
                className={cn(
                  'arc-roam-shadow h-2.5 w-16 -mt-1.5 rounded-full pointer-events-none',
                  isWalking ? 'arc-roam-shadow-walking' : 'arc-roam-shadow-float'
                )}
              />
            </div>
          </div>

          <div className="flex flex-col items-center gap-3 shrink-0 min-w-0">
            {/* Rounded speech bubble with curved comic tail pointing at the mascot */}
            <div className="relative rounded-full border border-[var(--arc-border-strong)]/70 bg-[var(--arc-surface-elevated)] px-5 py-2.5 shadow-[0_6px_18px_-12px_rgba(34,34,34,0.22)]">
              <svg
                aria-hidden="true"
                viewBox="0 0 18 14"
                className="pointer-events-none absolute -left-[6px] bottom-[2px] h-3.5 w-4.5"
              >
                <path
                  d="M16 1 Q6 4 2 12 Q10 11 16 7 Z"
                  fill="var(--arc-surface-elevated)"
                  stroke="color-mix(in srgb, var(--arc-border-strong) 70%, transparent)"
                  strokeWidth="1.2"
                  strokeLinejoin="round"
                />
                <path d="M14 0 L18 0 L18 8 L14 8 Z" fill="var(--arc-surface-elevated)" />
              </svg>
              <span className="relative font-editorial text-[14px] sm:text-[15px] font-medium text-[var(--arc-text)] whitespace-nowrap">
                {typedBubble || '\u00A0'}
                {isTypingBubble && (
                  <span
                    aria-hidden="true"
                    className="arc-caret-blink ml-0.5 inline-block h-3.5 w-[2px] align-middle rounded-full bg-[var(--arc-accent)]"
                  />
                )}
              </span>
            </div>

            {primaryCta.action === 'focus' ? (
              <button
                type="button"
                onClick={() => {
                  flashMascot('focused', 1200, 'Locked in, Boss.');
                  setFocusModeOpen(true);
                }}
                onMouseEnter={() => {
                  setMascotReaction('focused');
                  if (roamMaxXRef.current > 0) walkTo(roamMaxXRef.current);
                }}
                onMouseLeave={() => {
                  if (!mascotQuote && !focusModeOpen) setMascotReaction(null);
                }}
                className="arc-spring-btn inline-flex h-11 items-center gap-2 rounded-full bg-[var(--arc-accent)] hover:bg-[var(--arc-accent-hover)] px-6 font-editorial text-[15px] font-semibold tracking-tight text-[var(--arc-accent-ink)] shadow-[0_12px_26px_-10px_rgba(255,109,31,0.75)] hover:-translate-y-[1px] cursor-pointer"
              >
                <PrimaryIcon className="h-4 w-4 fill-current" />
                <span>{primaryCta.label}</span>
              </button>
            ) : (
              <Link
                href={primaryCta.href}
                onMouseEnter={() => {
                  setMascotReaction('excited');
                  if (roamMaxXRef.current > 0) walkTo(roamMaxXRef.current);
                }}
                onMouseLeave={() => {
                  if (!mascotQuote) setMascotReaction(null);
                }}
                className="arc-spring-btn inline-flex h-11 items-center gap-2 rounded-full bg-[var(--arc-accent)] hover:bg-[var(--arc-accent-hover)] px-6 font-editorial text-[15px] font-semibold tracking-tight text-[var(--arc-accent-ink)] shadow-[0_12px_26px_-10px_rgba(255,109,31,0.75)] hover:-translate-y-[1px]"
              >
                <PrimaryIcon className="h-4 w-4 fill-current" />
                <span>{primaryCta.label}</span>
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* ==================== 2. UPPER 3-COLUMN BENTO ==================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Card 1: Daily Mission */}
        <section
          className="arc-bento-card arc-stagger-enter lg:col-span-4 p-5 flex flex-col justify-between gap-4"
          style={{ '--stagger': 1 } as React.CSSProperties}
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Target className="h-4 w-4 shrink-0 text-[var(--arc-accent-text)]" />
                <h2 className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--arc-text-secondary)] truncate">
                  Daily Mission
                </h2>
                {!data.hasPinnedPriorities && missionTotalCount > 0 && (
                  <span className="rounded-full bg-[var(--arc-surface-muted)] px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
                    Suggested
                  </span>
                )}
              </div>
              <span className="arc-mono text-xs font-semibold text-[var(--arc-text-muted)]">
                {missionDoneCount} / {missionTotalCount}
              </span>
            </div>

            {/* Smooth progress bar */}
            <div className="flex items-center gap-2.5">
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--arc-accent)]/15">
                <div
                  className="h-full rounded-full bg-[var(--arc-accent)] transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                  style={{ width: `${missionPct}%` }}
                />
              </div>
              <span className="arc-mono text-xs font-bold text-[var(--arc-accent-text)] w-9 text-right">
                {missionPct}%
              </span>
            </div>

            {missionTotalCount === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--arc-border)] bg-[var(--arc-bg)]/40 px-4 py-6 text-center space-y-2.5">
                <p className="text-xs font-medium text-[var(--arc-text-secondary)]">
                  Pin your top three priorities for today.
                </p>
                <div className="flex items-center justify-center gap-2">
                  <Link href="/plan">
                    <Button size="sm" variant="secondary">
                      Open Planner
                    </Button>
                  </Link>
                  <Button size="sm" onClick={() => setQuickOpen(true)}>
                    <Plus className="h-3.5 w-3.5" /> Add
                  </Button>
                </div>
              </div>
            ) : (
              <ul className="space-y-2">
                {data.topThreeTasks.map((task) => {
                  const isDone = task.status === 'done';
                  const isPopping = recentlyDoneIds.has(task.id);
                  const isCollapsing = collapsingMissionIds.has(task.id);
                  const isCollapsed = collapsedMissionIds.has(task.id);
                  if (isCollapsed && isDone) return null;
                  return (
                    <li
                      key={task.id}
                      className={cn(
                        'arc-mission-item',
                        isCollapsing && 'arc-mission-item-collapsing'
                      )}
                    >
                      <div>
                        <div
                          className={cn(
                            'group flex items-center gap-2.5 rounded-xl border px-3 py-2.5 transition-colors',
                            isDone
                              ? 'border-[var(--arc-border)]/70 bg-[var(--arc-bg)]/40 opacity-75'
                              : 'border-[var(--arc-border)] bg-[var(--arc-bg)]/60 hover:border-[var(--arc-border-strong)]'
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => void toggleTaskDone(task)}
                            aria-label={isDone ? `Reopen ${task.title}` : `Complete ${task.title}`}
                            className={cn(
                              'arc-spring-btn flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors cursor-pointer',
                              isDone
                                ? 'border-[var(--arc-success)] bg-[var(--arc-success)] text-[#FAF3E1]'
                                : 'border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)] hover:border-[var(--arc-accent)]',
                              isPopping && 'arc-check-pop'
                            )}
                          >
                            {isDone && <Check className="h-3.5 w-3.5 stroke-[2.8]" />}
                          </button>

                          <Link
                            href="/plan"
                            className={cn(
                              'min-w-0 flex-1 text-[13px] font-medium truncate hover:text-[var(--arc-accent-text)] transition-colors',
                              isDone && 'line-through text-[var(--arc-text-muted)]'
                            )}
                          >
                            {task.title}
                          </Link>

                          <span className="shrink-0 rounded-full bg-[var(--arc-surface-muted)] px-2 py-0.5 arc-mono text-[10px] font-medium text-[var(--arc-text-secondary)]">
                            {task.estimated_minutes
                              ? `~ ${formatMinutesCompact(task.estimated_minutes)}`
                              : task.start_time
                                ? task.start_time
                                : task.priority}
                          </span>
                        </div>
                      </div>
                    </li>
                  );
                })}
                {missionTotalCount > 0 &&
                  data.topThreeTasks.every((t) => t.status === 'done' && collapsedMissionIds.has(t.id)) && (
                    <li className="rounded-xl border border-[var(--arc-success)]/30 bg-[var(--arc-success-soft)] px-3 py-3 text-center text-xs font-medium text-[var(--arc-success)]">
                      All {missionTotalCount} mission tasks cleared today!
                    </li>
                  )}
              </ul>
            )}
          </div>

          <div className="flex items-center justify-between text-[11px] text-[var(--arc-text-muted)] pt-1 border-t border-[var(--arc-border)]/70">
            <span>{data.metrics.openTasksCount} total in backlog</span>
            <Link
              href="/plan"
              className="font-semibold text-[var(--arc-accent-text)] hover:underline"
            >
              Manage tasks →
            </Link>
          </div>
        </section>

        {/* Card 2: Study Today (Ring + Subject Breakdown) */}
        <section
          className="arc-bento-card arc-stagger-enter lg:col-span-4 p-5 flex flex-col justify-between gap-4"
          style={{ '--stagger': 2 } as React.CSSProperties}
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 shrink-0 text-[var(--arc-accent-text)]" />
                <h2 className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--arc-text-secondary)]">
                  Study Today
                </h2>
              </div>
              <span className="arc-mono text-xs font-medium text-[var(--arc-text-muted)]">
                {formatMinutesCompact(data.metrics.studyMinutesToday)} /{' '}
                {formatMinutesCompact(data.metrics.studyTargetMinutes)}
              </span>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-4">
              <StudyProgressRing
                minutesToday={data.metrics.studyMinutesToday}
                targetMinutes={data.metrics.studyTargetMinutes}
              />

              <div className="w-full min-w-0 flex-1 space-y-2.5">
                <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--arc-text-muted)]">
                  Subject Progress
                </p>
                {data.subjectStudyBreakdown.length === 0 ? (
                  <p className="text-xs text-[var(--arc-text-muted)]">
                    Add subjects in Study to track daily subject splits.
                  </p>
                ) : (
                  data.subjectStudyBreakdown.slice(0, 3).map((subj) => {
                    const pct =
                      subj.targetMinutesPerDay > 0
                        ? Math.min(100, Math.round((subj.minutesToday / subj.targetMinutesPerDay) * 100))
                        : subj.syllabusPercent;
                    return (
                      <div key={subj.subjectId} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold text-[var(--arc-text)] truncate">
                            {subj.name}
                          </span>
                          <span className="arc-mono text-[10px] text-[var(--arc-text-muted)] shrink-0">
                            {subj.targetMinutesPerDay > 0
                              ? `${formatMinutesCompact(subj.minutesToday)} / ${formatMinutesCompact(subj.targetMinutesPerDay)}`
                              : `${subj.syllabusPercent}%`}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--arc-accent)]/15">
                          <div
                            className="h-full rounded-full bg-[var(--arc-accent)] transition-[width] duration-600 ease-[cubic-bezier(0.22,1,0.36,1)]"
                            style={{
                              width: barsReady
                                ? `${Math.max(pct, subj.minutesToday > 0 ? 6 : 0)}%`
                                : '0%',
                            }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--arc-border)]/70 text-[11px]">
            <Link
              href="/study?tab=focus"
              className="inline-flex items-center gap-1.5 text-[var(--arc-text-secondary)] hover:text-[var(--arc-accent-text)] truncate"
            >
              <Target className="h-3.5 w-3.5 text-[var(--arc-accent-text)] shrink-0" />
              <span className="truncate">
                {nextFocusItem
                  ? `Next: ${nextFocusItem.title.split('·')[0].trim()} (${nextFocusItem.timeLabel})`
                  : 'Launch focus session'}
              </span>
            </Link>
            <Link
              href="/study?tab=revisions"
              className="inline-flex items-center gap-1 shrink-0 font-semibold text-[var(--arc-accent-text)] hover:underline"
            >
              <Layers className="h-3.5 w-3.5" />
              Revisions: {data.metrics.revisionsDueCount}
            </Link>
          </div>
        </section>

        {/* Card 3: Today's Timeline */}
        <section
          className="arc-bento-card arc-stagger-enter lg:col-span-4 p-5 flex flex-col justify-between gap-3"
          style={{ '--stagger': 3 } as React.CSSProperties}
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 shrink-0 text-[var(--arc-accent-text)]" />
                <h2 className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--arc-text-secondary)]">
                  Today&apos;s Timeline
                </h2>
              </div>
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-semibold',
                  data.metrics.overdueTasksCount >= 3
                    ? 'bg-[var(--arc-danger-soft)] text-[var(--arc-danger)]'
                    : data.metrics.overdueTasksCount > 0
                      ? 'bg-[var(--arc-warning-soft)] text-[var(--arc-warning)]'
                      : 'bg-[var(--arc-success-soft)] text-[var(--arc-success)]'
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    data.metrics.overdueTasksCount >= 3
                      ? 'bg-[var(--arc-danger)]'
                      : data.metrics.overdueTasksCount > 0
                        ? 'bg-[var(--arc-warning)]'
                        : 'bg-[var(--arc-success)]'
                  )}
                />
                {data.metrics.overdueTasksCount > 0 ? `${data.metrics.overdueTasksCount} overdue` : 'On track'}
              </span>
            </div>

            {data.todayTimeline.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--arc-border)] bg-[var(--arc-bg)]/40 px-4 py-7 text-center space-y-2">
                <Clock className="h-5 w-5 mx-auto text-[var(--arc-text-muted)]" />
                <p className="text-xs font-medium text-[var(--arc-text-secondary)]">
                  No blocks scheduled today yet.
                </p>
                <Link
                  href="/calendar"
                  className="inline-block text-xs font-semibold text-[var(--arc-accent-text)] hover:underline"
                >
                  Open Calendar →
                </Link>
              </div>
            ) : (
              <ol className="relative space-y-1.5 pl-4 max-h-[210px] overflow-y-auto pr-1">
                <span
                  aria-hidden="true"
                  className="absolute left-[5px] top-2 bottom-2 w-[1.5px] bg-[var(--arc-border)]"
                />
                {data.todayTimeline.map((item, idx) => {
                  const isNow = item.id === liveTimelineId;
                  const isNext = item.id === nextTimelineId;
                  const isDone = item.status === 'completed';
                  const showLiveMarkerBefore =
                    nowMinutes > 0 && idx === liveMarkerInsertIndex;
                  const canTick =
                    Boolean(item.recordId) &&
                    (item.kind === 'task' || (item.kind === 'revision' && !isDone));
                  const isPopping = recentlyDoneIds.has(item.id);
                  return (
                    <React.Fragment key={item.id}>
                      {showLiveMarkerBefore && (
                        <li aria-hidden="true" className="relative flex items-center py-0.5">
                          <span className="absolute -left-[15px] h-2.5 w-2.5 rounded-full bg-[var(--arc-accent)] arc-next-pulse" />
                          <span className="h-[1.5px] w-full rounded-full bg-[var(--arc-accent)]/70" />
                          <span className="ml-1.5 shrink-0 arc-mono text-[9px] font-bold text-[var(--arc-accent-text)]">
                            {String(Math.floor(nowMinutes / 60)).padStart(2, '0')}:
                            {String(nowMinutes % 60).padStart(2, '0')}
                          </span>
                        </li>
                      )}
                      <li className="relative">
                        <span
                          aria-hidden="true"
                          className={cn(
                            'absolute -left-[15px] top-3 h-2.5 w-2.5 rounded-full border-2',
                            isNow
                              ? 'border-[var(--arc-accent)] bg-[var(--arc-accent)] arc-next-pulse'
                              : isNext
                                ? 'border-[var(--arc-accent)] bg-[var(--arc-surface-elevated)] arc-next-pulse'
                                : isDone
                                  ? 'border-[var(--arc-success)] bg-[var(--arc-success)]'
                                  : 'border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)]'
                          )}
                        />
                        <div
                          className={cn(
                            'flex items-center gap-2 rounded-xl px-2 py-1.5 transition-colors',
                            isNow
                              ? 'bg-[var(--arc-accent-soft)]/80 border border-[var(--arc-accent)]/35'
                              : isNext
                                ? 'bg-[var(--arc-accent-soft)]/45 border border-[var(--arc-accent)]/25'
                                : 'hover:bg-[var(--arc-bg)]/70 border border-transparent'
                          )}
                        >
                          {canTick ? (
                            <button
                              type="button"
                              onClick={() => void toggleTimelineItem(item)}
                              aria-label={isDone ? `Reopen ${item.title}` : `Complete ${item.title}`}
                              aria-pressed={isDone}
                              title={isDone ? 'Mark incomplete' : 'Mark completed'}
                              className={cn(
                                'arc-spring-btn flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-all cursor-pointer',
                                isDone
                                  ? 'border-[var(--arc-success)] bg-[var(--arc-success)] text-[#FAF3E1]'
                                  : 'border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)] hover:border-[var(--arc-accent)]',
                                isPopping && 'arc-check-pop'
                              )}
                            >
                              {isDone && <Check className="h-3.5 w-3.5 stroke-[2.8]" />}
                            </button>
                          ) : isDone ? (
                            <CheckCircle2 className="h-4.5 w-4.5 shrink-0 text-[var(--arc-success)]" />
                          ) : (
                            <span
                              aria-hidden="true"
                              className="h-5 w-5 shrink-0 flex items-center justify-center"
                            >
                              <span className="h-2 w-2 rounded-full bg-[var(--arc-accent)]" />
                            </span>
                          )}

                          <Link
                            href={item.href}
                            className="flex min-w-0 flex-1 items-center gap-2 py-0.5"
                          >
                            <span className="arc-mono text-[11px] font-semibold text-[var(--arc-text-secondary)] w-11 shrink-0">
                              {item.timeLabel}
                            </span>
                            <span
                              className={cn(
                                'min-w-0 flex-1 text-xs font-medium truncate hover:text-[var(--arc-accent-text)] transition-colors',
                                isDone
                                  ? 'line-through text-[var(--arc-text-muted)]'
                                  : 'text-[var(--arc-text)]'
                              )}
                            >
                              {item.title}
                            </span>
                            {isNow ? (
                              <span className="shrink-0 rounded-full bg-[var(--arc-accent)] px-2 py-0.5 text-[9px] font-bold text-[var(--arc-accent-ink)]">
                                Now
                              </span>
                            ) : isNext ? (
                              <span className="shrink-0 rounded-full border border-[var(--arc-accent)]/40 bg-[var(--arc-accent-soft)] px-2 py-0.5 text-[9px] font-bold text-[var(--arc-accent-text)]">
                                Next
                              </span>
                            ) : !isDone ? (
                              <span className="shrink-0 arc-mono text-[10px] text-[var(--arc-text-muted)]">
                                {item.meta}
                              </span>
                            ) : null}
                          </Link>
                        </div>
                      </li>
                    </React.Fragment>
                  );
                })}
                {nowMinutes > 0 && liveMarkerInsertIndex === -1 && data.todayTimeline.length > 0 && (
                  <li aria-hidden="true" className="relative flex items-center py-0.5">
                    <span className="absolute -left-[15px] h-2.5 w-2.5 rounded-full bg-[var(--arc-accent)]" />
                    <span className="h-[1.5px] w-full rounded-full bg-[var(--arc-accent)]/60" />
                    <span className="ml-1.5 shrink-0 arc-mono text-[9px] font-bold text-[var(--arc-accent-text)]">
                      {String(Math.floor(nowMinutes / 60)).padStart(2, '0')}:
                      {String(nowMinutes % 60).padStart(2, '0')}
                    </span>
                  </li>
                )}
              </ol>
            )}
          </div>

          <div className="flex items-center justify-between text-[11px] text-[var(--arc-text-muted)] pt-1 border-t border-[var(--arc-border)]/70">
            <span className="arc-mono">
              {String(Math.floor(nowMinutes / 60)).padStart(2, '0')}:
              {String(nowMinutes % 60).padStart(2, '0')} live
            </span>
            <Link
              href="/calendar"
              className="font-semibold text-[var(--arc-accent-text)] hover:underline"
            >
              Full calendar →
            </Link>
          </div>
        </section>
      </div>

      {/* ==================== 3. LOWER 4-COLUMN BENTO ==================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
        {/* Card 4: Command Score */}
        <section
          className="arc-bento-card arc-stagger-enter p-5 flex flex-col justify-between gap-2"
          style={{ '--stagger': 4 } as React.CSSProperties}
        >
          <div className="flex items-center gap-2">
            <BarChart2 className="h-4 w-4 text-[var(--arc-accent-text)]" />
            <h2 className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--arc-text-secondary)]">
              Command Score
            </h2>
          </div>

          <CommandTickGauge score={data.commandScore.score} />

          <div className="flex items-center justify-center gap-2 text-[10px] font-medium text-[var(--arc-text-muted)]">
            <span title="Study minutes vs daily goal">Study {data.commandScore.studyScore}/50</span>
            <span>·</span>
            <span title="Tasks completed today">Tasks {data.commandScore.taskScore}/30</span>
            <span>·</span>
            <span title="Active days in last 7 days">
              Streak {data.commandScore.consistencyScore}/20
            </span>
          </div>
        </section>

        {/* Card 5: Executive Radar */}
        <section
          className="arc-bento-card arc-stagger-enter p-5 flex flex-col justify-between gap-3"
          style={{ '--stagger': 5 } as React.CSSProperties}
        >
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-[var(--arc-accent-text)]" />
                <h2 className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--arc-text-secondary)]">
                  Executive Radar
                </h2>
              </div>
              <Link
                href="/calendar"
                className="text-[10px] font-semibold text-[var(--arc-accent-text)] hover:underline"
              >
                View all
              </Link>
            </div>

            {data.radarItems.length === 0 ? (
              <p className="py-5 text-center text-xs text-[var(--arc-text-muted)]">
                No urgent deadlines or follow-ups in the next 7 days.
              </p>
            ) : (
              <ul className="space-y-2">
                {data.radarItems.slice(0, 3).map((item) => (
                  <li key={item.id}>
                    <Link
                      href={item.href}
                      className="flex items-center justify-between gap-2 rounded-lg px-1.5 py-1 hover:bg-[var(--arc-bg)]/70 transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Calendar className="h-3.5 w-3.5 shrink-0 text-[var(--arc-text-muted)]" />
                        <span className="text-xs font-medium truncate text-[var(--arc-text)]">
                          {item.title}
                        </span>
                      </div>
                      <span
                        className={cn(
                          'arc-mono text-[10px] font-bold shrink-0',
                          item.urgency === 'overdue'
                            ? 'text-[var(--arc-danger)]'
                            : item.urgency === 'today' || item.urgency === 'soon'
                              ? 'text-[var(--arc-accent-text)]'
                              : 'text-[var(--arc-text-muted)]'
                        )}
                      >
                        {item.daysRemaining < 0
                          ? `${Math.abs(item.daysRemaining)}d late`
                          : item.daysRemaining === 0
                            ? 'Today'
                            : formatShortDate(item.date)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="pt-2 border-t border-[var(--arc-border)]/70 text-[10px] text-[var(--arc-text-muted)]">
            {data.radarItems.length} item{data.radarItems.length === 1 ? '' : 's'} inside 7-day window
          </div>
        </section>

        {/* Card 6: Daily Momentum (Real 7-day bars + streak) */}
        <section
          className="arc-bento-card arc-stagger-enter p-5 flex flex-col justify-between gap-3"
          style={{ '--stagger': 6 } as React.CSSProperties}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-[var(--arc-accent-text)]" />
              <h2 className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--arc-text-secondary)]">
                Daily Momentum
              </h2>
            </div>
            <span className="arc-mono text-[10px] font-semibold text-[var(--arc-text-muted)]">
              {data.streakDays > 0 ? `${data.streakDays}d streak` : '7-day'}
            </span>
          </div>

          <div className="grid grid-cols-7 items-end gap-1.5 h-[112px] pt-2 relative">
            {data.dailyMomentum.map((day, idx) => {
              const barH = Math.max(8, day.percent);
              const isHovered = hoveredMomentumIdx === idx;
              return (
                <div
                  key={day.date}
                  onMouseEnter={() => setHoveredMomentumIdx(idx)}
                  onMouseLeave={() => setHoveredMomentumIdx(null)}
                  className="relative flex flex-col items-center justify-end gap-1 h-full cursor-pointer group"
                >
                  {isHovered && (
                    <div
                      role="tooltip"
                      className="pointer-events-none absolute -top-9 left-1/2 -translate-x-1/2 z-20 whitespace-nowrap rounded-lg border border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)] px-2 py-1 text-[10px] shadow-md"
                    >
                      <span className="font-semibold text-[var(--arc-text)]">{day.label}:</span>{' '}
                      <span className="arc-mono text-[var(--arc-accent-text)]">
                        {formatMinutesCompact(day.studyMinutes)}
                      </span>
                      <span className="text-[var(--arc-text-muted)]">
                        {' '}· {day.completedTasks}t
                      </span>
                    </div>
                  )}
                  <span className="arc-mono text-[9px] font-semibold text-[var(--arc-text-muted)] group-hover:text-[var(--arc-text)] transition-colors">
                    {day.percent}%
                  </span>
                  <div className="w-full flex-1 flex items-end">
                    <div
                      className={cn(
                        'arc-bar-grow w-full rounded-t-md rounded-b-sm transition-all duration-150',
                        day.isToday
                          ? 'bg-[var(--arc-accent)]'
                          : day.percent > 0
                            ? 'bg-[var(--arc-accent)]/35 group-hover:bg-[var(--arc-accent)]/65'
                            : 'bg-[var(--arc-surface-muted)] group-hover:bg-[var(--arc-border-strong)]'
                      )}
                      style={
                        {
                          height: `${barH}%`,
                          '--bar-idx': idx,
                        } as React.CSSProperties
                      }
                    />
                  </div>
                  <span
                    className={cn(
                      'text-[9px] font-semibold',
                      day.isToday ? 'text-[var(--arc-text)]' : 'text-[var(--arc-text-muted)]'
                    )}
                  >
                    {day.label}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* Card 7: Active Goal / JEE Mission */}
        <section
          className="arc-bento-card arc-stagger-enter p-5 flex flex-col justify-between gap-3"
          style={{ '--stagger': 7 } as React.CSSProperties}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <GraduationCap className="h-4 w-4 shrink-0 text-[var(--arc-accent-text)]" />
              <h2 className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--arc-text-secondary)] truncate">
                {data.activeExam ? data.activeExam.name : 'Active Goal'}
              </h2>
            </div>
            <Link
              href="/study"
              className="text-[10px] font-semibold text-[var(--arc-accent-text)] hover:underline shrink-0"
            >
              Open
            </Link>
          </div>

          {!data.activeExam ? (
            <div className="space-y-2 py-2">
              <p className="text-xs text-[var(--arc-text-muted)]">
                Set up your JEE or exam profile in Study to track syllabus progress and countdown.
              </p>
              <Link href="/study">
                <Button size="sm" variant="secondary">
                  Configure Exam
                </Button>
              </Link>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[var(--arc-text-secondary)]">Syllabus progress</span>
                  <span className="arc-mono font-bold text-[var(--arc-accent-text)]">
                    {data.activeExam.syllabusPercent}%
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--arc-accent)]/15">
                  <div
                    className="h-full rounded-full bg-[var(--arc-accent)] transition-[width] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
                    style={{ width: `${data.activeExam.syllabusPercent}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[var(--arc-border)]/70">
                <div className="min-w-0">
                  <p className="text-[10px] text-[var(--arc-text-muted)]">Exam date</p>
                  {data.activeExam.examDate && data.activeExam.daysRemaining !== null ? (
                    <>
                      <p className="arc-mono text-base font-bold text-[var(--arc-text)] leading-tight">
                        {data.activeExam.daysRemaining}d
                      </p>
                      <p className="text-[10px] text-[var(--arc-text-muted)] truncate">
                        {formatShortDate(data.activeExam.examDate)}
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-base font-bold text-[var(--arc-text)] leading-tight">
                        pending
                      </p>
                      <p className="text-[10px] text-[var(--arc-text-muted)] truncate">
                        Confirm date in Study
                      </p>
                    </>
                  )}
                </div>

                <div className="min-w-0">
                  <p className="text-[10px] text-[var(--arc-text-muted)]">
                    {data.activeExam.nextMockName ? 'Next mock' : 'Next revision'}
                  </p>
                  <p className="text-xs font-semibold text-[var(--arc-text)] truncate mt-0.5">
                    {data.activeExam.nextMockName ||
                      data.activeExam.nextRevisionTitle ||
                      (data.activeExam.targetScore
                        ? `Target: ${data.activeExam.targetScore}`
                        : 'On deck')}
                  </p>
                  {data.activeExam.nextMockDate && (
                    <p className="arc-mono text-[10px] text-[var(--arc-text-muted)]">
                      {formatShortDate(data.activeExam.nextMockDate)}
                    </p>
                  )}
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {/* ==================== 4. DAILY QUOTE ==================== */}
      {data.dailyQuote && (
        <section
          className="arc-bento-card arc-stagger-enter p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
          style={{ '--stagger': 8 } as React.CSSProperties}
        >
          <div className="min-w-0 space-y-1.5">
            <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--arc-accent-text)]">
              <QuoteIcon className="h-3.5 w-3.5" />
              Daily Quote
            </div>
            <blockquote className="font-editorial text-base sm:text-lg leading-relaxed text-[var(--arc-text)]">
              &ldquo;{data.dailyQuote.quote_text}&rdquo;
            </blockquote>
            <p className="text-xs text-[var(--arc-text-muted)]">
              — <strong className="text-[var(--arc-text-secondary)]">{data.dailyQuote.author}</strong>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={async () => {
                const text = `"${data.dailyQuote!.quote_text}" — ${data.dailyQuote!.author}`;
                await navigator.clipboard.writeText(text).catch(() => {});
                setCopiedQuote(true);
                showToast({ title: 'Quote copied', tone: 'green', durationMs: 1800 });
                window.setTimeout(() => setCopiedQuote(false), 1500);
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 px-3 py-1.5 text-xs font-medium text-[var(--arc-text-secondary)] hover:border-[var(--arc-accent)] hover:text-[var(--arc-text)] transition-colors cursor-pointer"
            >
              {copiedQuote ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[var(--arc-success)]" /> Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" /> Copy
                </>
              )}
            </button>
            <Link
              href="/quotes"
              className="inline-flex items-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 px-3 py-1.5 text-xs font-semibold text-[var(--arc-accent-text)] hover:border-[var(--arc-accent)] transition-colors"
            >
              Quotes →
            </Link>
          </div>
        </section>
      )}

      {/* Compact Founder Pulse (Project Health + Next Best Task) */}
      <FounderCommandPanel compact currency={data.profile.currency || 'INR'} />

      {/* Compact Utility Footer Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[var(--arc-text-muted)]">
        <div className="flex flex-wrap items-center gap-2">
          {data.runtime.mode === 'local' && (
            <Badge tone="amber">Local Private Store</Badge>
          )}
          <span className="inline-flex items-center gap-1.5">
            <ListTodo className="h-3.5 w-3.5" />
            {data.metrics.completedTodayCount} completed today
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setQuickOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] px-3 py-1.5 text-xs font-medium text-[var(--arc-text-secondary)] hover:border-[var(--arc-accent)] hover:text-[var(--arc-text)] transition-colors cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" /> Quick Capture
          </button>
          <Link
            href="/arc"
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] px-3 py-1.5 text-xs font-medium text-[var(--arc-text-secondary)] hover:border-[var(--arc-accent)] hover:text-[var(--arc-text)] transition-colors"
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" /> Ask ARC
          </Link>
        </div>
      </div>

      <QuickCaptureModal open={quickOpen} onClose={() => setQuickOpen(false)} />
      <FocusModeOverlay
        open={focusModeOpen}
        activeSession={data.activeSession}
        suggestedTitle={data.topThreeTasks[0]?.title || nextFocusItem?.title || null}
        onClose={() => setFocusModeOpen(false)}
        onSessionChanged={() => void loadDashboard()}
      />
    </div>
  );
}
