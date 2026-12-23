'use client';

import { useMemo, useState } from 'react';
import {
  Bell,
  BookOpen,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  Plus,
  Send,
  Sparkles,
  Target,
} from 'lucide-react';

export type CalendarItemKind = 'task' | 'revision' | 'exam' | 'session' | 'google';

export interface FloatingCalendarItem {
  id: string;
  kind: CalendarItemKind;
  title: string;
  date: string; // YYYY-MM-DD
  hour: number; // 0..23 (or 8 for all-day)
  timeLabel: string;
  subtitle?: string;
  priority?: 'low' | 'medium' | 'high' | 'urgent';
  completed?: boolean;
  tone?: 'yellow' | 'mint' | 'apricot' | 'sky' | 'ivory' | 'rose' | 'indigo';
  isAllDay?: boolean;
  isRecurring?: boolean;
  calendarName?: string;
  location?: string;
  eventRecordId?: string;
}

export interface CalendarSyncBannerState {
  connected: boolean;
  readGranted: boolean;
  syncGranted?: boolean;
  writeGranted: boolean;
  syncing: boolean;
  offline?: boolean;
  lastSyncedAt: string | null;
  error?: string | null;
  onSync?: () => void;
  onNewGoogleEvent?: (defaultDate: string) => void;
}

interface FloatingScheduleCalendarProps {
  items: FloatingCalendarItem[];
  onReschedule?: (item: FloatingCalendarItem, newDate: string) => Promise<void> | void;
  onSelectItem?: (item: FloatingCalendarItem) => void;
  onQuickAdd?: (defaultDate: string) => void;
  syncState?: CalendarSyncBannerState;
  loading?: boolean;
  defaultView?: 'day' | 'week' | 'month';
  cursorDate?: string;
  onCursorDateChange?: (nextDate: string) => void;
  hideToolbarNav?: boolean;
  hideSyncBanner?: boolean;
  title?: string;
  className?: string;
}

type ToneStyles = {
  bg: string;
  border: string;
  text: string;
  mutedText: string;
};

const TONE_MAP: Record<NonNullable<FloatingCalendarItem['tone']>, ToneStyles> = {
  yellow: {
    bg: 'bg-[#F8EE62]',
    border: 'border-[#E6D93A]',
    text: 'text-[#1E1E1E]',
    mutedText: 'text-[#4D4A19]',
  },
  mint: {
    bg: 'bg-[#94E2B8]',
    border: 'border-[#64CA94]',
    text: 'text-[#13281D]',
    mutedText: 'text-[#204D36]',
  },
  apricot: {
    bg: 'bg-[#FDBA83]',
    border: 'border-[#F29C58]',
    text: 'text-[#2A170B]',
    mutedText: 'text-[#613417]',
  },
  sky: {
    bg: 'bg-[#7BB8FC]',
    border: 'border-[#529DF6]',
    text: 'text-[#0E223B]',
    mutedText: 'text-[#1E4470]',
  },
  ivory: {
    bg: 'bg-[#FAF3E1]',
    border: 'border-[#E2D6B8]',
    text: 'text-[#222222]',
    mutedText: 'text-[#6B6352]',
  },
  rose: {
    bg: 'bg-[#FBB6B6]',
    border: 'border-[#EB8E8E]',
    text: 'text-[#331313]',
    mutedText: 'text-[#6B2626]',
  },
  indigo: {
    bg: 'bg-[#DCE8FF]',
    border: 'border-[#7BA5F7]',
    text: 'text-[#0E2042]',
    mutedText: 'text-[#274880]',
  },
};

function defaultToneFor(item: FloatingCalendarItem): NonNullable<FloatingCalendarItem['tone']> {
  if (item.tone) return item.tone;
  if (item.kind === 'google') return 'indigo';
  if (item.kind === 'exam') return 'apricot';
  if (item.kind === 'revision') return 'yellow';
  if (item.kind === 'session') return 'mint';
  if (item.priority === 'urgent' || item.priority === 'high') return 'sky';
  return 'ivory';
}

function kindIcon(kind: CalendarItemKind) {
  switch (kind) {
    case 'google':
      return <CalendarIcon className="h-3.5 w-3.5 shrink-0" />;
    case 'revision':
      return <Bell className="h-3.5 w-3.5 shrink-0" />;
    case 'exam':
      return <Target className="h-3.5 w-3.5 shrink-0" />;
    case 'session':
      return <BookOpen className="h-3.5 w-3.5 shrink-0" />;
    default:
      return <Send className="h-3.5 w-3.5 shrink-0" />;
  }
}

function toIsoDate(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + delta);
  return toIsoDate(dt);
}

function startOfWeek(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const day = dt.getDay(); // 0=Sun
  const diff = day === 0 ? -6 : 1 - day; // Monday start
  dt.setDate(dt.getDate() + diff);
  return toIsoDate(dt);
}

const HOURS = [8, 10, 12, 14, 16, 18, 20];

function formatHourLabel(hour: number): string {
  if (hour === 12) return '12 PM';
  return hour > 12 ? `${hour - 12} PM` : `${hour} AM`;
}

/**
 * Floating Schedule Calendar (inspired by References 3 & 4 — juli.so):
 * - Clean ruled grid with pastel floating cards, soft shadows, category icons
 * - Stacked tilted cards when items share a slot (click deck badge to fan out)
 * - Live orange time marker across Today
 * - Native drag-and-drop rescheduling across days/cells
 * - Compact Day / Week / Month views tuned cleanly for 360px phones -> 1280px desktop
 */
export function FloatingScheduleCalendar({
  items,
  onReschedule,
  onSelectItem,
  onQuickAdd,
  syncState,
  loading = false,
  defaultView = 'week',
  cursorDate: controlledCursorDate,
  onCursorDateChange,
  hideToolbarNav = false,
  hideSyncBanner = false,
  title = 'Schedule Grid',
  className = '',
}: FloatingScheduleCalendarProps) {
  const todayStr = useMemo(() => toIsoDate(new Date()), []);
  const [internalCursorDate, setInternalCursorDate] = useState(todayStr);
  const cursorDate = controlledCursorDate || internalCursorDate;
  const setCursorDate = (updater: string | ((prev: string) => string)) => {
    const next = typeof updater === 'function' ? updater(cursorDate) : updater;
    if (onCursorDateChange) onCursorDateChange(next);
    else setInternalCursorDate(next);
  };
  const [view, setView] = useState<'day' | 'week' | 'month'>(defaultView);
  const [expandedSlotKey, setExpandedSlotKey] = useState<string | null>(null);
  const [expandedMonthDate, setExpandedMonthDate] = useState<string | null>(null);
  const [dragHoverDate, setDragHoverDate] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const weekDates = useMemo(() => {
    const start = startOfWeek(cursorDate);
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }, [cursorDate]);

  const monthDates = useMemo(() => {
    const [y, m] = cursorDate.split('-').map(Number);
    const firstOfMonth = new Date(y, (m || 1) - 1, 1);
    const firstWeekday = (firstOfMonth.getDay() + 6) % 7; // Mon=0
    const start = new Date(y, (m || 1) - 1, 1 - firstWeekday);
    return Array.from({ length: 35 }, (_, i) => {
      const dt = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      return {
        date: toIsoDate(dt),
        inMonth: dt.getMonth() === firstOfMonth.getMonth(),
      };
    });
  }, [cursorDate]);

  const headerLabel = useMemo(() => {
    const [y, m, d] = cursorDate.split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    return dt.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  }, [cursorDate]);

  const navigate = (dir: -1 | 1) => {
    if (view === 'day') setCursorDate((c) => addDays(c, dir));
    else if (view === 'week') setCursorDate((c) => addDays(c, dir * 7));
    else setCursorDate((c) => addDays(c, dir * 28));
  };

  // Current time horizontal rule offset percentage inside 8..21 range
  const nowMinutesPct = useMemo(() => {
    const now = new Date();
    const hourFloat = now.getHours() + now.getMinutes() / 60;
    const clamped = Math.max(8, Math.min(21.5, hourFloat));
    return ((clamped - 8) / (22 - 8)) * 100;
  }, []);

  const bucketForSlot = (dateStr: string, hour: number): FloatingCalendarItem[] => {
    return items.filter((item) => {
      if (item.date !== dateStr) return false;
      const slotHour = Math.max(8, Math.min(20, Math.floor(item.hour / 2) * 2));
      return slotHour === hour;
    });
  };

  const handleDragStart = (e: React.DragEvent, item: FloatingCalendarItem) => {
    setDraggingId(`${item.kind}:${item.id}`);
    e.dataTransfer.setData('application/arc-cal-item', JSON.stringify(item));
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDropOnDate = async (e: React.DragEvent, targetDate: string) => {
    e.preventDefault();
    setDragHoverDate(null);
    setDraggingId(null);
    const raw = e.dataTransfer.getData('application/arc-cal-item');
    if (!raw || !onReschedule) return;
    try {
      const parsed = JSON.parse(raw) as FloatingCalendarItem;
      if (parsed.date !== targetDate) {
        await onReschedule(parsed, targetDate);
      }
    } catch {
      // ignore malformed drop payload
    }
  };

  const renderFloatingCard = (
    item: FloatingCalendarItem,
    stackIndex = 0,
    stackTotal = 1,
    slotKey?: string
  ) => {
    const tone = TONE_MAP[defaultToneFor(item)];
    const isExpanded = slotKey && expandedSlotKey === slotKey;
    const isStacked = stackTotal > 1 && !isExpanded;
    const rotateDeg = isStacked
      ? stackIndex === 0
        ? '-3deg'
        : stackIndex === 1
          ? '3.5deg'
          : '-1deg'
      : '0deg';
    const offsetStyle = isStacked
      ? {
          transform: `rotate(${rotateDeg}) translate(${stackIndex * 4}px, ${stackIndex * 4}px)`,
          zIndex: stackTotal - stackIndex,
        }
      : undefined;

    return (
      <div
        key={`${item.kind}-${item.id}`}
        draggable={Boolean(
          onReschedule &&
            (item.kind === 'task' || item.kind === 'revision' || item.kind === 'google')
        )}
        onDragStart={(e) => handleDragStart(e, item)}
        onDragEnd={() => {
          setDraggingId(null);
          setDragHoverDate(null);
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (stackTotal > 1 && slotKey && !isExpanded) {
            setExpandedSlotKey(slotKey);
          } else {
            onSelectItem?.(item);
          }
        }}
        style={offsetStyle}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectItem?.(item);
          }
        }}
        className={`group relative cursor-pointer select-none rounded-2xl border p-2.5 shadow-[0_10px_22px_-12px_rgba(0,0,0,0.28)] transition-all duration-200 hover:z-30 hover:scale-[1.02] hover:rotate-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6D1F] ${
          tone.bg
        } ${tone.border} ${tone.text} ${
          draggingId === `${item.kind}:${item.id}` ? 'opacity-50' : ''
        } ${item.completed ? 'opacity-70' : ''}`}
      >
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 opacity-85">
            {kindIcon(item.kind)}
            {item.kind === 'google' && (
              <span className="rounded bg-[#0E2042]/12 px-1 py-0.2 font-mono text-[9px] font-bold uppercase tracking-wider">
                GCal
              </span>
            )}
            {item.completed && <CheckCircle2 className="h-3.5 w-3.5" />}
          </span>
          <MoreHorizontal className="h-3.5 w-3.5 opacity-50 group-hover:opacity-90" />
        </div>
        <p className={`text-[11px] font-medium leading-tight ${tone.mutedText}`}>
          {item.timeLabel}
        </p>
        <p
          className={`mt-0.5 line-clamp-2 text-xs sm:text-[13px] font-semibold leading-snug ${
            item.completed ? 'line-through' : ''
          }`}
        >
          {item.title}
        </p>
        {stackTotal > 1 && stackIndex === 0 && !isExpanded && (
          <span className="mt-1.5 inline-flex items-center rounded-full bg-[#222222]/90 px-2 py-0.5 text-[10px] font-semibold text-[#FAF3E1]">
            +{stackTotal - 1} stacked · tap to fan
          </span>
        )}
      </div>
    );
  };

  return (
    <div
      className={`overflow-hidden rounded-[22px] border border-[var(--arc-border)] bg-[var(--arc-surface)] shadow-[0_18px_45px_-28px_rgba(0,0,0,0.28)] ${className}`}
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--arc-border)] bg-[var(--arc-surface-elevated)]/60 px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--arc-accent)] text-[var(--arc-accent-ink)]">
            <CalendarIcon className="h-4 w-4" />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--arc-text-muted)]">
              {title}
            </p>
            <h2 className="font-editorial text-lg sm:text-xl font-medium leading-tight text-[var(--arc-text)]">
              {headerLabel}
            </h2>
          </div>
        </div>

        {/* Center Segmented View Switcher (Day | Week | Month) */}
        {!hideToolbarNav && (
          <div
            className="inline-flex items-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)] p-1"
            role="tablist"
            aria-label="Calendar view mode"
          >
            {(['day', 'week', 'month'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={view === mode}
                onClick={() => setView(mode)}
                className={`min-h-[34px] rounded-full px-3.5 text-xs font-medium capitalize transition-colors cursor-pointer ${
                  view === mode
                    ? 'bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] font-semibold'
                    : 'text-[var(--arc-text-muted)] hover:text-[var(--arc-text)]'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        )}

        {/* Right Controls */}
        <div className="flex items-center gap-1.5">
          {!hideToolbarNav && (
            <>
              <button
                type="button"
                onClick={() => navigate(-1)}
                aria-label="Previous period"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)] text-[var(--arc-text-muted)] hover:text-[var(--arc-text)] cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setCursorDate(todayStr)}
                className="min-h-[36px] rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)] px-3.5 text-xs font-semibold text-[var(--arc-text)] hover:border-[var(--arc-accent)] cursor-pointer"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => navigate(1)}
                aria-label="Next period"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)] text-[var(--arc-text-muted)] hover:text-[var(--arc-text)] cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </>
          )}
          {syncState?.readGranted && syncState.syncGranted !== false && syncState.onSync && (
            <button
              type="button"
              disabled={syncState.syncing || syncState.offline}
              onClick={syncState.onSync}
              className="ml-1 inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)] px-3 text-xs font-semibold text-[var(--arc-text)] hover:border-[var(--arc-accent)] disabled:opacity-50 cursor-pointer"
            >
              {syncState.syncing ? 'Syncing…' : 'Sync'}
            </button>
          )}
          {syncState?.writeGranted && syncState.onNewGoogleEvent && (
            <button
              type="button"
              onClick={() => syncState.onNewGoogleEvent?.(cursorDate)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#7BA5F7] bg-[#DCE8FF] px-3 text-xs font-semibold text-[#0E2042] hover:opacity-90 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> G-Event
            </button>
          )}
          {onQuickAdd && (
            <button
              type="button"
              onClick={() => onQuickAdd(cursorDate)}
              className="ml-1 inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[var(--arc-accent)] px-3.5 text-xs font-semibold text-[var(--arc-accent-ink)] hover:opacity-90 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Add
            </button>
          )}
        </div>
      </div>

      {/* Sync / Offline / Error / Loading Bar */}
      {!hideSyncBanner && (syncState || loading) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--arc-border)] bg-[var(--arc-bg)]/60 px-4 py-2 text-[11px] text-[var(--arc-text-muted)] sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            {loading ? (
              <span className="font-medium text-[var(--arc-text)]">Loading schedule…</span>
            ) : syncState?.offline ? (
              <span className="font-medium text-[var(--arc-warning)]">
                Offline — showing cached ARC &amp; Google events
              </span>
            ) : syncState?.error ? (
              <span className="font-medium text-[var(--arc-danger)]">{syncState.error}</span>
            ) : syncState?.readGranted && syncState.syncGranted === false ? (
              <span className="font-medium text-[var(--arc-warning)]">
                Calendar list permission (`calendar.calendarlist.readonly`) needed to sync — click Grant Calendar List Sync in Business or Settings
              </span>
            ) : syncState?.readGranted ? (
              <span>
                Google Calendar connected ·{' '}
                {syncState.lastSyncedAt
                  ? `Last synced ${new Date(syncState.lastSyncedAt).toLocaleString()}`
                  : 'Ready to sync'}
              </span>
            ) : (
              <span>Showing ARC schedule · Connect Google Calendar in Business / Settings to sync</span>
            )}
          </div>
          {syncState?.readGranted && !syncState.writeGranted && (
            <span className="font-mono text-[10px] text-[var(--arc-warning)]">
              Read-only scope · Enable two-way access to edit Google events
            </span>
          )}
        </div>
      )}

      {/* BODY: Day or Week Timeline */}
      {(view === 'day' || view === 'week') && (
        <div className="relative overflow-x-auto">
          <div className={view === 'week' ? 'min-w-[680px]' : 'w-full'}>
            {/* Day Column Headers */}
            <div
              className={`grid border-b border-[var(--arc-border)] bg-[var(--arc-bg)]/60 ${
                view === 'week'
                  ? 'grid-cols-[56px_repeat(7,minmax(0,1fr))]'
                  : 'grid-cols-[64px_minmax(0,1fr)]'
              }`}
            >
              <div className="flex items-center justify-center border-r border-[var(--arc-border)] py-2.5 font-mono text-[10px] text-[var(--arc-text-muted)]">
                LOC
              </div>
              {(view === 'week' ? weekDates : [cursorDate]).map((dStr) => {
                const [y, m, d] = dStr.split('-').map(Number);
                const dt = new Date(y, (m || 1) - 1, d || 1);
                const isToday = dStr === todayStr;
                const dayLabel = dt.toLocaleDateString(undefined, { weekday: 'short' });
                return (
                  <div
                    key={dStr}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragHoverDate(dStr);
                    }}
                    onDragLeave={() => setDragHoverDate(null)}
                    onDrop={(e) => handleDropOnDate(e, dStr)}
                    className={`flex items-center justify-center gap-1.5 border-r border-[var(--arc-border)] last:border-r-0 py-2.5 text-xs font-medium transition-colors ${
                      dragHoverDate === dStr ? 'bg-[var(--arc-accent)]/15' : ''
                    }`}
                  >
                    <span className="text-[var(--arc-text-muted)]">{dayLabel}</span>
                    <span
                      className={`inline-flex h-6 min-w-[24px] items-center justify-center rounded-full px-1.5 font-mono text-xs font-bold ${
                        isToday
                          ? 'bg-[var(--arc-accent)] text-[var(--arc-accent-ink)]'
                          : 'text-[var(--arc-text)]'
                      }`}
                    >
                      {d}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Hourly Matrix */}
            <div className="relative">
              {/* Live Current Time Orange Line */}
              {(view === 'day' ? cursorDate === todayStr : weekDates.includes(todayStr)) && (
                <div
                  className="pointer-events-none absolute left-[56px] right-0 z-20 flex items-center"
                  style={{ top: `${Math.min(92, Math.max(6, nowMinutesPct))}%` }}
                >
                  <span className="-ml-1.5 h-2.5 w-2.5 rounded-full bg-[var(--arc-accent)] ring-2 ring-[var(--arc-bg)]" />
                  <div className="h-[1.5px] w-full bg-[var(--arc-accent)]/80" />
                </div>
              )}

              {HOURS.map((hour) => (
                <div
                  key={hour}
                  className={`grid min-h-[82px] border-b border-[var(--arc-border)]/70 last:border-b-0 ${
                    view === 'week'
                      ? 'grid-cols-[56px_repeat(7,minmax(0,1fr))]'
                      : 'grid-cols-[64px_minmax(0,1fr)]'
                  }`}
                >
                  <div className="flex items-start justify-end border-r border-[var(--arc-border)]/70 pr-2 pt-2 font-mono text-[10px] text-[var(--arc-text-muted)]">
                    {formatHourLabel(hour)}
                  </div>
                  {(view === 'week' ? weekDates : [cursorDate]).map((dStr) => {
                    const slotItems = bucketForSlot(dStr, hour);
                    const slotKey = `${dStr}-${hour}`;
                    const isExpanded = expandedSlotKey === slotKey;
                    return (
                      <div
                        key={slotKey}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragHoverDate(dStr);
                        }}
                        onDrop={(e) => handleDropOnDate(e, dStr)}
                        onClick={() => {
                          if (isExpanded) setExpandedSlotKey(null);
                        }}
                        className={`relative border-r border-[var(--arc-border)]/60 last:border-r-0 p-1.5 transition-colors ${
                          dragHoverDate === dStr ? 'bg-[var(--arc-accent)]/10' : ''
                        }`}
                      >
                        {slotItems.length > 0 && (
                          <div
                            className={
                              isExpanded
                                ? 'space-y-1.5'
                                : 'arc-stack-deck relative min-h-[68px]'
                            }
                          >
                            {slotItems.slice(0, isExpanded ? 10 : 3).map((item, idx) => (
                              <div
                                key={`${item.kind}-${item.id}`}
                                style={
                                  isExpanded
                                    ? ({
                                        '--fan-idx': idx,
                                        '--fan-from-rot': `${idx % 2 === 0 ? -3 : 3.5}deg`,
                                      } as React.CSSProperties)
                                    : undefined
                                }
                                className={
                                  isExpanded
                                    ? 'arc-stack-fan-item'
                                    : `transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                                        idx > 0 ? 'absolute inset-x-0 top-0 pointer-events-none' : 'relative'
                                      } arc-stack-layer-${Math.min(idx, 2)}`
                                }
                              >
                                {renderFloatingCard(
                                  item,
                                  idx,
                                  slotItems.length,
                                  slotKey
                                )}
                              </div>
                            ))}
                            {isExpanded && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedSlotKey(null);
                                }}
                                className="arc-glass-btn-secondary w-full rounded-full py-1 text-[10px] font-semibold text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)] cursor-pointer"
                              >
                                Collapse stack
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MONTH VIEW */}
      {view === 'month' && (
        <div className="grid grid-cols-7 border-t border-[var(--arc-border)]">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
            <div
              key={d}
              className="border-b border-r border-[var(--arc-border)]/70 last:border-r-0 bg-[var(--arc-surface-elevated)]/50 py-2 text-center text-[11px] font-semibold text-[var(--arc-text-muted)]"
            >
              {d}
            </div>
          ))}
          {monthDates.map(({ date, inMonth }) => {
            const dayItems = items.filter((i) => i.date === date);
            const dayNum = Number(date.split('-')[2]);
            const isToday = date === todayStr;
            return (
              <div
                key={date}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragHoverDate(date);
                }}
                onDragLeave={() => setDragHoverDate(null)}
                onDrop={(e) => handleDropOnDate(e, date)}
                className={`min-h-[84px] sm:min-h-[104px] border-b border-r border-[var(--arc-border)]/60 p-1.5 transition-colors ${
                  inMonth ? '' : 'opacity-45'
                } ${dragHoverDate === date ? 'bg-[var(--arc-accent)]/15' : ''}`}
              >
                <div className="mb-1 flex items-center justify-between">
                  <span
                    className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 font-mono text-[11px] font-semibold ${
                      isToday ? 'bg-[var(--arc-accent)] text-[var(--arc-accent-ink)]' : 'text-[var(--arc-text-muted)]'
                    }`}
                  >
                    {dayNum}
                  </span>
                </div>
                <div className="space-y-1">
                  {dayItems.length === 0 ? null : expandedMonthDate === date || dayItems.length === 1 ? (
                    <>
                      {dayItems.map((item, fanIdx) => {
                        const tone = TONE_MAP[defaultToneFor(item)];
                        const isFanning = expandedMonthDate === date && dayItems.length > 1;
                        return (
                          <button
                            key={`${item.kind}-${item.id}`}
                            type="button"
                            draggable={Boolean(
                              onReschedule &&
                                (item.kind === 'task' || item.kind === 'revision' || item.kind === 'google')
                            )}
                            onDragStart={(e) => handleDragStart(e, item)}
                            onClick={() => onSelectItem?.(item)}
                            style={
                              isFanning
                                ? ({
                                    '--fan-idx': fanIdx,
                                    '--fan-from-rot': `${fanIdx % 2 === 0 ? -3.5 : 4}deg`,
                                  } as React.CSSProperties)
                                : undefined
                            }
                            className={`block w-full rounded-xl border p-1.5 text-left shadow-[0_6px_14px_-8px_rgba(0,0,0,0.28)] transition-transform hover:scale-[1.02] cursor-pointer ${
                              isFanning ? 'arc-stack-fan-item' : ''
                            } ${tone.bg} ${tone.border} ${tone.text} ${item.completed ? 'opacity-70' : ''}`}
                          >
                            <div className="flex items-center justify-between gap-1 mb-0.5 opacity-85">
                              {kindIcon(item.kind)}
                              <MoreHorizontal className="h-3 w-3 opacity-60 shrink-0" />
                            </div>
                            <p className={`truncate text-[9px] font-medium leading-tight ${tone.mutedText}`}>
                              {item.timeLabel}
                            </p>
                            <p className={`line-clamp-2 text-[10px] font-semibold leading-snug ${item.completed ? 'line-through' : ''}`}>
                              {item.title}
                            </p>
                          </button>
                        );
                      })}
                      {dayItems.length > 1 && expandedMonthDate === date && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedMonthDate(null);
                          }}
                          className="arc-glass-btn-secondary w-full rounded-full px-2 py-0.5 text-[9px] font-semibold text-[var(--arc-text)] cursor-pointer"
                        >
                          Collapse stack
                        </button>
                      )}
                    </>
                  ) : (
                    /* Stacked tilted card deck with smooth hover spread & spring fan */
                    <div className="arc-stack-deck relative pt-1 pb-1 min-h-[76px]">
                      {dayItems
                        .slice(0, 3)
                        .reverse()
                        .map((item, revIdx, arr) => {
                          const idx = arr.length - 1 - revIdx;
                          const tone = TONE_MAP[defaultToneFor(item)];
                          const isTop = idx === 0;
                          const rotateDeg = idx === 0 ? '-1.8deg' : idx === 1 ? '4deg' : '-4.5deg';
                          const tx = idx * 3;
                          const ty = idx * 2;
                          return (
                            <button
                              key={`${item.kind}-${item.id}`}
                              type="button"
                              draggable={
                                isTop &&
                                Boolean(
                                  onReschedule &&
                                    (item.kind === 'task' || item.kind === 'revision' || item.kind === 'google')
                                )
                              }
                              onDragStart={(e) => {
                                if (isTop) handleDragStart(e, item);
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedMonthDate(date);
                              }}
                              style={{
                                transform: `rotate(${rotateDeg}) translate(${tx}px, ${ty}px)`,
                                zIndex: arr.length - idx,
                              }}
                              className={`block w-full rounded-xl border p-1.5 text-left shadow-[0_8px_18px_-10px_rgba(0,0,0,0.32)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer arc-stack-layer-${Math.min(idx, 2)} ${
                                isTop ? 'relative' : 'absolute inset-x-0 top-1 pointer-events-none'
                              } ${tone.bg} ${tone.border} ${tone.text}`}
                            >
                              {isTop ? (
                                <>
                                  <div className="flex items-center justify-between gap-1 mb-0.5 opacity-85">
                                    {kindIcon(item.kind)}
                                    <MoreHorizontal className="h-3 w-3 opacity-60 shrink-0" />
                                  </div>
                                  <p className={`truncate text-[9px] font-medium leading-tight ${tone.mutedText}`}>
                                    {item.timeLabel}
                                  </p>
                                  <p className="line-clamp-2 text-[10px] font-semibold leading-snug">
                                    {item.title}
                                  </p>
                                  <span className="mt-1 inline-flex items-center rounded-full bg-[#222222]/90 px-1.5 py-0.5 text-[9px] font-semibold text-[#FAF3E1] max-w-full truncate">
                                    +{dayItems.length - 1} stacked · tap to fan
                                  </span>
                                </>
                              ) : (
                                <div className="h-[58px]" aria-hidden="true" />
                              )}
                            </button>
                          );
                        })}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Floating Pill Footer Bar (matching juli.so bottom dock) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--arc-border)] bg-[var(--arc-surface-elevated)]/45 px-4 py-2.5 text-xs text-[var(--arc-text-muted)]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#F8EE62] border border-[#222222]/20" />
            Revision
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#7BB8FC] border border-[#222222]/20" />
            Task
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#FDBA83] border border-[#222222]/20" />
            Exam
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#94E2B8] border border-[#222222]/20" />
            Focus Session
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#DCE8FF] border border-[#7BA5F7]" />
            Google Calendar
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 text-[11px]">
          <Sparkles className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
          Drag any task or revision card to another day to reschedule
        </span>
      </div>
    </div>
  );
}
