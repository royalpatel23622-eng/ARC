import { describe, expect, it } from 'vitest';
import {
  buildCreativeBriefingView,
  evaluateMorningVerdict,
  pickAutoGreetingPersona,
} from '@/lib/briefings/creative';
import {
  classifyGmailMessage,
  cleanGmailSenderName,
} from '@/lib/briefings/gmail-highlights';
import type { BriefingReport } from '@/lib/types';

function makeReport(overrides?: Partial<BriefingReport>): BriefingReport {
  return {
    id: 'rep-1',
    user_id: 'u1',
    report_type: 'morning',
    report_date: '2026-12-26',
    timezone: 'Asia/Kolkata',
    title: 'Morning Briefing',
    summary_text: 'Summary text',
    recommended_first_priority: 'Clear EMI & AC practice',
    sections: {
      calendarSummary: {
        headline: '1 event',
        events: [
          {
            summary: 'Physics Clinic',
            timeLabel: '10:00 AM – 11:00 AM',
            calendarName: 'Primary',
          },
        ],
        conflicts: [],
        freeSlots: ['11:30 AM – 1:30 PM', '3:00 PM – 5:00 PM'],
      },
      prioritiesAndTasks: {
        topThree: [
          { id: 't1', title: 'EMI & AC practice', priority: 'high', dueDate: '2026-12-26' },
          { id: 't2', title: 'Alcohols revision', priority: 'medium', dueDate: '2026-12-26' },
        ],
        pendingDueToday: [],
        overdue: [],
        completedToday: [],
        totalOpenCount: 2,
      },
      studySummary: {
        targetMinutes: 240,
        completedTodayMinutes: 0,
        sessionsRecordedCount: 0,
        sessionHighlights: [],
        dueRevisions: [],
        studyTodosPending: [],
        lowConfidenceChapters: [],
        activeExams: [],
      },
      businessSummary: {
        businessTasks: [],
        activeProjects: [],
        dueFollowUps: [],
      },
      gmailHighlights: {
        connected: true,
        statusNote: '1 unread email',
        messages: [
          {
            id: 'm1',
            subject: 'Action required: Mock registration deadline tomorrow',
            from: 'NTA Alerts',
            date: 'Sat, 26 Dec 2026 08:00:00 +0530',
            snippet: 'Last date to confirm your seat',
            isUnread: true,
            category: 'deadline',
          },
        ],
      },
      tomorrowPreview: {
        date: '2026-12-27',
        events: [],
        tasksDue: [],
        revisionsDue: [],
      },
      attentionAreas: [],
    },
    speech_text: '',
    source_metadata: {},
    generated_by: 'manual',
    created_at: '2026-12-26T02:00:00.000Z',
    updated_at: '2026-12-26T02:00:00.000Z',
    ...overrides,
  };
}

describe('creative briefings & Gmail classification', () => {
  it('auto-switches greeting persona based on workload, time, and completion', () => {
    const cleanMorning = makeReport();
    expect(pickAutoGreetingPersona(cleanMorning, new Date('2026-12-26T03:00:00Z')).persona).toBe('executive');

    const overdueMorning = makeReport({
      sections: {
        ...cleanMorning.sections,
        prioritiesAndTasks: {
          ...cleanMorning.sections.prioritiesAndTasks,
          overdue: [
            { id: 'o1', title: 'Task 1', priority: 'high', dueDate: '2026-12-20' },
            { id: 'o2', title: 'Task 2', priority: 'high', dueDate: '2026-12-21' },
          ],
        },
      },
    });
    expect(pickAutoGreetingPersona(overdueMorning, new Date('2026-12-26T03:00:00Z')).persona).toBe('witty');

    const packedMorning = makeReport({
      sections: {
        ...cleanMorning.sections,
        calendarSummary: {
          ...cleanMorning.sections.calendarSummary,
          conflicts: ['A overlaps B', 'C overlaps D'],
        },
      },
    });
    expect(pickAutoGreetingPersona(packedMorning, new Date('2026-12-26T03:00:00Z')).persona).toBe('flash');

    const victoryNight = makeReport({
      report_type: 'nightly',
      sections: {
        ...cleanMorning.sections,
        studySummary: {
          ...cleanMorning.sections.studySummary,
          completedTodayMinutes: 260,
          targetMinutes: 240,
        },
      },
    });
    expect(pickAutoGreetingPersona(victoryNight, new Date('2026-12-26T15:30:00Z')).persona).toBe('victory');

    const lateNight = makeReport({
      report_type: 'nightly',
      sections: {
        ...cleanMorning.sections,
        studySummary: { ...cleanMorning.sections.studySummary, completedTodayMinutes: 90 },
      },
    });
    // 23:15 IST = 17:45 UTC
    expect(pickAutoGreetingPersona(lateNight, new Date('2026-12-26T17:45:00Z')).persona).toBe('calm');
  });

  it('builds chapters, bold move, deadline trap, and 30s flash mode cleanly', () => {
    const morning = makeReport();
    const view = buildCreativeBriefingView(morning, 'auto', null, new Date('2026-12-26T03:00:00Z'));

    expect(view.dayTheme.label).toBe('High Leverage');
    expect(view.greeting).toMatch(/\bBoss\b/);
    expect(view.oneBoldMove).toContain('EMI & AC practice');
    expect(view.biggestTrap).toContain('Inbox deadline flag');
    expect(view.chapters.map((c) => c.id)).toContain('inbox');

    for (const persona of ['executive', 'witty', 'calm', 'flash', 'victory'] as const) {
      for (const reportType of ['morning', 'nightly'] as const) {
        for (const day of ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26']) {
          const sample = makeReport({ report_type: reportType, report_date: day });
          expect(buildCreativeBriefingView(sample, persona).greeting).toMatch(/\bBoss\b/);
        }
      }
    }

    const flash = buildCreativeBriefingView(morning, 'flash', null, new Date('2026-12-26T03:00:00Z'));
    expect(flash.chapters).toHaveLength(1);
    expect(flash.chapters[0].label).toBe('30s Flash');
  });

  it('evaluates Morning → Nightly verdict accurately', () => {
    const morning = makeReport();
    const nightlyNailed = makeReport({
      report_type: 'nightly',
      sections: {
        ...morning.sections,
        prioritiesAndTasks: {
          ...morning.sections.prioritiesAndTasks,
          completedToday: [
            { id: 't1', title: 'EMI & AC practice' },
            { id: 't2', title: 'Alcohols revision' },
          ],
        },
        studySummary: { ...morning.sections.studySummary, completedTodayMinutes: 180 },
      },
    });
    const verdict = evaluateMorningVerdict(nightlyNailed, morning);
    expect(verdict?.status).toBe('nailed');
    expect(verdict?.matchedTasks).toBe(2);
    expect(verdict?.totalMorningTasks).toBe(2);
  });

  it('cleans Gmail sender display names and classifies email categories', () => {
    expect(cleanGmailSenderName('"NTA Exam Desk" <noreply@nta.ac.in>')).toBe('NTA Exam Desk');
    expect(cleanGmailSenderName('support@example.com')).toBe('support@example.com');

    expect(classifyGmailMessage('Action required: Verify account', 'Expires soon')).toBe('deadline');
    expect(classifyGmailMessage('JEE Main Admit Card released', 'Download now')).toBe('academic');
    expect(classifyGmailMessage('Invoice #42 from Cloud Host', 'Payment receipt')).toBe('finance');
    expect(classifyGmailMessage('Interview schedule next week', 'Please reply')).toBe('actionable');
    expect(classifyGmailMessage('Weekly newsletter', 'Here are this week stories')).toBe('fyi');
  });
});
