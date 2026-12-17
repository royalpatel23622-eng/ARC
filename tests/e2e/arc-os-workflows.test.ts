import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runOptInAutomationRule } from '@/core/automation';
import { ArcOrchestrator } from '@/core/orchestrator';
import { setEmergencyStop } from '@/guard/guard-engine';
import { LocalRepository } from '@/lib/db/local-repository';

describe('Workstream 10: End-to-End Acceptance & Recovery Scenarios', () => {
  it('runs Scenario 1, Scenario 2, Scenario 3, and controlled automation opt-in lifecycle', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-e2e-'));
    const repo = new LocalRepository(path.join(tmpDir, 'store.json'));
    const userId = 'e2e-user-1';
    const userEmail = 'commander@arc.local';
    const orchestrator = new ArcOrchestrator(repo);

    // Scenario 1: Open Chrome & research -> classified L2 ("Open applications and navigate"), gated by approval first
    const s1 = await orchestrator.submitCommand({
      userId,
      userEmail,
      command: 'Open Chrome and research the latest developments in AI agents. Prepare a report.',
    });
    expect(s1.status).toBe('awaiting_approval');
    expect(s1.approvalRequired?.riskLevel).toBe('L2');

    // Scenario 2: Investigate LeadSense project
    await repo.insert('projects', userId, {
      name: 'LeadSense',
      description: 'YouTube & website intelligence platform',
      status: 'active',
      category: 'Business',
    });
    const s2 = await orchestrator.submitCommand({
      userId,
      userEmail,
      command: 'Investigate my LeadSense project and identify technical improvements.',
    });
    expect(s2.status).toBe('completed');
    expect(s2.summary).toContain('LeadSense');

    // Scenario 3: Send this email -> never sends autonomously, enters awaiting_approval
    const s3 = await orchestrator.submitCommand({
      userId,
      userEmail,
      command: 'ARC, send this email to our client.',
    });
    expect(s3.status).toBe('awaiting_approval');

    // Opt-in Automation Rule: disabled by default -> skipped
    const disabledRule = await repo.insert('automation_rules', userId, {
      name: 'LeadSense Check',
      trigger_type: 'schedule',
      cron_expression: '0 9 * * *',
      condition_summary: 'Morning check',
      command_template: 'Investigate my LeadSense project',
      execution_scope: {},
      require_approval: true,
      enabled: false,
      max_retries: 1,
      expires_at: null,
      last_run_at: null,
      last_status: null,
    });
    const skipped = await runOptInAutomationRule(repo, { userId, userEmail, ruleId: disabledRule.id });
    expect(skipped.executed).toBe(false);

    // Enable rule -> executes cleanly
    await repo.update('automation_rules', userId, disabledRule.id, { enabled: true });
    const ran = await runOptInAutomationRule(repo, { userId, userEmail, ruleId: disabledRule.id });
    expect(ran.executed).toBe(true);
    expect(ran.taskId).toBeTruthy();

    // Emergency Stop blocks subsequent tasks cleanly
    await setEmergencyStop(repo, userId, true);
    const blocked = await orchestrator.submitCommand({
      userId,
      userEmail,
      command: 'Investigate my LeadSense project',
    });
    expect(blocked.status).toBe('failed');
    expect(blocked.error).toContain('Emergency Stop');
  });
});
