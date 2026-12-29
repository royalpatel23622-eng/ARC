'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  Award,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Flame,
  Layers,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Target,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  FloatingScheduleCalendar,
  type FloatingCalendarItem,
} from '@/components/calendar/FloatingScheduleCalendar';
import { GoogleCalendarModals } from '@/components/calendar/GoogleCalendarModals';
import { useGoogleCalendarData } from '@/components/calendar/useGoogleCalendarData';
import { ArcCompanion, type ArcCompanionState } from '@/components/brand/ArcCompanion';
import { StudyFocusDock, type FocusDockVisualState } from '@/components/study/StudyFocusDock';
import { StudyTodoList } from '@/components/study/StudyTodoList';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FloatingCommandBar,
  HatchedBar,
  Input,
  LoadingCards,
  Modal,
  Select,
  Textarea,
  cn,
} from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import { daysBetweenDateOnly } from '@/lib/domain/calculations';
import {
  computeTimerTick,
  createIdleTimerState,
  FOCUS_MAX_MINUTES,
  FOCUS_MIN_MINUTES,
  type FocusTimerState,
  getTimerCacheKey,
  pauseTimerState,
  reconcileTimerFromServer,
  resumeTimerState,
  startTimerStateFromServer,
  validateFocusDurationInput,
} from '@/lib/domain/focus-timer';
import type {
  Chapter,
  Exam,
  Flashcard,
  Mistake,
  MistakeReason,
  MockTest,
  MockTestResult,
  Note,
  PracticeQuestion,
  Profile,
  Revision,
  StudySession,
  Subject,
  SyllabusStatus,
  Task,
  Topic,
} from '@/lib/types';

type StudyTab = 'focus' | 'schedule' | 'syllabus' | 'revisions' | 'mistakes' | 'mocks' | 'reports';

interface StudyPayload {
  todayStr: string;
  profile: Profile;
  exams: Exam[];
  subjects: Subject[];
  chapters: Chapter[];
  topics: Topic[];
  sessions: StudySession[];
  revisions: Revision[];
  practiceQuestions: PracticeQuestion[];
  mistakes: Mistake[];
  mockTests: MockTest[];
  mockTestResults: MockTestResult[];
  flashcards: Flashcard[];
  studyNotes: Note[];
  studyTasks: Task[];
  analytics: {
    syllabusProgress: {
      overallPercent: number;
      totalCount: number;
      completedCount: number;
      bySubject: Array<{
        subjectId: string;
        subjectName: string;
        color: string;
        totalItems: number;
        completedItems: number;
        completionPercent: number;
      }>;
    };
    todayStudyMinutes: number;
    weekStudyMinutes: number;
    dailyStudySeries: Array<{
      date: string;
      label: string;
      actualMinutes: number;
      targetMinutes: number;
    }>;
    revisionBuckets: {
      overdue: Revision[];
      dueToday: Revision[];
      upcoming: Revision[];
      completed: Revision[];
    };
    mistakePatterns: {
      total: number;
      byReason: Record<MistakeReason, number>;
      topReason: MistakeReason | null;
      retested: number;
      retestPassed: number;
      retestPassRate: number | null;
    };
    mockAnalytics: {
      progression: Array<{
        testId: string;
        name: string;
        testDate: string;
        totalMarks: number;
        maxMarks: number;
        scorePercent: number;
        accuracyPercent: number | null;
      }>;
      avgScorePercent: number | null;
      avgAccuracyPercent: number | null;
      subjectPerformance: Array<{
        subjectName: string;
        scorePercent: number;
        accuracyPercent: number | null;
        weakTopics: string[];
      }>;
    };
  };
}

function StudyCenterInner() {
  const { showToast } = useToast();
  const searchParams = useSearchParams();
  const paramTab = searchParams?.get('tab') as StudyTab | null;
  const [tab, setTab] = useState<StudyTab>(
    paramTab && ['focus', 'schedule', 'syllabus', 'revisions', 'mistakes', 'mocks', 'reports'].includes(paramTab)
      ? paramTab
      : 'focus'
  );

  const [data, setData] = useState<StudyPayload | null>(null);
  const [studyTasks, setStudyTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Background-aware Focus Timer state (server study_sessions is authoritative)
  const [timerState, setTimerState] = useState<FocusTimerState>(() =>
    createIdleTimerState(25, 'focus')
  );
  const [durationDraft, setDurationDraft] = useState('25');
  const [durationError, setDurationError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [breakBanner, setBreakBanner] = useState(false);
  const [reconciliationNotice, setReconciliationNotice] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [selectedChapterId, setSelectedChapterId] = useState('');
  const [timerBusy, setTimerBusy] = useState(false);
  const [isSavingSession, setIsSavingSession] = useState(false);
  const [focusExpanded, setFocusExpanded] = useState(false);
  const [recentSessionsOpen, setRecentSessionsOpen] = useState(false);
  const [customDurationOpen, setCustomDurationOpen] = useState(false);
  const [saveFailedState, setSaveFailedState] = useState<{
    timerState: FocusTimerState;
    actualMins: number;
    message: string;
  } | null>(null);
  const [mascotFlash, setMascotFlash] = useState<ArcCompanionState | null>(null);
  const mascotFlashTimerRef = useRef<number | null>(null);

  const flashStudyMascot = useCallback((state: ArcCompanionState, ms = 1800) => {
    setMascotFlash(state);
    if (mascotFlashTimerRef.current !== null) window.clearTimeout(mascotFlashTimerRef.current);
    mascotFlashTimerRef.current = window.setTimeout(() => {
      setMascotFlash(null);
      mascotFlashTimerRef.current = null;
    }, ms);
  }, []);

  useEffect(() => {
    return () => {
      if (mascotFlashTimerRef.current !== null) window.clearTimeout(mascotFlashTimerRef.current);
    };
  }, []);

  // Close expanded focus view with Escape without losing timer state
  useEffect(() => {
    if (!focusExpanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFocusExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusExpanded]);

  const timerInitRef = useRef(false);
  const completingSessionIdsRef = useRef<Set<string>>(new Set());
  const timerStateRef = useRef(timerState);
  const profileIdRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    timerStateRef.current = timerState;
  }, [timerState]);
  useEffect(() => {
    profileIdRef.current = data?.profile?.id;
  }, [data?.profile?.id]);

  const plannedMins = timerState.plannedMinutes;
  const timerMode = timerState.mode;
  const timerStatus = timerState.status;

  // Exam modal
  const [examModalOpen, setExamModalOpen] = useState(false);
  const [examName, setExamName] = useState('');
  const [examDate, setExamDate] = useState('');
  const [examTarget, setExamTarget] = useState('');
  const [examMax, setExamMax] = useState('');

  // Syllabus filters & forms
  const [syllabusQuery, setSyllabusQuery] = useState('');
  const [syllabusStatusFilter, setSyllabusStatusFilter] = useState('all');
  const [newSubjectName, setNewSubjectName] = useState('');
  const [chapterDrafts, setChapterDrafts] = useState<Record<string, string>>({});
  const [topicDrafts, setTopicDrafts] = useState<Record<string, string>>({});

  // Revision form
  const [revTitle, setRevTitle] = useState('');
  const [revDueDate, setRevDueDate] = useState('');
  const [revIntervals, setRevIntervals] = useState('1,3,7,14,30');
  const [revSubjectId, setRevSubjectId] = useState('');

  // Practice & Mistake form
  const [qText, setQText] = useState('');
  const [qSource, setQSource] = useState('');
  const [qSubjectId, setQSubjectId] = useState('');
  const [qDifficulty, setQDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [qResult, setQResult] = useState<'correct' | 'incorrect' | 'unattempted'>('incorrect');
  const [mReason, setMReason] = useState<MistakeReason>('conceptual_gap');
  const [mExplanation, setMExplanation] = useState('');
  const [mCorrectConcept, setMCorrectConcept] = useState('');

  // Mock Test form
  const [mockName, setMockName] = useState('');
  const [mockDate, setMockDate] = useState('');
  const [mockTotal, setMockTotal] = useState('');
  const [mockMax, setMockMax] = useState('300');
  const [mockAttempted, setMockAttempted] = useState('');
  const [mockCorrect, setMockCorrect] = useState('');
  const [mockTimeUsed, setMockTimeUsed] = useState('');
  const [mockSubjectLine, setMockSubjectLine] = useState('');

  // Flashcards & Formula notes
  const [fcFront, setFcFront] = useState('');
  const [fcBack, setFcBack] = useState('');
  const [fcFormula, setFcFormula] = useState('');
  const [flippedIds, setFlippedIds] = useState<Record<string, boolean>>({});
  const gcal = useGoogleCalendarData();

  const saveTimerCache = useCallback((userId: string, next: FocusTimerState) => {
    if (typeof window === 'undefined') return;
    const key = getTimerCacheKey(userId);
    if (next.status === 'idle' || !next.sessionId) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(next));
    }
  }, []);

  const readTimerCache = useCallback((userId: string): FocusTimerState | null => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.localStorage.getItem(getTimerCacheKey(userId));
      return raw ? (JSON.parse(raw) as FocusTimerState) : null;
    } catch {
      return null;
    }
  }, []);

  const completeTimerSession = useCallback(
    async (targetState: FocusTimerState, autoCompleted = false) => {
      const sessionId = targetState.sessionId;
      if (!sessionId) return;
      if (completingSessionIdsRef.current.has(sessionId)) return;
      completingSessionIdsRef.current.add(sessionId);
      setTimerBusy(true);
      setIsSavingSession(true);

      const currentTick = computeTimerTick(targetState, Date.now());
      const actualMins = autoCompleted
        ? Math.max(1, targetState.plannedMinutes)
        : Math.max(1, Math.min(targetState.plannedMinutes, Math.round(currentTick.elapsedSeconds / 60)));

      try {
        const res = await fetch('/api/study', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_session',
            id: sessionId,
            status: 'completed',
            actual_minutes: actualMins,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          session?: StudySession;
          alreadyCompleted?: boolean;
          error?: string;
        };

        const profileId = profileIdRef.current;
        if (res.status === 409) {
          if (profileId) window.localStorage.removeItem(getTimerCacheKey(profileId));
          const resetState = createIdleTimerState(
            targetState.plannedMinutes,
            targetState.mode,
            selectedSubjectId || null,
            selectedChapterId || null
          );
          setTimerState(resetState);
          setReconciliationNotice(json.error || 'Session status changed on another session.');
          showToast({ title: 'Session updated elsewhere', description: json.error, tone: 'amber' });
          return;
        }

        if (!res.ok) {
          const msg = json.error || 'Could not complete focus session.';
          setSaveFailedState({
            timerState: targetState,
            actualMins,
            message: msg,
          });
          flashStudyMascot('error', 3500);
          setError(msg);
          completingSessionIdsRef.current.delete(sessionId);
          return;
        }

        setSaveFailedState(null);
        flashStudyMascot('success', 2200);
        if (profileId) {
          window.localStorage.removeItem(getTimerCacheKey(profileId));
        }

        const nextIdle = createIdleTimerState(
          targetState.plannedMinutes,
          targetState.mode,
          selectedSubjectId || null,
          selectedChapterId || null
        );
        setTimerState(nextIdle);
        setBreakBanner(true);

        if (json.session) {
          const completedSession = json.session;
          const loggedAlready = json.alreadyCompleted;
          setData((prev) => {
            if (!prev) return prev;
            const exists = prev.sessions.some((s) => s.id === completedSession.id);
            const nextSessions = exists
              ? prev.sessions.map((s) => (s.id === completedSession.id ? completedSession : s))
              : [completedSession, ...prev.sessions];
            return {
              ...prev,
              sessions: nextSessions,
              analytics: loggedAlready
                ? prev.analytics
                : {
                    ...prev.analytics,
                    todayStudyMinutes: prev.analytics.todayStudyMinutes + completedSession.actual_minutes,
                    weekStudyMinutes: prev.analytics.weekStudyMinutes + completedSession.actual_minutes,
                  },
            };
          });
        }
        window.dispatchEvent(new CustomEvent('arc:data-updated'));
      } catch {
        setSaveFailedState({
          timerState: targetState,
          actualMins,
          message: 'Network error while saving session. Your progress is safe — retry when online.',
        });
        flashStudyMascot('error', 3500);
        completingSessionIdsRef.current.delete(sessionId);
      } finally {
        setTimerBusy(false);
        setIsSavingSession(false);
      }
    },
    [flashStudyMascot, selectedChapterId, selectedSubjectId, showToast]
  );

  const loadStudy = useCallback(async () => {
    try {
      const res = await fetch('/api/study');
      if (!res.ok) {
        setError('Unable to load Study Center.');
        return;
      }
      const json = (await res.json()) as StudyPayload;
      setData(json);
      setStudyTasks(json.studyTasks || []);
      setRevDueDate((prev) => prev || json.todayStr);
      setMockDate((prev) => prev || json.todayStr);

      const currentTimer = timerStateRef.current;
      const defaultFocus = Math.min(
        FOCUS_MAX_MINUTES,
        Math.max(FOCUS_MIN_MINUTES, json.profile?.default_focus_minutes || 25)
      );
      const preferredMinutes = timerInitRef.current ? currentTimer.plannedMinutes : defaultFocus;
      const preferredMode = currentTimer.mode;
      const localCache = readTimerCache(json.profile.id);
      const reconciled = reconcileTimerFromServer({
        serverSessions: json.sessions,
        localCache,
        preferredMinutes,
        preferredMode,
        nowMs: Date.now(),
      });

      timerInitRef.current = true;

      if (reconciled.state.status !== 'idle') {
        setTimerState(reconciled.state);
        setDurationDraft(String(reconciled.state.plannedMinutes));
        setDurationError('');
        setSelectedSubjectId(reconciled.state.subjectId || '');
        setSelectedChapterId(reconciled.state.chapterId || '');
        if (reconciled.shouldPersistLocalCache) {
          saveTimerCache(json.profile.id, reconciled.state);
        }
        if (reconciled.autoCompleteSession) {
          void completeTimerSession(reconciled.state, true);
        }
      } else {
        setTimerState(reconciled.state);
        setDurationDraft(String(reconciled.state.plannedMinutes));
        saveTimerCache(json.profile.id, reconciled.state);
      }

      if (reconciled.notice) {
        setReconciliationNotice(reconciled.notice);
      }
      setError('');
    } catch {
      setError('Failed to connect to Study Center API.');
    } finally {
      setLoading(false);
    }
  }, [completeTimerSession, readTimerCache, saveTimerCache]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadStudy(), 0);
    return () => window.clearTimeout(timer);
  }, [loadStudy]);

  // Background-aware timer loop + Visibility API / window focus synchronization
  useEffect(() => {
    if (timerState.status !== 'running') return;

    const syncClock = () => {
      const now = Date.now();
      setNowMs(now);
      const latest = timerStateRef.current;
      if (latest.status !== 'running') return;
      const tick = computeTimerTick(latest, now);
      if (tick.expired && latest.sessionId) {
        void completeTimerSession(latest, true);
      }
    };

    const id = window.setInterval(syncClock, 250);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncClock();
      }
    };
    window.addEventListener('focus', syncClock);
    document.addEventListener('visibilitychange', onVisibility);
    syncClock();

    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', syncClock);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [completeTimerSession, timerState.status, timerState.sessionId]);

  const postAction = async (payload: Record<string, unknown>) => {
    setError('');
    const res = await fetch('/api/study', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string; session?: StudySession };
    if (!res.ok) {
      setError(json.error || 'Study action failed.');
      return null;
    }
    window.dispatchEvent(new CustomEvent('arc:data-updated'));
    await loadStudy();
    return json;
  };

  const applyCustomDuration = (raw: string) => {
    if (timerState.status !== 'idle') return;
    setDurationDraft(raw);
    const validation = validateFocusDurationInput(raw);
    if (!validation.ok) {
      setDurationError(validation.error);
      return;
    }
    setDurationError('');
    setTimerState((prev) => ({
      ...prev,
      plannedMinutes: validation.minutes,
      pausedRemainingSeconds: validation.minutes * 60,
      pausedElapsedSeconds: 0,
    }));
  };

  const selectPresetDuration = (mins: number) => {
    if (timerState.status !== 'idle') return;
    setDurationError('');
    setDurationDraft(String(mins));
    setTimerState((prev) => ({
      ...prev,
      plannedMinutes: mins,
      pausedRemainingSeconds: mins * 60,
      pausedElapsedSeconds: 0,
    }));
  };

  const startTimer = async () => {
    if (timerBusy || timerState.status !== 'idle') return;
    const validation = validateFocusDurationInput(durationDraft);
    if (!validation.ok) {
      setDurationError(validation.error);
      return;
    }

    setBreakBanner(false);
    setReconciliationNotice('');
    setTimerBusy(true);
    try {
      const res = await fetch('/api/study', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'start_session',
          subject_id: selectedSubjectId || null,
          chapter_id: selectedChapterId || null,
          mode: timerMode,
          planned_minutes: validation.minutes,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        session?: StudySession;
        existingSession?: StudySession;
      };

      if (res.status === 409 && json.existingSession) {
        const reconciled = startTimerStateFromServer(json.existingSession, Date.now());
        setTimerState(reconciled);
        setDurationDraft(String(reconciled.plannedMinutes));
        if (data?.profile?.id) saveTimerCache(data.profile.id, reconciled);
        setReconciliationNotice(json.error || 'Recovered active focus session from server.');
        showToast({
          title: 'Active session synced',
          description: 'Reconciled with your running/paused session on the server.',
          tone: 'amber',
        });
        return;
      }

      if (!res.ok || !json.session) {
        setError(json.error || 'Could not start focus session.');
        return;
      }

      const nextState = startTimerStateFromServer(json.session, Date.now());
      setNowMs(Date.now());
      setSaveFailedState(null);
      flashStudyMascot('excited', 1100);
      setTimerState(nextState);
      if (data?.profile?.id) saveTimerCache(data.profile.id, nextState);
      setData((prev) =>
        prev ? { ...prev, sessions: [json.session!, ...prev.sessions] } : prev
      );
    } finally {
      setTimerBusy(false);
    }
  };

  const pauseOrResumeTimer = async () => {
    if (!timerState.sessionId || timerBusy) return;
    setTimerBusy(true);
    const now = Date.now();
    try {
      if (timerState.status === 'running') {
        const paused = pauseTimerState(timerState, now);
        setTimerState(paused);
        if (data?.profile?.id) saveTimerCache(data.profile.id, paused);

        const res = await fetch('/api/study', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_session',
            id: paused.sessionId,
            status: 'paused',
            actual_minutes: Math.floor(paused.pausedElapsedSeconds / 60),
            end_at_ms: null,
            paused_remaining_seconds: paused.pausedRemainingSeconds,
            paused_elapsed_seconds: paused.pausedElapsedSeconds,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          session?: StudySession;
          error?: string;
        };
        if (res.status === 409 || res.status === 404) {
          if (data?.profile?.id) window.localStorage.removeItem(getTimerCacheKey(data.profile.id));
          setTimerState(createIdleTimerState(plannedMins, timerMode));
          setReconciliationNotice(json.error || 'Session closed on another device.');
          showToast({ title: 'Session changed on server', description: json.error, tone: 'amber' });
          return;
        }
        if (res.ok && json.session) {
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  sessions: prev.sessions.map((s) =>
                    s.id === json.session!.id ? json.session! : s
                  ),
                }
              : prev
          );
        }
      } else if (timerState.status === 'paused') {
        const resumed = resumeTimerState(timerState, now);
        setNowMs(now);
        setTimerState(resumed);
        if (data?.profile?.id) saveTimerCache(data.profile.id, resumed);

        const res = await fetch('/api/study', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_session',
            id: resumed.sessionId,
            status: 'active',
            actual_minutes: Math.floor(resumed.pausedElapsedSeconds / 60),
            end_at_ms: resumed.endAtMs,
            paused_remaining_seconds: resumed.pausedRemainingSeconds,
            paused_elapsed_seconds: resumed.pausedElapsedSeconds,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          session?: StudySession;
          error?: string;
        };
        if (res.status === 409 || res.status === 404) {
          if (data?.profile?.id) window.localStorage.removeItem(getTimerCacheKey(data.profile.id));
          setTimerState(createIdleTimerState(plannedMins, timerMode));
          setReconciliationNotice(json.error || 'Session closed on another device.');
          showToast({ title: 'Session changed on server', description: json.error, tone: 'amber' });
          return;
        }
        if (res.ok && json.session) {
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  sessions: prev.sessions.map((s) =>
                    s.id === json.session!.id ? json.session! : s
                  ),
                }
              : prev
          );
        }
      }
    } finally {
      setTimerBusy(false);
    }
  };

  const completeTimer = async () => {
    await completeTimerSession(timerState, false);
  };

  const abandonTimer = async () => {
    if (!timerState.sessionId || timerBusy) return;
    setTimerBusy(true);
    const tick = computeTimerTick(timerState, Date.now());
    try {
      const res = await fetch('/api/study', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_session',
          id: timerState.sessionId,
          status: 'abandoned',
          actual_minutes: Math.floor(tick.elapsedSeconds / 60),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { session?: StudySession };
      if (data?.profile?.id) {
        window.localStorage.removeItem(getTimerCacheKey(data.profile.id));
      }
      setTimerState(
        createIdleTimerState(
          plannedMins,
          timerMode,
          selectedSubjectId || null,
          selectedChapterId || null
        )
      );
      setBreakBanner(false);
      if (json.session) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                sessions: prev.sessions.map((s) =>
                  s.id === json.session!.id ? json.session! : s
                ),
              }
            : prev
        );
      }
    } finally {
      setTimerBusy(false);
    }
  };

  const deleteStudyItem = async (entity: string, id: string) => {
    await fetch(`/api/study?entity=${encodeURIComponent(entity)}&id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    await loadStudy();
  };

  const liveTick = useMemo(
    () => computeTimerTick(timerState, nowMs),
    [timerState, nowMs]
  );
  const secondsLeft = liveTick.remainingSeconds;
  const elapsedSeconds = liveTick.elapsedSeconds;

  const studyCalendarItems = useMemo<FloatingCalendarItem[]>(() => {
    if (!data) return [];
    const items: FloatingCalendarItem[] = [];

    data.exams.forEach((e) => {
      if (!e.is_active || !e.exam_date) return;
      items.push({
        id: e.id,
        kind: 'exam',
        title: e.name,
        date: e.exam_date,
        hour: 8,
        timeLabel: e.target_score ? `9:00 AM · Target ${e.target_score}` : '9:00 AM · Exam Date',
        tone: 'apricot',
      });
    });

    const slotHours = [10, 14, 16, 10, 12];
    data.revisions.forEach((r, idx) => {
      if (r.status === 'completed') return;
      const h = slotHours[idx % slotHours.length];
      items.push({
        id: r.id,
        kind: 'revision',
        title: r.title,
        date: r.due_date,
        hour: h,
        timeLabel: `${h > 12 ? h - 12 : h}:00 ${h >= 12 ? 'PM' : 'AM'} · Rev #${r.revision_count + 1}`,
        tone: 'yellow',
      });
    });

    data.sessions.forEach((s) => {
      if (s.status !== 'completed') return;
      const dt = new Date(s.started_at);
      const localHour = Number.isNaN(dt.getHours()) ? 16 : Math.max(8, Math.min(20, dt.getHours()));
      items.push({
        id: s.id,
        kind: 'session',
        title: `${s.actual_minutes}m Focus Block`,
        date: s.started_at.slice(0, 10),
        hour: localHour,
        timeLabel: `${localHour > 12 ? localHour - 12 : localHour}:00 ${localHour >= 12 ? 'PM' : 'AM'} · ${s.mode}`,
        completed: true,
        tone: 'mint',
      });
    });

    studyTasks.forEach((t, idx) => {
      if (!t.due_date || t.status === 'done') return;
      const h = idx % 2 === 0 ? 12 : 18;
      items.push({
        id: t.id,
        kind: 'task',
        title: t.title,
        date: t.due_date,
        hour: h,
        timeLabel: `${h > 12 ? h - 12 : h}:00 ${h >= 12 ? 'PM' : 'AM'} · ${t.priority}`,
        priority: t.priority,
        completed: false,
        tone: t.priority === 'urgent' ? 'rose' : 'sky',
      });
    });

    return [...gcal.googleFloatingItems, ...items];
  }, [data, gcal.googleFloatingItems, studyTasks]);

  const handleCalendarReschedule = async (
    item: FloatingCalendarItem,
    newDate: string
  ) => {
    if (item.kind === 'google') {
      gcal.requestGoogleReschedule(item, newDate);
      return;
    }
    if (item.kind === 'revision') {
      await postAction({
        action: 'postpone_revision',
        id: item.id,
        new_due_date: newDate,
      });
      showToast({
        title: 'Revision rescheduled',
        description: `${item.title} moved to ${newDate}`,
        tone: 'green',
      });
      return;
    }
    if (item.kind === 'task') {
      const prevDate = item.date;
      setStudyTasks((prev) =>
        prev.map((t) => (t.id === item.id ? { ...t, due_date: newDate } : t))
      );
      const res = await fetch(`/api/tasks/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ due_date: newDate }),
      });
      if (res.ok) {
        const json = (await res.json().catch(() => ({}))) as { task?: Task };
        if (json.task) {
          setStudyTasks((prev) =>
            prev.map((t) => (t.id === item.id ? json.task! : t))
          );
        }
        showToast({
          title: 'Task rescheduled',
          description: `${item.title} moved to ${newDate}`,
          tone: 'green',
        });
      } else {
        setStudyTasks((prev) =>
          prev.map((t) => (t.id === item.id ? { ...t, due_date: prevDate } : t))
        );
        showToast({
          title: 'Reschedule failed',
          description: 'Restored original task date.',
          tone: 'red',
        });
      }
    }
  };

  const handleCalendarSelect = (item: FloatingCalendarItem) => {
    if (item.kind === 'google') {
      gcal.selectGoogleItem(item);
      return;
    }
    if (item.kind === 'revision') {
      setTab('revisions');
      showToast({
        title: item.title,
        description: 'Opened Revisions queue to log or adjust confidence.',
        tone: 'neutral',
        durationMs: 2200,
      });
    } else if (item.kind === 'task') {
      showToast({
        title: item.title,
        description: `Scheduled for ${item.date}`,
        tone: 'neutral',
        durationMs: 2200,
      });
    }
  };

  if (loading || !data) return <LoadingCards count={4} />;

  const chaptersForSelectedSubject = data.chapters.filter(
    (c) => !selectedSubjectId || c.subject_id === selectedSubjectId
  );

  const handlePrefillFromTask = (task: Task) => {
    if (timerStatus !== 'idle') {
      showToast({
        title: 'Timer already running',
        description: 'Finish or reset your current session to load another task.',
        tone: 'amber',
      });
      return;
    }
    setSelectedSubjectId(task.subject_id || '');
    setSelectedChapterId(task.chapter_id || '');
    const mins =
      task.estimated_minutes && task.estimated_minutes >= FOCUS_MIN_MINUTES
        ? Math.min(FOCUS_MAX_MINUTES, task.estimated_minutes)
        : 25;
    selectPresetDuration(mins);
    setTab('focus');
    flashStudyMascot('curious', 1500);
    showToast({
      title: 'Loaded in Focus Station',
      description: `${task.title} · ${mins}m ready`,
      tone: 'green',
      durationMs: 2000,
    });
  };

  const activeDaysLast7 = data.analytics.dailyStudySeries.filter((d) => d.actualMinutes > 0).length;
  const todayTargetMins = data.profile.daily_study_goal_minutes || 180;
  const fmtMinsCompact = (m: number) => {
    const safe = Math.max(0, Math.round(m));
    if (safe < 60) return `${safe}m`;
    const h = Math.floor(safe / 60);
    const rem = safe % 60;
    return rem === 0 ? `${h}h 00m` : `${h}h ${rem}m`;
  };
  const formattedHeaderDate = (() => {
    try {
      return new Intl.DateTimeFormat('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      })
        .format(new Date(`${data.todayStr}T12:00:00`))
        .toUpperCase();
    } catch {
      return data.todayStr;
    }
  })();

  const dueRevsCount =
    data.analytics.revisionBuckets.overdue.length +
    data.analytics.revisionBuckets.dueToday.length;
  const overdueRevsCount = data.analytics.revisionBuckets.overdue.length;
  const nextPlannedMock = data.mockTests
    .filter((m) => m.test_date && m.test_date >= data.todayStr)
    .sort((a, b) => a.test_date.localeCompare(b.test_date))[0] || null;

  const dockVisualState: FocusDockVisualState = isSavingSession
    ? 'saving'
    : saveFailedState
      ? 'error'
      : timerStatus === 'running'
        ? 'focus'
        : timerStatus === 'paused'
          ? 'paused'
          : mascotFlash === 'success'
            ? 'completed'
            : breakBanner
              ? 'break'
              : 'ready';

  const studyMascotState: ArcCompanionState =
    dockVisualState === 'error'
      ? 'error'
      : dockVisualState === 'saving'
        ? 'thinking'
        : dockVisualState === 'completed'
          ? 'success'
          : dockVisualState === 'focus'
            ? 'focused'
            : dockVisualState === 'paused'
              ? 'curious'
              : dockVisualState === 'break'
                ? 'sleepy'
                : mascotFlash || 'idle';

  const dockTotalSeconds = Math.max(1, plannedMins * 60);
  const selectedSubjectName =
    data.subjects.find((s) => s.id === selectedSubjectId)?.name || 'General';
  const selectedChapterName =
    data.chapters.find((c) => c.id === selectedChapterId)?.name || 'Any chapter';

  const quickPresets = [25, 45, 60, 90] as const;

  return (
    <div className="arc-study-atelier space-y-4 pb-6">
      {/* ==================== 1. COMPACT STUDY LAB HEADER ==================== */}
      <section className="arc-atelier-header arc-bento-card arc-stagger-enter px-5 py-3.5 sm:px-6 sm:py-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          {/* Brand Title */}
          <div className="min-w-0 shrink-0">
            <div className="arc-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--arc-accent-text)]">
              Focus Lab · {formattedHeaderDate}
            </div>
            <h1 className="font-editorial text-2xl sm:text-[30px] font-medium tracking-tight leading-tight">
              Study Atelier
            </h1>
            <p className="text-[11px] text-[var(--arc-text-muted)]">
              One session at a time.
            </p>
          </div>

          {/* Horizontal Live Stats Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:flex lg:items-center gap-3 sm:gap-5 lg:gap-6 flex-1 lg:justify-center lg:border-l lg:border-[var(--arc-border)] lg:pl-6">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--arc-text-muted)]">
                <Target className="h-3.5 w-3.5 text-[var(--arc-accent-text)] shrink-0" />
                <span>Today</span>
              </div>
              <div className="arc-mono text-sm sm:text-[15px] font-bold text-[var(--arc-text)] whitespace-nowrap mt-0.5 tabular-nums">
                {fmtMinsCompact(data.analytics.todayStudyMinutes)}{' '}
                <span className="font-normal text-[var(--arc-text-muted)]">
                  / {fmtMinsCompact(todayTargetMins)}
                </span>
              </div>
            </div>

            <div className="min-w-0 lg:border-l lg:border-[var(--arc-border)] lg:pl-5">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--arc-text-muted)]">
                <CalendarClock className="h-3.5 w-3.5 text-[var(--arc-accent-text)] shrink-0" />
                <span>This week</span>
              </div>
              <div className="arc-mono text-sm sm:text-[15px] font-bold text-[var(--arc-text)] mt-0.5 tabular-nums">
                {(data.analytics.weekStudyMinutes / 60).toFixed(1)}h
              </div>
            </div>

            <div className="min-w-0 lg:border-l lg:border-[var(--arc-border)] lg:pl-5">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--arc-text-muted)]">
                <Flame className="h-3.5 w-3.5 text-[var(--arc-accent-text)] shrink-0" />
                <span>Consistency</span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                <span className="arc-mono text-sm sm:text-[15px] font-bold text-[var(--arc-text)] whitespace-nowrap tabular-nums">
                  {activeDaysLast7}/7 days
                </span>
                <div className="flex items-center gap-1" aria-label={`${activeDaysLast7} of 7 active days`}>
                  {data.analytics.dailyStudySeries.map((day) => {
                    const active = day.actualMinutes > 0;
                    return (
                      <span
                        key={day.date}
                        title={`${day.label}: ${fmtMinsCompact(day.actualMinutes)}`}
                        className={cn(
                          'h-2.5 w-2.5 rounded-full transition-all duration-300',
                          active
                            ? 'bg-[var(--arc-accent)] scale-100'
                            : 'border border-[var(--arc-border-strong)] bg-transparent scale-95'
                        )}
                      />
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="min-w-0 lg:border-l lg:border-[var(--arc-border)] lg:pl-5">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--arc-text-muted)]">
                <Layers className="h-3.5 w-3.5 text-[var(--arc-accent-text)] shrink-0" />
                <span>Syllabus</span>
              </div>
              <div className="mt-0.5 flex items-center gap-2">
                <span className="arc-mono text-sm sm:text-[15px] font-bold text-[var(--arc-text)] tabular-nums">
                  {data.analytics.syllabusProgress.overallPercent}%
                </span>
                <div className="w-16 hidden sm:block">
                  <HatchedBar
                    percent={data.analytics.syllabusProgress.overallPercent}
                    color="accent"
                    heightClass="h-2"
                  />
                </div>
              </div>
            </div>
          </div>

          <Button
            size="sm"
            variant="secondary"
            onClick={() => setExamModalOpen(true)}
            className="shrink-0 self-start lg:self-center arc-spring-btn"
          >
            <Plus className="h-3.5 w-3.5" /> Add exam
          </Button>
        </div>
      </section>

      {/* ==================== 2. ROUNDED CAPSULE SECTION TABS ==================== */}
      <div className="flex justify-start overflow-x-auto pb-0.5">
        <FloatingCommandBar className="flex-nowrap gap-0.5 p-1">
          {(
            [
              { id: 'focus', label: 'Focus & Exams' },
              { id: 'schedule', label: 'Schedule Grid' },
              { id: 'syllabus', label: 'Syllabus' },
              { id: 'revisions', label: `Revisions (${dueRevsCount})` },
              { id: 'mistakes', label: `Mistakes (${data.mistakes.length})` },
              { id: 'mocks', label: `Mocks (${data.mockTests.length})` },
              { id: 'reports', label: 'Materials & Reports' },
            ] as Array<{ id: StudyTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                'arc-spring-btn min-h-[34px] shrink-0 rounded-full px-3.5 text-xs font-medium transition-all duration-150 cursor-pointer',
                tab === t.id
                  ? 'bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] font-semibold shadow-sm'
                  : 'text-[var(--arc-text-secondary)] hover:bg-[var(--arc-surface-elevated)] hover:text-[var(--arc-text)]'
              )}
            >
              {t.label}
            </button>
          ))}
        </FloatingCommandBar>
      </div>

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--arc-danger)]/40 bg-[var(--arc-danger-soft)] px-4 py-2.5 text-xs text-[var(--arc-danger)]">
          <span>{error}</span>
          {saveFailedState && (
            <Button
              size="sm"
              variant="danger"
              onClick={() => void completeTimerSession(saveFailedState.timerState, false)}
              loading={timerBusy}
            >
              Retry Save ({saveFailedState.actualMins}m)
            </Button>
          )}
        </div>
      )}

      {/* ==================== SCHEDULE GRID TAB (Original Calendar) ==================== */}
      {tab === 'schedule' && (
        <div className="scroll-mt-24">
          <FloatingScheduleCalendar
            items={studyCalendarItems}
            title="Focus & Revision Schedule"
            defaultView="week"
            syncState={gcal.syncState}
            loading={gcal.calLoading}
            onReschedule={handleCalendarReschedule}
            onSelectItem={handleCalendarSelect}
            onQuickAdd={(date) => {
              setRevDueDate(date);
              setTab('revisions');
            }}
          />
        </div>
      )}

      {/* ==================== FOCUS & EXAMS TAB (3-Col Overview + Full Calendar Below) ==================== */}
      {tab === 'focus' && (
        <div className="space-y-4">
          <div className="arc-atelier-layout grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-4 items-stretch">
            {/* COLUMN 1: FOCUS STATION */}
            <section className="arc-study-station arc-bento-card xl:col-span-8 p-4 sm:p-5 flex flex-col justify-between gap-3 min-w-0">
              <div className="arc-study-station-main space-y-3">
                {/* Header: Mascot + Label + Mode Toggle + Expand */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ArcCompanion
                      state={studyMascotState}
                      followCursor
                      className="h-10 w-10 shrink-0 drop-shadow-[0_6px_12px_rgba(238,89,81,0.28)]"
                    />
                    <h2 className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--arc-text-secondary)] truncate">
                      Focus Station
                    </h2>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <div
                      role="tablist"
                      aria-label="Focus timer mode"
                      className="inline-flex items-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)]/70 p-0.5"
                    >
                      {(['focus', 'pomodoro'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          role="tab"
                          aria-selected={timerMode === mode}
                          disabled={timerStatus !== 'idle'}
                          onClick={() => setTimerState((prev) => ({ ...prev, mode }))}
                          className={cn(
                            'arc-spring-btn min-h-[28px] rounded-full px-2.5 text-[11px] font-medium capitalize cursor-pointer disabled:opacity-50',
                            timerMode === mode
                              ? 'bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] font-semibold shadow-xs'
                              : 'text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)]'
                          )}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setFocusExpanded(true)}
                      aria-label="Expand distraction-free Focus Mode"
                      title="Distraction-free Focus Mode"
                      className="arc-spring-btn flex h-7 w-7 items-center justify-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-[var(--arc-text-secondary)] hover:border-[var(--arc-accent)] cursor-pointer"
                    >
                      <Maximize2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {breakBanner && (
                  <div className="rounded-xl bg-[var(--arc-success-soft)] border border-[var(--arc-success)]/35 px-3 py-2 text-[11px] text-[var(--arc-text)]">
                    Session logged! Take a short break, hydrate, and stretch.
                  </div>
                )}

                {reconciliationNotice && (
                  <div className="rounded-xl bg-[var(--arc-warning-soft)] border border-[var(--arc-warning)]/35 px-3 py-2 text-[11px] text-[var(--arc-text)]">
                    {reconciliationNotice}
                  </div>
                )}

                {/* Tactile Retro Split-Flap ARC Focus Dock */}
                <div className="arc-atelier-desk pt-1 pb-0.5">
                  <StudyFocusDock
                    remainingSeconds={secondsLeft}
                    elapsedSeconds={elapsedSeconds}
                    totalSeconds={dockTotalSeconds}
                    visualState={dockVisualState}
                    mascotState={studyMascotState}
                    size="compact"
                    showHeading={false}
                    followCursor
                  />
                </div>

                <div className="arc-study-timer-controls space-y-4">
                {/* Duration Presets (25/45/60/90/Custom in one clean tactile row) */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    {quickPresets.map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        disabled={timerStatus !== 'idle'}
                        onClick={() => selectPresetDuration(mins)}
                        className={cn(
                          'arc-spring-btn min-h-[32px] rounded-full px-3.5 text-xs font-semibold tabular-nums cursor-pointer disabled:opacity-45',
                          plannedMins === mins && !durationError
                            ? 'arc-dock-preset-active'
                            : 'arc-dock-preset hover:border-[var(--arc-accent)]'
                        )}
                      >
                        {mins}m
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={timerStatus !== 'idle'}
                      onClick={() => setCustomDurationOpen((v) => !v)}
                      className={cn(
                        'arc-spring-btn min-h-[32px] rounded-full px-3.5 text-xs font-semibold cursor-pointer disabled:opacity-45',
                        customDurationOpen
                          ? 'arc-dock-preset-active'
                          : 'arc-dock-preset hover:border-[var(--arc-accent)]'
                      )}
                      title="Set custom duration (1–180m)"
                    >
                      Custom
                    </button>
                  </div>

                  {customDurationOpen && (
                    <div className="space-y-1">
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={FOCUS_MIN_MINUTES}
                        max={FOCUS_MAX_MINUTES}
                        disabled={timerStatus !== 'idle'}
                        value={durationDraft}
                        onChange={(e) => applyCustomDuration(e.target.value)}
                        placeholder={`Minutes (${FOCUS_MIN_MINUTES}–${FOCUS_MAX_MINUTES})`}
                        aria-label="Custom focus duration minutes"
                        className="min-h-[34px] text-xs py-1"
                      />
                      {durationError && (
                        <p role="alert" className="text-[11px] text-[var(--arc-danger)]">
                          {durationError}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Subject & Chapter Selectors */}
                <div className="arc-study-subject-controls grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--arc-text-muted)]">
                      Subject
                    </label>
                    <Select
                      disabled={timerStatus !== 'idle'}
                      value={selectedSubjectId}
                      onChange={(e) => {
                        setSelectedSubjectId(e.target.value);
                        setSelectedChapterId('');
                      }}
                      className="min-h-[36px] text-xs py-1"
                    >
                      <option value="">General</option>
                      {data.subjects.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--arc-text-muted)]">
                      Chapter
                    </label>
                    <Select
                      disabled={timerStatus !== 'idle'}
                      value={selectedChapterId}
                      onChange={(e) => setSelectedChapterId(e.target.value)}
                      className="min-h-[36px] text-xs py-1"
                    >
                      <option value="">Any chapter</option>
                      {chaptersForSelectedSubject.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>

              {/* Action Buttons + Expandable Recent History */}
              <div className="space-y-2.5 pt-1">
                {saveFailedState && (
                  <Button
                    size="sm"
                    variant="danger"
                    className="w-full arc-spring-btn"
                    onClick={() => void completeTimerSession(saveFailedState.timerState, false)}
                    loading={timerBusy}
                  >
                    Retry Save ({saveFailedState.actualMins}m)
                  </Button>
                )}
                {timerStatus === 'idle' ? (
                  <button
                    type="button"
                    onClick={() => void startTimer()}
                    disabled={Boolean(durationError) || timerBusy}
                    className="arc-spring-btn arc-glass-btn-primary w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full text-sm font-semibold text-[var(--arc-accent-ink)] shadow-[0_10px_22px_-10px_rgba(255,109,31,0.75)] disabled:opacity-50 cursor-pointer"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    {timerBusy ? 'Starting…' : 'Start focus'}
                  </button>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      className="flex-1 arc-spring-btn"
                      onClick={() => void pauseOrResumeTimer()}
                      disabled={timerBusy}
                    >
                      {timerStatus === 'running' ? (
                        <>
                          <Pause className="h-3.5 w-3.5" /> Pause
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5" /> Resume
                        </>
                      )}
                    </Button>
                    <Button
                      size="sm"
                      className="flex-1 arc-spring-btn"
                      onClick={() => void completeTimer()}
                      disabled={timerBusy}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Complete
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      className="arc-spring-btn"
                      onClick={() => void abandonTimer()}
                      disabled={timerBusy}
                      aria-label="End active focus session"
                    >
                      <Square className="h-3.5 w-3.5" /> End
                    </Button>
                  </div>
                )}

                {data.sessions.length > 0 && (
                  <div className="border-t border-[var(--arc-border)]/70 pt-2">
                    <button
                      type="button"
                      onClick={() => setRecentSessionsOpen((v) => !v)}
                      aria-expanded={recentSessionsOpen}
                      className="flex w-full items-center justify-between text-[11px] font-medium text-[var(--arc-text-muted)] hover:text-[var(--arc-text)] cursor-pointer"
                    >
                      <span>Recent sessions ({Math.min(8, data.sessions.length)})</span>
                      <ChevronDown
                        className={cn(
                          'h-3.5 w-3.5 transition-transform duration-200',
                          recentSessionsOpen && 'rotate-180'
                        )}
                      />
                    </button>
                    {recentSessionsOpen && (
                      <ul className="mt-2 space-y-1 max-h-36 overflow-y-auto pr-0.5">
                        {data.sessions.slice(0, 8).map((s) => {
                          const subj = data.subjects.find((sub) => sub.id === s.subject_id);
                          return (
                            <li
                              key={s.id}
                              className="flex items-center justify-between rounded-lg bg-[var(--arc-bg)]/65 px-2.5 py-1.5 text-[11px]"
                            >
                              <span className="truncate font-medium">
                                {subj?.name || 'General'} ·{' '}
                                <span className="font-normal text-[var(--arc-text-muted)]">
                                  {s.started_at.slice(5, 10)}
                                </span>
                              </span>
                              <span className="arc-mono shrink-0 text-[var(--arc-text-secondary)]">
                                {s.actual_minutes}m
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </div>
                </div>
              </div>
            </section>

            {/* COLUMN 2: STUDY TO-DO LIST (Complete Independent Feature!) */}
            <div className="arc-atelier-tasks xl:col-span-4 min-w-0">
              <StudyTodoList
                tasks={studyTasks}
                onTasksChange={setStudyTasks}
                subjects={data.subjects}
                chapters={data.chapters}
                todayStr={data.todayStr}
                onPrefillFocus={handlePrefillFromTask}
              />
            </div>

            {/* COLUMN 3: EXAM GOALS + REVIEW QUEUE */}
            <div className="arc-atelier-goals md:col-span-2 xl:col-span-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-4 min-w-0">
              {/* Exam Goals */}
              <section className="arc-bento-card p-4 sm:p-5 flex-1 flex flex-col justify-between gap-3 min-w-0">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Award className="h-4 w-4 shrink-0 text-[var(--arc-accent-text)]" />
                      <h2 className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--arc-text-secondary)] truncate">
                        Exam Goals
                      </h2>
                    </div>
                    {data.exams.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setExamModalOpen(true)}
                        className="text-[11px] font-semibold text-[var(--arc-accent-text)] hover:underline cursor-pointer"
                      >
                        + Add
                      </button>
                    )}
                  </div>

                  {data.exams.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[var(--arc-border)] bg-[var(--arc-bg)]/45 px-3 py-5 text-center space-y-2.5">
                      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]">
                        <Award className="h-5 w-5" />
                      </div>
                      <p className="text-xs font-medium text-[var(--arc-text-secondary)]">
                        No exams configured
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          void postAction({ action: 'load_jee_presets', preset: 'jee_main' })
                        }
                        className="arc-spring-btn inline-flex items-center rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)] px-3.5 py-1.5 text-xs font-semibold text-[var(--arc-text)] hover:border-[var(--arc-accent)] cursor-pointer"
                      >
                        Configure JEE Main
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {data.exams.slice(0, 2).map((exam) => {
                        const daysLeft = exam.exam_date
                          ? daysBetweenDateOnly(data.todayStr, exam.exam_date)
                          : null;
                        return (
                          <div
                            key={exam.id}
                            className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/55 p-3 space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-xs font-semibold truncate">{exam.name}</div>
                                <div className="text-[10px] text-[var(--arc-text-muted)]">
                                  Syllabus {data.analytics.syllabusProgress.overallPercent}%
                                  {nextPlannedMock ? ` · Next mock ${nextPlannedMock.test_date.slice(5)}` : ''}
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                {daysLeft !== null ? (
                                  <Badge tone={daysLeft <= 30 ? 'amber' : 'accent'}>
                                    {daysLeft >= 0 ? `${daysLeft}d` : `${Math.abs(daysLeft)}d ago`}
                                  </Badge>
                                ) : (
                                  <Badge tone="neutral">No date</Badge>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void deleteStudyItem('exams', exam.id)}
                                  aria-label={`Delete ${exam.name}`}
                                  className="text-[var(--arc-text-muted)] hover:text-[var(--arc-danger)] cursor-pointer"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                            <Input
                              type="date"
                              value={exam.exam_date || ''}
                              onChange={(e) =>
                                void postAction({
                                  action: 'update_exam',
                                  id: exam.id,
                                  exam_date: e.target.value || null,
                                })
                              }
                              aria-label={`Exam date for ${exam.name}`}
                              className="min-h-[32px] text-[11px] py-0.5"
                            />
                          </div>
                        );
                      })}
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void postAction({ action: 'load_jee_presets', preset: 'jee_advanced' })
                          }
                          className="text-[10px] font-medium text-[var(--arc-text-muted)] hover:text-[var(--arc-accent-text)] cursor-pointer"
                        >
                          + JEE Adv
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </section>

              {/* Review Queue */}
              <section className="arc-bento-card p-4 sm:p-5 space-y-3 min-w-0">
                <div className="flex items-center gap-1.5">
                  <RotateCcw className="h-4 w-4 shrink-0 text-[var(--arc-accent-text)]" />
                  <h2 className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--arc-text-secondary)]">
                    Review Queue
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={() => setTab('revisions')}
                  className="w-full text-center py-1 cursor-pointer group"
                >
                  <div
                    className={cn(
                      'arc-mono text-2xl font-bold leading-none tabular-nums',
                      overdueRevsCount > 0 ? 'text-[var(--arc-danger)]' : 'text-[var(--arc-text)]'
                    )}
                  >
                    {dueRevsCount}{' '}
                    <span className="font-editorial text-sm font-medium text-[var(--arc-text-secondary)] group-hover:text-[var(--arc-accent-text)]">
                      revision{dueRevsCount === 1 ? '' : 's'} due
                    </span>
                  </div>
                  {overdueRevsCount > 0 && (
                    <p className="mt-1 text-[10px] font-semibold text-[var(--arc-warning)]">
                      {overdueRevsCount} overdue — prioritize first
                    </p>
                  )}
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTab('mistakes')}
                    className="arc-spring-btn inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2.5 text-xs font-medium text-[var(--arc-text)] hover:border-[var(--arc-accent)] cursor-pointer"
                  >
                    <XCircle className="h-3.5 w-3.5 text-[var(--arc-danger)]" />
                    Mistakes
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('mocks')}
                    className="arc-spring-btn inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2.5 text-xs font-medium text-[var(--arc-text)] hover:border-[var(--arc-accent)] cursor-pointer"
                  >
                    <Layers className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
                    Mocks
                  </button>
                </div>
              </section>
            </div>
          </div>

          {/* ORIGINAL CALENDAR — PRESERVED EXACTLY AT FULL WIDTH BELOW */}
          <div className="scroll-mt-24">
            <FloatingScheduleCalendar
              items={studyCalendarItems}
              title="Weekly Focus & Study Timeline"
              defaultView="week"
              syncState={gcal.syncState}
              loading={gcal.calLoading}
              onReschedule={handleCalendarReschedule}
              onSelectItem={handleCalendarSelect}
              onQuickAdd={(date) => {
                setRevDueDate(date);
                setTab('revisions');
              }}
            />
          </div>

          {/* Distraction-Free Full-Screen Focus Mode Expansion */}
          {focusExpanded && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Distraction-free Focus Mode"
              className="arc-focus-overlay-enter fixed inset-0 z-50 flex flex-col items-center justify-between bg-[var(--arc-bg)]/98 backdrop-blur-md p-6 sm:p-10"
            >
              <div className="flex w-full max-w-2xl items-center justify-between">
                <span className="arc-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--arc-accent-text)]">
                  Focus Mode · {timerMode}
                </span>
                <button
                  type="button"
                  onClick={() => setFocusExpanded(false)}
                  className="arc-spring-btn inline-flex items-center gap-1.5 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                >
                  <Minimize2 className="h-3.5 w-3.5" /> Minimize
                </button>
              </div>

              <div className="flex flex-col items-center gap-6 my-auto text-center w-full max-w-2xl">
                <StudyFocusDock
                  remainingSeconds={secondsLeft}
                  elapsedSeconds={elapsedSeconds}
                  totalSeconds={dockTotalSeconds}
                  visualState={dockVisualState}
                  mascotState={studyMascotState}
                  size="expanded"
                  followCursor
                />

                <div className="inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)]/80 px-4 py-1.5 text-xs text-[var(--arc-text-secondary)]">
                  <span className="font-semibold text-[var(--arc-text)]">{selectedSubjectName}</span>
                  <span aria-hidden="true" className="text-[var(--arc-text-muted)]">·</span>
                  <span>{selectedChapterName}</span>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-3">
                  {saveFailedState && (
                    <Button
                      variant="danger"
                      onClick={() => void completeTimerSession(saveFailedState.timerState, false)}
                      loading={timerBusy}
                    >
                      Retry Save ({saveFailedState.actualMins}m)
                    </Button>
                  )}
                  {timerStatus === 'idle' ? (
                    <button
                      type="button"
                      onClick={() => void startTimer()}
                      disabled={Boolean(durationError) || timerBusy}
                      className="arc-spring-btn inline-flex h-12 items-center gap-2 rounded-full bg-[var(--arc-accent)] px-8 font-editorial text-base font-semibold text-[var(--arc-accent-ink)] shadow-lg cursor-pointer"
                    >
                      <Play className="h-4 w-4 fill-current" /> Start focus
                    </button>
                  ) : (
                    <>
                      <Button
                        variant="secondary"
                        onClick={() => void pauseOrResumeTimer()}
                        disabled={timerBusy}
                      >
                        {timerStatus === 'running' ? (
                          <>
                            <Pause className="h-4 w-4" /> Pause
                          </>
                        ) : (
                          <>
                            <Play className="h-4 w-4" /> Resume
                          </>
                        )}
                      </Button>
                      <Button onClick={() => void completeTimer()} disabled={timerBusy}>
                        <CheckCircle2 className="h-4 w-4" /> Complete &amp; Log
                      </Button>
                      <Button
                        variant="danger"
                        onClick={() => void abandonTimer()}
                        disabled={timerBusy}
                      >
                        <Square className="h-4 w-4" /> End
                      </Button>
                    </>
                  )}
                </div>
              </div>

              <p className="arc-mono text-[10px] uppercase tracking-widest text-[var(--arc-text-muted)]">
                Press Esc to minimize · Timer keeps running accurately
              </p>
            </div>
          )}
        </div>
      )}

      {/* ==================== SYLLABUS TAB ==================== */}
      {tab === 'syllabus' && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">
                  Syllabus Completion ({data.analytics.syllabusProgress.overallPercent}%)
                </h2>
                <p className="text-xs text-[var(--arc-text-muted)]">
                  {data.analytics.syllabusProgress.completedCount} of{' '}
                  {data.analytics.syllabusProgress.totalCount} chapters/topics completed
                </p>
              </div>
              {data.subjects.length === 0 && (
                <Button
                  size="sm"
                  onClick={() =>
                    void postAction({ action: 'load_jee_presets', preset: 'pcm_subjects' })
                  }
                >
                  <Sparkles className="h-4 w-4" /> Load PCM Presets (Physics, Chemistry, Math)
                </Button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <Input
                value={syllabusQuery}
                onChange={(e) => setSyllabusQuery(e.target.value)}
                placeholder="Search chapters or notes..."
              />
              <Select
                value={syllabusStatusFilter}
                onChange={(e) => setSyllabusStatusFilter(e.target.value)}
              >
                <option value="all">All statuses</option>
                <option value="not_started">Not Started</option>
                <option value="in_progress">In Progress</option>
                <option value="completed">Completed</option>
                <option value="needs_revision">Needs Revision</option>
                <option value="skipped">Intentionally Skipped</option>
              </Select>
              <div className="flex gap-2">
                <Input
                  value={newSubjectName}
                  onChange={(e) => setNewSubjectName(e.target.value)}
                  placeholder="New subject name..."
                />
                <Button
                  size="sm"
                  onClick={async () => {
                    if (!newSubjectName.trim()) return;
                    await postAction({
                      action: 'create_subject',
                      name: newSubjectName.trim(),
                    });
                    setNewSubjectName('');
                  }}
                >
                  Add
                </Button>
              </div>
            </div>
          </Card>

          {data.subjects.length === 0 ? (
            <EmptyState
              icon={<BookOpen className="h-5 w-5" />}
              title="No subjects yet"
              description="Add custom subjects or load optional Physics, Chemistry, and Mathematics presets."
            />
          ) : (
            data.subjects.map((subject) => {
              const summary = data.analytics.syllabusProgress.bySubject.find(
                (s) => s.subjectId === subject.id
              );
              const subjChapters = data.chapters.filter((c) => {
                if (c.subject_id !== subject.id) return false;
                if (syllabusStatusFilter !== 'all' && c.status !== syllabusStatusFilter)
                  return false;
                if (
                  syllabusQuery.trim() &&
                  !c.name.toLowerCase().includes(syllabusQuery.toLowerCase()) &&
                  !c.notes.toLowerCase().includes(syllabusQuery.toLowerCase())
                )
                  return false;
                return true;
              });

              return (
                <Card key={subject.id} className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold">{subject.name}</h3>
                      <p className="text-xs text-[var(--arc-text-muted)]">
                        {summary?.completedItems || 0}/{summary?.totalItems || 0} completed
                      </p>
                    </div>
                    <Badge tone="blue">{summary?.completionPercent || 0}%</Badge>
                  </div>

                  <div className="space-y-2">
                    {subjChapters.map((ch) => {
                      const chTopics = data.topics.filter((t) => t.chapter_id === ch.id);
                      return (
                        <div
                          key={ch.id}
                          className="rounded-xl border border-[var(--arc-border)] p-3 space-y-2"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                            <span className="text-sm font-medium">{ch.name}</span>
                            <div className="flex flex-wrap items-center gap-2">
                              <Select
                                value={ch.status}
                                onChange={(e) =>
                                  void postAction({
                                    action: 'update_chapter',
                                    id: ch.id,
                                    status: e.target.value as SyllabusStatus,
                                  })
                                }
                                className="min-h-[36px] w-auto py-1 text-xs"
                              >
                                <option value="not_started">Not Started</option>
                                <option value="in_progress">In Progress</option>
                                <option value="completed">Completed</option>
                                <option value="needs_revision">Needs Revision</option>
                                <option value="skipped">Intentionally Skipped</option>
                              </Select>
                              <Select
                                value={ch.confidence}
                                onChange={(e) =>
                                  void postAction({
                                    action: 'update_chapter',
                                    id: ch.id,
                                    confidence: Number(e.target.value),
                                  })
                                }
                                className="min-h-[36px] w-auto py-1 text-xs"
                              >
                                {[1, 2, 3, 4, 5].map((n) => (
                                  <option key={n} value={n}>
                                    Conf {n}/5
                                  </option>
                                ))}
                              </Select>
                            </div>
                          </div>

                          <Input
                            defaultValue={ch.notes}
                            placeholder="Chapter notes (save on blur)..."
                            onBlur={(e) => {
                              if (e.target.value !== ch.notes) {
                                void postAction({
                                  action: 'update_chapter',
                                  id: ch.id,
                                  notes: e.target.value,
                                });
                              }
                            }}
                            className="min-h-[36px] text-xs"
                          />

                          {chTopics.length > 0 && (
                            <div className="pl-3 space-y-1">
                              {chTopics.map((t) => (
                                <div
                                  key={t.id}
                                  className="flex items-center justify-between text-xs bg-[var(--arc-surface-muted)]/60 rounded-lg px-2.5 py-1.5"
                                >
                                  <span>{t.name}</span>
                                  <Select
                                    value={t.status}
                                    onChange={(e) =>
                                      void postAction({
                                        action: 'update_topic',
                                        id: t.id,
                                        status: e.target.value as SyllabusStatus,
                                      })
                                    }
                                    className="min-h-[30px] w-auto py-0.5 text-[11px]"
                                  >
                                    <option value="not_started">Not Started</option>
                                    <option value="in_progress">In Progress</option>
                                    <option value="completed">Completed</option>
                                    <option value="needs_revision">Needs Revision</option>
                                    <option value="skipped">Intentionally Skipped</option>
                                  </Select>
                                </div>
                              ))}
                            </div>
                          )}

                          <div className="flex gap-2">
                            <Input
                              value={topicDrafts[ch.id] || ''}
                              onChange={(e) =>
                                setTopicDrafts((prev) => ({
                                  ...prev,
                                  [ch.id]: e.target.value,
                                }))
                              }
                              placeholder="Add topic inside chapter..."
                              className="min-h-[34px] text-xs"
                            />
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={async () => {
                                const name = topicDrafts[ch.id]?.trim();
                                if (!name) return;
                                setTopicDrafts((prev) => ({ ...prev, [ch.id]: '' }));
                                await postAction({
                                  action: 'create_topic',
                                  chapter_id: ch.id,
                                  subject_id: subject.id,
                                  name,
                                });
                              }}
                            >
                              + Topic
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex gap-2 pt-1">
                    <Input
                      value={chapterDrafts[subject.id] || ''}
                      onChange={(e) =>
                        setChapterDrafts((prev) => ({
                          ...prev,
                          [subject.id]: e.target.value,
                        }))
                      }
                      placeholder={`Add chapter to ${subject.name}...`}
                    />
                    <Button
                      size="sm"
                      onClick={async () => {
                        const name = chapterDrafts[subject.id]?.trim();
                        if (!name) return;
                        setChapterDrafts((prev) => ({ ...prev, [subject.id]: '' }));
                        await postAction({
                          action: 'create_chapter',
                          subject_id: subject.id,
                          name,
                        });
                      }}
                    >
                      Add Chapter
                    </Button>
                  </div>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* ==================== REVISIONS TAB ==================== */}
      {tab === 'revisions' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="space-y-3">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-[var(--arc-accent-text)]" />
              <h2 className="text-sm font-semibold">Schedule Revision</h2>
            </div>
            <Input
              value={revTitle}
              onChange={(e) => setRevTitle(e.target.value)}
              placeholder="Topic or chapter to revise..."
            />
            <Select
              value={revSubjectId}
              onChange={(e) => setRevSubjectId(e.target.value)}
            >
              <option value="">General</option>
              {data.subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--arc-text-muted)]">
                First Due Date
              </label>
              <Input
                type="date"
                value={revDueDate}
                onChange={(e) => setRevDueDate(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--arc-text-muted)]">
                Spaced Intervals (days, comma-separated)
              </label>
              <Input
                value={revIntervals}
                onChange={(e) => setRevIntervals(e.target.value)}
                placeholder="1,3,7,14,30"
              />
            </div>
            <Button
              className="w-full"
              onClick={async () => {
                if (!revTitle.trim()) return;
                const intervals = revIntervals
                  .split(',')
                  .map((x) => parseInt(x.trim(), 10))
                  .filter((n) => Number.isFinite(n) && n >= 1);
                await postAction({
                  action: 'create_revision',
                  title: revTitle.trim(),
                  subject_id: revSubjectId || null,
                  due_date: revDueDate || data.todayStr,
                  custom_intervals: intervals.length > 0 ? intervals : [1, 3, 7, 14, 30],
                });
                setRevTitle('');
              }}
            >
              Schedule Revision
            </Button>
          </Card>

          <div className="lg:col-span-2 space-y-4">
            {(
              [
                { key: 'overdue', title: 'Overdue Revisions', tone: 'red' as const },
                { key: 'dueToday', title: 'Due Today', tone: 'amber' as const },
                { key: 'upcoming', title: 'Upcoming', tone: 'blue' as const },
              ] as const
            ).map((group) => {
              const items = data.analytics.revisionBuckets[group.key];
              return (
                <Card key={group.key} className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold">{group.title}</h3>
                    <Badge tone={group.tone}>{items.length}</Badge>
                  </div>
                  {items.length === 0 ? (
                    <p className="text-xs text-[var(--arc-text-muted)]">None in this bucket.</p>
                  ) : (
                    items.map((rev) => (
                      <div
                        key={rev.id}
                        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-xl border border-[var(--arc-border)] p-3"
                      >
                        <div>
                          <div className="text-sm font-medium">{rev.title}</div>
                          <div className="text-[11px] text-[var(--arc-text-muted)]">
                            Due {rev.due_date} · Interval {rev.interval_days}d · Rep #{rev.revision_count + 1}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <Button
                            size="sm"
                            onClick={() =>
                              void postAction({
                                action: 'complete_revision',
                                id: rev.id,
                                confidence_after: 4,
                                schedule_next: true,
                              })
                            }
                          >
                            Mark Revised
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              const tomorrow = new Date(`${data.todayStr}T12:00:00`);
                              tomorrow.setDate(tomorrow.getDate() + 1);
                              void postAction({
                                action: 'postpone_revision',
                                id: rev.id,
                                new_due_date: tomorrow.toISOString().slice(0, 10),
                              });
                            }}
                          >
                            +1 Day
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </Card>
              );
            })}
          </div>
        </div>
      )}

      {/* ==================== PRACTICE & MISTAKES TAB ==================== */}
      {tab === 'mistakes' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="space-y-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              <h2 className="text-sm font-semibold">Log Practice / Mistake Book</h2>
            </div>
            <Textarea
              rows={2}
              value={qText}
              onChange={(e) => setQText(e.target.value)}
              placeholder="Question summary or problem..."
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Input
                value={qSource}
                onChange={(e) => setQSource(e.target.value)}
                placeholder="Source (e.g., JEE PYQ 2023)"
              />
              <Select value={qSubjectId} onChange={(e) => setQSubjectId(e.target.value)}>
                <option value="">Subject</option>
                {data.subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <Select
                value={qDifficulty}
                onChange={(e) => setQDifficulty(e.target.value as typeof qDifficulty)}
              >
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </Select>
              <Select
                value={qResult}
                onChange={(e) => setQResult(e.target.value as typeof qResult)}
              >
                <option value="incorrect">Incorrect (Log Mistake)</option>
                <option value="correct">Correct</option>
                <option value="unattempted">Unattempted</option>
              </Select>
            </div>

            {qResult === 'incorrect' && (
              <>
                <Select
                  value={mReason}
                  onChange={(e) => setMReason(e.target.value as MistakeReason)}
                >
                  <option value="conceptual_gap">Conceptual gap</option>
                  <option value="calculation_error">Calculation error</option>
                  <option value="misread_question">Misread question</option>
                  <option value="silly_mistake">Silly mistake</option>
                  <option value="time_management">Time management</option>
                </Select>
                <Textarea
                  rows={2}
                  value={mExplanation}
                  onChange={(e) => setMExplanation(e.target.value)}
                  placeholder="Why did I miss this?"
                />
                <Textarea
                  rows={2}
                  value={mCorrectConcept}
                  onChange={(e) => setMCorrectConcept(e.target.value)}
                  placeholder="Correct concept / takeaway..."
                />
              </>
            )}

            <Button
              className="w-full"
              onClick={async () => {
                if (!qText.trim()) return;
                await postAction({
                  action: 'log_practice_and_mistake',
                  subject_id: qSubjectId || null,
                  source: qSource.trim(),
                  question_text: qText.trim(),
                  difficulty: qDifficulty,
                  result: qResult,
                  mistake_reason: qResult === 'incorrect' ? mReason : undefined,
                  user_explanation: mExplanation.trim(),
                  correct_concept: mCorrectConcept.trim(),
                });
                setQText('');
                setMExplanation('');
                setMCorrectConcept('');
              }}
            >
              Save Entry
            </Button>
          </Card>

          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Mistake Patterns & Retest Queue</h2>
              {data.analytics.mistakePatterns.topReason && (
                <Badge tone="amber">
                  Top: {data.analytics.mistakePatterns.topReason.replace(/_/g, ' ')}
                </Badge>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {Object.entries(data.analytics.mistakePatterns.byReason).map(([k, count]) => (
                <div
                  key={k}
                  className="rounded-xl bg-[var(--arc-surface-muted)] p-2.5 text-xs"
                >
                  <div className="text-[var(--arc-text-muted)] capitalize">
                    {k.replace(/_/g, ' ')}
                  </div>
                  <div className="mt-0.5 text-base font-bold">{count}</div>
                </div>
              ))}
            </div>

            {data.mistakes.length === 0 ? (
              <p className="text-xs text-[var(--arc-text-muted)]">
                No mistakes logged yet.
              </p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {data.mistakes.map((m) => (
                  <div
                    key={m.id}
                    className="rounded-xl border border-[var(--arc-border)] p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Badge tone="amber">{m.reason.replace(/_/g, ' ')}</Badge>
                      {m.retested ? (
                        <Badge tone={m.retest_passed ? 'green' : 'red'}>
                          {m.retest_passed ? 'Retest Passed' : 'Needs Review'}
                        </Badge>
                      ) : (
                        <Badge tone="neutral">Pending Retest</Badge>
                      )}
                    </div>
                    <p className="text-xs font-medium">{m.question_summary}</p>
                    {m.correct_concept && (
                      <p className="text-xs text-[var(--arc-text-muted)]">
                        Concept: {m.correct_concept}
                      </p>
                    )}
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void postAction({ action: 'retest_mistake', id: m.id, passed: true })
                        }
                      >
                        Retest Passed
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void postAction({ action: 'retest_mistake', id: m.id, passed: false })
                        }
                      >
                        Missed Again
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ==================== MOCK TESTS TAB ==================== */}
      {tab === 'mocks' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="space-y-3">
              <h2 className="text-sm font-semibold">Record Mock Test</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <Input
                  value={mockName}
                  onChange={(e) => setMockName(e.target.value)}
                  placeholder="Mock Test Name (e.g., Allen FST 3)"
                />
                <Input
                  type="date"
                  value={mockDate}
                  onChange={(e) => setMockDate(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <Input
                  type="number"
                  inputMode="decimal"
                  value={mockTotal}
                  onChange={(e) => setMockTotal(e.target.value)}
                  placeholder="Marks Scored"
                />
                <Input
                  type="number"
                  inputMode="decimal"
                  value={mockMax}
                  onChange={(e) => setMockMax(e.target.value)}
                  placeholder="Max Marks (e.g., 300)"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <Input
                  type="number"
                  inputMode="numeric"
                  value={mockAttempted}
                  onChange={(e) => setMockAttempted(e.target.value)}
                  placeholder="Attempted"
                />
                <Input
                  type="number"
                  inputMode="numeric"
                  value={mockCorrect}
                  onChange={(e) => setMockCorrect(e.target.value)}
                  placeholder="Correct"
                />
                <Input
                  type="number"
                  inputMode="numeric"
                  value={mockTimeUsed}
                  onChange={(e) => setMockTimeUsed(e.target.value)}
                  placeholder="Mins Used"
                />
              </div>
              <Input
                value={mockSubjectLine}
                onChange={(e) => setMockSubjectLine(e.target.value)}
                placeholder="Optional subject line: Physics:72/100, Chemistry:68/100"
              />
              <Button
                className="w-full"
                onClick={async () => {
                  if (!mockName.trim() || !mockTotal || !mockMax) return;
                  const subjectResults = mockSubjectLine
                    .split(',')
                    .map((seg) => seg.trim())
                    .filter(Boolean)
                    .map((seg) => {
                      const [subj, scorePart] = seg.split(':');
                      const [obt, mx] = (scorePart || '0/100').split('/');
                      return {
                        subject_name: (subj || 'General').trim(),
                        marks_obtained: Number(obt) || 0,
                        max_marks: Number(mx) || 100,
                      };
                    });

                  await postAction({
                    action: 'create_mock_test',
                    name: mockName.trim(),
                    test_date: mockDate || data.todayStr,
                    total_marks: Number(mockTotal),
                    max_marks: Number(mockMax),
                    attempted_questions: mockAttempted ? Number(mockAttempted) : null,
                    correct_answers: mockCorrect ? Number(mockCorrect) : null,
                    time_used_minutes: mockTimeUsed ? Number(mockTimeUsed) : null,
                    subject_results: subjectResults,
                  });
                  setMockName('');
                  setMockTotal('');
                  setMockAttempted('');
                  setMockCorrect('');
                  setMockSubjectLine('');
                }}
              >
                Save Mock Test
              </Button>
            </Card>

            <Card className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">Score Progression</h2>
                <div className="flex gap-2">
                  {data.analytics.mockAnalytics.avgScorePercent !== null && (
                    <Badge tone="blue">
                      Avg {data.analytics.mockAnalytics.avgScorePercent}%
                    </Badge>
                  )}
                  {data.analytics.mockAnalytics.avgAccuracyPercent !== null && (
                    <Badge tone="green">
                      Acc {data.analytics.mockAnalytics.avgAccuracyPercent}%
                    </Badge>
                  )}
                </div>
              </div>
              {data.analytics.mockAnalytics.progression.length === 0 ? (
                <p className="py-8 text-center text-xs text-[var(--arc-text-muted)]">
                  Record a mock test to view real score and accuracy progression.
                </p>
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data.analytics.mockAnalytics.progression}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--arc-border)" />
                      <XAxis dataKey="testDate" tick={{ fontSize: 11, fill: 'var(--arc-text-muted)' }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: 'var(--arc-text-muted)' }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'var(--arc-surface)',
                          border: '1px solid var(--arc-border-strong)',
                          borderRadius: '4px',
                          color: 'var(--arc-text)',
                        }}
                      />
                      <Line
                        type="monotone"
                        dataKey="scorePercent"
                        name="Score %"
                        stroke="#FF6D1F"
                        strokeWidth={2.5}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
          </div>

          {data.analytics.mockAnalytics.progression.length > 0 && (
            <Card className="space-y-2.5">
              <h3 className="text-sm font-semibold">Recorded Mock Tests</h3>
              <div className="space-y-2">
                {data.analytics.mockAnalytics.progression.map((m) => (
                  <div
                    key={m.testId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--arc-border)] p-3 text-xs"
                  >
                    <div>
                      <span className="font-semibold">{m.name}</span>
                      <span className="ml-2 text-[var(--arc-text-muted)]">{m.testDate}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone="blue">
                        {m.totalMarks}/{m.maxMarks} ({m.scorePercent}%)
                      </Badge>
                      <Badge tone={m.accuracyPercent !== null ? 'green' : 'neutral'}>
                        {m.accuracyPercent !== null ? `Acc ${m.accuracyPercent}%` : 'Accuracy n/a'}
                      </Badge>
                      <button
                        type="button"
                        onClick={() => void deleteStudyItem('mock_tests', m.testId)}
                        className="text-[var(--arc-text-muted)] hover:text-[var(--arc-danger)] cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* ==================== FLASHCARDS & REPORTS TAB ==================== */}
      {tab === 'reports' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="space-y-3">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-[var(--arc-accent-text)]" />
              <h2 className="text-sm font-semibold">Flashcards & Active Recall</h2>
            </div>
            <Input
              value={fcFront}
              onChange={(e) => setFcFront(e.target.value)}
              placeholder="Front prompt or concept..."
            />
            <Textarea
              rows={2}
              value={fcBack}
              onChange={(e) => setFcBack(e.target.value)}
              placeholder="Answer / derivation..."
            />
            <Input
              value={fcFormula}
              onChange={(e) => setFcFormula(e.target.value)}
              placeholder="Optional formula (e.g., τ = Iα)"
            />
            <Button
              size="sm"
              onClick={async () => {
                if (!fcFront.trim() || !fcBack.trim()) return;
                await postAction({
                  action: 'create_flashcard',
                  front: fcFront.trim(),
                  back: fcBack.trim(),
                  formula: fcFormula.trim(),
                });
                setFcFront('');
                setFcBack('');
                setFcFormula('');
              }}
            >
              Add Flashcard
            </Button>

            <div className="space-y-2 pt-2">
              {data.flashcards.map((card) => {
                const flipped = Boolean(flippedIds[card.id]);
                return (
                  <div
                    key={card.id}
                    className="rounded-xl border border-[var(--arc-border)] p-3 space-y-2"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setFlippedIds((prev) => ({ ...prev, [card.id]: !flipped }))
                      }
                      className="w-full text-left cursor-pointer"
                    >
                      <div className="text-[11px] font-medium text-[var(--arc-accent-text)]">
                        {flipped ? 'Answer (tap to hide)' : 'Prompt (tap to reveal)'}
                      </div>
                      <div className="mt-1 text-sm font-medium">
                        {flipped ? card.back : card.front}
                      </div>
                      {flipped && card.formula && (
                        <div className="mt-1 font-mono text-xs text-[var(--arc-accent-text)]">
                          {card.formula}
                        </div>
                      )}
                    </button>
                    <div className="flex items-center justify-between text-[11px] text-[var(--arc-text-muted)]">
                      <span>Confidence {card.confidence}/5</span>
                      <div className="flex gap-1">
                        {[1, 3, 5].map((conf) => (
                          <button
                            key={conf}
                            type="button"
                            onClick={() =>
                              void postAction({
                                action: 'review_flashcard',
                                id: card.id,
                                confidence: conf,
                              })
                            }
                            className="rounded bg-[var(--arc-surface-elevated)] border border-[var(--arc-border)] px-2 py-1 hover:bg-[var(--arc-accent)] hover:text-[var(--arc-accent-ink)] cursor-pointer"
                          >
                            {conf === 1 ? 'Hard' : conf === 3 ? 'Good' : 'Easy'}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          <Card className="space-y-4">
            <div className="flex items-center gap-2">
              <RotateCcw className="h-4 w-4 text-[var(--arc-accent-text)]" />
              <h2 className="text-sm font-semibold">7-Day Study Hours (Target vs Actual)</h2>
            </div>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.analytics.dailyStudySeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--arc-border)" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--arc-text-muted)' }} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--arc-text-muted)' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--arc-surface)',
                      border: '1px solid var(--arc-border-strong)',
                      borderRadius: '4px',
                      color: 'var(--arc-text)',
                    }}
                  />
                  <Bar
                    dataKey="actualMinutes"
                    name="Actual Mins"
                    fill="#FF6D1F"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="space-y-2 border-t border-[var(--arc-border)] pt-3">
              <h3 className="text-xs font-semibold">Chapters Needing Attention</h3>
              {data.chapters.filter((c) => c.status === 'needs_revision' || c.confidence <= 2)
                .length === 0 ? (
                <p className="text-xs text-[var(--arc-text-muted)]">
                  No low-confidence or flagged chapters yet.
                </p>
              ) : (
                data.chapters
                  .filter((c) => c.status === 'needs_revision' || c.confidence <= 2)
                  .slice(0, 8)
                  .map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between rounded-xl bg-[var(--arc-surface-muted)]/60 px-3 py-2 text-xs"
                    >
                      <span>{c.name}</span>
                      <Badge tone="amber">Conf {c.confidence}/5</Badge>
                    </div>
                  ))
              )}
            </div>
          </Card>
        </div>
      )}

      {/* New Exam Modal */}
      <Modal
        open={examModalOpen}
        onClose={() => setExamModalOpen(false)}
        title="Add Exam Target"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!examName.trim()) return;
            await postAction({
              action: 'create_exam',
              name: examName.trim(),
              exam_date: examDate || null,
              target_score: examTarget ? Number(examTarget) : null,
              max_score: examMax ? Number(examMax) : null,
            });
            setExamName('');
            setExamDate('');
            setExamTarget('');
            setExamMax('');
            setExamModalOpen(false);
          }}
          className="space-y-3"
        >
          <Input
            value={examName}
            onChange={(e) => setExamName(e.target.value)}
            placeholder="Exam name (e.g., JEE Main Session 1)"
            required
          />
          <Input
            type="date"
            value={examDate}
            onChange={(e) => setExamDate(e.target.value)}
          />
          <div className="grid grid-cols-2 gap-2.5">
            <Input
              type="number"
              value={examTarget}
              onChange={(e) => setExamTarget(e.target.value)}
              placeholder="Target Score"
            />
            <Input
              type="number"
              value={examMax}
              onChange={(e) => setExamMax(e.target.value)}
              placeholder="Max Score"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setExamModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save Exam</Button>
          </div>
        </form>
      </Modal>

      <GoogleCalendarModals
        selectedEvent={gcal.selectedGoogleEvent}
        onCloseDetail={() => gcal.setSelectedGoogleEvent(null)}
        draft={gcal.googleDraft}
        onUpdateDraft={gcal.setGoogleDraft}
        deleteTarget={gcal.deleteGoogleTarget}
        onRequestDelete={(ev) => gcal.setDeleteGoogleTarget(ev)}
        onCloseDelete={() => gcal.setDeleteGoogleTarget(null)}
        calendars={gcal.calendars}
        writeGranted={gcal.writeGranted}
        timeZone={gcal.timeZone}
        onSuccess={gcal.loadGoogleCalendar}
        onError={(msg) => setError(msg)}
      />
    </div>
  );
}

export default function StudyPage() {
  return (
    <Suspense fallback={<LoadingCards count={3} />}>
      <StudyCenterInner />
    </Suspense>
  );
}
