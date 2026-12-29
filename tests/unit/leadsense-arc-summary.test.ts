import http from 'node:http';
import { describe, expect, it } from 'vitest';
import {
  fetchExtendedLeadSenseSnapshot,
  formatLeadSenseBriefingLine,
} from '@/lib/integrations/leadsense-extended';

describe('LeadSense read-only /api/integrations/arc/summary connector', () => {
  it('consumes GET /api/integrations/arc/summary with Bearer token, maps aggregates, and never hits legacy routes', async () => {
    const requestedPaths: string[] = [];
    let authSeen = '';
    const server = http.createServer((req, res) => {
      requestedPaths.push(req.url || '');
      authSeen = req.headers.authorization || '';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          asOf: '2026-12-29T14:00:00.000Z',
          schemaVersion: 1,
          readOnly: true,
          prospects: 12,
          clients: 3,
          openOpportunities: 7,
          pipelineStages: { Qualified: 4, 'Proposal Sent': 3, Won: 3, Lost: 2 },
          pipelineValueTotal: 25000.5,
          wonRevenueTotal: 14000,
          conversionRatePercent: 60,
          pendingFollowUps: 5,
          dueFollowUps: 2,
          recentActivities7d: 9,
          activityByKind7d: { Email: 6, Phone: 3 },
          pendingTasks: 5,
        })
      );
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const snap = await fetchExtendedLeadSenseSnapshot({
        baseUrl: `http://127.0.0.1:${port}`,
        apiToken: 'test-arc-integration-token-0123456789abcdef',
        allowLoopback: true,
      });
      expect(requestedPaths).toEqual(['/api/integrations/arc/summary']);
      expect(authSeen).toBe('Bearer test-arc-integration-token-0123456789abcdef');
      expect(snap.state).toBe('connected');
      expect(snap.readOnlyAggregate).toBe(true);
      expect(snap.prospectsCount).toBe(12);
      expect(snap.clientsCount).toBe(3);
      expect(snap.openOpportunities).toBe(7);
      expect(snap.remindersCount).toBe(5);
      expect(snap.dueFollowUps).toBe(2);
      expect(snap.activitiesCount).toBe(9);
      expect(snap.conversionRatePercent).toBe(60);
      expect(snap.pipelineValueTotal).toBe(25000.5);
      expect(snap.wonRevenueTotal).toBe(14000);
      expect(snap.prospects).toBeNull(); // Zero raw customer rows!
      expect(formatLeadSenseBriefingLine(snap)).toContain('12 prospects');
      expect(formatLeadSenseBriefingLine(snap)).toContain('60% conv.');
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('returns unavailable with strictly null metrics on 401, 404, 429, or invalid schema', async () => {
    for (const mode of ['401', '404', '429', 'bad_schema'] as const) {
      const server = http.createServer((_req, res) => {
        if (mode === 'bad_schema') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, prospects: 'not-a-number' }));
          return;
        }
        res.writeHead(Number(mode), { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'blocked' }));
      });
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      try {
        const snap = await fetchExtendedLeadSenseSnapshot({
          baseUrl: `http://127.0.0.1:${port}`,
          apiToken: 'test-arc-integration-token-0123456789abcdef',
          allowLoopback: true,
        });
        expect(snap.state).toBe('unavailable');
        expect(snap.prospectsCount).toBeNull();
        expect(snap.clientsCount).toBeNull();
        expect(snap.remindersCount).toBeNull();
        expect(snap.activitiesCount).toBeNull();
        expect(snap.conversionRatePercent).toBeNull();
      } finally {
        await new Promise<void>((r) => server.close(() => r()));
      }
    }
  });
});
