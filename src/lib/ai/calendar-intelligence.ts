import { recordHandlingRule, untrustedRecords } from '@/lib/ai/untrusted-records';
import crypto from 'node:crypto';
import { z } from 'zod';
import { isAiConfigured, resolveAiModel } from '@/lib/config';
import { extractTemporalInfo } from '@/lib/ai/date-parser';
import {
  assertUserAiBudget,
  estimateTokenCount,
  recordModelUsageMetric,
} from '@/models/router';
import { getAiProvider } from '@/lib/ai/provider';
import {
  structuredPendingActionSchema,
  type ValidatedPendingAction,
} from '@/lib/ai/schemas';
import type { ArcRepository } from '@/lib/db/repository';
import {
  addDaysToDateOnly,
  getTodayDateStr,
  getWeekBounds,
} from '@/lib/domain/calculations';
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
import type { Contact, GoogleCalendarEvent, GoogleCalendarRecord, Profile } from '@/lib/types';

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

export const calendarToolCallSchema = z.discriminatedUnion('tool', [
  z.object({
    tool: z.literal('list_events'),
    fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    calendarQuery: z.string().max(120).optional(),
    summarize: z.boolean().optional().default(false),
    nextOnly: z.boolean().optional().default(false),
  }),
  z.object({
    tool: z.literal('search_events'),
    query: z.string().trim().min(1).max(120),
    fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }),
  z.object({
    tool: z.literal('check_availability'),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    timeOfDay: z.enum(['full', 'morning', 'afternoon', 'evening']).optional().default('full'),
    durationMinutes: z.number().int().min(15).max(480).optional().default(60),
  }),
  z.object({
    tool: z.literal('detect_conflicts'),
    fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }),
  z.object({
    tool: z.literal('propose_create_event'),
    summary: z.string().trim().min(1).max(240),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).nullable().optional(),
    durationMinutes: z.number().int().min(5).max(1440).nullable().optional(),
    description: z.string().max(2000).optional(),
    location: z.string().max(500).optional(),
    calendarName: z.string().max(120).optional(),
    attendees: z.array(z.string().trim().email()).max(20).optional(),
  }),
  z.object({
    tool: z.literal('propose_update_event'),
    eventQuery: z.string().trim().min(1).max(180),
    dateFilter: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    newDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    newTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
    durationMinutes: z.number().int().min(5).max(1440).optional(),
    newSummary: z.string().trim().min(1).max(240).optional(),
    newDescription: z.string().max(2000).optional(),
    newLocation: z.string().max(500).optional(),
    attendees: z.array(z.string().trim().email()).max(20).optional(),
    addAttendees: z.array(z.string().trim().email()).max(20).optional(),
  }),
  z.object({
    tool: z.literal('propose_delete_event'),
    eventQuery: z.string().trim().max(180).optional(),
    dateFilter: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }),
]);

export type CalendarToolCall = z.infer<typeof calendarToolCallSchema>;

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

  title = title
    .replace(
      /^(?:please\s+)?(?:schedule|create|book|add|set\s+up|block(?:\s+off)?|plan)\s+(?:a|an|my|the)?\s*/i,
      ''
    )
    .replace(
      /^(?:(\d+(?:\.\d+)?|one|two|three|four|five|six|half(?:\s+an)?)\s*(?:hours?|hrs?|minutes?|mins?)\s+(?:for|of)\s+)/i,
      ''
    )
    .replace(/\b(?:on|to|in)\s+(?:my\s+)?[a-z0-9 _-]{2,30}\s+calendar\b/gi, '')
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

function extractInlineEmails(text: string): string[] {
  const matches = text.match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi) || [];
  return Array.from(new Set(matches.map((m) => m.trim().toLowerCase())));
}

function resolveMatchingContactEmails(
  text: string,
  contacts: Contact[]
): { emails: string[]; matchedNames: string[] } {
  const lower = text.toLowerCase();
  const emails: string[] = [];
  const matchedNames: string[] = [];
  for (const c of contacts) {
    const email = (c.email || '').trim().toLowerCase();
    const name = (c.name || '').trim();
    if (!email || !name) continue;
    const tokens = name
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    const fullMatch = lower.includes(name.toLowerCase());
    const firstMatch = tokens.length > 0 && new RegExp(`\\bwith\\s+${tokens[0]}\\b`, 'i').test(lower);
    const inviteMatch =
      tokens.length > 0 && new RegExp(`\\b(?:invite|add)\\s+${tokens[0]}\\b`, 'i').test(lower);
    if (fullMatch || firstMatch || inviteMatch) {
      if (!emails.includes(email)) emails.push(email);
      if (!matchedNames.includes(name)) matchedNames.push(name);
    }
  }
  return { emails, matchedNames };
}

function resolveTargetCalendarFromText(
  text: string,
  calendars: GoogleCalendarRecord[]
): GoogleCalendarRecord | null {
  const lower = text.toLowerCase();
  for (const cal of calendars) {
    const calName = (cal.summary || '').trim().toLowerCase();
    if (!calName) continue;
    if (
      lower.includes(`${calName} calendar`) ||
      new RegExp(`\\b(?:on|to|in)\\s+(?:my\\s+)?${calName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower)
    ) {
      return cal;
    }
  }
  return null;
}

function resolveDateRangeFromText(
  text: string,
  todayStr: string,
  timeZone: string
): { fromDate: string; toDate: string; label: string } {
  const lower = text.toLowerCase();
  const temporal = extractTemporalInfo(text, todayStr, timeZone);

  if (/\bnext week\b/i.test(lower)) {
    const bounds = getWeekBounds(todayStr);
    const fromDate = addDaysToDateOnly(bounds.start, 7);
    const toDate = addDaysToDateOnly(bounds.end, 7);
    return { fromDate, toDate, label: `next week (${fromDate} to ${toDate})` };
  }

  if (/\bthis week\b|\bweekly\b/i.test(lower)) {
    const bounds = getWeekBounds(todayStr);
    return { fromDate: bounds.start, toDate: bounds.end, label: `this week (${bounds.start} to ${bounds.end})` };
  }

  const nextNDays = lower.match(/\b(?:next|upcoming)\s+(\d{1,2})\s+days?\b/i);
  if (nextNDays) {
    const n = Math.min(60, Math.max(1, Number(nextNDays[1])));
    const toDate = addDaysToDateOnly(todayStr, n);
    return { fromDate: todayStr, toDate, label: `next ${n} days (${todayStr} to ${toDate})` };
  }

  if (temporal.dueDate) {
    return { fromDate: temporal.dueDate, toDate: temporal.dueDate, label: temporal.dueDate };
  }

  return { fromDate: todayStr, toDate: todayStr, label: todayStr };
}

function resolveTimeOfDayWindow(lower: string): {
  timeOfDay: 'full' | 'morning' | 'afternoon' | 'evening';
  start24: string;
  end24: string;
  label: string;
} {
  if (/\bmorning\b/i.test(lower)) {
    return { timeOfDay: 'morning', start24: '08:00', end24: '12:00', label: 'morning (8:00 AM – 12:00 PM)' };
  }
  if (/\bafternoon\b/i.test(lower)) {
    return { timeOfDay: 'afternoon', start24: '12:00', end24: '17:00', label: 'afternoon (12:00 PM – 5:00 PM)' };
  }
  if (/\bevening|night\b/i.test(lower)) {
    return { timeOfDay: 'evening', start24: '17:00', end24: '21:00', label: 'evening (5:00 PM – 9:00 PM)' };
  }
  return { timeOfDay: 'full', start24: '08:00', end24: '21:00', label: 'day (8:00 AM – 9:00 PM)' };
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
 * Finds available free intervals of at least `durationMinutes` between `dayStartHour24` and `dayEndHour24`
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
  /\b(?:free|available|open)\s+(?:[\w-]+\s+){0,3}(?:time|slots?|windows?(?=$|[?.!,]|\s+(?:for|on|this|next|today|tomorrow|in|between|after|before|during|from|at)\b)|today|tomorrow|morning|afternoon|evening|monday|tuesday|wednesday|thursday|friday|saturday|sunday|on\s+\w+|this|next)\b|\b(?:am\s+i|are\s+we)\s+(?:free|available|busy)\b|\bwhen am i free\b/i;

function isCalendarReadQuery(lower: string): boolean {
  return (
    /\b(what'?s on my (?:schedule|calendar)|what do i have scheduled|what do i have on|show my schedule|show my calendar|summarize (?:my )?(?:daily|weekly|today'?s|tomorrow'?s)?\s*(?:schedule|calendar|agenda)|today'?s schedule|tomorrow'?s schedule|my schedule|my agenda|upcoming meetings?|upcoming events?|calendar events?|next meeting)\b/i.test(
      lower
    ) ||
    /\b(schedul(?:e|ing) conflicts?|overlapping (?:meetings?|events?)|calendar conflicts?|double[- ]booked|(?:any|check|find)\s+(?:my\s+)?conflicts?)\b/i.test(
      lower
    ) ||
    /\b(search|find|show|any|do i have)\s+(?:my\s+)?(?:calendar\s+)?(?:events?|meetings?|appointments?)\s+(?:with|about|for|mentioning|matching|named|on)\b/i.test(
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
    /\b(reschedule|move|postpone|shift|update|rename|edit|invite)\b/i.test(lower) &&
    /\b(meeting|event|calendar|appointment|call|sync|attendee|attendees|description|location)\b/i.test(
      lower
    )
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

interface CalendarRuntimeBundle {
  userId: string;
  timeZone: string;
  todayStr: string;
  connected: boolean;
  canRead: boolean;
  canWrite: boolean;
  calendars: GoogleCalendarRecord[];
  calNames: Record<string, string>;
  rawEvents: GoogleCalendarEvent[];
  contacts: Contact[];
}

function formatOccurrenceBullet(o: ExpandedCalendarOccurrence, showDate = false): string {
  const parts = [
    `**${o.summary}**`,
    showDate ? o.startDate : null,
    o.timeLabel,
    o.location ? `@ ${o.location}` : null,
    `[${o.calendarName}]`,
    o.isRecurring ? '(Recurring)' : null,
  ].filter(Boolean);
  const attendeeLine =
    o.attendees && o.attendees.length > 0
      ? ` — Attendees: ${o.attendees
          .slice(0, 4)
          .map((a) => a.displayName || a.email)
          .join(', ')}${o.attendees.length > 4 ? ` +${o.attendees.length - 4}` : ''}`
      : '';
  return `- ${parts.join(' · ')}${attendeeLine}`;
}

/**
 * Typed, validated Server-Side Calendar Tool Executor.
 * Executes ONLY against authenticated user records in `google_calendars`, `google_calendar_events`, and `contacts`.
 * Write tools strictly return previewed `PendingAction` proposals (`needs_approval`) or `clarify`.
 */
export async function executeCalendarTool(
  toolCall: CalendarToolCall,
  ctx: CalendarRuntimeBundle,
  rawText = ''
): Promise<CalendarIntelligenceResult> {
  const { timeZone, todayStr, connected, canRead, canWrite, calendars, calNames, rawEvents } = ctx;

  if (
    toolCall.tool === 'list_events' ||
    toolCall.tool === 'search_events' ||
    toolCall.tool === 'check_availability' ||
    toolCall.tool === 'detect_conflicts'
  ) {
    if (!connected || !canRead) {
      return {
        handled: true,
        outcome: 'query_answer',
        responseText:
          'Google Calendar is not connected yet. Connect your Google account and grant Calendar permission in Business Hub, Calendar, or Settings, then sync your calendars.',
        sources: [],
      };
    }
  }

  if (toolCall.tool === 'detect_conflicts') {
    const fromDate = toolCall.fromDate || todayStr;
    const toDate = toolCall.toDate || addDaysToDateOnly(todayStr, 14);
    const expanded = expandCalendarEventsForRange(rawEvents, fromDate, toDate, timeZone, calNames);
    const conflicts = findSchedulingConflicts(expanded);
    if (conflicts.length === 0) {
      return {
        handled: true,
        outcome: 'query_answer',
        responseText:
          fromDate === toDate
            ? `No scheduling conflicts found on ${fromDate} (${timeZone}) across ${expanded.length} synced event(s).`
            : `No scheduling conflicts detected from ${fromDate} to ${toDate} (${timeZone}).`,
        sources: expanded.slice(0, 4).map((o) => ({
          type: 'calendar_event',
          id: o.eventRecordId,
          title: o.summary,
        })),
      };
    }
    return {
      handled: true,
      outcome: 'query_answer',
      responseText:
        `Detected ${conflicts.length} overlapping scheduling conflict(s) (${timeZone}):\n\n` +
        conflicts
          .map(
            (c) =>
              `- **${c.a.startDate}:** "${c.a.summary}" (${c.a.timeLabel}, ${c.a.calendarName}) overlaps with "${c.b.summary}" (${c.b.timeLabel}, ${c.b.calendarName})`
          )
          .join('\n'),
      sources: conflicts.slice(0, 5).flatMap((c) => [
        { type: 'calendar_event', id: c.a.eventRecordId, title: c.a.summary },
        { type: 'calendar_event', id: c.b.eventRecordId, title: c.b.summary },
      ]),
    };
  }

  if (toolCall.tool === 'check_availability') {
    const targetDate = toolCall.date;
    const expanded = expandCalendarEventsForRange(
      rawEvents,
      targetDate,
      targetDate,
      timeZone,
      calNames
    );
    const dayStartHour24 =
      toolCall.timeOfDay === 'morning'
        ? '08:00'
        : toolCall.timeOfDay === 'afternoon'
          ? '12:00'
          : toolCall.timeOfDay === 'evening'
            ? '17:00'
            : '08:00';
    const dayEndHour24 =
      toolCall.timeOfDay === 'morning'
        ? '12:00'
        : toolCall.timeOfDay === 'afternoon'
          ? '17:00'
          : toolCall.timeOfDay === 'evening'
            ? '21:00'
            : '21:00';
    const windowLabel =
      toolCall.timeOfDay === 'morning'
        ? 'morning (8:00 AM – 12:00 PM)'
        : toolCall.timeOfDay === 'afternoon'
          ? 'afternoon (12:00 PM – 5:00 PM)'
          : toolCall.timeOfDay === 'evening'
            ? 'evening (5:00 PM – 9:00 PM)'
            : 'day (8:00 AM – 9:00 PM)';

    const slots = findFreeTimeSlots({
      occurrences: expanded,
      targetDate,
      timeZone,
      durationMinutes: toolCall.durationMinutes,
      dayStartHour24,
      dayEndHour24,
    });
    const allDayBusy = expanded.filter((o) => o.isAllDay && o.status !== 'cancelled');
    const allDayNote =
      allDayBusy.length > 0
        ? `\n\nAll-day event(s) on ${targetDate}: ${allDayBusy
            .map((e) => `"${e.summary}" [${e.calendarName}]`)
            .join(', ')}.`
        : '';

    if (slots.length === 0) {
      return {
        handled: true,
        outcome: 'query_answer',
        responseText: `No open ${toolCall.durationMinutes}-minute slots remain during ${windowLabel} on ${targetDate} (${timeZone}).${allDayNote}`,
        sources: expanded.slice(0, 4).map((o) => ({
          type: 'calendar_event',
          id: o.eventRecordId,
          title: o.summary,
        })),
      };
    }

    const windowStartIso = zonedDateTimeToIso(targetDate, dayStartHour24, timeZone);
    const windowEndIso = zonedDateTimeToIso(targetDate, dayEndHour24, timeZone);
    const busyDuringWindow = expanded.filter(
      (o) =>
        !o.isAllDay &&
        o.status !== 'cancelled' &&
        o.startAt &&
        o.endAt &&
        Date.parse(o.startAt) < Date.parse(windowEndIso) &&
        Date.parse(o.endAt) > Date.parse(windowStartIso)
    );
    const busyNote =
      busyDuringWindow.length > 0
        ? `\n\nScheduled during this window:\n${busyDuringWindow.map((o) => formatOccurrenceBullet(o)).join('\n')}`
        : '';

    return {
      handled: true,
      outcome: 'query_answer',
      responseText: `Available ${toolCall.durationMinutes}+ min time slots on ${targetDate} · ${windowLabel} (${timeZone}):\n\n${slots
        .map((s) => `- ${s.label}`)
        .join('\n')}${busyNote}${allDayNote}`,
      sources: expanded.slice(0, 4).map((o) => ({
        type: 'calendar_event',
        id: o.eventRecordId,
        title: o.summary,
      })),
    };
  }

  if (toolCall.tool === 'search_events') {
    const fromDate = toolCall.fromDate || addDaysToDateOnly(todayStr, -14);
    const toDate = toolCall.toDate || addDaysToDateOnly(todayStr, 45);
    const expanded = expandCalendarEventsForRange(rawEvents, fromDate, toDate, timeZone, calNames);
    const q = toolCall.query.toLowerCase();
    const matches = expanded.filter((o) => {
      if (o.status === 'cancelled') return false;
      const haystack = [
        o.summary,
        o.description,
        o.location,
        o.calendarName,
        o.organizerEmail,
        o.organizerDisplayName,
        ...o.attendees.flatMap((a) => [a.email, a.displayName || '']),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    if (matches.length === 0) {
      return {
        handled: true,
        outcome: 'query_answer',
        responseText: `No synced Google Calendar events matched "${toolCall.query}" between ${fromDate} and ${toDate} (${timeZone}).`,
        sources: [],
      };
    }

    return {
      handled: true,
      outcome: 'query_answer',
      responseText: `Found ${matches.length} Google Calendar event(s) matching "${toolCall.query}" (${timeZone}):\n\n${matches
        .slice(0, 12)
        .map((o) => formatOccurrenceBullet(o, true))
        .join('\n')}`,
      sources: matches.slice(0, 6).map((o) => ({
        type: 'calendar_event',
        id: o.eventRecordId,
        title: o.summary,
      })),
    };
  }

  if (toolCall.tool === 'list_events') {
    const expanded = expandCalendarEventsForRange(
      rawEvents,
      toolCall.fromDate,
      toolCall.toDate,
      timeZone,
      calNames
    );
    const calFilter = toolCall.calendarQuery?.toLowerCase();
    const filtered = calFilter
      ? expanded.filter(
          (o) =>
            (o.calendarName || '').toLowerCase().includes(calFilter) ||
            o.googleCalendarId.toLowerCase().includes(calFilter)
        )
      : expanded;

    if (toolCall.nextOnly) {
      const nowMs = Date.now();
      const upcoming = filtered
        .filter((o) => o.isAllDay || !o.endAt || Date.parse(o.endAt) >= nowMs)
        .slice(0, 10);
      if (upcoming.length === 0) {
        return {
          handled: true,
          outcome: 'query_answer',
          responseText: `No upcoming Google Calendar events found between ${toolCall.fromDate} and ${toolCall.toDate}.`,
          sources: [],
        };
      }
      return {
        handled: true,
        outcome: 'query_answer',
        responseText: `Your next ${upcoming.length} upcoming Google Calendar event(s) (${timeZone}):\n\n${upcoming
          .map((o) => formatOccurrenceBullet(o, true))
          .join('\n')}`,
        sources: upcoming.slice(0, 5).map((o) => ({
          type: 'calendar_event',
          id: o.eventRecordId,
          title: o.summary,
        })),
      };
    }

    if (filtered.length === 0) {
      return {
        handled: true,
        outcome: 'query_answer',
        responseText:
          toolCall.fromDate === toolCall.toDate
            ? `No synced Google Calendar events on ${toolCall.fromDate} (${timeZone}).`
            : `No synced Google Calendar events from ${toolCall.fromDate} to ${toolCall.toDate} (${timeZone}).`,
        sources: [],
      };
    }

    const conflicts = findSchedulingConflicts(filtered);
    const conflictNote =
      conflicts.length > 0
        ? `\n\nHeads up: ${conflicts.length} overlapping conflict(s) detected in this range.`
        : '';

    let summaryStatsLine = '';
    if (toolCall.summarize) {
      let totalMins = 0;
      const calCounts = new Map<string, number>();
      for (const o of filtered) {
        const calLabel = o.calendarName || o.googleCalendarId || 'Google Calendar';
        calCounts.set(calLabel, (calCounts.get(calLabel) || 0) + 1);
        if (!o.isAllDay && o.startAt && o.endAt) {
          totalMins += Math.max(0, Math.round((Date.parse(o.endAt) - Date.parse(o.startAt)) / 60_000));
        }
      }
      const hoursLabel = `${(totalMins / 60).toFixed(1)}h`;
      const calBreakdown = Array.from(calCounts.entries())
        .map(([name, cnt]) => `${name}: ${cnt}`)
        .join(', ');
      summaryStatsLine = `Summary: ${filtered.length} event(s), ${hoursLabel} timed load (${calBreakdown}).\n\n`;
    }

    const rangeLabel =
      toolCall.fromDate === toolCall.toDate
        ? toolCall.fromDate
        : `${toolCall.fromDate} to ${toolCall.toDate}`;

    return {
      handled: true,
      outcome: 'query_answer',
      responseText: `Schedule for ${rangeLabel} (${timeZone}, ${filtered.length} event${filtered.length === 1 ? '' : 's'}):\n\n${summaryStatsLine}${filtered
        .slice(0, 25)
        .map((o) => formatOccurrenceBullet(o, toolCall.fromDate !== toolCall.toDate))
        .join('\n')}${conflictNote}`,
      sources: filtered.slice(0, 5).map((o) => ({
        type: 'calendar_event',
        id: o.eventRecordId,
        title: o.summary,
      })),
    };
  }

  if (toolCall.tool === 'propose_delete_event') {
    const activeRecords = rawEvents.filter((e) => e.status !== 'cancelled');
    const q = (toolCall.eventQuery || '').trim().toLowerCase();
    const matches = activeRecords.filter((ev) => {
      if (toolCall.dateFilter && ev.start_date !== toolCall.dateFilter) return false;
      if (!q) return Boolean(toolCall.dateFilter);
      return (
        ev.summary.toLowerCase().includes(q) ||
        ev.description.toLowerCase().includes(q) ||
        ev.location.toLowerCase().includes(q) ||
        ev.attendees.some(
          (a) =>
            a.email.toLowerCase().includes(q) ||
            (a.displayName || '').toLowerCase().includes(q)
        )
      );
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
        responseText: `Found ${matches.length} matching events. Which exact event should ARC delete from Google Calendar?\n\n${matches
          .slice(0, 6)
          .map(
            (ev) =>
              `- **${ev.summary}** (${ev.start_date} · ${ev.is_all_day || !ev.start_at ? 'All day' : extractZonedParts(ev.start_at, timeZone).timeLabel} · [${calNames[ev.google_calendar_id] || ev.google_calendar_id}])`
          )
          .join('\n')}`,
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
    const calLabel = calNames[target.google_calendar_id] || target.google_calendar_id;

    const action = structuredPendingActionSchema.parse({
      type: 'delete_google_calendar_event',
      summary: `Delete Google Calendar event "${target.summary}" (${target.start_date} · ${timeSummary} · ${calLabel})`,
      payload: {
        event_record_id: target.id,
        summary: target.summary,
        start_date: target.start_date,
      },
    });

    const permissionWarning =
      !connected || !canWrite
        ? '\n- **Note:** Google Calendar write access (`calendar.events`) must be connected before confirming.'
        : '';

    return {
      handled: true,
      outcome: 'needs_approval',
      responseText: `Approval required before deleting external Google Calendar event:\n\n- **Event:** ${target.summary}\n- **Calendar:** ${calLabel}\n- **Date:** ${target.start_date} (${timeSummary})${permissionWarning}\n\nConfirm below to delete this event from Google Calendar.`,
      proposedAction: action,
      sources: [{ type: 'calendar_event', id: target.id, title: target.summary }],
    };
  }

  if (toolCall.tool === 'propose_update_event') {
    const activeRecords = rawEvents.filter((e) => e.status !== 'cancelled');
    const q = toolCall.eventQuery.trim().toLowerCase();
    const matches = activeRecords.filter((ev) => {
      if (toolCall.dateFilter && ev.start_date !== toolCall.dateFilter) return false;
      return ev.summary.toLowerCase().includes(q);
    });

    if (matches.length !== 1) {
      const candidateList = matches.length > 0 ? matches : activeRecords;
      return {
        handled: true,
        outcome: 'clarify',
        responseText:
          matches.length === 0
            ? 'Could not identify which Google Calendar event to update. Please include the exact event title.'
            : `Multiple events matched (${matches.length}). Choose the exact event to update:\n\n${matches
                .slice(0, 6)
                .map(
                  (ev) =>
                    `- **${ev.summary}** (${ev.start_date} · [${calNames[ev.google_calendar_id] || ev.google_calendar_id}])`
                )
                .join('\n')}`,
        clarificationQuestion: 'Which Google Calendar event would you like to modify?',
        clarificationOptions: candidateList.slice(0, 4).map((ev) => ({
          label: `${ev.summary} (${ev.start_date})`,
          resolvedCommand: `Reschedule calendar event "${ev.summary}" on ${ev.start_date} to tomorrow at 4 PM for 1 hour`,
        })),
        sources: matches.slice(0, 4).map((ev) => ({
          type: 'calendar_event',
          id: ev.id,
          title: ev.summary,
        })),
      };
    }

    const target = matches[0];
    const hasFieldChange = Boolean(
      toolCall.newDate ||
        toolCall.newTime ||
        toolCall.durationMinutes ||
        toolCall.newSummary ||
        toolCall.newDescription !== undefined ||
        toolCall.newLocation !== undefined ||
        toolCall.attendees ||
        (toolCall.addAttendees && toolCall.addAttendees.length > 0)
    );

    if (!hasFieldChange) {
      return {
        handled: true,
        outcome: 'clarify',
        responseText: `What change should ARC make to "${target.summary}"?`,
        clarificationQuestion: `Specify the new date, time, title, description, or attendees for "${target.summary}":`,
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

    const newDate = toolCall.newDate || target.start_date;
    const newTime =
      toolCall.newTime ||
      (target.start_at && !target.is_all_day
        ? extractZonedParts(target.start_at, timeZone).time24
        : undefined);
    const mergedAttendees = toolCall.attendees
      ? toolCall.attendees
      : toolCall.addAttendees && toolCall.addAttendees.length > 0
        ? Array.from(
            new Set([
              ...target.attendees.map((a) => a.email.trim().toLowerCase()).filter(Boolean),
              ...toolCall.addAttendees,
            ])
          )
        : undefined;
    const calLabel = calNames[target.google_calendar_id] || target.google_calendar_id;

    const action = structuredPendingActionSchema.parse({
      type: 'update_google_calendar_event',
      summary: `Update Google Calendar event "${toolCall.newSummary || target.summary}" (${calLabel}) -> ${newDate}${newTime ? ` at ${formatTime12Label(Number(newTime.slice(0, 2)), Number(newTime.slice(3, 5)))}` : ''}`,
      payload: {
        event_record_id: target.id,
        expected_etag: target.etag || undefined,
        ...(toolCall.newSummary ? { summary: toolCall.newSummary } : {}),
        ...(toolCall.newDescription !== undefined ? { description: toolCall.newDescription } : {}),
        ...(toolCall.newLocation !== undefined ? { location: toolCall.newLocation } : {}),
        start_date: newDate,
        ...(newTime ? { start_time: newTime } : {}),
        ...(toolCall.durationMinutes ? { duration_minutes: toolCall.durationMinutes } : {}),
        ...(mergedAttendees ? { attendees: mergedAttendees } : {}),
        time_zone: timeZone,
      },
    });

    const permissionWarning =
      !connected || !canWrite
        ? '\n- **Note:** Google Calendar write access (`calendar.events`) must be connected before confirming.'
        : '';

    return {
      handled: true,
      outcome: 'needs_approval',
      responseText: `Approval required to update Google Calendar event:\n\n- **Event:** ${toolCall.newSummary || target.summary}\n- **Calendar:** ${calLabel}\n- **Current:** ${target.start_date}\n- **Proposed:** ${newDate}${newTime ? ` at ${newTime}` : ''} (${timeZone})${toolCall.newDescription !== undefined ? `\n- **Description:** ${toolCall.newDescription}` : ''}${mergedAttendees ? `\n- **Attendees:** ${mergedAttendees.join(', ')}` : ''}${permissionWarning}\n\nConfirm below to apply on Google Calendar.`,
      proposedAction: action,
      sources: [{ type: 'calendar_event', id: target.id, title: target.summary }],
    };
  }

  // propose_create_event
  const startDate = toolCall.startDate;
  const startTime24 = toolCall.startTime ?? null;
  const durationMinutes = toolCall.durationMinutes ?? null;
  const title = toolCall.summary;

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
    const baseClean = (rawText || `Schedule ${title}`).replace(/[.!?]+$/, '');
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

  const matchedCalendar = toolCall.calendarName
    ? calendars.find((c) =>
        (c.summary || '').toLowerCase().includes(toolCall.calendarName!.toLowerCase())
      ) || null
    : calendars.find((c) => c.is_primary) || null;
  const targetCalendarId = matchedCalendar?.google_calendar_id || 'primary';
  const targetCalendarLabel = matchedCalendar?.summary || 'Primary Calendar';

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

  const requestDigest = crypto
    .createHash('sha256')
    .update(`${ctx.userId}|${title}|${startDate}|${startTime24}|${durationMinutes}|${Date.now()}`)
    .digest('hex')
    .slice(0, 24);
  const requestId = `arc-cmd-${requestDigest}`;

  const attendees =
    toolCall.attendees && toolCall.attendees.length > 0 ? toolCall.attendees : undefined;

  const action = structuredPendingActionSchema.parse({
    type: 'create_google_calendar_event',
    summary: `Create Google Calendar event "${title}" (${targetCalendarLabel}) on ${startDate} (${startParts.timeLabel} – ${endParts.timeLabel} ${timeZone})`,
    payload: {
      calendar_id: targetCalendarId,
      summary: title,
      description:
        toolCall.description || `Scheduled via ARC Command ("${(rawText || title).slice(0, 180)}")`,
      location: toolCall.location || '',
      is_all_day: false,
      start_date: startDate,
      end_date: endParts.date,
      start_time: startParts.time24,
      end_time: endParts.time24,
      duration_minutes: durationMinutes,
      time_zone: timeZone,
      ...(attendees ? { attendees } : {}),
      request_id: requestId,
    },
  });

  const conflictWarning =
    overlapping.length > 0
      ? `\n- **Conflict warning:** Overlaps with ${overlapping
          .map((o) => `"${o.summary}" (${o.timeLabel}, ${o.calendarName})`)
          .join(', ')}`
      : '\n- **Conflicts:** None detected on your synced calendar';

  const attendeesLine = attendees ? `\n- **Attendees:** ${attendees.join(', ')}` : '';
  const permissionWarning =
    !connected || !canWrite
      ? '\n- **Note:** Google Calendar write permission (`calendar.events`) must be connected before confirming.'
      : '';

  return {
    handled: true,
    outcome: 'needs_approval',
    responseText: `Ready to schedule this Google Calendar event after your approval:\n\n- **Title:** ${title}\n- **Calendar:** ${targetCalendarLabel}\n- **Date:** ${startDate}\n- **Time:** ${startParts.timeLabel} – ${endParts.timeLabel} (${timeZone}, ${durationMinutes} min)${attendeesLine}${conflictWarning}${permissionWarning}`,
    proposedAction: action,
    sources: overlapping.slice(0, 3).map((o) => ({
      type: 'calendar_event',
      id: o.eventRecordId,
      title: o.summary,
    })),
  };
}

/**
 * Privacy-safe fallback: uses Groq ONLY to parse natural-language Calendar intent into a typed
 * `calendarToolCallSchema` object when deterministic phrasing didn't match.
 * NEVER sends private calendar events, descriptions, or attendees to Groq.
 */
async function planCalendarToolWithGroq(params: {
  userId: string;
  rawText: string;
  todayStr: string;
  timeZone: string;
  calendarNames: string[];
  model?: string;
}): Promise<CalendarToolCall | null> {
  if (!isAiConfigured()) return null;
  try {
    assertUserAiBudget(params.userId);
    const provider = getAiProvider();
    const startedAt = Date.now();
    const completion = await provider.complete({
      model: resolveAiModel(params.model),
      messages: [
        {
          role: 'system',
          content: `You are ARC's Calendar tool router. Return ONLY a single valid JSON object matching one of these tool calls, or {"tool":"not_calendar"} if the prompt is not a calendar request.
Current date: ${params.todayStr}
Timezone: ${params.timeZone}
${recordHandlingRule}
User calendar names: ${untrustedRecords(params.calendarNames)}

Schemas:
- {"tool":"list_events","fromDate":"YYYY-MM-DD","toDate":"YYYY-MM-DD","calendarQuery":"optional","summarize":boolean,"nextOnly":boolean}
- {"tool":"search_events","query":"string","fromDate":"optional YYYY-MM-DD","toDate":"optional YYYY-MM-DD"}
- {"tool":"check_availability","date":"YYYY-MM-DD","timeOfDay":"full|morning|afternoon|evening","durationMinutes":60}
- {"tool":"detect_conflicts","fromDate":"optional YYYY-MM-DD","toDate":"optional YYYY-MM-DD"}
- {"tool":"propose_create_event","summary":"string","startDate":"YYYY-MM-DD or null","startTime":"HH:MM or null","durationMinutes":60,"description":"optional","location":"optional","calendarName":"optional"}
- {"tool":"propose_update_event","eventQuery":"string","dateFilter":"optional YYYY-MM-DD","newDate":"optional YYYY-MM-DD","newTime":"optional HH:MM","durationMinutes":60,"newSummary":"optional","newDescription":"optional","newLocation":"optional"}
- {"tool":"propose_delete_event","eventQuery":"optional string","dateFilter":"optional YYYY-MM-DD"}`,
        },
        { role: 'user', content: params.rawText },
      ],
    });
    const promptTok = estimateTokenCount(params.rawText) + 220;
    const completionTok = estimateTokenCount(completion.content);
    recordModelUsageMetric({
      userId: params.userId,
      timestamp: new Date().toISOString(),
      provider: 'groq',
      model: completion.model || resolveAiModel(params.model),
      promptTokens: promptTok,
      completionTokens: completionTok,
      totalTokens: promptTok + completionTok,
      estimatedCostUsd: 0,
      latencyMs: Date.now() - startedAt,
    });
    const raw = completion.content.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
    const parsedJson = JSON.parse(raw) as unknown;
    const validated = calendarToolCallSchema.safeParse(parsedJson);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}

/**
 * Resolves Calendar queries and Calendar event proposals on ARC's server.
 * Executes deterministic rules first (zero external LLM calls); uses typed validated tool calls;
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
  if (!text) return { handled: false };

  const timeZone = resolveSafeTimeZone(params.profile.timezone);
  const todayStr = getTodayDateStr(timeZone);
  const temporal = extractTemporalInfo(text, todayStr, timeZone);

  const [connections, calendars, rawEvents, contacts] = await Promise.all([
    params.repo.list('integration_connections', params.userId, { eq: { provider: 'google' } }),
    params.repo.list('google_calendars', params.userId),
    params.repo.list('google_calendar_events', params.userId),
    params.repo.list('contacts', params.userId),
  ]);

  const conn = connections[0] || null;
  const caps = deriveCapabilityFlags(conn?.granted_scopes || []);
  const connected = conn?.status === 'connected';
  const calNames: Record<string, string> = {};
  for (const c of calendars) {
    calNames[c.google_calendar_id] = c.summary || c.google_calendar_id;
  }

  const ctx: CalendarRuntimeBundle = {
    userId: params.userId,
    timeZone,
    todayStr,
    connected,
    canRead: caps.calendarEnabled,
    canWrite: caps.calendarWriteEnabled,
    calendars,
    calNames,
    rawEvents,
    contacts,
  };

  // Detect implicit update on synced calendar event (e.g., "Move my chemistry revision to 7 PM.")
  // without touching non-calendar task commands ("Move my task deadline...")
  const looksLikeUpdateVerb = /\b(reschedule|move|postpone|shift|update|rename|edit|invite)\b/i.test(
    lower
  );
  const hasExplicitTaskKeyword = /\b(task|tasks|deadline|to-?do|backlog|project|goal)\b/i.test(lower);
  const matchedSyncedEvent =
    looksLikeUpdateVerb && !hasExplicitTaskKeyword
      ? rawEvents.find(
          (ev) =>
            ev.status !== 'cancelled' &&
            ev.summary.trim().length >= 3 &&
            lower.includes(ev.summary.trim().toLowerCase())
        )
      : undefined;

  const explicitCalIntent = isCalendarIntent(text) || Boolean(matchedSyncedEvent);

  if (!explicitCalIntent) {
    // Only invoke privacy-safe Groq tool router if text plausibly talks about calendar/meetings/free time
    const plausibleCalPhrase =
      /\b(calendar|meeting|meetings|schedule|scheduled|agenda|appointment|free|available|availability|slot|slots|busy|event|events|conflict|conflicts|overlap)\b/i.test(
        lower
      );
    if (!plausibleCalPhrase) {
      return { handled: false };
    }
    const planned = await planCalendarToolWithGroq({
      userId: params.userId,
      rawText: text,
      todayStr,
      timeZone,
      calendarNames: calendars.map((c) => c.summary),
      model: params.profile.ai_model,
    });
    if (!planned) {
      return { handled: false };
    }
    return executeCalendarTool(planned, ctx, text);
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

  // 1. READ & SEARCH & AVAILABILITY QUERIES (Zero external AI transmission)
  if (isCalendarReadQuery(lower)) {
    if (/\b(conflict|overlapping|double[- ]booked)\b/i.test(lower)) {
      const range = /\b(this week|next week|next \d+ days?)\b/i.test(lower)
        ? resolveDateRangeFromText(text, todayStr, timeZone)
        : temporal.dueDate
          ? { fromDate: temporal.dueDate, toDate: temporal.dueDate, label: temporal.dueDate }
          : { fromDate: todayStr, toDate: addDaysToDateOnly(todayStr, 14), label: '14 days' };
      return executeCalendarTool(
        {
          tool: 'detect_conflicts',
          fromDate: range.fromDate,
          toDate: range.toDate,
        },
        ctx,
        text
      );
    }

    if (FREE_SLOTS_QUERY_PATTERN.test(lower)) {
      const targetDate = temporal.dueDate || todayStr;
      const requestedDur = extractDurationMinutes(text) ?? 60;
      const windowInfo = resolveTimeOfDayWindow(lower);
      return executeCalendarTool(
        {
          tool: 'check_availability',
          date: targetDate,
          timeOfDay: windowInfo.timeOfDay,
          durationMinutes: requestedDur,
        },
        ctx,
        text
      );
    }

    // Search by title, attendee, or keyword
    const searchMatch = text.match(
      /\b(?:search|find|show|any|do i have)\s+(?:my\s+)?(?:calendar\s+)?(?:events?|meetings?|appointments?)\s+(?:with|about|for|mentioning|matching|named)\s+(.+)$/i
    );
    if (searchMatch && !/\b(?:next week|this week|today|tomorrow)\b/i.test(searchMatch[1])) {
      const cleanedQuery = searchMatch[1].replace(/[.?!]+$/, '').trim();
      if (cleanedQuery) {
        return executeCalendarTool(
          {
            tool: 'search_events',
            query: cleanedQuery,
          },
          ctx,
          text
        );
      }
    }

    if (/\b(upcoming|next meeting)\b/i.test(lower)) {
      return executeCalendarTool(
        {
          tool: 'list_events',
          fromDate: todayStr,
          toDate: addDaysToDateOnly(todayStr, 14),
          nextOnly: true,
          summarize: false,
        },
        ctx,
        text
      );
    }

    const range = resolveDateRangeFromText(text, todayStr, timeZone);
    const targetCal = resolveTargetCalendarFromText(text, calendars);
    return executeCalendarTool(
      {
        tool: 'list_events',
        fromDate: range.fromDate,
        toDate: range.toDate,
        calendarQuery: targetCal?.summary,
        summarize: /\bsummariz/i.test(lower),
        nextOnly: false,
      },
      ctx,
      text
    );
  }

  // 2. DELETE CALENDAR EVENT PROPOSAL (Requires explicit confirmation)
  if (isCalendarDeleteIntent(lower)) {
    const cleanQuery = text
      .replace(/^(?:please\s+)?(?:delete|cancel|remove)\s+(?:the\s+|my\s+)?/i, '')
      .replace(/\b(?:google\s+)?(?:calendar\s+)?(?:event|meeting|appointment)s?\b/gi, '')
      .replace(/\b(?:today|tonight|tomorrow|day after tomorrow|on\s+\w+|this\s+\w+|next\s+\w+)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    return executeCalendarTool(
      {
        tool: 'propose_delete_event',
        eventQuery: cleanQuery || undefined,
        dateFilter: temporal.dueDate || undefined,
      },
      ctx,
      text
    );
  }

  // 3. UPDATE / RESCHEDULE CALENDAR EVENT PROPOSAL (Requires explicit confirmation)
  if (isCalendarUpdateIntent(lower) || matchedSyncedEvent) {
    let eventQuery = matchedSyncedEvent?.summary || '';
    if (!eventQuery) {
      eventQuery = text
        .replace(
          /^(?:please\s+)?(?:reschedule|move|postpone|shift|update|rename|edit|invite\s+\S+\s+to)\s+(?:the\s+|my\s+)?/i,
          ''
        )
        .replace(/\b(?:title|description|location)\s+(?:of|for)\s+/i, '')
        .replace(/\b(?:google\s+)?(?:calendar\s+)?(?:event|meeting|appointment)\b/gi, '')
        .replace(/\b(?:to|for|at)\s+.*$/i, '')
        .replace(/\s+/g, ' ')
        .trim();
    }

    const inlineEmails = extractInlineEmails(text);
    const contactMatches = resolveMatchingContactEmails(text, contacts);
    const addedAttendees = Array.from(new Set([...inlineEmails, ...contactMatches.emails]));

    let newSummary: string | undefined;
    const renameMatch = text.match(/\brename\s+.+?\s+to\s+["']?([^"']+?)["']?$/i);
    if (renameMatch && renameMatch[1].trim()) {
      newSummary = renameMatch[1].trim();
    }

    let newDescription: string | undefined;
    const descMatch = text.match(/\bdescription(?:\s+of\s+.+?)?\s+to\s+["']?([^"']+?)["']?$/i);
    if (descMatch && descMatch[1].trim()) {
      newDescription = descMatch[1].trim();
    }

    let newLocation: string | undefined;
    const locMatch = text.match(/\blocation(?:\s+of\s+.+?)?\s+to\s+["']?([^"']+?)["']?$/i);
    if (locMatch && locMatch[1].trim()) {
      newLocation = locMatch[1].trim();
    }

    return executeCalendarTool(
      {
        tool: 'propose_update_event',
        eventQuery: eventQuery || 'event',
        newDate: temporal.dueDate || undefined,
        newTime: temporal.time24 || undefined,
        durationMinutes: extractDurationMinutes(text) ?? undefined,
        ...(newSummary ? { newSummary } : {}),
        ...(newDescription !== undefined ? { newDescription } : {}),
        ...(newLocation !== undefined ? { newLocation } : {}),
        ...(addedAttendees.length > 0 ? { addAttendees: addedAttendees } : {}),
      },
      ctx,
      text
    );
  }

  // 4. CREATE CALENDAR EVENT PROPOSAL (Requires complete date, time, duration & explicit approval)
  const title = extractCalendarEventTitle(text);
  const inlineEmails = extractInlineEmails(text);
  const contactMatches = resolveMatchingContactEmails(text, contacts);
  const resolvedAttendees = Array.from(new Set([...inlineEmails, ...contactMatches.emails]));
  const matchedCal = resolveTargetCalendarFromText(text, calendars);

  return executeCalendarTool(
    {
      tool: 'propose_create_event',
      summary: title,
      startDate: temporal.dueDate,
      startTime: temporal.time24,
      durationMinutes: extractDurationMinutes(text),
      calendarName: matchedCal?.summary,
      attendees: resolvedAttendees.length > 0 ? resolvedAttendees : undefined,
    },
    ctx,
    text
  );
}
