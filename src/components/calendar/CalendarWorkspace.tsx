'use client';

import { browserSpeechAllowed, browserSpeechNotice, startBrowserSpeech } from '@/lib/ai/browser-speech';

import { ApprovalPayload } from '@/components/ApprovalPayload';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  ListTodo,
  MapPin,
  Mic,
  MicOff,
  Pencil,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { FormattedChatMessage } from '@/components/ai/FormattedChatMessage';
import {
  FloatingScheduleCalendar,
  type FloatingCalendarItem,
} from '@/components/calendar/FloatingScheduleCalendar';
import {
  GoogleCalendarModals,
  buildEditDraftFromEvent,
  type GoogleCalendarUiEvent,
} from '@/components/calendar/GoogleCalendarModals';
import {
  getCalendarColorHex,
  useGoogleCalendarData,
} from '@/components/calendar/useGoogleCalendarData';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  LoadingCards,
} from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import { ArcCompanion, type ArcCompanionState } from '@/components/brand/ArcCompanion';
import {
  addDaysToDateOnly,
  formatLocalDate,
  getTodayDateStr,
  getWeekBounds,
  parseDateOnly,
} from '@/lib/domain/calculations';
import {
  extractSpeechTranscripts,
  isVoiceShutdownCommand,
  VOICE_SESSION_ENDED_MESSAGE,
  type SpeechResultItemLike,
} from '@/lib/ai/voice-workflow';
import type { AiMessage, ContentItem, Revision, Task } from '@/lib/types';

type CalendarViewMode = 'month' | 'week' | 'day' | 'agenda';

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<SpeechResultItemLike> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

const CALENDAR_ASSISTANT_PROMPTS = [
  'What do I have scheduled today?',
  'Am I free tomorrow afternoon?',
  'Show my schedule for next week.',
  'What is my next meeting?',
  'Check my scheduling conflicts.',
];

function formatMonthHeading(dateStr: string): string {
  return parseDateOnly(dateStr).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });
}

function formatDayHeading(dateStr: string): string {
  return parseDateOnly(dateStr).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function CalendarWorkspace() {
  const { showToast } = useToast();
  const gcal = useGoogleCalendarData();

  const [view, setView] = useState<CalendarViewMode>('month');
  const [cursorDate, setCursorDate] = useState('');
  const [todayStr, setTodayStr] = useState('');
  const [selectedCalendarId, setSelectedCalendarId] = useState<string>('all');
  const [includeArcItems, setIncludeArcItems] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [revisions, setRevisions] = useState<Revision[]>([]); const [contentItems, setContentItems] = useState<ContentItem[]>([]);
  const [arcLoading, setArcLoading] = useState(true);
  const [oauthBusy, setOauthBusy] = useState(false);

  // Contextual Calendar Assistant state
  const [assistantInput, setAssistantInput] = useState('');
  const [assistantSending, setAssistantSending] = useState(false);
  const [assistantCompanionState, setAssistantCompanionState] = useState<ArcCompanionState>('idle');
  const assistantStateTimerRef = useRef<number | null>(null);
  const flashAssistantState = useCallback((next: ArcCompanionState) => {
    setAssistantCompanionState(next);
    if (assistantStateTimerRef.current !== null) {
      window.clearTimeout(assistantStateTimerRef.current);
    }
    assistantStateTimerRef.current = window.setTimeout(() => {
      setAssistantCompanionState('idle');
      assistantStateTimerRef.current = null;
    }, 2400);
  }, []);
  useEffect(() => {
    return () => {
      if (assistantStateTimerRef.current !== null) {
        window.clearTimeout(assistantStateTimerRef.current);
      }
    };
  }, []);
  const [assistantConvId, setAssistantConvId] = useState<string | null>(null);
  const [assistantMessages, setAssistantMessages] = useState<AiMessage[]>([]);
  const [clarifyByMsg, setClarifyByMsg] = useState<
    Record<string, Array<{ label: string; resolvedCommand: string }>>
  >({});
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState('');
  const [speechSupported, setSpeechSupported] = useState(false);
  const recRef = useRef<BrowserSpeechRecognition | null>(null);
  const recTokenRef = useRef(0);

  useEffect(() => {
    const t = window.setTimeout(() => {
      const today = getTodayDateStr(gcal.timeZone || 'Asia/Kolkata');
      setTodayStr(today);
      setCursorDate((prev) => prev || today);
    }, 0);
    return () => window.clearTimeout(t);
  }, [gcal.timeZone]);

  // Update fetched range dynamically when navigating months/weeks
  const visibleBounds = useMemo(() => {
    if (!cursorDate) return null;
    const dt = parseDateOnly(cursorDate);
    const startOfMonth = formatLocalDate(
      new Date(dt.getFullYear(), dt.getMonth(), 1, 0, 0, 0, 0)
    );
    const endOfMonth = formatLocalDate(
      new Date(dt.getFullYear(), dt.getMonth() + 1, 0, 0, 0, 0, 0)
    );
    return {
      from: addDaysToDateOnly(startOfMonth, -14),
      to: addDaysToDateOnly(endOfMonth, 21),
    };
  }, [cursorDate]);

  const { setDateRangeAndLoad } = gcal;
  useEffect(() => {
    if (visibleBounds) {
      setDateRangeAndLoad(visibleBounds.from, visibleBounds.to);
    }
  }, [setDateRangeAndLoad, visibleBounds]);

  const loadArcItems = useCallback(async () => {
    setArcLoading(true);
    try {
      const [tRes, sRes, cRes] = await Promise.all([fetch('/api/tasks'), fetch('/api/study'), fetch('/api/content')]); if (cRes.ok) { const cJson = (await cRes.json().catch(() => ({}))) as { items?: ContentItem[] }; setContentItems(cJson.items || []); }
      if (tRes.ok) {
        const tJson = (await tRes.json().catch(() => ({}))) as { tasks?: Task[] };
        setTasks(tJson.tasks || []);
      }
      if (sRes.ok) {
        const sJson = (await sRes.json().catch(() => ({}))) as { revisions?: Revision[] };
        setRevisions(sJson.revisions || []);
      }
    } finally {
      setArcLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void loadArcItems(), 0);
    const onUpdated = () => {
      void loadArcItems();
    };
    window.addEventListener('arc:data-updated', onUpdated);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('arc:data-updated', onUpdated);
    };
  }, [loadArcItems]);

  useEffect(() => {
    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    if (typeof window !== 'undefined' && (w.SpeechRecognition || w.webkitSpeechRecognition)) {
      queueMicrotask(() => setSpeechSupported(true));
    }
    return () => {
      recTokenRef.current += 1;
      const rec = recRef.current;
      recRef.current = null;
      if (rec) {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        try {
          if (typeof rec.abort === 'function') rec.abort();
          else rec.stop();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const stopAssistantMic = useCallback(() => {
    recTokenRef.current += 1;
    const rec = recRef.current;
    recRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        if (typeof rec.abort === 'function') rec.abort();
        else rec.stop();
      } catch {
        // ignore
      }
    }
    setVoiceListening(false);
  }, []);

  const startIncrementalOAuth = async (bundle: 'calendar' | 'calendar_read') => {
    if (oauthBusy) return;
    setOauthBusy(true);
    try {
      const res = await fetch(
        `/api/integrations/google/connect?scope=${encodeURIComponent(
          bundle
        )}&mode=${gcal.connected ? 'incremental' : 'connect'}&returnTo=%2Fcalendar&format=json`
      );
      const json = (await res.json().catch(() => ({}))) as { authUrl?: string; error?: string };
      if (!res.ok || !json.authUrl) {
        showToast({
          title: 'Cannot start Google authorization',
          description: json.error || 'Verify Google OAuth & encryption configuration in Settings.',
          tone: 'red',
        });
        return;
      }
      window.location.assign(json.authUrl);
    } finally {
      setOauthBusy(false);
    }
  };

  const filteredGoogleEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return gcal.googleEvents.filter((ev) => {
      if (selectedCalendarId !== 'all' && ev.googleCalendarId !== selectedCalendarId) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        ev.summary,
        ev.description,
        ev.location,
        ev.calendarName || '',
        ev.organizerEmail,
        ev.organizerDisplayName,
        ...(ev.attendees || []).flatMap((a) => [a.email, a.displayName || '']),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [gcal.googleEvents, searchQuery, selectedCalendarId]);

  const filteredArcDeadlines = useMemo(() => {
    if (!includeArcItems || (selectedCalendarId !== 'all' && selectedCalendarId !== 'arc-local')) {
      return [];
    }
    const q = searchQuery.trim().toLowerCase();
    const combined = [
      ...tasks
        .filter((t) => t.due_date && t.status !== 'done')
        .map((t) => ({
          id: `task-${t.id}`,
          kind: 'Task' as const,
          title: t.title,
          date: t.due_date!,
          subtitle: t.priority.toUpperCase(),
        })),
      ...revisions
        .filter((r) => r.status !== 'completed')
        .map((r) => ({
          id: `rev-${r.id}`,
          kind: 'Revision' as const,
          title: r.title,
          date: r.due_date,
          subtitle: 'Study revision',
        })),
    ];
    if (!q) return combined;
    return combined.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.kind.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q)
    );
  }, [includeArcItems, revisions, searchQuery, selectedCalendarId, tasks]);

  const floatingCalendarItems = useMemo<FloatingCalendarItem[]>(() => {
    const out: FloatingCalendarItem[] = [];
    for (const ev of filteredGoogleEvents) {
      out.push({
        id: `gcal-${ev.occurrenceId}`,
        kind: 'google',
        title: ev.summary,
        date: ev.startDate,
        hour: ev.isAllDay ? 8 : ev.startHour,
        timeLabel: ev.timeLabel,
        subtitle: ev.location || ev.calendarName || 'Google Calendar',
        tone: 'indigo',
        isAllDay: ev.isAllDay,
        isRecurring: ev.isRecurring,
        calendarName: ev.calendarName,
        location: ev.location,
        eventRecordId: ev.eventRecordId,
      });
    }
    if (includeArcItems && (selectedCalendarId === 'all' || selectedCalendarId === 'arc-local')) {
      const q = searchQuery.trim().toLowerCase();
      for (const t of tasks) {
        if (!t.due_date || t.status === 'done') continue;
        if (q && !`${t.title} task ${t.priority}`.toLowerCase().includes(q)) continue;
        const startHour = t.start_time ? Number(t.start_time.split(':')[0]) : 12;
        const h = Number.isFinite(startHour) ? startHour : 12;
        const formattedHour = `${h > 12 ? h - 12 : h === 0 ? 12 : h}:00 ${h >= 12 ? 'PM' : 'AM'}`;
        const timeLabel =
          t.start_time && t.end_time
            ? `${t.start_time} – ${t.end_time} · ${t.priority}`
            : `${formattedHour} · ${t.priority}`;
        out.push({
          id: `task-${t.id}`,
          kind: 'task',
          title: t.title,
          date: t.due_date,
          hour: h,
          timeLabel,
          subtitle: t.priority.toUpperCase(),
          priority: t.priority,
          completed: false,
          tone: t.priority === 'urgent' ? 'rose' : 'sky',
        });
      }
      for (const r of revisions) {
        if (r.status === 'completed') continue;
        if (q && !`${r.title} revision study`.toLowerCase().includes(q)) continue;
        out.push({
          id: `rev-${r.id}`,
          kind: 'revision',
          title: r.title,
          date: r.due_date,
          hour: 18,
          timeLabel: '6:00 PM · revision',
          subtitle: 'Study revision',
          tone: 'yellow',
        });
      }
    }
    if (includeArcItems && (selectedCalendarId === 'all' || selectedCalendarId === 'arc-local')) { const q2 = searchQuery.trim().toLowerCase(); for (const ep of contentItems) { if (ep.stage === 'published') continue; if (ep.recording_date && (!q2 || `${ep.title} ${ep.series} recording content`.toLowerCase().includes(q2))) { out.push({ id: `content-rec-${ep.id}`, kind: 'task', title: `Shoot: ${ep.title}`, date: ep.recording_date, hour: 14, timeLabel: '2:00 PM · recording', subtitle: `${ep.series} · Content Studio`, tone: 'indigo' }); } if (ep.publish_date && (!q2 || `${ep.title} ${ep.series} publish content`.toLowerCase().includes(q2))) { out.push({ id: `content-pub-${ep.id}`, kind: 'task', title: `Publish: ${ep.title}`, date: ep.publish_date, hour: 17, timeLabel: '5:00 PM · publish', subtitle: `${ep.series} · Content Studio`, tone: 'rose' }); } } }
    return out;
  }, [contentItems, filteredGoogleEvents, includeArcItems, revisions, searchQuery, selectedCalendarId, tasks]);

  const handleFloatingSelect = useCallback(
    (item: FloatingCalendarItem) => {
      if (item.kind === 'google' && item.eventRecordId) {
        const found = filteredGoogleEvents.find(
          (ev) => ev.eventRecordId === item.eventRecordId && ev.startDate === item.date
        ) || filteredGoogleEvents.find((ev) => ev.eventRecordId === item.eventRecordId);
        if (found) gcal.setSelectedGoogleEvent(found);
      }
    },
    [filteredGoogleEvents, gcal]
  );

  const handleFloatingReschedule = useCallback(
    async (item: FloatingCalendarItem, newDate: string) => {
      if (item.kind === 'google') {
        gcal.requestGoogleReschedule(item, newDate);
        return;
      }
      if (item.kind === 'task' && item.id.startsWith('content-rec-')) { const rawId = item.id.replace(/^content-rec-/, ''); const res = await fetch(`/api/content/${encodeURIComponent(rawId)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recording_date: newDate }) }); if (res.ok) { showToast({ title: 'Recording moved', description: `${item.title} → ${newDate}`, tone: 'green' }); window.dispatchEvent(new CustomEvent('arc:data-updated')); await loadArcItems(); } return; } if (item.kind === 'task' && item.id.startsWith('content-pub-')) { const rawId = item.id.replace(/^content-pub-/, ''); const res = await fetch(`/api/content/${encodeURIComponent(rawId)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ publish_date: newDate }) }); if (res.ok) { showToast({ title: 'Publish date moved', description: `${item.title} → ${newDate}`, tone: 'green' }); window.dispatchEvent(new CustomEvent('arc:data-updated')); await loadArcItems(); } return; } if (item.kind === 'task') {
        const rawId = item.id.replace(/^task-/, '');
        const res = await fetch(`/api/tasks/${rawId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ due_date: newDate }),
        });
        if (res.ok) {
          showToast({ title: 'Task rescheduled', description: `${item.title} → ${newDate}`, tone: 'green' });
          window.dispatchEvent(new CustomEvent('arc:data-updated'));
          await loadArcItems();
        }
      } else if (item.kind === 'revision') {
        const rawId = item.id.replace(/^rev-/, '');
        const res = await fetch('/api/study', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'update_revision', id: rawId, due_date: newDate }),
        });
        if (res.ok) {
          showToast({ title: 'Revision moved', description: `${item.title} → ${newDate}`, tone: 'green' });
          window.dispatchEvent(new CustomEvent('arc:data-updated'));
          await loadArcItems();
        }
      }
    },
    [gcal, loadArcItems, showToast]
  );

  const weekBounds = useMemo(
    () => (cursorDate ? getWeekBounds(cursorDate) : { start: '', end: '' }),
    [cursorDate]
  );

  const eventsByDate = useMemo(() => {
    const map = new Map<string, GoogleCalendarUiEvent[]>();
    for (const ev of filteredGoogleEvents) {
      const start = parseDateOnly(ev.startDate);
      const end = parseDateOnly(ev.endDate >= ev.startDate ? ev.endDate : ev.startDate);
      for (
        let cur = new Date(start);
        cur <= end && cur.getTime() - start.getTime() <= 31 * 86400000;
        cur.setDate(cur.getDate() + 1)
      ) {
        const key = formatLocalDate(cur);
        const list = map.get(key) || [];
        list.push(ev);
        map.set(key, list);
      }
    }
    return map;
  }, [filteredGoogleEvents]);

  const arcByDate = useMemo(() => {
    const map = new Map<string, typeof filteredArcDeadlines>();
    for (const item of filteredArcDeadlines) {
      const list = map.get(item.date) || [];
      list.push(item);
      map.set(item.date, list);
    }
    return map;
  }, [filteredArcDeadlines]);

  const agendaGroups = useMemo(() => {
    if (!cursorDate) return [];
    const from = cursorDate;
    const to = addDaysToDateOnly(cursorDate, 29);
    const groups: Array<{
      date: string;
      events: GoogleCalendarUiEvent[];
      arcItems: typeof filteredArcDeadlines;
    }> = [];
    for (let i = 0; i < 30; i += 1) {
      const d = addDaysToDateOnly(from, i);
      if (d > to) break;
      const evs = eventsByDate.get(d) || [];
      const arc = arcByDate.get(d) || [];
      if (evs.length > 0 || arc.length > 0) {
        groups.push({ date: d, events: evs, arcItems: arc });
      }
    }
    return groups;
  }, [arcByDate, cursorDate, eventsByDate]);

  const navigate = (dir: -1 | 1) => {
    if (view === 'day') {
      setCursorDate((d) => addDaysToDateOnly(d, dir));
    } else if (view === 'week') {
      setCursorDate((d) => addDaysToDateOnly(d, dir * 7));
    } else if (view === 'agenda') {
      setCursorDate((d) => addDaysToDateOnly(d, dir * 14));
    } else {
      const dt = parseDateOnly(cursorDate);
      const next = new Date(dt.getFullYear(), dt.getMonth() + dir, 1, 0, 0, 0, 0);
      setCursorDate(formatLocalDate(next));
    }
  };

  // Contextual ARC Calendar Assistant calls
  const sendAssistantPrompt = useCallback(
    async (rawText?: string) => {
      const msgText = (rawText ?? assistantInput).trim();
      if (!msgText || assistantSending) return;

      if (isVoiceShutdownCommand(msgText)) {
        stopAssistantMic();
        setVoiceNotice(VOICE_SESSION_ENDED_MESSAGE);
        flashAssistantState('success');
        if (!rawText) setAssistantInput('');
        return;
      }

      setAssistantSending(true);
      setVoiceNotice('');
      try {
        const res = await fetch('/api/ai/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            conversationId: assistantConvId,
            message: msgText,
            newChat: !assistantConvId,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          error?: string;
          conversationId?: string;
          userMessage?: AiMessage;
          assistantMessage?: AiMessage;
          clarificationOptions?: Array<{ label: string; resolvedCommand: string }>;
        };
        if (!res.ok || !json.assistantMessage) {
          flashAssistantState('error');
          showToast({
            title: 'ARC Calendar assistant error',
            description: json.error || 'Could not process calendar command.',
            tone: 'red',
          });
          return;
        }
        if (!rawText) setAssistantInput('');
        if (json.conversationId) setAssistantConvId(json.conversationId);
        setAssistantMessages((prev) => [
          ...prev,
          ...(json.userMessage ? [json.userMessage] : []),
          json.assistantMessage!,
        ]);
        if (json.clarificationOptions && json.clarificationOptions.length > 0) {
          setClarifyByMsg((prev) => ({
            ...prev,
            [json.assistantMessage!.id]: json.clarificationOptions!,
          }));
        }
      } finally {
        setAssistantSending(false);
      }
    },
    [assistantConvId, assistantInput, assistantSending, flashAssistantState, showToast, stopAssistantMic]
  );

  const handleAssistantActionDecision = async (
    messageId: string,
    decision: 'confirm' | 'reject'
  ) => {
    const res = await fetch('/api/ai/actions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId, decision }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      error?: string;
      result?: string;
      message?: AiMessage;
    };
    if (!res.ok) {
      showToast({
        title: 'Calendar action blocked',
        description: json.error || 'Action could not be completed.',
        tone: 'red',
      });
      return;
    }
    setAssistantMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? { ...m, action_status: decision === 'confirm' ? 'confirmed' : 'rejected' }
          : m
      )
    );
    showToast({
      title: decision === 'confirm' ? 'Google Calendar updated' : 'Change cancelled',
      description: json.result || 'Done.',
      tone: decision === 'confirm' ? 'green' : 'neutral',
    });
    if (decision === 'confirm') {
      await Promise.all([gcal.loadGoogleCalendar(), loadArcItems()]);
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
    }
  };

  const toggleAssistantVoice = () => {
    if (voiceListening) {
      stopAssistantMic();
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    if (!browserSpeechAllowed()) { setVoiceNotice(browserSpeechNotice); return; }
    const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechCtor) {
      setVoiceNotice('Voice recognition is unavailable in this browser.');
      return;
    }

    stopAssistantMic();
    setVoiceNotice('');
    const token = ++recTokenRef.current;
    try {
      const rec = new SpeechCtor();
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang = 'en-IN';
      let done = false;

      rec.onresult = (ev) => {
        if (done || token !== recTokenRef.current) return;
        const { finalText, hasFinal } = extractSpeechTranscripts(ev.results);
        if (!hasFinal) return;
        done = true;
        stopAssistantMic();
        if (isVoiceShutdownCommand(finalText)) {
          setVoiceNotice(VOICE_SESSION_ENDED_MESSAGE);
          return;
        }
        void sendAssistantPrompt(finalText);
      };
      rec.onerror = () => {
        if (token !== recTokenRef.current) return;
        setVoiceListening(false);
      };
      rec.onend = () => {
        if (token !== recTokenRef.current) return;
        recRef.current = null;
        setVoiceListening(false);
      };
      recRef.current = rec;
      startBrowserSpeech(rec);
      setVoiceListening(true);
    } catch {
      setVoiceListening(false);
      setVoiceNotice('Unable to access microphone.');
    }
  };

  const selectedEvent = gcal.selectedGoogleEvent;
  const selectedEventCalColor = selectedEvent
    ? gcal.calendarColorsById[selectedEvent.googleCalendarId] || '#3B82F6'
    : '#3B82F6';

  if (!cursorDate) {
    return <LoadingCards count={4} />;
  }

  return (
    <div className="space-y-5 min-w-0">
      {/* Executive Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-editorial text-3xl sm:text-4xl font-medium tracking-tight">
              Calendar
            </h1>
            <Badge tone="neutral">{gcal.timeZone}</Badge>
            {gcal.offline && (
              <Badge tone="amber" withStatusIcon>
                <WifiOff className="h-3 w-3 mr-1 inline" /> Offline Cache
              </Badge>
            )}
          </div>
          <p className="text-xs sm:text-sm text-[var(--arc-text-secondary)] mt-0.5">
            Unified Google Calendar &amp; ARC schedule · Shared across Plan, Study, and ARC Intelligence
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {gcal.connected && gcal.syncGranted && (
            <Button
              size="sm"
              variant="secondary"
              loading={gcal.syncing}
              disabled={gcal.offline}
              onClick={() => void gcal.syncGoogleCalendar()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {gcal.syncing ? 'Syncing…' : 'Sync Calendar'}
            </Button>
          )}
          {gcal.writeGranted && (
            <Button
              size="sm"
              onClick={() => gcal.openCreateGoogleModal(cursorDate)}
            >
              <Plus className="h-3.5 w-3.5" /> New Event
            </Button>
          )}
        </div>
      </div>

      {/* Google OAuth Connection / Incremental Permission Banner */}
      {(!gcal.connected || !gcal.syncGranted || !gcal.fullEventsGranted) && (
        <Card className="border-[var(--arc-accent)]/35 bg-[var(--arc-surface-elevated)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--arc-text)]">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--arc-accent-text)]" />
              {!gcal.connected
                ? 'Connect Google Calendar'
                : !gcal.syncGranted
                  ? 'Calendar List Permission Needed (`calendar.calendarlist.readonly`)'
                  : 'Upgrade to Full Calendar Events Access (`calendar.events`)'}
            </div>
            <p className="text-xs text-[var(--arc-text-secondary)]">
              {!gcal.connected
                ? 'Link your Google account incrementally to sync calendars and approve AI-assisted scheduling.'
                : !gcal.syncGranted
                  ? 'Grant `calendar.calendarlist.readonly` incrementally without disconnecting to list and sync your calendars.'
                  : 'Upgrade incrementally to `calendar.events` + `calendar.calendarlist.readonly` so ARC can sync & manage events across all calendars you can access.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              size="sm"
              loading={oauthBusy}
              onClick={() => void startIncrementalOAuth('calendar')}
            >
              {!gcal.connected
                ? 'Connect Google Calendar'
                : !gcal.syncGranted
                  ? 'Grant Calendar List Sync'
                  : 'Upgrade Calendar Scope'}
            </Button>
            <Link href="/settings">
              <Button size="sm" variant="secondary">
                Settings
              </Button>
            </Link>
          </div>
        </Card>
      )}

      {/* Error / Offline Status Strip */}
      {gcal.calError && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--arc-danger)]/40 bg-[var(--arc-danger-soft)] px-4 py-2.5 text-xs text-[var(--arc-danger)] flex flex-wrap items-center justify-between gap-2"
        >
          <span>{gcal.calError}</span>
          {gcal.syncGranted && (
            <Button size="sm" variant="secondary" onClick={() => void gcal.syncGoogleCalendar()}>
              Retry Sync
            </Button>
          )}
        </div>
      )}

      {/* Navigation, View Switcher, Date Picker, Calendar Selector & Search */}
      <Card className="space-y-3 p-3.5 sm:p-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          {/* Date Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)] p-0.5">
              <button
                type="button"
                aria-label="Previous period"
                onClick={() => navigate(-1)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)] cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setCursorDate(todayStr)}
                className="px-3 py-1 text-xs font-semibold text-[var(--arc-text)] hover:text-[var(--arc-accent-text)] cursor-pointer"
              >
                Today
              </button>
              <button
                type="button"
                aria-label="Next period"
                onClick={() => navigate(1)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)] cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <h2 className="font-editorial text-lg sm:text-xl font-medium text-[var(--arc-text)] min-w-0">
              {view === 'day'
                ? formatDayHeading(cursorDate)
                : view === 'week'
                  ? `${weekBounds.start} – ${weekBounds.end}`
                  : formatMonthHeading(cursorDate)}
            </h2>

            <Input
              type="date"
              aria-label="Jump to date"
              value={cursorDate}
              onChange={(e) => {
                if (e.target.value) setCursorDate(e.target.value);
              }}
              className="w-auto min-h-[36px] py-1 text-xs"
            />
          </div>

          {/* View Mode & Search */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
            <div
              role="group"
              aria-label="Calendar views"
              className="inline-flex rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)] p-1 self-start"
            >
              {(['month', 'week', 'day', 'agenda'] as CalendarViewMode[]).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => setView(v)}
                  className={`rounded-full px-3 py-1 text-xs font-medium capitalize transition-colors cursor-pointer ${
                    view === v
                      ? 'bg-[var(--arc-accent)] text-[var(--arc-accent-ink)]'
                      : 'text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)]'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>

            <div className="relative flex-1 sm:w-64 min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--arc-text-muted)]" />
              <Input
                type="search"
                aria-label="Search calendar events"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search title, attendee, location..."
                className="pl-8 min-h-[36px] py-1.5 text-xs"
              />
            </div>
          </div>
        </div>

        {/* Color-Coded Calendar Selector & Sync Timestamp */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--arc-border)] pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedCalendarId('all')}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                selectedCalendarId === 'all'
                  ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-text)]'
                  : 'border-[var(--arc-border)] text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)]'
              }`}
            >
              All Calendars ({gcal.calendars.length})
            </button>

            {gcal.calendars.map((cal, idx) => {
              const hex = getCalendarColorHex(cal, idx);
              const active = selectedCalendarId === cal.google_calendar_id;
              return (
                <button
                  key={cal.id}
                  type="button"
                  onClick={() =>
                    setSelectedCalendarId(active ? 'all' : cal.google_calendar_id)
                  }
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                    active
                      ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-text)]'
                      : 'border-[var(--arc-border)] text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)]'
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: hex }}
                  />
                  <span className="truncate max-w-[140px]">{cal.summary}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setIncludeArcItems((v) => !v)}
              aria-pressed={includeArcItems}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                includeArcItems
                  ? 'border-[#3F9E6E]/55 bg-[#3F9E6E]/15 text-[var(--arc-text)]'
                  : 'border-[var(--arc-border)] text-[var(--arc-text-muted)]'
              }`}
            >
              <ListTodo className="h-3 w-3 text-[#3F9E6E]" />
              ARC Tasks &amp; Revisions
            </button>
          </div>

          <span className="arc-mono text-[10px] text-[var(--arc-text-muted)]">
            {gcal.lastSyncedAt
              ? `Synced ${new Date(gcal.lastSyncedAt).toLocaleString()}`
              : gcal.connected
                ? 'Not synced yet'
                : 'Local ARC schedule'}
          </span>
        </div>
      </Card>

      {/* Main Split Workspace: Calendar Grid (Left 8 cols) + Details Panel & ARC Assistant (Right 4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start min-w-0">
        {/* Main Calendar Canvas */}
        <div className="lg:col-span-8 min-w-0">
          {(gcal.calLoading || arcLoading) &&
          filteredGoogleEvents.length === 0 &&
          filteredArcDeadlines.length === 0 ? (
            <LoadingCards count={3} />
          ) : view !== 'agenda' ? (
            <FloatingScheduleCalendar
              key={view}
              items={floatingCalendarItems}
              defaultView={view}
              cursorDate={cursorDate}
              onCursorDateChange={setCursorDate}
              hideToolbarNav
              hideSyncBanner
              title="Unified Schedule"
              loading={gcal.calLoading || arcLoading}
              onSelectItem={handleFloatingSelect}
              onReschedule={handleFloatingReschedule}
              onQuickAdd={
                gcal.writeGranted ? (d) => gcal.openCreateGoogleModal(d) : undefined
              }
              syncState={{
                connected: gcal.connected,
                readGranted: gcal.readGranted,
                syncGranted: gcal.syncGranted,
                writeGranted: gcal.writeGranted,
                syncing: gcal.syncing,
                lastSyncedAt: gcal.lastSyncedAt,
                error: gcal.calError,
                onSync: () => void gcal.syncGoogleCalendar(),
                onNewGoogleEvent: gcal.writeGranted ? gcal.openCreateGoogleModal : undefined,
              }}
            />
          ) : (
            /* Agenda / List View */
            <Card className="space-y-4">
              {agendaGroups.length === 0 ? (
                <EmptyState
                  icon={<CalendarIcon className="h-5 w-5" />}
                  title={
                    searchQuery
                      ? `No events matching "${searchQuery}"`
                      : 'No upcoming events in the next 30 days'
                  }
                  description={
                    gcal.syncGranted
                      ? 'Sync Google Calendar or create a new event to populate your agenda.'
                      : 'Connect Google Calendar above or add ARC tasks with due dates.'
                  }
                  action={
                    gcal.writeGranted ? (
                      <Button size="sm" onClick={() => gcal.openCreateGoogleModal(cursorDate)}>
                        <Plus className="h-3.5 w-3.5" /> Schedule Event
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                agendaGroups.map((group) => (
                  <div key={group.date} className="space-y-2">
                    <div className="flex items-center justify-between border-b border-[var(--arc-border)] pb-1">
                      <span className="text-xs font-semibold uppercase tracking-wider text-[var(--arc-text)]">
                        {formatDayHeading(group.date)}
                        {group.date === todayStr ? ' · Today' : ''}
                      </span>
                      <span className="arc-mono text-[10px] text-[var(--arc-text-muted)]">
                        {group.events.length + group.arcItems.length} item(s)
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {group.events.map((ev) => {
                        const hex = gcal.calendarColorsById[ev.googleCalendarId] || '#3B82F6';
                        return (
                          <button
                            key={`${group.date}-${ev.occurrenceId}`}
                            type="button"
                            onClick={() => gcal.setSelectedGoogleEvent(ev)}
                            className="w-full text-left rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 hover:border-[var(--arc-accent)] transition-colors cursor-pointer flex items-start justify-between gap-3"
                            style={{ borderLeftWidth: '4px', borderLeftColor: hex }}
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="text-sm font-semibold text-[var(--arc-text)] truncate">
                                {ev.summary}
                              </div>
                              <div className="text-xs text-[var(--arc-text-secondary)]">
                                {ev.timeLabel}
                                {ev.endTimeLabel ? ` – ${ev.endTimeLabel}` : ''}
                                {ev.location ? ` · ${ev.location}` : ''}
                              </div>
                              {ev.attendees && ev.attendees.length > 0 && (
                                <div className="text-[11px] text-[var(--arc-text-muted)] truncate">
                                  Attendees: {ev.attendees.map((a) => a.displayName || a.email).join(', ')}
                                </div>
                              )}
                            </div>
                            <div className="flex flex-col items-end gap-1 shrink-0">
                              <Badge tone="neutral">{ev.calendarName || 'Calendar'}</Badge>
                              {ev.isRecurring && <Badge tone="amber">Recurring</Badge>}
                            </div>
                          </button>
                        );
                      })}
                      {group.arcItems.map((item) => (
                        <div
                          key={`${group.date}-${item.id}`}
                          className="rounded-xl border border-[#3F9E6E]/35 bg-[#3F9E6E]/10 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="font-medium truncate">{item.title}</span>
                          <Badge tone="green">{item.kind}</Badge>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </Card>
          )}
        </div>

        {/* Right Sidebar: Event Details Panel + Contextual ARC Calendar Assistant */}
        <div className="lg:col-span-4 space-y-4 min-w-0">
          {/* Persistent Event Details Panel */}
          <Card data-testid="calendar-detail-panel" className="space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--arc-border)] pb-2.5">
              <div className="arc-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
                Event Details
              </div>
              {selectedEvent && (
                <button
                  type="button"
                  onClick={() => gcal.setSelectedGoogleEvent(null)}
                  aria-label="Clear selected event"
                  className="text-xs text-[var(--arc-text-muted)] hover:text-[var(--arc-text)] cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            {selectedEvent ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-3 w-3 rounded-full shrink-0"
                      style={{ backgroundColor: selectedEventCalColor }}
                    />
                    <span className="text-xs font-medium text-[var(--arc-text-secondary)]">
                      {selectedEvent.calendarName || selectedEvent.googleCalendarId}
                    </span>
                  </div>
                  <h3 className="font-editorial text-xl font-medium text-[var(--arc-text)] break-words">
                    {selectedEvent.summary}
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge tone={selectedEvent.status === 'tentative' ? 'amber' : 'green'}>
                      {selectedEvent.status}
                    </Badge>
                    {selectedEvent.isRecurring && (
                      <Badge tone="neutral">
                        <Repeat className="h-3 w-3 mr-1 inline" /> Recurring
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5 text-xs text-[var(--arc-text-secondary)]">
                  <div className="flex items-center gap-2">
                    <CalendarIcon className="h-3.5 w-3.5 text-[var(--arc-accent-text)] shrink-0" />
                    <span>
                      {selectedEvent.startDate}
                      {selectedEvent.endDate > selectedEvent.startDate
                        ? ` – ${selectedEvent.endDate}`
                        : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Clock className="h-3.5 w-3.5 text-[var(--arc-accent-text)] shrink-0" />
                    <span>
                      {selectedEvent.timeLabel}
                      {selectedEvent.endTimeLabel ? ` – ${selectedEvent.endTimeLabel}` : ''} ·{' '}
                      {selectedEvent.eventTimeZone}
                    </span>
                  </div>
                  {selectedEvent.location && (
                    <div className="flex items-center gap-2">
                      <MapPin className="h-3.5 w-3.5 text-[var(--arc-accent-text)] shrink-0" />
                      <span className="break-words">{selectedEvent.location}</span>
                    </div>
                  )}
                </div>

                {selectedEvent.description && (
                  <div className="rounded-lg border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-2.5 text-xs text-[var(--arc-text-secondary)] whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
                    {selectedEvent.description}
                  </div>
                )}

                {selectedEvent.attendees && selectedEvent.attendees.length > 0 && (
                  <div className="space-y-1">
                    <p className="flex items-center gap-1.5 text-xs font-semibold">
                      <Users className="h-3.5 w-3.5" /> Attendees ({selectedEvent.attendees.length})
                    </p>
                    <div className="max-h-28 overflow-y-auto space-y-1 text-[11px]">
                      {selectedEvent.attendees.map((att, idx) => (
                        <div
                          key={`${att.email}-${idx}`}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="truncate">
                            {att.displayName && att.displayName !== att.email
                              ? `${att.displayName} (${att.email})`
                              : att.email || att.displayName}
                          </span>
                          <span className="font-mono text-[10px] text-[var(--arc-text-muted)] shrink-0">
                            {att.responseStatus || 'invited'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--arc-border)]">
                  {selectedEvent.htmlLink ? (
                    <a
                      href={selectedEvent.htmlLink}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[var(--arc-accent-text)] hover:underline"
                    >
                      Google Calendar <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : (
                    <span className="text-[11px] text-[var(--arc-text-muted)]">
                      {selectedEvent.sourceAttribution}
                    </span>
                  )}

                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!gcal.writeGranted}
                      onClick={() =>
                        gcal.setGoogleDraft(buildEditDraftFromEvent(selectedEvent, gcal.timeZone))
                      }
                    >
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={!gcal.writeGranted}
                      onClick={() => gcal.setDeleteGoogleTarget(selectedEvent)}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2 py-2 text-xs text-[var(--arc-text-secondary)]">
                <p>Select any calendar event to inspect details, attendees, location, or edit/delete it safely.</p>
                <p className="text-[11px] text-[var(--arc-text-muted)]">
                  Selected day: <strong>{cursorDate}</strong> · {(eventsByDate.get(cursorDate) || []).length} event(s)
                </p>
              </div>
            )}
          </Card>

          {/* Contextual ARC Calendar Assistant */}
          <section
            data-testid="calendar-assistant-panel"
            className="rounded-2xl border border-[#2C2C32] bg-[#0B0B0D] text-[#FAF3E1] p-4 space-y-3 shadow-lg min-w-0"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ArcCompanion
                  state={assistantSending ? 'thinking' : assistantCompanionState}
                  className="h-7 w-7"
                />
                <span className="text-sm font-semibold">ARC Calendar Assistant</span>
              </div>
              {assistantMessages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setAssistantMessages([]);
                    setAssistantConvId(null);
                  }}
                  className="text-[11px] text-[#A39E93] hover:text-[#FAF3E1] cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            {assistantMessages.length === 0 ? (
              <div className="space-y-2">
                <p className="text-xs text-[#A39E93]">
                  Ask about real synced schedules, free windows, conflicts, or request changes with approval previews.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {CALENDAR_ASSISTANT_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={assistantSending}
                      onClick={() => void sendAssistantPrompt(q)}
                      className="rounded-full border border-[#2E2E36] bg-[#16161B] px-2.5 py-1 text-[11px] text-[#F5E7C6] hover:border-[#FF6D1F] cursor-pointer text-left"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto space-y-2.5 pr-1">
                {assistantMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col gap-1.5 ${
                      m.role === 'user' ? 'items-end' : 'items-start'
                    }`}
                  >
                    {m.role === 'user' ? (
                      <div className="max-w-[90%] rounded-xl bg-[#FF6D1F] px-3 py-2 text-xs font-medium text-[#222222] break-words">
                        {m.content}
                      </div>
                    ) : (
                      <div className="w-full rounded-xl border border-[#2C2C34] bg-[#16161B] p-3 text-xs text-[#FAF3E1]">
                        <FormattedChatMessage content={m.content} />
                      </div>
                    )}

                    {clarifyByMsg[m.id] && clarifyByMsg[m.id].length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {clarifyByMsg[m.id].map((opt) => (
                          <button
                            key={`${m.id}-${opt.label}`}
                            type="button"
                            disabled={assistantSending}
                            onClick={() => void sendAssistantPrompt(opt.resolvedCommand)}
                            className="rounded-full border border-[#FF6D1F]/45 bg-[#1C1C22] px-2.5 py-1 text-[11px] text-[#FAF3E1] hover:border-[#FF6D1F] cursor-pointer"
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {m.pending_action && (
                      <div className="w-full rounded-xl border border-[#FF6D1F]/45 bg-[#19191E] p-3 space-y-2">
                        <div className="arc-mono text-[10px] uppercase tracking-wider text-[#FF6D1F]">
                          Approval Required
                        </div>
                        <p className="text-xs text-[#FAF3E1]">{m.pending_action.summary}</p>
                        <ApprovalPayload action={m.pending_action} />
                        {m.action_status === 'pending' ? (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              size="sm"
                              onClick={() => void handleAssistantActionDecision(m.id, 'confirm')}
                            >
                              <Check className="h-3.5 w-3.5" /> Confirm &amp; Apply
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => void handleAssistantActionDecision(m.id, 'reject')}
                            >
                              <X className="h-3.5 w-3.5" /> Reject
                            </Button>
                          </div>
                        ) : (
                          <Badge tone={m.action_status === 'confirmed' ? 'green' : 'neutral'}>
                            {m.action_status === 'confirmed' ? 'Applied to Calendar' : 'Cancelled'}
                          </Badge>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {voiceNotice && (
              <div className="rounded-lg border border-[#3F9E6E]/40 bg-[#3F9E6E]/15 px-3 py-1.5 text-[11px] text-[#6EE7B7]">
                {voiceNotice}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendAssistantPrompt();
              }}
              className="flex items-center gap-1.5"
            >
              <Input
                value={assistantInput}
                onChange={(e) => setAssistantInput(e.target.value)}
                placeholder="Ask about schedule, conflicts, or schedule event..."
                disabled={assistantSending}
                className="min-h-[38px] border-[#32323A] bg-[#16161B] text-xs text-[#FAF3E1] placeholder:text-[#8E8A82]"
              />
              <button
                type="button"
                onClick={toggleAssistantVoice}
                aria-label={voiceListening ? 'Stop voice input' : 'Speak calendar command'}
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border cursor-pointer ${
                  voiceListening
                    ? 'border-[#FF6D1F] bg-[#FF6D1F] text-[#FAF3E1]'
                    : 'border-[#32323A] bg-[#16161B] text-[#FAF3E1] hover:border-[#FF6D1F]'
                }`}
              >
                {speechSupported ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5 text-[#8E8A82]" />}
              </button>
              <button
                type="submit"
                disabled={assistantSending || !assistantInput.trim()}
                aria-label="Send calendar prompt"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#FF6D1F] text-[#FAF3E1] disabled:opacity-40 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </section>
        </div>
      </div>

      {/* Shared Create / Edit (Preview Approval) & Delete Confirmation Modals */}
      <GoogleCalendarModals
        selectedEvent={null}
        onCloseDetail={() => gcal.setSelectedGoogleEvent(null)}
        draft={gcal.googleDraft}
        onUpdateDraft={gcal.setGoogleDraft}
        deleteTarget={gcal.deleteGoogleTarget}
        onRequestDelete={(ev) => gcal.setDeleteGoogleTarget(ev)}
        onCloseDelete={() => gcal.setDeleteGoogleTarget(null)}
        calendars={gcal.calendars}
        writeGranted={gcal.writeGranted}
        timeZone={gcal.timeZone}
        onSuccess={async () => {
          await gcal.loadGoogleCalendar();
          showToast({ title: 'Google Calendar updated', tone: 'green' });
        }}
        onError={(msg) =>
          showToast({ title: 'Google Calendar error', description: msg, tone: 'red' })
        }
      />
    </div>
  );
}
