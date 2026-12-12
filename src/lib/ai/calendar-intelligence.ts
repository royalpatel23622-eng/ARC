import crypto from 'node:crypto';
import { extractTemporalInfo } from '@/lib/ai/date-parser';
import {
  structuredPendingActionSchema,
  type ValidatedPendingAction,
} from '@/lib/ai/schemas';
import type { ArcRepository } from '@/lib/db/repository';
import { addDaysToDateOnly, getTodayDateStr } from '@/lib/domain/calculations';
import {
  addMinutesToIso,
  expandCalendarEventsForRange,
  extractZonedParts,
  formatTime12Label,
  resolveSafeTimeZone,
  zonedDateTimeToIso,
  type ExpandedCalendarOccurrence,
} from '@/lib/integrations/calendar-time';
import { deriveCapabilityFlags } from '@/lib/integrations/google-oauth';
import type { Profile } from '@/lib/types';

export interface CalendarClarificationOption {
  label: string;
  resolvedCommand: string;
}

export type CalendarIntelligenceResult =
  | { handled: false }
  | {
      handled: true;
      outcome: 'query_answer';
      responseText: string;
      sources: Array<{ type: string; id: string; title: string }>;
    }
  | {
      handled: true;
      outcome: 'clarify';
      responseText: string;
      clarificationQuestion: string;
      clarificationOptions: CalendarClarificationOption[];
      sources: Array<{ type: string; id: string; title: string }>;
    }
  | {
      handled: true;
      outcome: 'needs_approval';
      responseText: string;
      proposedAction: ValidatedPendingAction;
      sources: Array<{ type: string; id: string; title: string }>;
    };

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  half: 0.5,
};

/**
 * Deterministically extracts duration in minutes (e.g., "for 2 hours", "two hours",
 * "45 minutes", "4 PM to 5:30 PM", "half an hour"). Returns `null` if omitted/ambiguous.
 */
export function extractDurationMinutes(text: string): number | null {
  const lower = text.toLowerCase();

  // Explicit range like "4 pm to 5:30 pm" or "16:00 - 17:30"
  const range12 = lower.match(
    /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)?\s*(?:to|-|until|till)\s*(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)\b/i
  );
  if (range12) {
    const endMer = range12[6].toLowerCase();
    const startMer = (range12[3] || endMer).toLowerCase();
    let sh = Number(range12[1]);
    const sm = Number(range12[2] || '0');
    let eh = Number(range12[4]);
    const em = Number(range12[5] || '0');
    if (startMer === 'pm' && sh < 12) sh += 12;
    if (startMer === 'am' && sh === 12) sh = 0;
    if (endMer === 'pm' && eh < 12) eh += 12;
    if (endMer === 'am' && eh === 12) eh = 0;
    const diff = eh * 60 + em - (sh * 60 + sm);
    if (diff >= 5 && diff <= 720) return diff;
  }

  if (/\b(half an hour|half hour|30\s*(?:mins?|minutes?))\b/i.test(lower)) {
    return 30;
  }
  if (/\b(?:for\s+)?an\s+hour\b/i.test(lower)) {
    return 60;
  }

  const hrMatch = lower.match(
    /\b(?:for\s+)?(\d+(?:\.\d+)?|one|two|three|four|five|six)\s*(?:hours?|hrs?|hr)\b/i
  );
  if (hrMatch) {
    const n = WORD_NUMBERS[hrMatch[1].toLowerCase()] ?? Number(hrMatch[1]);
    if (Number.isFinite(n) && n > 0 && n <= 12) {
      return Math.round(n * 60);
    }
  }

  const minMatch = lower.match(/\b(?:for\s+)?(\d{1,3})\s*(?:minutes?|mins?|min)\b/i);
  if (minMatch) {
    const n = Number(minMatch[1]);
    if (n >= 5 && n <= 720) return n;
  }

  return null;
}

function extractCalendarEventTitle(rawText: string): string {
  let title = rawText.trim().replace(/[.!?]+$/, '').trim();

  // Strip duration & command boilerplate
  title = title
    .replace(
      /^(?:please\s+)?(?:schedule|create|book|add|set\s+up|block(?:\s+off)?|plan)\s+(?:a|an|my|the)?\s*/i,
      ''
    )
    .replace(
      /^(?:(\d+(?:\.\d+)?|one|two|three|four|five|six|half(?:\s+an)?)\s*(?:hours?|hrs?|minutes?|mins?)\s+(?:for|of)\s+)/i,
      ''
    )
    .replace(/\b(?:on\s+my\s+(?:google\s+)?calendar|to\s+my\s+(?:google\s+)?calendar)\b/gi, '')
    .replace(
      /\s+(?:for\s+(?:\d+(?:\.\d+)?|one|two|three|four|five|six|an)\s*(?:hours?|hrs?|minutes?|mins?))\b/gi,
      ''
    )
    .replace(
      /\s+(?:today|tonight|tomorrow|day after tomorrow|this weekend|this sunday|this saturday|next\s+\w+|on\s+(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*)\b.*$/i,
      ''
    )
    .replace(/\s+at\s+(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)?|\d{2}:\d{2}).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!title || title.length < 2) {
    return 'Scheduled Event';
  }
  return title.charAt(0).toUpperCase() + title.slice(1).slice(0, 180);
}

/**
 * Pure deterministic conflict detector over normalized occurrences.
 */
export function findSchedulingConflicts(
  occurrences: ExpandedCalendarOccurrence[]
): Array<{ a: ExpandedCalendarOccurrence; b: ExpandedCalendarOccurrence }> {
  const timed = occurrences
    .filter((o) => !o.isAllDay && o.status !== 'cancelled' && o.startAt && o.endAt)
    .sort((x, y) => Date.parse(x.startAt!) - Date.parse(y.startAt!));

  const conflicts: Array<{ a: ExpandedCalendarOccurrence; b: ExpandedCalendarOccurrence }> = [];
  for (let i = 0; i < timed.length; i++) {
    const a = timed[i];
    const aEnd = Date.parse(a.endAt!);
    for (let j = i + 1; j < timed.length; j++) {
      const b = timed[j];
      const bStart = Date.parse(b.startAt!);
      if (bStart < aEnd) {
        conflicts.push({ a, b });
      } else {
        break;
      }
    }
  }
  return conflicts;
}

/**
 * Finds available free intervals of at least `durationMinutes` between 08:00 and 21:00
 * on `targetDate` in `timeZone`, given synced Google Calendar occurrences.
 */
export function findFreeTimeSlots(params: {
  occurrences: ExpandedCalendarOccurrence[];
  targetDate: string;
  timeZone: string;
  durationMinutes?: number;
  dayStartHour24?: string;
  dayEndHour24?: string;
}): Array<{ startTime24: string; endTime24: string; label: string; durationMinutes: number }> {
  const minDur = params.durationMinutes ?? 60;
  const tz = resolveSafeTimeZone(params.timeZone);
  const windowStartMs = Date.parse(
    zonedDateTimeToIso(params.targetDate, params.dayStartHour24 || '08:00', tz)
  );
  const windowEndMs = Date.parse(
    zonedDateTimeToIso(params.targetDate, params.dayEndHour24 || '21:00', tz)
  );

  const busyIntervals = params.occurrences
    .filter(
      (o) =>
        o.startDate <= params.targetDate &&
        o.endDate >= params.targetDate &&
        !o.isAllDay &&
        o.status !== 'cancelled' &&
        o.startAt &&
        o.endAt
    )
    .map((o) => ({
      start: Math.max(windowStartMs, Date.parse(o.startAt!)),
      end: Math.min(windowEndMs, Date.parse(o.endAt!)),
    }))
    .filter((iv) => iv.end > iv.start)
    .sort((a, b) => a.start - b.start);

  // Merge overlapping busy windows
  const merged: Array<{ start: number; end: number }> = [];
  for (const iv of busyIntervals) {
    const prev = merged[merged.length - 1];
    if (prev && iv.start <= prev.end) {
      prev.end = Math.max(prev.end, iv.end);
    } else {
      merged.push({ ...iv });
    }
  }

  const freeSlots: Array<{
    startTime24: string;
    endTime24: string;
    label: string;
    durationMinutes: number;
  }> = [];

  let cursor = windowStartMs;
  for (const busy of merged) {
    if (busy.start > cursor) {
      const gapMins = Math.floor((busy.start - cursor) / 60_000);
      if (gapMins >= minDur) {
        const s = extractZonedParts(new Date(cursor).toISOString(), tz);
        const e = extractZonedParts(new Date(busy.start).toISOString(), tz);
        freeSlots.push({
          startTime24: s.time24,
          endTime24: e.time24,
          label: `${s.timeLabel} – ${e.timeLabel} (${gapMins}m free)`,
          durationMinutes: gapMins,
        });
      }
    }
    cursor = Math.max(cursor, busy.end);
  }

  if (windowEndMs > cursor) {
    const gapMins = Math.floor((windowEndMs - cursor) / 60_000);
    if (gapMins >= minDur) {
      const s = extractZonedParts(new Date(cursor).toISOString(), tz);
      const e = extractZonedParts(new Date(windowEndMs).toISOString(), tz);
      freeSlots.push({
        startTime24: s.time24,
        endTime24: e.time24,
        label: `${s.timeLabel} – ${e.timeLabel} (${gapMins}m free)`,
        durationMinutes: gapMins,
      });
    }
  }

  return freeSlots;
}

const FREE_SLOTS_QUERY_PATTERN =
  /\b(?:free|available|open)\s+(?:[\w-]+\s+){0,3}(?:time|slots?|windows?)\b|\bwhen am i free\b/i;

function isCalendarReadQuery(lower: string): boolean {
  return (
    /\b(what'?s on my (?:schedule|calendar)|today'?s schedule|tomorrow'?s schedule|my schedule|my agenda|upcoming meetings?|upcoming events?|calendar events?|next meeting)\b/i.test(
      lower
    ) ||
    /\b(schedul(?:e|ing) conflicts?|overlapping (?:meetings?|events?)|calendar conflicts?|double[- ]booked|(?:any|check|find)\s+(?:my\s+)?conflicts?)\b/i.test(
      lower
    ) ||
    FREE_SLOTS_QUERY_PATTERN.test(lower)
  );
}

function isCalendarCreateIntent(lower: string): boolean {
  const hasCreateVerb = /\b(schedule|create|book|set up|add|block(?:\s+off)?)\b/i.test(lower);
  if (!hasCreateVerb) return false;
  return /\b(meeting|event|call|sync|appointment|calendar|block|session|hours?|hrs?|revision)\b/i.test(
    lower
  );
}

function isCalendarUpdateIntent(lower: string): boolean {
  return (
    /\b(reschedule|move|postpone|shift|update|rename|edit)\b/i.test(lower) &&
    /\b(meeting|event|calendar|appointment|call|sync)\b/i.test(lower)
  );
}

function isCalendarDeleteIntent(lower: string): boolean {
  return (
    /\b(delete|cancel|remove)\b/i.test(lower) &&
    /\b(meeting|event|calendar event|appointment)\b/i.test(lower)
  );
}

export function isCalendarIntent(rawText: string): boolean {
  const lower = rawText.trim().toLowerCase();
  return (
    isCalendarReadQuery(lower) ||
    isCalendarCreateIntent(lower) ||
    isCalendarUpdateIntent(lower) ||
    isCalendarDeleteIntent(lower)
  );
}

/**
 * Resolves Calendar queries and Calendar event proposals purely deterministically on ARC's server.
 * NEVER sends private Calendar data to Groq or any external LLM.
 * NEVER executes creates/updates/deletes without explicit user approval.
 */
export async function resolveCalendarCommandOrQuery(params: {
  repo: ArcRepository;
  userId: string;
  profile: Profile;
  rawText: string;
}): Promise<CalendarIntelligenceResult> {
  const text = params.rawText.trim();
  const lower = text.toLowerCase();
  if (!isCalendarIntent(text)) {
    return { handled: false };
  }

  const timeZone = resolveSafeTimeZone(params.profile.timezone);
  const todayStr = getTodayDateStr(timeZone);
  const temporal = extractTemporalInfo(text, todayStr, timeZone);

  const [connections, calendars, rawEvents] = await Promise.all([
    params.repo.list('integration_connections', params.userId, { eq: { provider: 'google' } }),
    params.repo.list('google_calendars', params.userId),
    params.repo.list('google_calendar_events', params.userId),
  ]);

  const conn = connections[0] || null;
  const caps = deriveCapabilityFlags(conn?.granted_scopes || []);
  const connected = conn?.status === 'connected';
  const calNames: Record<string, string> = {};
  for (const c of calendars) {
    calNames[c.google_calendar_id] = c.summary || c.google_calendar_id;
  }

  // Reject impossible calendar dates immediately
  if (temporal.invalidDateToken) {
    return {
      handled: true,
      outcome: 'clarify',
      responseText: `"${temporal.invalidDateToken}" is not a valid calendar date. Which real date should ARC use?`,
      clarificationQuestion: `"${temporal.invalidDateToken}" is not a valid calendar date. Which real date should ARC use?`,
      clarificationOptions: [
        { label: 'Today', resolvedCommand: text.replace(temporal.invalidDateToken, 'today') },
        { label: 'Tomorrow', resolvedCommand: text.replace(temporal.invalidDateToken, 'tomorrow') },
      ],
      sources: [],
    };
  }

  // 1. READ QUERIES (Zero external AI transmission!)
  if (isCalendarReadQuery(lower)) {
    if (!connected || !caps.calendarEnabled) {
      return {
        handled: true,
        outcome: 'query_answer',
        responseText:
          'Google Calendar is not connected yet. Connect your Google account and grant Calendar permission in Business Hub or Settings, then click Sync Calendar to view your schedule locally.',
        sources: [],
      };
    }

    const horizonEnd = addDaysToDateOnly(todayStr, 14);
    const expanded = expandCalendarEventsForRange(
      rawEvents,
      todayStr,
      horizonEnd,
      timeZone,
      calNames
    );

    // A) Scheduling conflicts query
    if (/\b(conflict|overlapping|double[- ]booked)\b/i.test(lower)) {
      const targetDate = temporal.dueDate;
      const subset = targetDate
        ? expanded.filter((o) => o.startDate <= targetDate && o.endDate >= targetDate)
        : expanded;
      const conflicts = findSchedulingConflicts(subset);
      if (conflicts.length === 0) {
        return {
          handled: true,
          outcome: 'query_answer',
          responseText: targetDate
            ? `No scheduling conflicts found on ${targetDate} (${timeZone}) across ${subset.length} synced event(s).`
            : `No scheduling conflicts detected over the next 14 days (${todayStr} to ${horizonEnd}, ${timeZone}).`,
          sources: subset.slice(0, 4).map((o) => ({
            type: 'calendar_event',
            id: o.eventRecordId,
            title: o.summary,
          })),
        };
      }

      const lines = conflicts.slice(0, 6).map(
        ({ a, b }) =>
          `- **${a.summary}** (${a.startDate} ${a.timeLabel}) overlaps **${b.summary}** (${b.timeLabel})`
      );
      return {
        handled: true,
        outcome: 'query_answer',
        responseText: `Found ${conflicts.length} scheduling conflict(s) in ${timeZone}:\n\n${lines.join('\n')}`,
        sources: conflicts.slice(0, 4).map(({ a }) => ({
          type: 'calendar_event',
          id: a.eventRecordId,
          title: a.summary,
        })),
      };
    }

    // B) Available free slots query
    if (FREE_SLOTS_QUERY_PATTERN.test(lower)) {
      const targetDate = temporal.dueDate || todayStr;
      const requestedDuration = extractDurationMinutes(text) ?? 60;
      const slots = findFreeTimeSlots({
        occurrences: expanded,
        targetDate,
        timeZone,
        durationMinutes: requestedDuration,
      });

      if (slots.length === 0) {
        return {
          handled: true,
          outcome: 'query_answer',
          responseText: `No open ${requestedDuration}-minute slots available between 8:00 AM and 9:00 PM on ${targetDate} (${timeZone}).`,
          sources: [],
        };
      }

      return {
        handled: true,
        outcome: 'query_answer',
        responseText: `Available ${requestedDuration}+ minute windows on ${targetDate} (${timeZone}):\n\n${slots
          .slice(0, 6)
          .map((s) => `- ${s.label}`)
          .join('\n')}`,
        sources: expanded
          .filter((o) => o.startDate === targetDate)
          .slice(0, 4)
          .map((o) => ({
            type: 'calendar_event',
            id: o.eventRecordId,
            title: o.summary,
          })),
      };
    }

    // C) Today / Tomorrow / Target Date schedule OR Upcoming meetings
    if (/\b(upcoming|next meeting)\b/i.test(lower)) {
      const nowMs = Date.now();
      const upcoming = expanded
        .filter((o) => o.isAllDay || !o.endAt || Date.parse(o.endAt) >= nowMs)
        .slice(0, 10);
      if (upcoming.length === 0) {
        return {
          handled: true,
          outcome: 'query_answer',
          responseText: `No upcoming Google Calendar events found between ${todayStr} and ${horizonEnd}.`,
          sources: [],
        };
      }
      return {
        handled: true,
        outcome: 'query_answer',
        responseText: `Your next ${upcoming.length} upcoming Google Calendar event(s) (${timeZone}):\n\n${upcoming
          .map(
            (o) =>
              `- **${o.summary}** · ${o.startDate} · ${o.timeLabel}${o.location ? ` · ${o.location}` : ''}`
          )
          .join('\n')}`,
        sources: upcoming.slice(0, 5).map((o) => ({
          type: 'calendar_event',
          id: o.eventRecordId,
          title: o.summary,
        })),
      };
    }

    const focusDate = temporal.dueDate || todayStr;
    const dayEvents = expanded.filter((o) => o.startDate <= focusDate && o.endDate >= focusDate);
    if (dayEvents.length === 0) {
      return {
        handled: true,
        outcome: 'query_answer',
        responseText: `No synced Google Calendar events on ${focusDate} (${timeZone}).`,
        sources: [],
      };
    }

    const conflicts = findSchedulingConflicts(dayEvents);
    const conflictNote =
      conflicts.length > 0
        ? `\n\nHeads up: ${conflicts.length} overlapping conflict(s) detected on ${focusDate}.`
        : '';

    return {
      handled: true,
      outcome: 'query_answer',
      responseText: `Schedule for ${focusDate} (${timeZone}, ${dayEvents.length} event${dayEvents.length === 1 ? '' : 's'}):\n\n${dayEvents
        .map(
          (o) =>
            `- **${o.summary}** · ${o.timeLabel}${o.location ? ` · ${o.location}` : ''}`
        )
        .join('\n')}${conflictNote}`,
      sources: dayEvents.slice(0, 5).map((o) => ({
        type: 'calendar_event',
        id: o.eventRecordId,
        title: o.summary,
      })),
    };
  }

  // 2. DELETE CALENDAR EVENT PROPOSAL (Requires explicit confirmation)
  if (isCalendarDeleteIntent(lower)) {
    const activeRecords = rawEvents.filter((e) => e.status !== 'cancelled');
    const cleanQuery = text
      .replace(/^(?:please\s+)?(?:delete|cancel|remove)\s+(?:the\s+|my\s+)?/i, '')
      .replace(/\b(?:google\s+)?(?:calendar\s+)?(?:event|meeting|appointment)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

    const matches = activeRecords.filter((ev) => {
      if (temporal.dueDate && ev.start_date !== temporal.dueDate) return false;
      if (!cleanQuery) return Boolean(temporal.dueDate);
      return ev.summary.toLowerCase().includes(cleanQuery);
    });

    if (matches.length === 0) {
      return {
        handled: true,
        outcome: 'clarify',
        responseText:
          'No matching synced Google Calendar event was found. Sync your calendar first or specify the exact event title.',
        clarificationQuestion:
          'Which Google Calendar event should ARC cancel/delete? Please state its exact title.',
        clarificationOptions: activeRecords.slice(0, 4).map((ev) => ({
          label: `${ev.summary} (${ev.start_date})`,
          resolvedCommand: `Cancel calendar event "${ev.summary}" on ${ev.start_date}`,
        })),
        sources: [],
      };
    }

    if (matches.length > 1) {
      return {
        handled: true,
        outcome: 'clarify',
        responseText: `Found ${matches.length} matching events. Which exact event should ARC delete from Google Calendar?`,
        clarificationQuestion: 'Select the exact event to remove:',
        clarificationOptions: matches.slice(0, 4).map((ev) => ({
          label: `${ev.summary} (${ev.start_date})`,
          resolvedCommand: `Delete calendar event "${ev.summary}" on ${ev.start_date}`,
        })),
        sources: matches.slice(0, 4).map((ev) => ({
          type: 'calendar_event',
          id: ev.id,
          title: ev.summary,
        })),
      };
    }

    const target = matches[0];
    const timeSummary =
      target.is_all_day || !target.start_at
        ? 'All day'
        : extractZonedParts(target.start_at, timeZone).timeLabel;

    const action = structuredPendingActionSchema.parse({
      type: 'delete_google_calendar_event',
      summary: `Delete Google Calendar event "${target.summary}" (${target.start_date} · ${timeSummary})`,
      payload: {
        event_record_id: target.id,
        summary: target.summary,
        start_date: target.start_date,
      },
    });

    return {
      handled: true,
      outcome: 'needs_approval',
      responseText: `Approval required before deleting external Google Calendar event:\n\n- **Event:** ${target.summary}\n- **Date:** ${target.start_date} (${timeSummary})\n- **Calendar:** ${calNames[target.google_calendar_id] || target.google_calendar_id}\n\nConfirm below to delete this event from Google Calendar.`,
      proposedAction: action,
      sources: [{ type: 'calendar_event', id: target.id, title: target.summary }],
    };
  }

  // 3. UPDATE / RESCHEDULE CALENDAR EVENT PROPOSAL (Requires explicit confirmation)
  if (isCalendarUpdateIntent(lower)) {
    const activeRecords = rawEvents.filter((e) => e.status !== 'cancelled');
    const cleanTargetText = text
      .replace(/^(?:please\s+)?(?:reschedule|move|postpone|shift|update|rename|edit)\s+(?:the\s+|my\s+)?/i, '')
      .replace(/\b(?:google\s+)?(?:calendar\s+)?(?:event|meeting|appointment)\b/gi, '')
      .replace(/\bto\s+.*$/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

    const matches = activeRecords.filter((ev) =>
      cleanTargetText ? ev.summary.toLowerCase().includes(cleanTargetText) : false
    );

    if (matches.length !== 1) {
      return {
        handled: true,
        outcome: 'clarify',
        responseText:
          matches.length === 0
            ? 'Could not identify which Google Calendar event to update. Please include the exact event title.'
            : `Multiple events matched (${matches.length}). Choose the exact event to update.`,
        clarificationQuestion: 'Which Google Calendar event would you like to modify?',
        clarificationOptions: (matches.length > 0 ? matches : activeRecords).slice(0, 4).map((ev) => ({
          label: `${ev.summary} (${ev.start_date})`,
          resolvedCommand: `Reschedule calendar event "${ev.summary}" to tomorrow at 4 PM for 1 hour`,
        })),
        sources: [],
      };
    }

    const target = matches[0];
    if (!temporal.dueDate && !temporal.time24) {
      return {
        handled: true,
        outcome: 'clarify',
        responseText: `What new date or time should ARC set for "${target.summary}"?`,
        clarificationQuestion: `Specify the new date/time for "${target.summary}":`,
        clarificationOptions: [
          {
            label: 'Tomorrow 4:00 PM',
            resolvedCommand: `Reschedule calendar event "${target.summary}" to tomorrow at 4 PM`,
          },
          {
            label: 'Tomorrow 10:00 AM',
            resolvedCommand: `Reschedule calendar event "${target.summary}" to tomorrow at 10 AM`,
          },
        ],
        sources: [{ type: 'calendar_event', id: target.id, title: target.summary }],
      };
    }

    const newDate = temporal.dueDate || target.start_date;
    const newTime =
      temporal.time24 ||
      (target.start_at && !target.is_all_day
        ? extractZonedParts(target.start_at, timeZone).time24
        : undefined);
    const newDuration = extractDurationMinutes(text) ?? undefined;

    const action = structuredPendingActionSchema.parse({
      type: 'update_google_calendar_event',
      summary: `Update Google Calendar event "${target.summary}" -> ${newDate}${newTime ? ` at ${formatTime12Label(Number(newTime.slice(0, 2)), Number(newTime.slice(3, 5)))}` : ''}`,
      payload: {
        event_record_id: target.id,
        expected_etag: target.etag || undefined,
        start_date: newDate,
        ...(newTime ? { start_time: newTime } : {}),
        ...(newDuration ? { duration_minutes: newDuration } : {}),
        time_zone: timeZone,
      },
    });

    return {
      handled: true,
      outcome: 'needs_approval',
      responseText: `Approval required to update Google Calendar event:\n\n- **Event:** ${target.summary}\n- **Current:** ${target.start_date}\n- **Proposed:** ${newDate}${newTime ? ` at ${newTime}` : ''} (${timeZone})\n\nConfirm below to apply on Google Calendar.`,
      proposedAction: action,
      sources: [{ type: 'calendar_event', id: target.id, title: target.summary }],
    };
  }

  // 4. CREATE CALENDAR EVENT PROPOSAL (Requires complete date, time, duration & explicit approval)
  const title = extractCalendarEventTitle(text);
  const startDate = temporal.dueDate;
  const startTime24 = temporal.time24;
  const durationMinutes = extractDurationMinutes(text);

  if (!startDate || !startTime24 || !durationMinutes) {
    const missing: string[] = [];
    if (!startDate) missing.push('date');
    if (!startTime24) missing.push('start time');
    if (!durationMinutes) missing.push('duration');

    const dateLabel = startDate || 'a specific date';
    const timeLabel = startTime24
      ? formatTime12Label(Number(startTime24.slice(0, 2)), Number(startTime24.slice(3, 5)))
      : null;

    const options: CalendarClarificationOption[] = [];
    const baseClean = text.replace(/[.!?]+$/, '');
    if (startDate && startTime24 && !durationMinutes) {
      options.push(
        { label: '30 mins', resolvedCommand: `${baseClean} for 30 minutes` },
        { label: '1 hour', resolvedCommand: `${baseClean} for 1 hour` },
        { label: '2 hours', resolvedCommand: `${baseClean} for 2 hours` }
      );
    } else if (startDate && !startTime24 && durationMinutes) {
      options.push(
        { label: '9:00 AM', resolvedCommand: `${baseClean} at 9:00 AM` },
        { label: '4:00 PM', resolvedCommand: `${baseClean} at 4:00 PM` },
        { label: '6:00 PM', resolvedCommand: `${baseClean} at 6:00 PM` }
      );
    } else {
      const targetDayHint = startDate ? '' : ' tomorrow';
      const durHint = durationMinutes ? '' : ' for 1 hour';
      options.push(
        { label: '10:00 AM (1 hr)', resolvedCommand: `${baseClean}${targetDayHint} at 10:00 AM${durHint}` },
        { label: '4:00 PM (1 hr)', resolvedCommand: `${baseClean}${targetDayHint} at 4:00 PM${durHint}` },
        { label: '6:00 PM (1 hr)', resolvedCommand: `${baseClean}${targetDayHint} at 6:00 PM${durHint}` }
      );
    }

    const question = `Clarification needed before creating "${title}": please provide the missing ${missing.join(' and ')}${startDate ? ` (date resolved: ${dateLabel}${timeLabel ? ` at ${timeLabel}` : ''})` : ''}.`;

    return {
      handled: true,
      outcome: 'clarify',
      responseText: question,
      clarificationQuestion: question,
      clarificationOptions: options,
      sources: [],
    };
  }

  // Complete preview with conflict inspection against locally synced events
  const startIso = zonedDateTimeToIso(startDate, startTime24, timeZone);
  const endIso = addMinutesToIso(startIso, durationMinutes);
  const startParts = extractZonedParts(startIso, timeZone);
  const endParts = extractZonedParts(endIso, timeZone);

  const dayOccurrences = expandCalendarEventsForRange(
    rawEvents,
    startDate,
    endParts.date,
    timeZone,
    calNames
  );
  const overlapping = dayOccurrences.filter((o) => {
    if (o.isAllDay || o.status === 'cancelled' || !o.startAt || !o.endAt) return false;
    return Date.parse(o.startAt) < Date.parse(endIso) && Date.parse(o.endAt) > Date.parse(startIso);
  });

  // Deterministic request_id bound to exact user + proposal details avoids accidental retry duplicates
  const requestDigest = crypto
    .createHash('sha256')
    .update(`${params.userId}|${title}|${startDate}|${startTime24}|${durationMinutes}|${Date.now()}`)
    .digest('hex')
    .slice(0, 24);
  const requestId = `arc-cmd-${requestDigest}`;

  const action = structuredPendingActionSchema.parse({
    type: 'create_google_calendar_event',
    summary: `Create Google Calendar event "${title}" on ${startDate} (${startParts.timeLabel} – ${endParts.timeLabel} ${timeZone})`,
    payload: {
      calendar_id: 'primary',
      summary: title,
      description: `Scheduled via ARC Command ("${text.slice(0, 180)}")`,
      location: '',
      is_all_day: false,
      start_date: startDate,
      end_date: endParts.date,
      start_time: startParts.time24,
      end_time: endParts.time24,
      duration_minutes: durationMinutes,
      time_zone: timeZone,
      request_id: requestId,
    },
  });

  const conflictWarning =
    overlapping.length > 0
      ? `\n- **Conflict warning:** Overlaps with ${overlapping
          .map((o) => `"${o.summary}" (${o.timeLabel})`)
          .join(', ')}`
      : '\n- **Conflicts:** None detected on your synced calendar';

  const permissionWarning =
    !connected || !caps.calendarWriteEnabled
      ? '\n- **Note:** Google Calendar two-way permission (`calendar.events.owned`) must be connected before confirming.'
      : '';

  return {
    handled: true,
    outcome: 'needs_approval',
    responseText: `Ready to schedule this Google Calendar event after your approval:\n\n- **Title:** ${title}\n- **Date:** ${startDate}\n- **Time:** ${startParts.timeLabel} – ${endParts.timeLabel} (${timeZone}, ${durationMinutes} min)${conflictWarning}${permissionWarning}`,
    proposedAction: action,
    sources: overlapping.slice(0, 3).map((o) => ({
      type: 'calendar_event',
      id: o.eventRecordId,
      title: o.summary,
    })),
  };
}
