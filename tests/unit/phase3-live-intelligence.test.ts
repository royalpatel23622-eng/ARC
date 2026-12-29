import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalRepository } from '@/lib/db/local-repository';
import {
  buildWeeklyProjectReport,
  deriveLiveSignalsFromIntegrations,
  extractEventsFromGitHubSnapshot,
} from '@/lib/domain/project-events';
import {
  syncGitHubRepository,
  verifyGitHubWebhookSignature,
} from '@/lib/integrations/github-connector';
import {
  ProjectIntegrationStore,
} from '@/lib/integrations/project-integration-store';
import {
  isValidGitHubRepoSlug,
  validateIntegrationUrl,
} from '@/lib/integrations/ssrf-guard';

describe('ARC 2.0 Phase 3 — Security, Recovery & Live Intelligence', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('blocks SSRF targets while permitting valid HTTPS endpoints and opt-in loopback', () => {
    expect(validateIntegrationUrl('http://169.254.169.254/latest/meta-data/').ok).toBe(false);
    expect(validateIntegrationUrl('http://metadata.google.internal/').ok).toBe(false);
    expect(validateIntegrationUrl('http://10.0.0.5/api').ok).toBe(false);
    expect(validateIntegrationUrl('http://192.168.1.20/api').ok).toBe(false);
    expect(validateIntegrationUrl('https://user:pass@example.com/api').ok).toBe(false);
    expect(validateIntegrationUrl('file:///etc/passwd').ok).toBe(false);
    expect(validateIntegrationUrl('http://127.0.0.1:4000', { allowLoopback: false }).ok).toBe(false);
    expect(validateIntegrationUrl('http://127.0.0.1:4000', { allowLoopback: true }).ok).toBe(true);
    expect(validateIntegrationUrl('https://example.supabase.co', { requireHttps: true }).ok).toBe(true);

    expect(isValidGitHubRepoSlug('royalpatel23622-eng/ARC')).toBe(true);
    expect(isValidGitHubRepoSlug('https://github.com/owner/repo')).toBe(false);
    expect(isValidGitHubRepoSlug('../evil/repo')).toBe(false);
  });

  it('verifies GitHub webhook HMAC-SHA256 signatures strictly', () => {
    const body = JSON.stringify({ action: 'opened', issue: { number: 7 } });
    const secret = 'super-webhook-secret-xyz';
    const validSig =
      'sha256=' + crypto.createHmac('sha256', secret).update(body, 'utf8').digest('hex');

    expect(verifyGitHubWebhookSignature(body, validSig, secret)).toBe(true);
    expect(verifyGitHubWebhookSignature(body + ' ', validSig, secret)).toBe(false);
    expect(verifyGitHubWebhookSignature(body, validSig, 'wrong-secret')).toBe(false);
    expect(verifyGitHubWebhookSignature(body, 'sha256=bad', secret)).toBe(false);
    expect(verifyGitHubWebhookSignature(body, null, secret)).toBe(false);
  });

  it('encrypts integration tokens, isolates users/projects, and deduplicates webhook deliveries & events', async () => {
    const prevKey = process.env.ARC_INTEGRATION_ENCRYPTION_KEY;
    process.env.ARC_INTEGRATION_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    try {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-p3-store-'));
    const file = path.join(tmpDir, 'project-integrations.json');
    const store = new ProjectIntegrationStore(file);

    const saved = await store.upsert({
      userId: 'user-a',
      projectId: 'proj-1',
      provider: 'github_repo',
      label: 'ARC Repo',
      target: 'owner/arc',
      token: 'ghp_SUPER_SECRET_NEVER_EXPOSE_12345',
      webhookSecret: 'whsec_SECRET_999',
    });

    // Masked response never contains plaintext token
    expect(saved.hasToken).toBe(true);
    expect(saved.hasWebhookSecret).toBe(true);
    expect(JSON.stringify(saved)).not.toContain('ghp_SUPER_SECRET_NEVER_EXPOSE_12345');

    // On-disk JSON never contains plaintext token
    const rawOnDisk = await fs.readFile(file, 'utf8');
    expect(rawOnDisk).not.toContain('ghp_SUPER_SECRET_NEVER_EXPOSE_12345');
    expect(rawOnDisk).not.toContain('whsec_SECRET_999');

    // Strict user/project isolation
    expect(await store.listMasked('user-b', 'proj-1')).toHaveLength(0);
    expect(await store.listMasked('user-a', 'proj-2')).toHaveLength(0);
    expect(await store.listMasked('user-a', 'proj-1')).toHaveLength(1);

    // Server-side decryption round-trips cleanly
    const rawCfg = await store.getRaw('user-a', 'proj-1', saved.id);
    expect(store.decryptToken(rawCfg!)).toBe('ghp_SUPER_SECRET_NEVER_EXPOSE_12345');
    expect(store.decryptWebhookSecret(rawCfg!)).toBe('whsec_SECRET_999');

    // Duplicate webhook delivery rejection
    expect((await store.recordWebhookDelivery('deliv-1', 'proj-1')).duplicate).toBe(false);
    expect((await store.recordWebhookDelivery('deliv-1', 'proj-1')).duplicate).toBe(true);

    // Event dedupe
    const ev1 = await store.addEventsDeduped('user-a', 'proj-1', [
      {
        dedupeKey: 'gh:issue:owner/arc:42',
        kind: 'new_issue',
        title: 'Issue #42',
        detail: 'Bug report',
        sourceUrl: null,
        suggestedTaskTitle: 'Fix #42',
      },
    ]);
    const ev2 = await store.addEventsDeduped('user-a', 'proj-1', [
      {
        dedupeKey: 'gh:issue:owner/arc:42',
        kind: 'new_issue',
        title: 'Issue #42',
        detail: 'Bug report',
        sourceUrl: null,
        suggestedTaskTitle: 'Fix #42',
      },
    ]);
    expect(ev1).toHaveLength(1);
    expect(ev2).toHaveLength(0);
    } finally {
      if (prevKey === undefined) delete process.env.ARC_INTEGRATION_ENCRYPTION_KEY;
      else process.env.ARC_INTEGRATION_ENCRYPTION_KEY = prevKey;
    }
  });

  it('recovers LocalRepository from .bak if interrupted write leaves main file missing (ENOENT)', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-int-write-'));
    const storeFile = path.join(tmpDir, 'arc-store.json');
    const repo = new LocalRepository(storeFile);

    const first = await repo.insert('tasks', 'u1', {
      title: 'Survive crash',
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
      title: 'Second write rotates first to .bak',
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

    // Simulate crash between rename(store -> bak) and rename(tmp -> store)
    await fs.unlink(storeFile);
    const recovered = await repo.list('tasks', 'u1');
    expect(recovered.some((t) => t.id === first.id)).toBe(true);
  });

  it('syncs mocked GitHub repo, handles 304 ETag caching, and builds events & weekly report', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const ghHeaders = new Headers({
        'content-type': 'application/json',
        'x-ratelimit-remaining': '4990',
        'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
        etag: '"abc123"',
      });

      if (url.endsWith('/repos/owner/arc') && headers.get('if-none-match') === '"abc123"') {
        return new Response(null, { status: 304, headers: ghHeaders });
      }
      if (url.endsWith('/repos/owner/arc')) {
        return new Response(JSON.stringify({ default_branch: 'main', open_issues_count: 2 }), { status: 200, headers: ghHeaders });
      }
      if (url.includes('/commits')) {
        return new Response(
          JSON.stringify([{ sha: '1234567abcdef', html_url: 'https://github.com/owner/arc/commit/1234567', commit: { message: 'feat: live intel', author: { name: 'Founder', date: '2026-12-26T10:00:00Z' } } }]),
          { status: 200, headers: ghHeaders }
        );
      }
      if (url.includes('/issues')) {
        return new Response(
          JSON.stringify([
            { number: 12, title: 'Fix mobile drawer', state: 'open', labels: [{ name: 'bug' }], user: { login: 'dev' }, updated_at: '2026-12-26T11:00:00Z', html_url: 'https://github.com/owner/arc/issues/12' },
            { number: 13, title: 'PR disguised as issue', state: 'open', pull_request: {}, labels: [], user: { login: 'dev' }, updated_at: '2026-12-26T11:00:00Z', html_url: 'https://github.com/owner/arc/pull/13' },
          ]),
          { status: 200, headers: ghHeaders }
        );
      }
      if (url.includes('/actions/runs')) {
        return new Response(
          JSON.stringify({
            workflow_runs: [
              { id: 901, name: 'CI Build', head_branch: 'main', status: 'completed', conclusion: 'failure', created_at: '2026-12-27T08:00:00Z', updated_at: '2026-12-27T08:05:00Z', html_url: 'https://github.com/owner/arc/actions/runs/901' },
            ],
          }),
          { status: 200, headers: ghHeaders }
        );
      }
      if (url.includes('/releases')) {
        return new Response(
          JSON.stringify([{ id: 77, tag_name: 'v2.0.0', name: 'ARC 2.0', published_at: '2026-12-27T09:00:00Z', prerelease: false, html_url: 'https://github.com/owner/arc/releases/tag/v2.0.0' }]),
          { status: 200, headers: ghHeaders }
        );
      }
      return new Response(JSON.stringify([]), { status: 200, headers: ghHeaders });
    });
    vi.stubGlobal('fetch', fetchMock);

    const snap = await syncGitHubRepository({ repo: 'owner/arc', token: 'ghp_test' });
    expect(snap.notModified).toBe(false);
    expect(snap.openIssuesCount).toBe(1); // PR #13 excluded
    expect(snap.failedBuildsCount).toBe(1);
    expect(snap.commits).toHaveLength(1);
    expect(snap.rateLimitRemaining).toBe(4990);

    const events = extractEventsFromGitHubSnapshot(snap);
    expect(events.some((e) => e.kind === 'failed_build')).toBe(true);
    expect(events.some((e) => e.kind === 'new_issue')).toBe(true);
    expect(events.some((e) => e.kind === 'new_release')).toBe(true);

    // Second call with matching ETag returns 304 Not Modified cleanly
    const cached = await syncGitHubRepository({ repo: 'owner/arc', token: 'ghp_test', previousEtag: '"abc123"' });
    expect(cached.notModified).toBe(true);

    const signals = deriveLiveSignalsFromIntegrations([
      {
        id: 'cfg1',
        projectId: 'p1',
        provider: 'github_repo',
        label: 'ARC',
        target: 'owner/arc',
        refreshIntervalMinutes: 30,
        hasToken: true,
        hasWebhookSecret: false,
        lastSyncedAt: new Date().toISOString(),
        lastStatus: 'connected',
        lastError: null,
        stale: false,
        rateLimitRemaining: 4990,
        rateLimitResetAt: null,
        cachedSnapshot: snap as unknown as Record<string, unknown>,
        createdAt: '',
        updatedAt: '',
      },
    ]);
    expect(signals.failedBuildsCount).toBe(1);

    const report = buildWeeklyProjectReport({
      project: {
        id: 'p1',
        user_id: 'u1',
        name: 'ARC',
        description: '',
        category: 'Software',
        status: 'active',
        deadline: null,
        color: '#FF6D1F',
        risks_blockers: '',
        decisions_log: '',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-27T00:00:00Z',
      },
      tasks: [],
      milestones: [],
      recordedMinutes: 90,
      integrations: [
        {
          id: 'cfg1',
          projectId: 'p1',
          provider: 'github_repo',
          label: 'ARC',
          target: 'owner/arc',
          refreshIntervalMinutes: 30,
          hasToken: true,
          hasWebhookSecret: false,
          lastSyncedAt: new Date().toISOString(),
          lastStatus: 'connected',
          lastError: null,
          stale: false,
          rateLimitRemaining: 4990,
          rateLimitResetAt: null,
          cachedSnapshot: snap as unknown as Record<string, unknown>,
          createdAt: '',
          updatedAt: '',
        },
      ],
      todayStr: '2026-12-27',
    });
    expect(report.commitsLast7Days).toBe(1);
    expect(report.failedBuilds).toBe(1);
    expect(report.recordedMinutes).toBe(90);
  });
});
