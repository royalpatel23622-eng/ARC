'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  CalendarSyncBannerState,
  FloatingCalendarItem,
} from '@/components/calendar/FloatingScheduleCalendar';
import {
  buildEditDraftFromEvent,
  type GoogleCalendarDraftInput,
  type GoogleCalendarUiEvent,
} from '@/components/calendar/GoogleCalendarModals';
import { useToast } from '@/components/ui/ToastProvider';
import type { GoogleCalendarRecord } from '@/lib/types';

interface CalendarEventsApiResponse {
  connected?: boolean;
  readGranted?: boolean;
  calendarListGranted?: boolean;
  syncGranted?: boolean;
  fullEventsGranted?: boolean;
  writeGranted?: boolean;
  timeZone?: string;
  calendars?: GoogleCalendarRecord[];
  events?: GoogleCalendarUiEvent[];
  lastSyncedAt?: string | null;
  error?: string;
}

const CALENDAR_COLOR_PALETTE = [
  '#3B82F6',
  '#3F9E6E',
  '#FF6D1F',
  '#D99B26',
  '#0EA5E9',
  '#14B8A6',
] as const;

export function getCalendarColorHex(
  cal: GoogleCalendarRecord | undefined,
  fallbackIndex = 0
): string {
  const bg = (cal?.background_color || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(bg)) return bg;
  return CALENDAR_COLOR_PALETTE[fallbackIndex % CALENDAR_COLOR_PALETTE.length];
}

export function useGoogleCalendarData() {
  const { showToast } = useToast();
  const [connected, setConnected] = useState(false);
  const [readGranted, setReadGranted] = useState(false);
  const [syncGranted, setSyncGranted] = useState(false);
  const [fullEventsGranted, setFullEventsGranted] = useState(false);
  const [writeGranted, setWriteGranted] = useState(false);
  const [timeZone, setTimeZone] = useState('Asia/Kolkata');
  const [calendars, setCalendars] = useState<GoogleCalendarRecord[]>([]);
  const [googleEvents, setGoogleEvents] = useState<GoogleCalendarUiEvent[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [calLoading, setCalLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [offline, setOffline] = useState(false);
  const [calError, setCalError] = useState<string | null>(null);

  const [selectedGoogleEvent, setSelectedGoogleEvent] =
    useState<GoogleCalendarUiEvent | null>(null);
  const [googleDraft, setGoogleDraft] = useState<
    (GoogleCalendarDraftInput & { initialPreview?: boolean }) | null
  >(null);
  const [deleteGoogleTarget, setDeleteGoogleTarget] =
    useState<GoogleCalendarUiEvent | null>(null);

  const [rangeOverride, setRangeOverride] = useState<{ from: string; to: string } | null>(null);

  const loadGoogleCalendar = useCallback(
    async (customRange?: { from: string; to: string }) => {
      setCalLoading(true);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setOffline(true);
      } else {
        setOffline(false);
      }

      const activeRange = customRange ?? rangeOverride;
      const qs = activeRange
        ? `?from=${encodeURIComponent(activeRange.from)}&to=${encodeURIComponent(activeRange.to)}`
        : '';

      try {
        const res = await fetch(`/api/integrations/google/calendar/events${qs}`);
        const json = (await res.json().catch(() => ({}))) as CalendarEventsApiResponse;
        if (!res.ok) {
          setCalError(json.error || 'Could not load Google Calendar events.');
          return;
        }
        setConnected(Boolean(json.connected));
        setReadGranted(Boolean(json.readGranted));
        setSyncGranted(
          Boolean(json.syncGranted ?? (json.readGranted && json.calendarListGranted !== false))
        );
        setFullEventsGranted(Boolean(json.fullEventsGranted));
        setWriteGranted(Boolean(json.writeGranted));
        if (json.timeZone) setTimeZone(json.timeZone);
        setCalendars(json.calendars || []);
        setGoogleEvents(json.events || []);
        setLastSyncedAt(json.lastSyncedAt ?? null);
        setCalError(null);
      } catch {
        setOffline(true);
        setCalError('Network offline — showing cached schedule events.');
      } finally {
        setCalLoading(false);
      }
    },
    [rangeOverride]
  );

  const setDateRangeAndLoad = useCallback((from: string, to: string) => {
    setRangeOverride({ from, to });
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void loadGoogleCalendar(), 0);
    const onUpdated = () => void loadGoogleCalendar();
    const onOnline = () => {
      setOffline(false);
      void loadGoogleCalendar();
    };
    const onOffline = () => setOffline(true);

    window.addEventListener('arc:data-updated', onUpdated);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('arc:data-updated', onUpdated);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [loadGoogleCalendar]);

  const syncGoogleCalendar = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    setCalError(null);
    try {
      const res = await fetch('/api/integrations/google/calendar/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullResync: false }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        calendarsSynced?: number;
        eventsUpserted?: number;
        syncMode?: string;
        skipped?: boolean;
      };
      if (!res.ok) {
        const msg = json.error || 'Google Calendar sync failed.';
        setCalError(msg);
        showToast({ title: 'Calendar sync error', description: msg, tone: 'red' });
        return;
      }
      await loadGoogleCalendar();
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      showToast({
        title: json.skipped ? 'Sync in progress' : 'Google Calendar synced',
        description: json.skipped
          ? 'Another sync is currently finishing.'
          : `${json.calendarsSynced ?? 0} calendar(s) · ${json.eventsUpserted ?? 0} active event(s) (${json.syncMode || 'sync'}).`,
        tone: 'green',
      });
    } catch {
      setOffline(true);
      setCalError('Network error while syncing Google Calendar.');
    } finally {
      setSyncing(false);
    }
  }, [loadGoogleCalendar, showToast, syncing]);

  const openCreateGoogleModal = useCallback(
    (defaultDate: string) => {
      const primaryCal =
        calendars.find((c) => c.is_primary)?.google_calendar_id || 'primary';
      const reqId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `arc-ui-${crypto.randomUUID()}`
          : `arc-ui-${Date.now()}`;
      setGoogleDraft({
        mode: 'create',
        calendarId: primaryCal,
        summary: '',
        description: '',
        location: '',
        isAllDay: false,
        startDate: defaultDate,
        endDate: defaultDate,
        startTime: '10:00',
        durationMinutes: 60,
        timeZone,
        requestId: reqId,
      });
    },
    [calendars, timeZone]
  );

  const selectGoogleItem = useCallback(
    (item: FloatingCalendarItem) => {
      const found =
        googleEvents.find(
          (e) => e.occurrenceId === item.id || e.eventRecordId === item.eventRecordId
        ) || null;
      if (found) {
        setSelectedGoogleEvent(found);
      }
    },
    [googleEvents]
  );

  const requestGoogleReschedule = useCallback(
    (item: FloatingCalendarItem, newDate: string) => {
      if (!writeGranted) {
        showToast({
          title: 'Two-way permission needed',
          description:
            'Grant Google Calendar write permission (`calendar.events.owned`) in Business or Settings to reschedule Google events.',
          tone: 'amber',
        });
        return;
      }
      const found =
        googleEvents.find(
          (e) => e.occurrenceId === item.id || e.eventRecordId === item.eventRecordId
        ) || null;
      if (!found) return;
      setGoogleDraft({
        ...buildEditDraftFromEvent(found, timeZone, newDate),
        initialPreview: true,
      });
    },
    [googleEvents, showToast, timeZone, writeGranted]
  );

  const googleFloatingItems = useMemo<FloatingCalendarItem[]>(() => {
    return googleEvents.map((ev) => ({
      id: ev.occurrenceId,
      eventRecordId: ev.eventRecordId,
      kind: 'google',
      title: ev.summary,
      date: ev.startDate,
      hour: ev.isAllDay ? 8 : Math.max(8, Math.min(20, ev.startHour)),
      timeLabel: ev.timeLabel,
      subtitle: ev.location || ev.calendarName,
      tone: 'indigo',
      isAllDay: ev.isAllDay,
      isRecurring: ev.isRecurring,
      calendarName: ev.calendarName,
      location: ev.location,
    }));
  }, [googleEvents]);

  const syncState = useMemo<CalendarSyncBannerState>(
    () => ({
      connected,
      readGranted,
      syncGranted,
      writeGranted,
      syncing,
      offline,
      lastSyncedAt,
      error: calError,
      onSync: syncGoogleCalendar,
      onNewGoogleEvent: openCreateGoogleModal,
    }),
    [
      calError,
      connected,
      lastSyncedAt,
      offline,
      openCreateGoogleModal,
      readGranted,
      syncGoogleCalendar,
      syncGranted,
      syncing,
      writeGranted,
    ]
  );

  const calendarColorsById = useMemo(() => {
    const map: Record<string, string> = {};
    calendars.forEach((cal, idx) => {
      map[cal.google_calendar_id] = getCalendarColorHex(cal, idx);
    });
    return map;
  }, [calendars]);

  return {
    connected,
    readGranted,
    syncGranted,
    fullEventsGranted,
    writeGranted,
    timeZone,
    calendars,
    calendarColorsById,
    googleEvents,
    googleFloatingItems,
    calLoading,
    syncing,
    offline,
    calError,
    lastSyncedAt,
    syncState,
    setDateRangeAndLoad,
    loadGoogleCalendar,
    syncGoogleCalendar,
    openCreateGoogleModal,
    selectedGoogleEvent,
    setSelectedGoogleEvent,
    googleDraft,
    setGoogleDraft,
    deleteGoogleTarget,
    setDeleteGoogleTarget,
    selectGoogleItem,
    requestGoogleReschedule,
  };
}
