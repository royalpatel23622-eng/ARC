import type { Task } from '@/lib/types';

export interface BusyInterval {
  startMin: number; // minutes from midnight (0..1440)
  endMin: number;
  label: string;
  source: 'google' | 'task' | 'study';
}

export interface RealisticFocusWindow {
  startMin: number;
  endMin: number;
  durationMinutes: number;
  label: string;
  note: string;
}

const DAY_START_MIN = 7 * 60; // 7:00 AM earliest default waking study start
const DAY_END_MIN = 22 * 60; // 10:00 PM wind-down / sleep boundary
const MAX_BLOCK_MINUTES = 90; // Never recommend uninterrupted 13-hour marathons
const BREAK_MINUTES = 15;
const MIN_USABLE_MINUTES = 30;

function formatMinutesLabel(totalMins: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(totalMins)));
  const h24 = Math.floor(clamped / 60) % 24;
  const m = clamped % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

function parseHhMm(hhmm: string | null | undefined): number | null {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return Math.max(0, Math.min(24 * 60, h * 60 + m));
}

function mergeIntervals(intervals: BusyInterval[]): Array<{ startMin: number; endMin: number }> {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a.startMin - b.startMin);
  const merged: Array<{ startMin: number; endMin: number }> = [
    { startMin: sorted[0].startMin, endMin: sorted[0].endMin },
  ];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.startMin <= prev.endMin) {
      prev.endMin = Math.max(prev.endMin, curr.endMin);
    } else {
      merged.push({ startMin: curr.startMin, endMin: curr.endMin });
    }
  }
  return merged;
}

/**
 * Computes realistic, human-paced focus windows for a day.
 * - Never treats an empty Google Calendar as a 13-hour uninterrupted block.
 * - Accounts for Google events, scheduled ARC tasks (start_time/end_time), elapsed time today,
 *   waking hours (7 AM–10 PM), and inserts 15m breaks after every 90m focus block.
 */
export function computeRealisticFocusWindows(params: {
  busyIntervals: BusyInterval[];
  tasksDueToday?: Array<Pick<Task, 'title' | 'start_time' | 'end_time' | 'estimated_minutes'>>;
  currentHourMinutes?: number | null; // pass only when generating for today
  maxWindows?: number;
}): { windows: RealisticFocusWindow[]; reservedTaskMinutes: number } {
  const maxWindows = params.maxWindows ?? 4;
  const allBusy: BusyInterval[] = [...params.busyIntervals];
  let reservedTaskMinutes = 0;

  for (const t of params.tasksDueToday || []) {
    const st = parseHhMm(t.start_time);
    const en = parseHhMm(t.end_time);
    if (st !== null && en !== null && en > st) {
      allBusy.push({ startMin: st, endMin: en, label: t.title, source: 'task' });
    } else if (t.estimated_minutes && t.estimated_minutes > 0) {
      reservedTaskMinutes += Math.min(240, t.estimated_minutes);
    }
  }

  const effectiveStart =
    typeof params.currentHourMinutes === 'number' && Number.isFinite(params.currentHourMinutes)
      ? Math.max(DAY_START_MIN, Math.ceil(params.currentHourMinutes / 15) * 15)
      : DAY_START_MIN;

  if (effectiveStart >= DAY_END_MIN - MIN_USABLE_MINUTES) {
    return { windows: [], reservedTaskMinutes };
  }

  const mergedBusy = mergeIntervals(
    allBusy
      .map((b) => ({
        ...b,
        startMin: Math.max(effectiveStart, b.startMin),
        endMin: Math.min(DAY_END_MIN, b.endMin),
      }))
      .filter((b) => b.endMin > b.startMin)
  );

  // Carve free spans between busy blocks
  const freeSpans: Array<{ startMin: number; endMin: number }> = [];
  let cursor = effectiveStart;
  for (const b of mergedBusy) {
    if (b.startMin - cursor >= MIN_USABLE_MINUTES) {
      freeSpans.push({ startMin: cursor, endMin: b.startMin });
    }
    cursor = Math.max(cursor, b.endMin + 10); // 10m buffer between events and deep focus
  }
  if (DAY_END_MIN - cursor >= MIN_USABLE_MINUTES) {
    freeSpans.push({ startMin: cursor, endMin: DAY_END_MIN });
  }

  // Slice long free spans into sustainable <=90m blocks with 15m breaks
  const windows: RealisticFocusWindow[] = [];
  for (const span of freeSpans) {
    let blockStart = span.startMin;
    while (span.endMin - blockStart >= MIN_USABLE_MINUTES && windows.length < maxWindows) {
      const remaining = span.endMin - blockStart;
      const blockLen = Math.min(MAX_BLOCK_MINUTES, remaining);
      const blockEnd = blockStart + blockLen;
      windows.push({
        startMin: blockStart,
        endMin: blockEnd,
        durationMinutes: blockLen,
        label: `${formatMinutesLabel(blockStart)} – ${formatMinutesLabel(blockEnd)}`,
        note: `${blockLen}m block`,
      });
      blockStart = blockEnd + BREAK_MINUTES;
    }
    if (windows.length >= maxWindows) break;
  }

  return { windows, reservedTaskMinutes };
}

/**
 * Formats legacy saved briefing slot strings so a giant single "8:00 AM – 9:00 PM"
 * string from an older saved snapshot is clearly presented as realistic paced blocks.
 */
export function sanitizeDisplayedFreeSlots(rawSlots: string[]): {
  slots: string[];
  hadOversizedSlot: boolean;
} {
  let hadOversizedSlot = false;
  const output: string[] = [];

  for (const raw of rawSlots) {
    const match = raw.match(/(\d{1,2}):(\d{2})\s*(AM|PM)\s*[–-]\s*(\d{1,2}):(\d{2})\s*(AM|PM)/i);
    if (!match) {
      output.push(raw);
      continue;
    }
    const toMin = (h: number, m: number, ap: string) => {
      const hr = h % 12 + (ap.toUpperCase() === 'PM' ? 12 : 0);
      return hr * 60 + m;
    };
    const start = toMin(Number(match[1]), Number(match[2]), match[3]);
    const end = toMin(Number(match[4]), Number(match[5]), match[6]);
    if (end - start > 180) {
      hadOversizedSlot = true;
      const { windows } = computeRealisticFocusWindows({
        busyIntervals: [],
        currentHourMinutes: start,
        maxWindows: 3,
      });
      for (const w of windows) {
        if (w.endMin <= end) output.push(`${w.label} (${w.durationMinutes}m)`);
      }
    } else {
      output.push(raw);
    }
  }

  return { slots: output.slice(0, 4), hadOversizedSlot };
}
