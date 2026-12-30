import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearLeadSenseCacheForTests,
  LeadSenseAdapter,
} from '@/integrations/leadsense/leadsense-adapter';
import { formatLeadSenseBriefingLine } from '@/lib/integrations/leadsense-extended';
import {
  classifyLocalAppCategory,
  extractSafeRepoHint,
  matchLocalActivityToProject,
} from '../../local-agent/src/activity-tracker';
import { classifyAppCategory } from '@/lib/domain/productivity-intelligence';

function validSummaryPayload(prospects = 12) {
  return {
    schemaVersion: 1,
    readOnly: true,
    asOf: '2026-12-30T05:30:00.000Z',
    prospects,
    clients: 3,
    openOpportunities: 4,
    pendingFollowUps: 2,
    dueFollowUps: 1,
    recentActivities7d: 7,
    pendingTasks: 5,
    pipelineValueTotal: 15000,
    wonRevenueTotal: 5000,
    pipelineStages: { New: 8, Qualified: 4 },
    activityByKind7d: { call: 3, email: 4 },
    conversionRatePercent: 25,
  };
}

describe('LeadSenseAdapter retry and stale cache fallback', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearLeadSenseCacheForTests();
    vi.restoreAllMocks();
  });

  it('retries transient timeouts once and returns fresh summary when retry succeeds', async () => {
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        throw err;
      }
      return new Response(JSON.stringify(validSummaryPayload(14)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const adapter = new LeadSenseAdapter({
      baseUrl: 'https://127.0.0.1:49999',
      apiToken: 'test-token',
      allowLoopback: true,
      cacheScope: 'user-a:briefing',
      maxAttempts: 2,
      retryDelayMs: 0,
      summaryTimeoutMs: 500,
    });
    // Stub safeFetch directly to bypass DNS check in unit test
    vi.spyOn(adapter as unknown as { safeFetch: typeof fetch }, 'safeFetch').mockImplementation(
      (input, init) => globalThis.fetch(input, init)
    );

    const snap = await adapter.getPipelineSnapshot();
    expect(calls).toBe(2);
    expect(snap.state).toBe('connected');
    expect(snap.cached).toBe(false);
    expect(snap.prospectsCount).toBe(14);
  });

  it('serves cached last-successful summary marked stale with timestamp when retries exhaust', async () => {
    let shouldFail = false;
    globalThis.fetch = vi.fn(async () => {
      if (shouldFail) {
        throw new Error('Request aborted or timed out.');
      }
      return new Response(JSON.stringify(validSummaryPayload(9)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const adapter = new LeadSenseAdapter({
      baseUrl: 'https://leadsense.example.com',
      apiToken: 'tok-abc',
      cacheScope: 'user-a:integration-1',
      maxAttempts: 2,
      retryDelayMs: 0,
    });
    vi.spyOn(adapter as unknown as { safeFetch: typeof fetch }, 'safeFetch').mockImplementation(
      (input, init) => globalThis.fetch(input, init)
    );

    const first = await adapter.getPipelineSnapshot();
    expect(first.state).toBe('connected');
    expect(first.prospectsCount).toBe(9);

    shouldFail = true;
    const fallback = await adapter.getPipelineSnapshot();
    expect(fallback.state).toBe('degraded');
    expect(fallback.cached).toBe(true);
    expect(fallback.stale).toBe(true);
    expect(fallback.cachedAt).toBe('2026-12-30T05:30:00.000Z');
    expect(fallback.prospectsCount).toBe(9);

    const line = formatLeadSenseBriefingLine({
      ...fallback,
      activitiesCount: 7,
      activitiesError: null,
      recentActivities: [],
      conversionRatePercent: 25,
    });
    expect(line).toContain('cached 2026-12-30 05:30 UTC');
    expect(line).toContain('9 prospects');
  });

  it('never retries or serves stale cache on 401 token rejection', async () => {
    let calls = 0;
    let shouldReject = false;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      if (shouldReject) {
        return new Response('Unauthorized', { status: 401 });
      }
      return new Response(JSON.stringify(validSummaryPayload(5)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const adapter = new LeadSenseAdapter({
      baseUrl: 'https://leadsense.example.com',
      apiToken: 'tok-xyz',
      cacheScope: 'user-a:integration-2',
      maxAttempts: 2,
      retryDelayMs: 0,
    });
    vi.spyOn(adapter as unknown as { safeFetch: typeof fetch }, 'safeFetch').mockImplementation(
      (input, init) => globalThis.fetch(input, init)
    );

    expect((await adapter.getPipelineSnapshot()).state).toBe('connected');
    calls = 0;
    shouldReject = true;
    const rejected = await adapter.getPipelineSnapshot();
    expect(calls).toBe(1);
    expect(rejected.state).toBe('unavailable');
    expect(rejected.cached).toBe(false);
    expect(rejected.prospectsCount).toBeNull();
  });

  it('isolates cached summaries strictly per cacheScope (user/integration) and disables caching when unscoped', async () => {
    let shouldFail = false;
    globalThis.fetch = vi.fn(async () => {
      if (shouldFail) throw new Error('Request aborted or timed out.');
      return new Response(JSON.stringify(validSummaryPayload(21)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const userAAdapter = new LeadSenseAdapter({
      baseUrl: 'https://leadsense.example.com',
      apiToken: 'shared-tok',
      cacheScope: 'user-a:int-1',
      maxAttempts: 1,
      retryDelayMs: 0,
    });
    const userBAdapter = new LeadSenseAdapter({
      baseUrl: 'https://leadsense.example.com',
      apiToken: 'shared-tok',
      cacheScope: 'user-b:int-1',
      maxAttempts: 1,
      retryDelayMs: 0,
    });
    const unscopedAdapter = new LeadSenseAdapter({
      baseUrl: 'https://leadsense.example.com',
      apiToken: 'shared-tok',
      maxAttempts: 1,
      retryDelayMs: 0,
    });

    for (const a of [userAAdapter, userBAdapter, unscopedAdapter]) {
      vi.spyOn(a as unknown as { safeFetch: typeof fetch }, 'safeFetch').mockImplementation(
        (input, init) => globalThis.fetch(input, init)
      );
    }

    expect((await userAAdapter.getPipelineSnapshot()).state).toBe('connected');
    expect((await unscopedAdapter.getPipelineSnapshot()).state).toBe('connected');

    shouldFail = true;
    // User A gets its own cached summary
    const aFallback = await userAAdapter.getPipelineSnapshot();
    expect(aFallback.state).toBe('degraded');
    expect(aFallback.cached).toBe(true);
    expect(aFallback.prospectsCount).toBe(21);

    // User B with identical URL/token must NOT receive User A's cached summary
    const bFallback = await userBAdapter.getPipelineSnapshot();
    expect(bFallback.state).toBe('unavailable');
    expect(bFallback.cached).toBe(false);
    expect(bFallback.prospectsCount).toBeNull();

    // Unscoped adapter must NOT cache or leak summaries
    const unscopedFallback = await unscopedAdapter.getPipelineSnapshot();
    expect(unscopedFallback.state).toBe('unavailable');
    expect(unscopedFallback.cached).toBe(false);
    expect(unscopedFallback.prospectsCount).toBeNull();
  });
});

describe('Antigravity and conservative project attribution', () => {
  it('classifies Antigravity as coding and extracts workspace hints without guessing unrelated browsing', () => {
    expect(classifyLocalAppCategory('Antigravity', '')).toBe('coding');
    expect(classifyAppCategory('Antigravity', '')).toBe('coding');
    expect(extractSafeRepoHint('Antigravity', 'ARC - Antigravity', [])).toBe('ARC');
    expect(
      extractSafeRepoHint('WindowsTerminal', 'pwsh C:\\Users\\sd207\\OneDrive\\Desktop\\ARC', [
        'C:\\Users\\sd207\\OneDrive\\Desktop\\ARC',
      ])
    ).toBe('C:\\Users\\sd207\\OneDrive\\Desktop\\ARC');
    // Generic browser titles are never treated as repoPathHint
    expect(extractSafeRepoHint('chrome', 'ARC - Dashboard - Google Chrome', [])).toBeNull();
    // Match explicit Antigravity rule cleanly
    const match = matchLocalActivityToProject({
      appName: 'Antigravity',
      repoPathHint: 'ARC',
      sanitizedLabel: 'ARC - Antigravity',
      rules: [
        {
          id: 'r1',
          project_id: 'proj-arc',
          app_names: ['code', 'antigravity'],
          path_keywords: ['C:\\Users\\sd207\\OneDrive\\Desktop\\ARC'],
          window_keywords: ['ARC'],
          enabled: true,
        },
      ],
      knownProjects: [{ id: 'proj-arc', name: 'ARC' }],
    });
    expect(match.projectId).toBe('proj-arc');
    expect(match.confidence).toBe('high');
  });
});
