import { ArcOrchestrator } from '@/core/orchestrator';
import type { ArcRepository } from '@/lib/db/repository';
import type { AutomationRuleRecord } from '@/lib/types';

export async function runOptInAutomationRule(
  repo: ArcRepository,
  params: {
    userId: string;
    userEmail: string;
    ruleId: string;
  }
): Promise<{
  executed: boolean;
  reason: string;
  rule: AutomationRuleRecord;
  taskId?: string;
}> {
  const rule = await repo.getById('automation_rules', params.userId, params.ruleId);
  if (!rule) {
    throw new Error('Automation rule not found.');
  }
  if (!rule.enabled) {
    return { executed: false, reason: 'Rule is disabled (opt-in required).', rule };
  }
  if (rule.expires_at && Date.parse(rule.expires_at) <= Date.now()) {
    await repo.update('automation_rules', params.userId, rule.id, {
      enabled: false,
      last_status: 'expired',
    });
    return { executed: false, reason: 'Automation rule has expired.', rule };
  }

  const orchestrator = new ArcOrchestrator(repo);
  let lastError = '';
  for (let attempt = 0; attempt <= rule.max_retries; attempt++) {
    try {
      const outcome = await orchestrator.submitCommand({
        userId: params.userId,
        userEmail: params.userEmail,
        command: rule.command_template,
        sourceChannel: 'cron',
      });

      const updated =
        (await repo.update('automation_rules', params.userId, rule.id, {
          last_run_at: new Date().toISOString(),
          last_status: outcome.status,
        })) || rule;

      return {
        executed: true,
        reason: outcome.summary,
        rule: updated,
        taskId: outcome.taskId,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Automation execution error';
    }
  }

  const failedRule =
    (await repo.update('automation_rules', params.userId, rule.id, {
      last_run_at: new Date().toISOString(),
      last_status: `failed:${lastError.slice(0, 80)}`,
    })) || rule;

  return {
    executed: false,
    reason: `Failed after retries: ${lastError}`,
    rule: failedRule,
  };
}
