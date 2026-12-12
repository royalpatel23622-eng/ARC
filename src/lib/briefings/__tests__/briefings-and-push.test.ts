import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as cronPost } from '@/app/api/cron/briefings/route';
import { answerBriefingQuestionDeterministic } from '@/app/api/briefings/ask/route';
import { sanitizePostLoginRedirect } from '@/lib/auth/redirect';
import { createRepositoryBriefingStore } from '@/lib/briefings/cron-store';
import { generateAndSaveBriefingReport } from '@/lib/briefings/generator';
import { runScheduledBriefingsForUser } from '@/lib/briefings/scheduler';
import { LocalRepository } from '@/lib/db/local-repository';
import {
  getUserPushSubscriptionById,
  listUserPushSubscriptions,
} from '@/lib/push/push-vault';
import {
  getOrCreateNotificationPreferences,
  isWithinQuietHours,
  toSafePushSubscriptionDto,
  upsertPushSubscription,
} from '@/lib/push/web-push-service';
import type { Profile } from '@/lib/types';

describe('ARC Phase 3.3 Briefings & Web Push Engine', () => {
  let tmpDir: string;
  let repo: LocalRepository;
  let profile: Profile;
  const userId = 'user-briefings-test';
  const userEmail = 'founder@example.com';

  const originalEnv = { ...process.env };

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-briefings-test-'));
    repo = new LocalRepository(path.join(tmpDir, 'arc-store.json'));
    profile = await repo.getOrCreateProfile(userId, userEmail);
    profile = await repo.updateProfile(userId, {
      timezone: 'Asia/Kolkata',
      daily_study_goal_minutes: 180,
    });

    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'BTestPublicKeyValueForUnitTests1234567890';
    process.env.VAPID_PRIVATE_KEY = 'TestPrivateKeyValueForUnitTests';
    process.env.VAPID_SUBJECT = 'mailto:founder@example.com';
    process.env.ARC_CRON_SECRET = 'super_secure_test_cron_secret_123456';
  });

  afterEach(async () => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  async function seedRealisticDay(reportDate: string, tomorrowDate: string) {
    const physics = await repo.insert('subjects', userId, { name: 'Physics' });
    await repo.insert('chapters', userId, {
      subject_id: physics.id,
      name: 'Rotational Mechanics',
      status: 'in_progress',
      confidence: 2,
    });
    await repo.insert('exams', userId, {
      name: 'JEE Main Mock 4',
      exam_date: tomorrowDate,
      is_active: true,
    });

    const businessProj = await repo.insert('projects', userId, {
      name: 'LeadSense Growth',
      category: 'business',
      status: 'active',
    });

    await repo.insert('tasks', userId, {
      title: 'Overdue Electrostatics DPP',
      priority: 'high',
      status: 'todo',
      due_date: '2026-06-14',
      is_top_three: true,
    });
    await repo.insert('tasks', userId, {
      title: 'Follow up with LeadSense enterprise pilot',
      priority: 'urgent',
      status: 'todo',
      due_date: reportDate,
      project_id: businessProj.id,
      is_top_three: true,
    });
    await repo.insert('tasks', userId, {
      title: '[ARC Study] Solve 30 Rotational PYQs',
      priority: 'medium',
      status: 'todo',
      due_date: tomorrowDate,
      subject_id: physics.id,
    });
    await repo.insert('tasks', userId, {
      title: 'Send Investor Weekly Memo',
      priority: 'high',
      status: 'done',
      due_date: reportDate,
      completed_at: '2026-06-15T10:15:00.000Z',
    });

    await repo.insert('study_sessions', userId, {
      subject_id: physics.id,
      mode: 'focus',
      planned_minutes: 90,
      actual_minutes: 95,
      status: 'completed',
      started_at: '2026-06-15T04:00:00.000Z',
      ended_at: '2026-06-15T05:35:00.000Z',
    });

    await repo.insert('revisions', userId, {
      subject_id: physics.id,
      title: 'Current Electricity Formulas',
      due_date: reportDate,
      status: 'pending',
    });
    await repo.insert('revisions', userId, {
      subject_id: physics.id,
      title: 'Capacitors Derivations',
      due_date: tomorrowDate,
      status: 'pending',
    });

    const contact = await repo.insert('contacts', userId, {
      name: 'Aarav Mehta',
      company: 'Acme Retail',
      next_follow_up_date: reportDate,
    });
    await repo.insert('interactions', userId, {
      contact_id: contact.id,
      type: 'call',
      interaction_date: reportDate,
      summary: 'Discussed LeadSense pilot pricing',
    });

    const cal = await repo.insert('google_calendars', userId, {
      google_calendar_id: 'primary',
      summary: 'Primary Calendar',
      is_primary: true,
      selected: true,
    });

    // Two overlapping events today in IST + one tomorrow event
    await repo.insert('google_calendar_events', userId, {
      calendar_record_id: cal.id,
      google_calendar_id: 'primary',
      google_event_id: 'ev-1',
      status: 'confirmed',
      summary: 'LeadSense Architecture Sync',
      is_all_day: false,
      start_at: '2026-06-15T04:30:00.000Z', // 10:00 AM IST
      end_at: '2026-06-15T05:30:00.000Z', // 11:00 AM IST
      start_date: reportDate,
      end_date: reportDate,
    });
    await repo.insert('google_calendar_events', userId, {
      calendar_record_id: cal.id,
      google_calendar_id: 'primary',
      google_event_id: 'ev-2',
      status: 'confirmed',
      summary: 'Allen Physics Doubt Clinic',
      is_all_day: false,
      start_at: '2026-06-15T05:00:00.000Z', // 10:30 AM IST (overlaps ev-1)
      end_at: '2026-06-15T06:00:00.000Z', // 11:30 AM IST
      start_date: reportDate,
      end_date: reportDate,
    });
    await repo.insert('google_calendar_events', userId, {
      calendar_record_id: cal.id,
      google_calendar_id: 'primary',
      google_event_id: 'ev-3',
      status: 'confirmed',
      summary: 'Client Onboarding Review',
      is_all_day: false,
      start_at: '2026-06-16T06:30:00.000Z', // 12:00 PM IST tomorrow
      end_at: '2026-06-16T07:15:00.000Z',
      start_date: tomorrowDate,
      end_date: tomorrowDate,
    });
  }

  it('generates grounded Morning Briefing & Nightly Review without fabricating attendance or Gmail', async () => {
    const reportDate = '2026-06-15';
    const tomorrowDate = '2026-06-16';
    await seedRealisticDay(reportDate, tomorrowDate);

    const store = createRepositoryBriefingStore(repo);
    const morning = await generateAndSaveBriefingReport({
      store,
      userId,
      profile,
      reportType: 'morning',
      reportDate,
      timeZone: 'Asia/Kolkata',
    });

    expect(morning.report_type).toBe('morning');
    expect(morning.sections.calendarSummary.events).toHaveLength(2);
    expect(morning.sections.calendarSummary.conflicts.length).toBeGreaterThan(0);
    expect(morning.sections.calendarSummary.freeSlots.length).toBeGreaterThan(0);
    expect(morning.sections.prioritiesAndTasks.overdue).toHaveLength(1);
    expect(morning.sections.studySummary.dueRevisions).toHaveLength(1);
    expect(morning.sections.studySummary.lowConfidenceChapters[0].name).toContain(
      'Rotational Mechanics'
    );
    expect(morning.sections.businessSummary.businessTasks[0].title).toContain(
      'LeadSense'
    );
    expect(morning.sections.businessSummary.dueFollowUps[0].name).toBe('Aarav Mehta');
    expect(morning.sections.gmailHighlights.connected).toBe(false);
    expect(morning.speech_text).not.toContain('**');
    expect(morning.recommended_first_priority).toContain('Overdue Electrostatics DPP');

    const nightly = await generateAndSaveBriefingReport({
      store,
      userId,
      profile,
      reportType: 'nightly',
      reportDate,
      timeZone: 'Asia/Kolkata',
      gmailFetcher: async () => ({
        connected: true,
        statusNote: '1 unread inbox message surfaced from Gmail metadata.',
        messages: [
          {
            id: 'gmail-1',
            subject: 'BookMyShow Ticket Confirmation',
            from: 'tickets@bookmyshow.com',
            date: 'Mon, 15 Jun 2026 14:00:00 +0530',
            snippet: 'Seats H11, H12 confirmed',
          },
        ],
      }),
    });

    expect(nightly.sections.prioritiesAndTasks.completedToday).toHaveLength(1);
    expect(nightly.sections.studySummary.completedTodayMinutes).toBe(95);
    expect(nightly.sections.studySummary.sessionsRecordedCount).toBe(1);
    expect(nightly.sections.businessSummary.interactionsRecordedToday).toBe(1);
    expect(nightly.sections.calendarSummary.headline).toContain(
      'attendance not automatically assumed'
    );
    expect(nightly.sections.tomorrowPreview?.events).toHaveLength(1);
    expect(nightly.sections.tomorrowPreview?.tasksDue).toHaveLength(1);
    expect(nightly.sections.tomorrowPreview?.revisionsDue).toHaveLength(1);

    // Confirm Gmail highlights populated only when connection exists; connect dummy Google row and verify
    await repo.insert('integration_connections', userId, {
      provider: 'google',
      status: 'connected',
      granted_scopes: ['https://www.googleapis.com/auth/gmail.readonly'],
    });
    const nightlyWithGmail = await generateAndSaveBriefingReport({
      store,
      userId,
      profile,
      reportType: 'nightly',
      reportDate,
      timeZone: 'Asia/Kolkata',
      gmailFetcher: async () => ({
        connected: true,
        statusNote: '1 unread message found.',
        messages: [
          {
            id: 'gmail-1',
            subject: 'BookMyShow Ticket Confirmation',
            from: 'tickets@bookmyshow.com',
            date: 'Mon, 15 Jun 2026 14:00:00 +0530',
            snippet: 'Confirmed',
          },
        ],
      }),
    });
    expect(nightlyWithGmail.sections.gmailHighlights.connected).toBe(true);
    expect(nightlyWithGmail.sections.gmailHighlights.messages[0].subject).toBe(
      'BookMyShow Ticket Confirmation'
    );

    // Grounded Q&A check
    const conflictAnswer = answerBriefingQuestionDeterministic(
      morning,
      'Are there any calendar conflicts today?'
    );
    expect(conflictAnswer).toContain('LeadSense Architecture Sync');
    expect(conflictAnswer).toContain('Allen Physics Doubt Clinic');
  });

  it('evaluates overnight quiet hours accurately in Asia/Kolkata', () => {
    const pref = {
      quiet_hours_enabled: true,
      quiet_hours_start: '22:30',
      quiet_hours_end: '06:30',
      timezone: 'Asia/Kolkata',
    };

    // 23:15 IST = 17:45 UTC
    expect(isWithinQuietHours(pref, new Date('2026-06-15T17:45:00.000Z'))).toBe(true);
    // 05:45 IST = 00:15 UTC
    expect(isWithinQuietHours(pref, new Date('2026-06-15T00:15:00.000Z'))).toBe(true);
    // 07:00 IST = 01:30 UTC
    expect(isWithinQuietHours(pref, new Date('2026-06-15T01:30:00.000Z'))).toBe(false);
    // 21:00 IST = 15:30 UTC
    expect(isWithinQuietHours(pref, new Date('2026-06-15T15:30:00.000Z'))).toBe(false);
    // Disabled
    expect(
      isWithinQuietHours(
        { ...pref, quiet_hours_enabled: false },
        new Date('2026-06-15T17:45:00.000Z')
      )
    ).toBe(false);
  });

  it('dispatches scheduled briefings safely without leaking PII, prevents duplicates, handles catchup & stale cutoff, and auto-deactivates 410 devices', async () => {
    await repo.insert('tasks', userId, {
      title: 'Top Secret Investor Term Sheet',
      priority: 'urgent',
      status: 'todo',
      due_date: '2026-06-15',
    });

    const prefs = await getOrCreateNotificationPreferences(repo, userId);
    const updatedPrefs = (await repo.update('notification_preferences', userId, prefs.id, {
      push_enabled: true,
      morning_briefing_enabled: true,
      morning_time: '07:00',
      nightly_review_enabled: true,
      nightly_time: '21:00',
      timezone: 'Asia/Kolkata',
    }))!;

    const subHealthy = await upsertPushSubscription(
      userId,
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/healthy-secret-token-xyz',
        keys: {
          p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
          auth: 'tBHItJI5svbpez7KI4CCXg',
        },
        deviceLabel: 'Samsung Galaxy S24',
      },
      { localSubscriptionsFile: path.join(tmpDir, 'push-subscriptions.json') }
    );
    const subGone = await upsertPushSubscription(
      userId,
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/expired-device-token',
        keys: {
          p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
          auth: 'tBHItJI5svbpez7KI4CCXg',
        },
        deviceLabel: 'Old Tablet',
      },
      { localSubscriptionsFile: path.join(tmpDir, 'push-subscriptions.json') }
    );

    // Safe DTO never leaks p256dh, auth, or raw endpoint token path
    const safeDto = toSafePushSubscriptionDto(subHealthy);
    expect(safeDto.endpoint_host).toBe('fcm.googleapis.com');
    expect(JSON.stringify(safeDto)).not.toContain('healthy-secret-token-xyz');
    expect(JSON.stringify(safeDto)).not.toContain('tBHItJI5svbpez7KI4CCXg');

    // Data export and arc-store.json never include push_subscriptions
    const exported = await repo.exportAll(userId, userEmail);
    expect((exported.tables as Record<string, unknown>).push_subscriptions).toBeUndefined();
    expect(exported.tables.notification_deliveries).toBeUndefined();
    const arcStoreRaw = await fs.readFile(path.join(tmpDir, 'arc-store.json'), 'utf8');
    expect(arcStoreRaw).not.toContain('healthy-secret-token-xyz');

    const localSubsFile = path.join(tmpDir, 'push-subscriptions.json');
    const store = createRepositoryBriefingStore(repo, {
      localSubscriptionsFile: localSubsFile,
    });
    expect(await listUserPushSubscriptions(userId, { localSubscriptionsFile: localSubsFile })).toHaveLength(2);

    // 1. Before 07:00 IST -> not due yet
    const earlyRun = await runScheduledBriefingsForUser({
      store,
      userId,
      profile,
      preferences: updatedPrefs,
      now: new Date('2026-06-15T01:00:00.000Z'), // 06:30 IST
    });
    expect(earlyRun.slots.find((s) => s.reportType === 'morning')?.action).toBe(
      'not_due_yet'
    );

    // 2. At 07:05 IST -> dispatches; verify 410 auto-deactivates dead device & payload has zero PII
    const sentPayloads: string[] = [];
    const onTimeRun = await runScheduledBriefingsForUser({
      store,
      userId,
      profile,
      preferences: updatedPrefs,
      now: new Date('2026-06-15T01:35:00.000Z'), // 07:05 IST
      retryDelayMs: 0,
      pushTransport: async (sub, payloadJson) => {
        sentPayloads.push(payloadJson);
        if (sub.endpoint === subGone.endpoint) {
          throw Object.assign(new Error('Gone'), { statusCode: 410 });
        }
        return { statusCode: 201 };
      },
    });

    const morningSlot = onTimeRun.slots.find((s) => s.reportType === 'morning')!;
    expect(morningSlot.action).toBe('dispatched');
    expect(morningSlot.delivery?.status).toBe('partial_failure');
    expect(morningSlot.delivery?.devices_succeeded).toBe(1);
    expect(sentPayloads[0]).not.toContain('Top Secret Investor Term Sheet');
    expect(sentPayloads[0]).toContain(`/briefings?reportId=${morningSlot.reportId}`);

    const refreshedGone = await getUserPushSubscriptionById(
      userId,
      subGone.id,
      { localSubscriptionsFile: localSubsFile }
    );
    expect(refreshedGone?.is_active).toBe(false);
    expect(refreshedGone?.last_error_code).toBe('subscription_gone_410');

    // 3. Re-run shortly after -> prevents duplicate dispatch
    const dupRun = await runScheduledBriefingsForUser({
      store,
      userId,
      profile,
      preferences: updatedPrefs,
      now: new Date('2026-06-15T01:45:00.000Z'), // 07:15 IST
      retryDelayMs: 0,
      pushTransport: async () => {
        throw new Error('Should not be called for duplicate window');
      },
    });
    expect(dupRun.slots.find((s) => s.reportType === 'morning')?.action).toBe(
      'already_handled'
    );

    // 4. Stale cutoff on fresh user (>3 hours late) & catchup window (<3 hours late)
    const freshPrefs = (await repo.update('notification_preferences', userId, prefs.id, {
      morning_time: '06:45',
      nightly_time: '21:00',
    }))!;
    // Remove morning delivery record to test stale window at 11:00 IST (05:30 UTC)
    if (morningSlot.delivery) {
      await repo.remove('notification_deliveries', userId, morningSlot.delivery.id);
    }
    const staleRun = await runScheduledBriefingsForUser({
      store,
      userId,
      profile,
      preferences: freshPrefs,
      now: new Date('2026-06-15T05:30:00.000Z'), // 11:00 IST (> 180 mins after 06:45 IST)
    });
    expect(staleRun.slots.find((s) => s.reportType === 'morning')?.action).toBe(
      'stale_cutoff'
    );
    expect(
      staleRun.slots.find((s) => s.reportType === 'morning')?.delivery?.status
    ).toBe('skipped_stale');

    // 5. Nightly missed-schedule catchup at 22:00 IST (1h late -> within 3h window, before 22:30 quiet hours)
    const catchupRun = await runScheduledBriefingsForUser({
      store,
      userId,
      profile,
      preferences: freshPrefs,
      now: new Date('2026-06-15T16:30:00.000Z'), // 22:00 IST
      retryDelayMs: 0,
      pushTransport: async () => ({ statusCode: 201 }),
    });
    const nightlySlot = catchupRun.slots.find((s) => s.reportType === 'nightly')!;
    expect(nightlySlot.action).toBe('dispatched');
    const savedNightly = await repo.getById('briefing_reports', userId, nightlySlot.reportId!);
    expect(savedNightly?.generated_by).toBe('catchup');
  });

  it('rejects unsafe redirect targets cleanly and enforces ARC_CRON_SECRET fail-closed', async () => {
    expect(sanitizePostLoginRedirect('/briefings?reportId=rep-123')).toBe(
      '/briefings?reportId=rep-123'
    );
    expect(sanitizePostLoginRedirect('https://evil.com/phish')).toBe('/');
    expect(sanitizePostLoginRedirect('//evil.com')).toBe('/');
    expect(sanitizePostLoginRedirect('/\\evil.com')).toBe('/');
    expect(sanitizePostLoginRedirect('/login')).toBe('/');
    expect(sanitizePostLoginRedirect('/api/cron/briefings')).toBe('/');

    const unauthReq = new NextRequest('http://localhost:3000/api/cron/briefings', {
      method: 'POST',
    });
    const unauthRes = await cronPost(unauthReq);
    expect(unauthRes.status).toBe(401);

    const wrongReq = new NextRequest('http://localhost:3000/api/cron/briefings', {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong_secret_value_here_123456' },
    });
    const wrongRes = await cronPost(wrongReq);
    expect(wrongRes.status).toBe(401);

    process.env.ARC_CRON_SECRET = '';
    const unconfReq = new NextRequest('http://localhost:3000/api/cron/briefings', {
      method: 'POST',
      headers: { Authorization: 'Bearer super_secure_test_cron_secret_123456' },
    });
    const unconfRes = await cronPost(unconfReq);
    expect(unconfRes.status).toBe(503);
  });
});
