import {
  addDaysToDateOnly,
  formatLocalDate,
  getWeekBounds,
  parseDateOnly,
} from '@/lib/domain/calculations';
import { isValidCalendarDate } from '@/lib/ai/schemas';

export interface TemporalParseResult {
  dueDate: string | null;
  time24: string | null;
  timeLabel: string | null;
  reminderAt: string | null;
  recurrence: 'none' | 'daily' | 'weekly' | 'monthly';
  matchedPhrase: string | null;
  hasExplicitTimeframe: boolean;
  invalidDateToken: string | null;
}

const WEEKDAY_NAMES: Record<string, number> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

const MONTH_NAMES: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function buildReminderIso(
  dueDate: string | null,
  time24: string | null,
  timeZone = 'Asia/Kolkata'
): string | null {
  if (!dueDate || !time24) return null;
  const [y, m, d] = dueDate.split('-').map(Number);
  const [hh, mm] = time24.split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;

  try {
    // Compute UTC instant matching local date+time in target timezone cleanly
    const approxUtc = new Date(Date.UTC(y, m - 1, d, hh, mm, 0));
    const localParts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      hour12: false,
    }).formatToParts(approxUtc);

    const ly = Number(localParts.find((p) => p.type === 'year')?.value);
    const lm = Number(localParts.find((p) => p.type === 'month')?.value);
    const ld = Number(localParts.find((p) => p.type === 'day')?.value);
    const lh = Number(localParts.find((p) => p.type === 'hour')?.value) % 24;
    const lmin = Number(localParts.find((p) => p.type === 'minute')?.value);

    const targetAsUtc = Date.UTC(y, m - 1, d, hh, mm, 0);
    const renderedAsUtc = Date.UTC(ly, lm - 1, ld, lh, lmin, 0);
    const offsetMs = renderedAsUtc - approxUtc.getTime();
    return new Date(targetAsUtc - offsetMs).toISOString();
  } catch {
    return `${dueDate}T${time24}:00Z`;
  }
}

function parseTimeExpression(text: string): {
  time24: string | null;
  timeLabel: string | null;
} {
  // 12-hour format: "at 4 PM", "4:30 pm", "9am"
  const twelveHour = text.match(/\b(?:at\s+)?(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)\b/i);
  if (twelveHour) {
    let hour = Number(twelveHour[1]);
    const min = Number(twelveHour[2] || '0');
    const meridiem = twelveHour[3].toLowerCase();
    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    const h24 = String(hour).padStart(2, '0');
    const mStr = String(min).padStart(2, '0');
    const displayH = hour % 12 === 0 ? 12 : hour % 12;
    return {
      time24: `${h24}:${mStr}`,
      timeLabel: `${displayH}:${mStr} ${meridiem.toUpperCase()}`,
    };
  }

  // 24-hour format with explicit colon or "hrs": "at 16:30", "09:15"
  const twentyFourHour = text.match(/\b(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (twentyFourHour) {
    const hour = Number(twentyFourHour[1]);
    const min = Number(twentyFourHour[2]);
    const h24 = String(hour).padStart(2, '0');
    const mStr = String(min).padStart(2, '0');
    const meridiem = hour >= 12 ? 'PM' : 'AM';
    const displayH = hour % 12 === 0 ? 12 : hour % 12;
    return {
      time24: `${h24}:${mStr}`,
      timeLabel: `${displayH}:${mStr} ${meridiem}`,
    };
  }

  return { time24: null, timeLabel: null };
}

/**
 * Deterministically parses dates, relative deadlines, times, and recurrence anchored to `todayStr`.
 * Never invents a date when none exists in `text`. Rejects malformed calendar dates loudly.
 */
export function extractTemporalInfo(
  text: string,
  todayStr: string,
  timeZone = 'Asia/Kolkata'
): TemporalParseResult {
  const lower = text.toLowerCase();
  const { time24, timeLabel } = parseTimeExpression(text);

  let recurrence: TemporalParseResult['recurrence'] = 'none';
  if (/\b(every day|daily)\b/i.test(lower)) recurrence = 'daily';
  else if (/\b(every week|weekly)\b/i.test(lower)) recurrence = 'weekly';
  else if (/\b(every month|monthly)\b/i.test(lower)) recurrence = 'monthly';

  // 1. Check explicit ISO date first (including invalid ones like 2026-02-30)
  const isoMatch = text.match(/\b(\d{4}-\d{1,2}-\d{1,2})\b/);
  if (isoMatch) {
    const raw = isoMatch[1];
    const [y, m, d] = raw.split('-');
    const padded = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    if (!isValidCalendarDate(padded)) {
      return {
        dueDate: null,
        time24,
        timeLabel,
        reminderAt: null,
        recurrence,
        matchedPhrase: raw,
        hasExplicitTimeframe: false,
        invalidDateToken: raw,
      };
    }
    return {
      dueDate: padded,
      time24,
      timeLabel,
      reminderAt: buildReminderIso(padded, time24, timeZone),
      recurrence,
      matchedPhrase: raw,
      hasExplicitTimeframe: true,
      invalidDateToken: null,
    };
  }

  // 2. Named Month + Day or Day + Month ("Feb 30", "15 Dec", "December 20, 2026")
  const monthDayMatch = lower.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,?\s*(\d{4}))?\b/i
  );
  const dayMonthMatch = lower.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s*,?\s*(\d{4}))?\b/i
  );

  if (monthDayMatch || dayMonthMatch) {
    const mName = monthDayMatch ? monthDayMatch[1] : dayMonthMatch![2];
    const dayNum = Number(monthDayMatch ? monthDayMatch[2] : dayMonthMatch![1]);
    const yearRaw = monthDayMatch ? monthDayMatch[3] : dayMonthMatch![3];
    const monthNum = MONTH_NAMES[mName.toLowerCase()];
    const todayYear = Number(todayStr.slice(0, 4));
    const targetYear = yearRaw ? Number(yearRaw) : todayYear;
    const candidate = `${String(targetYear).padStart(4, '0')}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
    const rawPhrase = (monthDayMatch || dayMonthMatch)![0];

    if (!isValidCalendarDate(candidate)) {
      return {
        dueDate: null,
        time24,
        timeLabel,
        reminderAt: null,
        recurrence,
        matchedPhrase: rawPhrase,
        hasExplicitTimeframe: false,
        invalidDateToken: rawPhrase,
      };
    }

    // If year was omitted and candidate already passed in current year, advance to next year
    let finalDate = candidate;
    if (!yearRaw && finalDate < todayStr) {
      const nextYr = `${String(todayYear + 1).padStart(4, '0')}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      if (isValidCalendarDate(nextYr)) finalDate = nextYr;
    }

    return {
      dueDate: finalDate,
      time24,
      timeLabel,
      reminderAt: buildReminderIso(finalDate, time24, timeZone),
      recurrence,
      matchedPhrase: rawPhrase,
      hasExplicitTimeframe: true,
      invalidDateToken: null,
    };
  }

  // 3. Relative keywords
  if (/\bday after tomorrow\b/i.test(lower)) {
    const dueDate = addDaysToDateOnly(todayStr, 2);
    return {
      dueDate,
      time24,
      timeLabel,
      reminderAt: buildReminderIso(dueDate, time24, timeZone),
      recurrence,
      matchedPhrase: 'day after tomorrow',
      hasExplicitTimeframe: true,
      invalidDateToken: null,
    };
  }

  if (/\btomorrow\b/i.test(lower)) {
    const dueDate = addDaysToDateOnly(todayStr, 1);
    return {
      dueDate,
      time24,
      timeLabel,
      reminderAt: buildReminderIso(dueDate, time24, timeZone),
      recurrence,
      matchedPhrase: 'tomorrow',
      hasExplicitTimeframe: true,
      invalidDateToken: null,
    };
  }

  if (/\b(today|tonight|eod|end of day)\b/i.test(lower)) {
    return {
      dueDate: todayStr,
      time24,
      timeLabel,
      reminderAt: buildReminderIso(todayStr, time24, timeZone),
      recurrence,
      matchedPhrase: 'today',
      hasExplicitTimeframe: true,
      invalidDateToken: null,
    };
  }

  // 4. "in N days" / "within N days"
  const inDaysMatch = lower.match(/\b(?:in|within|after)\s+(\d{1,2})\s+days?\b/i);
  if (inDaysMatch) {
    const n = Number(inDaysMatch[1]);
    const dueDate = addDaysToDateOnly(todayStr, n);
    return {
      dueDate,
      time24,
      timeLabel,
      reminderAt: buildReminderIso(dueDate, time24, timeZone),
      recurrence,
      matchedPhrase: inDaysMatch[0],
      hasExplicitTimeframe: true,
      invalidDateToken: null,
    };
  }

  // 5. "this week" -> Sunday end of current week; "next week" -> +7 days from end of current week
  if (/\bthis week\b/i.test(lower) || /\bby weekend\b/i.test(lower) || /\bthis weekend\b/i.test(lower)) {
    const bounds = getWeekBounds(todayStr);
    const dueDate = bounds.end;
    return {
      dueDate,
      time24,
      timeLabel,
      reminderAt: buildReminderIso(dueDate, time24, timeZone),
      recurrence,
      matchedPhrase: 'this week',
      hasExplicitTimeframe: true,
      invalidDateToken: null,
    };
  }

  if (/\bnext week\b/i.test(lower)) {
    const bounds = getWeekBounds(todayStr);
    const dueDate = addDaysToDateOnly(bounds.end, 7);
    return {
      dueDate,
      time24,
      timeLabel,
      reminderAt: buildReminderIso(dueDate, time24, timeZone),
      recurrence,
      matchedPhrase: 'next week',
      hasExplicitTimeframe: true,
      invalidDateToken: null,
    };
  }

  if (/\b(end of month|this month)\b/i.test(lower)) {
    const dt = parseDateOnly(todayStr);
    const endOfMonth = new Date(dt.getFullYear(), dt.getMonth() + 1, 0, 0, 0, 0, 0);
    const dueDate = formatLocalDate(endOfMonth);
    return {
      dueDate,
      time24,
      timeLabel,
      reminderAt: buildReminderIso(dueDate, time24, timeZone),
      recurrence,
      matchedPhrase: 'end of month',
      hasExplicitTimeframe: true,
      invalidDateToken: null,
    };
  }

  // 6. Weekday match ("on Monday", "next Friday", "Monday")
  const weekdayMatch = lower.match(
    /\b(?:(next|this|on)\s+)?(monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thu|friday|fri|saturday|sat|sunday|sun)\b/i
  );
  if (weekdayMatch) {
    const qualifier = weekdayMatch[1]?.toLowerCase() || '';
    const targetDay = WEEKDAY_NAMES[weekdayMatch[2].toLowerCase()];
    const currentDay = parseDateOnly(todayStr).getDay();
    let delta = (targetDay - currentDay + 7) % 7;
    if (delta === 0) {
      delta = qualifier === 'this' ? 0 : 7;
    } else if (qualifier === 'next' && delta <= 2) {
      delta += 7;
    }
    const dueDate = addDaysToDateOnly(todayStr, delta);
    return {
      dueDate,
      time24,
      timeLabel,
      reminderAt: buildReminderIso(dueDate, time24, timeZone),
      recurrence,
      matchedPhrase: weekdayMatch[0],
      hasExplicitTimeframe: true,
      invalidDateToken: null,
    };
  }

  // 7. Only a clock time with no date phrase ("at 4 PM") -> keep dueDate null (no date invented!)
  return {
    dueDate: null,
    time24,
    timeLabel,
    reminderAt: null,
    recurrence,
    matchedPhrase: timeLabel,
    hasExplicitTimeframe: false,
    invalidDateToken: null,
  };
}
