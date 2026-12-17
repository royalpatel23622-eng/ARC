import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FreefallClient,
  FreefallConnectionManager,
  FreefallTaskMonitor,
  FreefallToolAdapter,
  MockFreefallTransport,
} from '@/integrations/freefall/freefall-client';
import { FREEFALL_VERIFIED_TOOLS } from '@/integrations/freefall/types';
import { LeadSenseAdapter } from '@/integrations/leadsense/leadsense-adapter';

describe('Workstreams 6 & 9: Freefall MCP & LeadSense Integrations', () => {
  it('supports all 9 verified Freefall MCP tools, task monitor, and crash recovery', async () => {
    const transport = new MockFreefallTransport();
    const manager = new FreefallConnectionManager(() => transport);
    const client = await manager.connectWithRecovery();
    const adapter = new FreefallToolAdapter(client);
    const monitor = new FreefallTaskMonitor(client);

    await client.setMode('dry-run');
    const obs = await adapter.observeScreen();
    expect(obs.jpegBase64).toBe('mock-base64-jpeg');

    const run = await adapter.executeTask('Open Chrome and search AI agents', 'dry-run');
    const done = await monitor.waitForCompletion(Number(run.id), { pollIntervalMs: 10, maxWaitMs: 1000 });
    expect(done.status).toBe('completed');

    await adapter.executeLines(['press #1']);
    await client.point('Click Search');
    const decisions = await client.decide([
      { name: 'is_ready', kind: 'predicate', instructions: 'Is browser open?' },
    ]);
    expect(decisions[0]?.name).toBe('is_ready');
    await client.listTasks();
    await adapter.emergencyStop();

    const calledTools = new Set(transport.callLog.map((c) => c.name));
    for (const tool of FREEFALL_VERIFIED_TOOLS) {
      expect(calledTools.has(tool)).toBe(true);
    }

    // Crash recovery
    transport.simulateCrashOnNextCall = true;
    await expect(client.observe()).rejects.toThrow(/Simulated Freefall MCP crash/i);
    expect(client.isConnected()).toBe(false);

    const recoveredClient = await manager.connectWithRecovery();
    expect(recoveredClient).toBeInstanceOf(FreefallClient);
    expect(recoveredClient.isConnected()).toBe(true);
  });

  it('inspects a local LeadSense project directory and requires approval for outreach drafts', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-leadsense-'));
    await fs.writeFile(path.join(tmpDir, 'package.json'), JSON.stringify({ name: 'leadsense-mvp' }));
    await fs.writeFile(
      path.join(tmpDir, 'server.mjs'),
      "if (pathname === '/api/health') {}\nif (pathname === '/api/prospects') {}\n"
    );
    await fs.mkdir(path.join(tmpDir, 'test'));
    await fs.writeFile(path.join(tmpDir, 'test', 'sales.test.mjs'), '// test');

    const adapter = new LeadSenseAdapter();
    const health = await adapter.checkHealth();
    expect(health.configured).toBe(false);

    const inspection = await adapter.inspectLocalLeadSenseProject(tmpDir);
    expect(inspection.exists).toBe(true);
    expect(inspection.packageName).toBe('leadsense-mvp');
    expect(inspection.routesDetected).toContain('/api/health');
    expect(inspection.testFilesCount).toBe(1);
    expect(inspection.recommendations.length).toBeGreaterThan(0);

    const draft = adapter.prepareOutreachDraft({
      prospectName: 'Asha Clinic',
      website: 'https://ashaclinic.example',
      confirmedFinding: 'Missing mobile viewport tag on homepage.',
      serviceSuggestion: 'Responsive web fixes',
    });
    expect(draft.requiresHumanApproval).toBe(true);
    expect(draft.body).toContain('Asha Clinic');
  });
});
