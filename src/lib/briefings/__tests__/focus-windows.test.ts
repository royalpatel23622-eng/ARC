import { describe, expect, it } from 'vitest';
import {
  computeRealisticFocusWindows,
  sanitizeDisplayedFreeSlots,
} from '@/lib/briefings/focus-windows';

describe('briefings focus-windows', () => {
  it('never returns a single 13-hour uninterrupted block when calendar is empty', () => {
    const { windows } = computeRealisticFocusWindows({
      busyIntervals: [],
      currentHourMinutes: 8 * 60,
      maxWindows: 4,
    });
    expect(windows.length).toBeGreaterThanOrEqual(2);
    for (const w of windows) {
      expect(w.durationMinutes).toBeLessThanOrEqual(90);
      expect(w.durationMinutes).toBeGreaterThanOrEqual(30);
    }
    // Check 15m break between first two blocks
    expect(windows[1].startMin - windows[0].endMin).toBe(15);
  });

  it('carves around Google events and scheduled ARC tasks and skips elapsed time', () => {
    const { windows, reservedTaskMinutes } = computeRealisticFocusWindows({
      busyIntervals: [
        { startMin: 10 * 60, endMin: 12 * 60, label: 'College Lecture', source: 'google' },
      ],
      tasksDueToday: [
        { title: 'Mock Test', start_time: '14:00', end_time: '17:00', estimated_minutes: 180 },
        { title: 'Formula Recall', start_time: null, end_time: null, estimated_minutes: 45 },
      ],
      currentHourMinutes: 9 * 60,
      maxWindows: 4,
    });

    expect(reservedTaskMinutes).toBe(45);
    // First slot fits before 10:00 AM lecture
    expect(windows[0].startMin).toBe(9 * 60);
    expect(windows[0].endMin).toBeLessThanOrEqual(10 * 60);
    // No slot overlaps 10-12 or 14-17
    for (const w of windows) {
      const hitsLecture = w.startMin < 12 * 60 && w.endMin > 10 * 60;
      const hitsMock = w.startMin < 17 * 60 && w.endMin > 14 * 60;
      expect(hitsLecture).toBe(false);
      expect(hitsMock).toBe(false);
    }
  });

  it('breaks oversized legacy saved slots into sustainable blocks', () => {
    const res = sanitizeDisplayedFreeSlots(['8:00 AM – 9:00 PM']);
    expect(res.hadOversizedSlot).toBe(true);
    expect(res.slots.length).toBeGreaterThanOrEqual(2);
    expect(res.slots[0]).toContain('(90m)');
  });
});
