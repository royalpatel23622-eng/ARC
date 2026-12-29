import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isPathWithinAllowedDirectories } from '@/guard/policy-engine';
import { LeadSenseAdapter } from '@/integrations/leadsense/leadsense-adapter';
import { LocalRepository, LocalStoreCorruptionError } from '@/lib/db/local-repository';
import { generateAndSaveBriefingReport } from '@/lib/briefings/generator';
import type { BriefingStoreAdapter } from '@/lib/briefings/cron-store';
import type { BriefingReport, ContentItem, Profile } from '@/lib/types';

describe('ARC 2.0 Mandatory Reliability & Security Hardening', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects Windows drive and UNC paths against POSIX allowlists', () => {
    const allowed = [path.resolve(process.cwd())];
    expect(isPathWithinAllowedDirectories('C:\\Windows\\System32\\cmd.exe', allowed)).toBe(false);
    expect(isPathWithinAllowedDirectories('\\\\evil-host\\share\\secret.txt', allowed)).toBe(false);
    expect(isPathWithinAllowedDirectories(path.join(process.cwd(), 'src'), allowed)).toBe(true);
  });

  it('recovers LocalRepository from rolling backup on corruption and throws instead of wiping when no backup exists', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-corrupt-'));
    const storeFile = path.join(tmpDir, 'arc-store.json');
    const repo = new LocalRepository(storeFile);

    // First write creates store; second write creates rolling .bak of first valid snapshot
    const t1 = await repo.insert('tasks', 'u1', {
      title: 'Important task',
      description: '',
      status: 'todo',
      priority: 'high',
      due_date: null,
      start_date: null,
      is_top_three: false,
      project_id: null,
      goal_id: null,
      subject_id: null,
      chapter_id: null,
      topic_id: null,
      recurrence: 'none',
      reminder_at: null,
      estimated_minutes: null,
      actual_minutes: null,
      completed_at: null,
    });
    await repo.insert('tasks', 'u1', {
      title: 'Second task',
      description: '',
      status: 'todo',
      priority: 'low',
      due_date: null,
      start_date: null,
      is_top_three: false,
      project_id: null,
      goal_id: null,
      subject_id: null,
      chapter_id: null,
      topic_id: null,
      recurrence: 'none',
      reminder_at: null,
      estimated_minutes: null,
      actual_minutes: null,
      completed_at: null,
    });

    // Corrupt main file -> should recover from .bak and preserve corrupt copy
    await fs.writeFile(storeFile, '{corrupted json!!!', 'utf8');
    const recovered = await repo.list('tasks', 'u1');
    expect(recovered.some((t) => t.id === t1.id)).toBe(true);

    const files = await fs.readdir(tmpDir);
    expect(files.some((f) => f.includes('.corrupt-'))).toBe(true);

    // Remove .bak too -> must throw LocalStoreCorruptionError instead of returning []
    await fs.unlink(`${storeFile}.bak`).catch(() => {});
    await expect(repo.list('tasks', 'u1')).rejects.toBeInstanceOf(LocalStoreCorruptionError);
  });

  it('never reports failed or unconfigured LeadSense endpoints as zero-value metrics', async () => {
    const unconfigured = new LeadSenseAdapter({ baseUrl: '' });
    const unconfSnap = await unconfigured.getPipelineSnapshot();
    expect(unconfSnap.state).toBe('unconfigured');
    expect(unconfSnap.prospects).toBeNull();
    expect(unconfSnap.prospectsCount).toBeNull();

    // Spin up a real local server to verify safeIntegrationFetch (pinned HTTP) end-to-end
    const http = await import('node:http');
    const server = http.createServer((req, res) => {
      const p = req.url || '/';
      if (p.endsWith('/api/health')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (p.endsWith('/api/prospects')) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('boom');
        return;
      }
      if (p.endsWith('/api/sales/clients')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ clients: [{ id: 'c1' }, { id: 'c2' }] }));
        return;
      }
      if (p.endsWith('/api/sales/reminders')) {
        res.writeHead(503, { 'Content-Type': 'text/plain' });
        res.end('down');
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const degraded = new LeadSenseAdapter({
        baseUrl: `http://127.0.0.1:${port}`,
        allowLoopback: true,
      });
      const snap = await degraded.getPipelineSnapshot();
      expect(snap.state).toBe('degraded');
      expect(snap.prospects).toBeNull();
      expect(snap.prospectsCount).toBeNull();
      expect(snap.prospectsError).toMatch(/500/);
      expect(snap.clientsCount).toBe(2);
      expect(snap.remindersCount).toBeNull();
      expect(snap.remindersError).toMatch(/503/);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('emits contentStudioSummary in Daily Briefings only when relevant production work exists', async () => {
    const profile: Profile = {
      id: 'u-brief',
      email: 'founder@arc.local',
      display_name: 'Founder',
      avatar_url: null,
      tagline: '',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      theme: 'light',
      default_focus_minutes: 25,
      daily_study_goal_minutes: 240,
      notifications_enabled: true,
      dashboard_widgets: [],
      ai_provider: 'groq',
      ai_model: 'openai/gpt-oss-120b',
      ai_allowed_categories: ['tasks', 'projects', 'content'],
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    };

    const makeStore = (contentItems: ContentItem[]): BriefingStoreAdapter => ({
      async list(table: string) {
        if (table === 'content_items') return contentItems as never[];
        return [] as never[];
      },
      async upsertBriefingReport(
        userId: string,
        reportType: BriefingReport['report_type'],
        reportDate: string,
        data: Omit<BriefingReport, 'id' | 'user_id' | 'report_type' | 'report_date' | 'created_at' | 'updated_at'>
      ): Promise<BriefingReport> {
        return {
          id: 'br-1',
          user_id: userId,
          report_type: reportType,
          report_date: reportDate,
          ...data,
          created_at: '2026-12-27T07:00:00.000Z',
          updated_at: '2026-12-27T07:00:00.000Z',
        };
      },
    } as unknown as BriefingStoreAdapter);

    // No content items -> omitted
    const emptyBrief = await generateAndSaveBriefingReport({
      store: makeStore([]),
      userId: profile.id,
      profile,
      reportType: 'morning',
      reportDate: '2026-12-27',
    });
    expect(emptyBrief.sections.contentStudioSummary).toBeUndefined();

    // Upcoming recording -> included
    const episode: ContentItem = {
      id: 'ep-1',
      user_id: profile.id,
      title: 'Building ARC 2.0',
      series: 'Startup Diaries',
      category: 'Founder Story',
      stage: 'scheduled',
      description: '',
      research_notes: '',
      interview_questions: [],
      guest_contact_id: null,
      guest_name: 'Solo',
      guest_company: '',
      guest_links: [],
      recording_date: '2026-12-29',
      shoot_checklist: [],
      editing_status: '',
      thumbnail_status: '',
      publish_date: '2027-01-02',
      youtube_url: '',
      shorts_notes: '',
      views_count: null,
      likes_count: null,
      comments_count: null,
      project_id: null,
      created_at: '2026-12-20T00:00:00.000Z',
      updated_at: '2026-12-20T00:00:00.000Z',
    };
    const withContentBrief = await generateAndSaveBriefingReport({
      store: makeStore([episode]),
      userId: profile.id,
      profile,
      reportType: 'morning',
      reportDate: '2026-12-27',
    });
    expect(withContentBrief.sections.contentStudioSummary).toBeDefined();
    expect(withContentBrief.sections.contentStudioSummary?.upcomingRecordings).toHaveLength(1);
    expect(withContentBrief.summary_text).toContain('Building ARC 2.0');
  });
});
