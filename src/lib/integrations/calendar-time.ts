import { addDaysToDateOnly, formatLocalDate, parseDateOnly } from '@/lib/domain/calculations';
import { isValidCalendarDate } from '@/lib/ai/schemas';
import type { GoogleCalendarEvent } from '@/lib/types';

export const DEFAULT_CALENDAR_TIMEZONE = 'Asia/Kolkata';

export function resolveSafeTimeZone(tz?: string | null): string {
  const candidate = (tz || '').trim();
  if (!candidate) return DEFAULT_CALENDAR_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_CALENDAR_TIMEZONE;
  }
}

function getZonedOffsetMs(instantMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hour12: false,
  }).formatToParts(new Date(instantMs));

  const y = Number(parts.find((p) => p.type === 'year')?.value);
  const m = Number(parts.find((p) => p.type === 'month')?.value);
  const d = Number(parts.find((p) => p.type === 'day')?.value);
  const h = Number(parts.find((p) => p.type === 'hour')?.value) % 24;
  const min = Number(parts.find((p) => p.type === 'minute')?.value);
  const sec = Number(parts.find((p) => p.type === 'second')?.value);

  const renderedAsUtc = Date.UTC(y, m - 1, d, h, min, sec);
  // Strip sub-second differences so offset aligns cleanly to second boundary
  const baseSecondsMs = Math.floor(instantMs / 1000) * 1000;
  return renderedAsUtc - baseSecondsMs;
}

/**
 * Converts a local calendar date (`YYYY-MM-DD`) + 24h time (`HH:MM`) in `timeZone`
 * into an exact UTC ISO-8601 instant using two-pass DST offset refinement.
 */
export function zonedDateTimeToIso(
  dateStr: string,
  time24: string,
  timeZone = DEFAULT_CALENDAR_TIMEZONE
): string {
  if (!isValidCalendarDate(dateStr)) {
    throw new Error(`Invalid calendar date: ${dateStr}`);
  }
  const timeMatch = time24.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!timeMatch) {
    throw new Error(`Invalid 24-hour time: ${time24}`);
  }

  const safeTz = resolveSafeTimeZone(timeZone);
  const [y, m, d] = dateStr.split('-').map(Number);
  const hh = Number(timeMatch[1]);
  const mm = Number(timeMatch[2]);
  const targetAsUtc = Date.UTC(y, m - 1, d, hh, mm, 0);

  // Two-pass refinement handles daylight saving transitions cleanly
  const offset1 = getZonedOffsetMs(targetAsUtc, safeTz);
  const pass1 = targetAsUtc - offset1;
  const offset2 = getZonedOffsetMs(pass1, safeTz);
  return new Date(targetAsUtc - offset2).toISOString();
}

export function addMinutesToIso(isoInstant: string, durationMinutes: number): string {
  const baseMs = Date.parse(isoInstant);
  if (!Number.isFinite(baseMs)) {
    throw new Error(`Invalid ISO timestamp: ${isoInstant}`);
  }
  return new Date(baseMs + durationMinutes * 60_000).toISOString();
}

export function formatTime12Label(hour24: number, minute: number): string {
  const h = ((hour24 % 24) + 24) % 24;
  const meridiem = h >= 12 ? 'PM' : 'AM';
  const displayH = h % 12 === 0 ? 12 : h % 12;
  const mStr = String(minute).padStart(2, '0');
  return `${displayH}:${mStr} ${meridiem}`;
}

export function extractZonedParts(
  isoInstant: string,
  timeZone = DEFAULT_CALENDAR_TIMEZONE
): {
  date: string;
  hour: number;
  minute: number;
  time24: string;
  timeLabel: string;
} {
  const safeTz = resolveSafeTimeZone(timeZone);
  const parsedMs = Date.parse(isoInstant);
  if (!Number.isFinite(parsedMs)) {
    throw new Error(`Invalid ISO timestamp: ${isoInstant}`);
  }
  const dt = new Date(parsedMs);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(dt);

  const y = parts.find((p) => p.type === 'year')?.value || '1970';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value || '0') % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value || '0');

  return {
    date: `${y}-${m}-${d}`,
    hour: rawHour,
    minute,
    time24: `${String(rawHour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    timeLabel: formatTime12Label(rawHour, minute),
  };
}

/**
 * Converts Google Calendar exclusive all-day `end.date` (`2026-12-15` for Dec 14)
 * into an inclusive calendar date (`2026-12-14`) without timezone drift.
 */
export function inclusiveAllDayEndDate(startDate: string, exclusiveEndDate?: string | null): string {
  if (!exclusiveEndDate || !isValidCalendarDate(exclusiveEndDate)) return startDate;
  if (exclusiveEndDate <= startDate) return startDate;
  return addDaysToDateOnly(exclusiveEndDate, -1);
}

export interface ExpandedCalendarOccurrence {
  occurrenceId: string;
  eventRecordId: string;
  googleCalendarId: string;
  googleEventId: string;
  summary: string;
  description: string;
  location: string;
  htmlLink: string;
  status: 'confirmed' | 'tentative' | 'cancelled';
  isAllDay: boolean;
  isRecurring: boolean;
  recurringEventId: string | null;
  startAt: string | null;
  endAt: string | null;
  startDate: string;
  endDate: string;
  startHour: number;
  startMinute: number;
  timeLabel: string;
  endTimeLabel: string | null;
  eventTimeZone: string;
  etag: string;
  attendees: GoogleCalendarEvent['attendees'];
  organizerEmail: string;
  organizerDisplayName: string;
  sourceAttribution: GoogleCalendarEvent['source_attribution'];
  calendarName?: string;
}

interface ParsedRRule {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  interval: number;
  count: number | null;
  untilDate: string | null;
  byDay: string[];
  byMonthDay: number[];
}

const WEEKDAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

function parseRRule(recurrenceLines: string[], timeZone: string): ParsedRRule | null {
  const line = recurrenceLines.find((r) => r.toUpperCase().startsWith('RRULE:'));
  if (!line) return null;
  const raw = line.slice('RRULE:'.length);
  const kv: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) {
      kv[part.slice(0, eq).trim().toUpperCase()] = part.slice(eq + 1).trim().toUpperCase();
    }
  }
  const freq = kv.FREQ;
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') {
    return null;
  }

  const interval = Math.max(1, Math.min(365, Number(kv.INTERVAL || '1') || 1));
  const count = kv.COUNT ? Math.max(1, Math.min(1000, Number(kv.COUNT) || 0)) : null;

  let untilDate: string | null = null;
  if (kv.UNTIL) {
    if (/^\d{8}$/.test(kv.UNTIL)) {
      const candidate = `${kv.UNTIL.slice(0, 4)}-${kv.UNTIL.slice(4, 6)}-${kv.UNTIL.slice(6, 8)}`;
      if (isValidCalendarDate(candidate)) untilDate = candidate;
    } else if (/^\d{8}T\d{6}Z?$/.test(kv.UNTIL)) {
      const iso = `${kv.UNTIL.slice(0, 4)}-${kv.UNTIL.slice(4, 6)}-${kv.UNTIL.slice(6, 8)}T${kv.UNTIL.slice(9, 11)}:${kv.UNTIL.slice(11, 13)}:${kv.UNTIL.slice(13, 15)}Z`;
      try {
        untilDate = extractZonedParts(iso, timeZone).date;
      } catch {
        untilDate = `${kv.UNTIL.slice(0, 4)}-${kv.UNTIL.slice(4, 6)}-${kv.UNTIL.slice(6, 8)}`;
      }
    }
  }

  const byDay = kv.BYDAY
    ? kv.BYDAY.split(',').map((d) => d.trim()).filter(Boolean)
    : [];
  const byMonthDay = kv.BYMONTHDAY
    ? kv.BYMONTHDAY.split(',').map((n) => Number(n.trim())).filter((n) => Number.isInteger(n))
    : [];

  return { freq, interval, count, untilDate, byDay, byMonthDay };
}

function extractExDates(recurrenceLines: string[], timeZone: string): Set<string> {
  const excluded = new Set<string>();
  for (const line of recurrenceLines) {
    const upper = line.toUpperCase();
    if (!upper.startsWith('EXDATE')) continue;
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const values = line.slice(colon + 1).split(',');
    for (const v of values) {
      const clean = v.trim();
      if (/^\d{8}$/.test(clean)) {
        excluded.add(`${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`);
      } else if (/^\d{8}T\d{6}Z?$/.test(clean)) {
        const iso = `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}T${clean.slice(9, 11)}:${clean.slice(11, 13)}:${clean.slice(13, 15)}${clean.endsWith('Z') ? 'Z' : ''}`;
        try {
          if (clean.endsWith('Z')) {
            excluded.add(extractZonedParts(iso, timeZone).date);
          } else {
            excluded.add(`${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`);
          }
        } catch {
          excluded.add(`${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`);
        }
      }
    }
  }
  return excluded;
}

function matchesWeekdayRule(dateStr: string, byDayToken: string): boolean {
  const dt = parseDateOnly(dateStr);
  const code = WEEKDAY_CODES[dt.getDay()];
  const match = byDayToken.match(/^(-?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/);
  if (!match) return false;
  if (match[2] !== code) return false;
  if (!match[1]) return true;
  const nth = Number(match[1]);
  const dayOfMonth = dt.getDate();
  if (nth > 0) {
    return Math.ceil(dayOfMonth / 7) === nth;
  }
  const daysInMonth = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate();
  const revNth = Math.ceil((daysInMonth - dayOfMonth + 1) / 7);
  return -revNth === nth;
}

function generateRecurringDatesInRange(
  masterStartDate: string,
  recurrence: string[],
  rangeStart: string,
  rangeEnd: string,
  timeZone: string
): string[] {
  const rule = parseRRule(recurrence, timeZone);
  if (!rule) return masterStartDate >= rangeStart && masterStartDate <= rangeEnd ? [masterStartDate] : [];

  const exDates = extractExDates(recurrence, timeZone);
  const effectiveEnd = rule.untilDate && rule.untilDate < rangeEnd ? rule.untilDate : rangeEnd;
  if (effectiveEnd < masterStartDate) return [];

  const results: string[] = [];
  let emittedCount = 0;
  const maxIterations = 2500;
  const masterDt = parseDateOnly(masterStartDate);
  const masterWeekdayCode = WEEKDAY_CODES[masterDt.getDay()];

  if (rule.freq === 'DAILY') {
    let cursor = masterStartDate;
    for (let i = 0; i < maxIterations && cursor <= effectiveEnd; i++) {
      emittedCount++;
      if (rule.count !== null && emittedCount > rule.count) break;
      if (cursor >= rangeStart && !exDates.has(cursor)) {
        results.push(cursor);
      }
      cursor = addDaysToDateOnly(cursor, rule.interval);
    }
    return results;
  }

  if (rule.freq === 'WEEKLY') {
    const targetDays = new Set(
      rule.byDay.length > 0
        ? rule.byDay.map((d) => d.replace(/^-?\d+/, ''))
        : [masterWeekdayCode]
    );
    // Find Monday-anchored week offset of masterStartDate
    const mDow = masterDt.getDay();
    const weekStartAnchor = addDaysToDateOnly(masterStartDate, mDow === 0 ? -6 : 1 - mDow);
    let weekCursor = weekStartAnchor;

    for (let w = 0; w < 500 && weekCursor <= effectiveEnd; w++) {
      for (let d = 0; d < 7; d++) {
        const candidate = addDaysToDateOnly(weekCursor, d);
        if (candidate < masterStartDate || candidate > effectiveEnd) continue;
        const code = WEEKDAY_CODES[parseDateOnly(candidate).getDay()];
        if (!targetDays.has(code)) continue;
        emittedCount++;
        if (rule.count !== null && emittedCount > rule.count) return results;
        if (candidate >= rangeStart && !exDates.has(candidate)) {
          results.push(candidate);
        }
      }
      weekCursor = addDaysToDateOnly(weekCursor, 7 * rule.interval);
    }
    return results;
  }

  if (rule.freq === 'MONTHLY') {
    const startYear = masterDt.getFullYear();
    const startMonth = masterDt.getMonth();
    const targetDom = masterDt.getDate();

    for (let step = 0; step < 300; step += rule.interval) {
      const mTotal = startMonth + step;
      const year = startYear + Math.floor(mTotal / 12);
      const month = mTotal % 12;
      const daysInMonth = new Date(year, month + 1, 0).getDate();

      const monthCandidates: string[] = [];
      if (rule.byDay.length > 0) {
        for (let day = 1; day <= daysInMonth; day++) {
          const cand = formatLocalDate(new Date(year, month, day));
          if (rule.byDay.some((tok) => matchesWeekdayRule(cand, tok))) {
            monthCandidates.push(cand);
          }
        }
      } else {
        const doms = rule.byMonthDay.length > 0 ? rule.byMonthDay : [targetDom];
        for (const dom of doms) {
          const resolvedDom = dom < 0 ? daysInMonth + dom + 1 : dom;
          if (resolvedDom >= 1 && resolvedDom <= daysInMonth) {
            monthCandidates.push(formatLocalDate(new Date(year, month, resolvedDom)));
          }
        }
      }

      for (const cand of monthCandidates.sort()) {
        if (cand < masterStartDate) continue;
        if (cand > effectiveEnd) return results;
        emittedCount++;
        if (rule.count !== null && emittedCount > rule.count) return results;
        if (cand >= rangeStart && !exDates.has(cand)) {
          results.push(cand);
        }
      }
    }
    return results;
  }

  // YEARLY
  const startYear = masterDt.getFullYear();
  const startMonth = masterDt.getMonth();
  const startDay = masterDt.getDate();
  for (let yOffset = 0; yOffset < 50; yOffset += rule.interval) {
    const year = startYear + yOffset;
    const daysInMonth = new Date(year, startMonth + 1, 0).getDate();
    if (startDay > daysInMonth) continue; // e.g., Feb 29 non-leap year
    const cand = formatLocalDate(new Date(year, startMonth, startDay));
    if (cand > effectiveEnd) break;
    emittedCount++;
    if (rule.count !== null && emittedCount > rule.count) break;
    if (cand >= rangeStart && !exDates.has(cand)) {
      results.push(cand);
    }
  }
  return results;
}

function toOccurrenceFromRecord(
  ev: GoogleCalendarEvent,
  displayTimeZone: string,
  calendarName?: string,
  overrideDate?: string
): ExpandedCalendarOccurrence {
  const safeTz = resolveSafeTimeZone(displayTimeZone || ev.event_time_zone);

  if (ev.is_all_day || !ev.start_at) {
    const startDate = overrideDate || ev.start_date;
    const spanDays =
      ev.end_date > ev.start_date
        ? Math.max(
            0,
            Math.round(
              (parseDateOnly(ev.end_date).getTime() - parseDateOnly(ev.start_date).getTime()) /
                86_400_000
            )
          )
        : 0;
    const endDate = overrideDate ? addDaysToDateOnly(startDate, spanDays) : ev.end_date;
    return {
      occurrenceId: overrideDate ? `${ev.id}::${overrideDate}` : ev.id,
      eventRecordId: ev.id,
      googleCalendarId: ev.google_calendar_id,
      googleEventId: ev.google_event_id,
      summary: ev.summary || '(No title)',
      description: ev.description || '',
      location: ev.location || '',
      htmlLink: ev.html_link || '',
      status: ev.status,
      isAllDay: true,
      isRecurring: Boolean(ev.recurring_event_id || (ev.recurrence && ev.recurrence.length > 0)),
      recurringEventId: ev.recurring_event_id,
      startAt: null,
      endAt: null,
      startDate,
      endDate,
      startHour: 8,
      startMinute: 0,
      timeLabel: startDate === endDate ? 'All day' : `All day (${startDate} – ${endDate})`,
      endTimeLabel: null,
      eventTimeZone: ev.event_time_zone || safeTz,
      etag: ev.etag,
      attendees: Array.isArray(ev.attendees) ? ev.attendees : [],
      organizerEmail: ev.organizer_email || '',
      organizerDisplayName: ev.organizer_display_name || '',
      sourceAttribution: ev.source_attribution,
      calendarName,
    };
  }

  const origStart = extractZonedParts(ev.start_at, safeTz);
  const startDate = overrideDate || origStart.date;
  const durationMs =
    ev.end_at && Date.parse(ev.end_at) > Date.parse(ev.start_at)
      ? Date.parse(ev.end_at) - Date.parse(ev.start_at)
      : 60 * 60_000;

  const effectiveStartAt = overrideDate
    ? zonedDateTimeToIso(overrideDate, origStart.time24, safeTz)
    : ev.start_at;
  const effectiveEndAt = new Date(Date.parse(effectiveStartAt) + durationMs).toISOString();
  const endParts = extractZonedParts(effectiveEndAt, safeTz);

  return {
    occurrenceId: overrideDate ? `${ev.id}::${overrideDate}` : ev.id,
    eventRecordId: ev.id,
    googleCalendarId: ev.google_calendar_id,
    googleEventId: ev.google_event_id,
    summary: ev.summary || '(No title)',
    description: ev.description || '',
    location: ev.location || '',
    htmlLink: ev.html_link || '',
    status: ev.status,
    isAllDay: false,
    isRecurring: Boolean(ev.recurring_event_id || (ev.recurrence && ev.recurrence.length > 0)),
    recurringEventId: ev.recurring_event_id,
    startAt: effectiveStartAt,
    endAt: effectiveEndAt,
    startDate,
    endDate: endParts.date,
    startHour: origStart.hour,
    startMinute: origStart.minute,
    timeLabel: `${origStart.timeLabel} – ${endParts.timeLabel}`,
    endTimeLabel: endParts.timeLabel,
    eventTimeZone: ev.event_time_zone || safeTz,
    etag: ev.etag,
    attendees: Array.isArray(ev.attendees) ? ev.attendees : [],
    organizerEmail: ev.organizer_email || '',
    organizerDisplayName: ev.organizer_display_name || '',
    sourceAttribution: ev.source_attribution,
    calendarName,
  };
}

/**
 * Expands persisted master recurring events, exception overrides, and standalone/all-day events
 * cleanly over `[rangeStartDate, rangeEndDate]` in `displayTimeZone`, suppressing cancelled instances.
 */
export function expandCalendarEventsForRange(
  events: GoogleCalendarEvent[],
  rangeStartDate: string,
  rangeEndDate: string,
  displayTimeZone = DEFAULT_CALENDAR_TIMEZONE,
  calendarNamesByGoogleId: Record<string, string> = {}
): ExpandedCalendarOccurrence[] {
  const safeTz = resolveSafeTimeZone(displayTimeZone);

  // Map exceptions keyed by `googleCalendarId::recurringEventId::originalDate`
  const exceptionKeys = new Set<string>();
  const exceptionsByKey = new Map<string, GoogleCalendarEvent>();

  for (const ev of events) {
    if (!ev.recurring_event_id) continue;
    let origDate = ev.original_start_date || '';
    if (!origDate && ev.original_start_at) {
      try {
        origDate = extractZonedParts(ev.original_start_at, safeTz).date;
      } catch {
        origDate = ev.start_date;
      }
    }
    if (!origDate) origDate = ev.start_date;
    const key = `${ev.google_calendar_id}::${ev.recurring_event_id}::${origDate}`;
    exceptionKeys.add(key);
    exceptionsByKey.set(key, ev);
  }

  const occurrences: ExpandedCalendarOccurrence[] = [];

  for (const ev of events) {
    const calName = calendarNamesByGoogleId[ev.google_calendar_id];

    // Skip cancelled standalone/master records directly
    if (ev.status === 'cancelled' && !ev.recurring_event_id) continue;

    // 1. Recurring master event -> expand RRULE dates & apply exception overrides
    if (!ev.recurring_event_id && Array.isArray(ev.recurrence) && ev.recurrence.length > 0) {
      const occDates = generateRecurringDatesInRange(
        ev.start_date,
        ev.recurrence,
        rangeStartDate,
        rangeEndDate,
        safeTz
      );
      for (const occDate of occDates) {
        const key = `${ev.google_calendar_id}::${ev.google_event_id}::${occDate}`;
        if (exceptionKeys.has(key)) {
          // Exception instance handles whether this occurrence is modified or cancelled
          continue;
        }
        occurrences.push(toOccurrenceFromRecord(ev, safeTz, calName, occDate));
      }
      continue;
    }

    // 2. Recurring exception instance (cancelled suppresses occurrence; active overrides it)
    if (ev.recurring_event_id) {
      if (ev.status === 'cancelled') continue;
      if (ev.end_date >= rangeStartDate && ev.start_date <= rangeEndDate) {
        occurrences.push(toOccurrenceFromRecord(ev, safeTz, calName));
      }
      continue;
    }

    // 3. Regular standalone event (single or multi-day)
    if (ev.end_date >= rangeStartDate && ev.start_date <= rangeEndDate) {
      occurrences.push(toOccurrenceFromRecord(ev, safeTz, calName));
    }
  }

  // Sort chronologically by startDate -> all-day first -> startAt
  occurrences.sort((a, b) => {
    if (a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
    if (a.isAllDay !== b.isAllDay) return a.isAllDay ? -1 : 1;
    if (a.startHour !== b.startHour) return a.startHour - b.startHour;
    return a.startMinute - b.startMinute;
  });

  return occurrences;
}
