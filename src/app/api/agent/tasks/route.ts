import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isCapabilityQuery, isConversationalOrGeneralQuery, isStopCommandIntent } from '@/core/command-intent';
import { ArcOrchestrator } from '@/core/orchestrator';
import { setEmergencyStop } from '@/guard/guard-engine';
import { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { isMissingMigrationTableError, MIGRATION_0008_MESSAGE } from '@/lib/db/migration-status';
import { createBuiltInSkillRegistry } from '@/skills/core-skills';

const taskActionSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('submit').optional().default('submit'),
    command: z.string().trim().min(1).max(4000),
    sourceChannel: z.enum(['web', 'voice', 'orb', 'cron', 'api']).optional().default('web'),
    idempotencyKey: z.string().max(120).optional(),
  }),
  z.object({
    mode: z.literal('cancel'),
    taskId: z.string().min(1),
    reason: z.string().max(300).optional().default('Cancelled by user.'),
  }),
  z.object({
    mode: z.literal('emergency_stop'),
    active: z.boolean(),
  }),
]);

const fallbackSubmitSchema = z.union([
  taskActionSchema,
  z.object({
    command: z.string().trim().min(1).max(4000),
    sourceChannel: z.enum(['web', 'voice', 'orb', 'cron', 'api']).optional().default('web'),
    idempotencyKey: z.string().max(120).optional(),
  }),
]);

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const taskId = searchParams.get('taskId');

  const repo = getRepository();
  try {
    const [tasks, events] = await Promise.all([
      repo.list('agent_tasks', auth.user.id, { orderBy: 'created_at', ascending: false }),
      taskId
        ? repo.list('agent_events', auth.user.id, {
            eq: { task_id: taskId },
            orderBy: 'created_at',
            ascending: true,
          })
        : repo.list('agent_events', auth.user.id, { orderBy: 'created_at', ascending: false }),
    ]);

    return NextResponse.json({
      tasks: tasks.slice(0, 50),
      events: events.slice(0, 80),
      migrationRequired: false,
    });
  } catch (err) {
    if (isMissingMigrationTableError(err)) {
      return NextResponse.json({
        tasks: [],
        events: [],
        migrationRequired: true,
        migrationError: MIGRATION_0008_MESSAGE,
      });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to load agent tasks.' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = fallbackSubmitSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid agent task request.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const data = parsed.data;

  if ('mode' in data && data.mode === 'emergency_stop') {
    try {
      const bridge = new LocalAgentBridge({ ownerUserId: auth.user.id });
      if (!data.active && process.env.ARC_LOCAL_AGENT_TOKEN?.trim()) {
        await bridge.resetEmergencyStop();
      }
      const prefs = await setEmergencyStop(repo, auth.user.id, data.active);
      let localAgentStop: { ok: boolean; stillRunning?: boolean; error?: string } | null = null;
      if (data.active) {
        localAgentStop = await bridge.triggerEmergencyStopWithDetail();
      }
      return NextResponse.json({
        emergencyStop: prefs.emergency_stop,
        preferences: prefs,
        ...(localAgentStop
          ? {
              localAgentStopOk: localAgentStop.ok,
              ...(localAgentStop.stillRunning ? { stillRunning: true } : {}),
              ...(localAgentStop.error ? { warning: localAgentStop.error } : {}),
            }
          : {}),
      });
    } catch (err) {
      if (isMissingMigrationTableError(err)) {
        if (data.active) {
          await new LocalAgentBridge({ ownerUserId: auth.user.id }).triggerEmergencyStopWithDetail().catch(() => null);
        }
        return NextResponse.json(
          { error: MIGRATION_0008_MESSAGE, code: 'MIGRATION_0008_REQUIRED' },
          { status: 503 }
        );
      }
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Emergency stop update failed.' },
        { status: 500 }
      );
    }
  }

  const orchestrator = new ArcOrchestrator(repo);

  if ('mode' in data && data.mode === 'cancel') {
    try {
      const existingTask = await repo.getById('agent_tasks', auth.user.id, data.taskId);
      const stopRes = await new LocalAgentBridge({ ownerUserId: auth.user.id }).stopDesktopTask(data.reason);
      if (
        !stopRes.ok &&
        (stopRes.stillRunning ||
          (existingTask && ['executing', 'verifying'].includes(existingTask.status) &&
            !/failed stopping|not running|fetch failed|unable to reach|timeout/i.test(stopRes.error || '')))
      ) {
        return NextResponse.json(
          {
            error: stopRes.error || 'Failed to stop active Freefall desktop task.',
            stillRunning: Boolean(stopRes.stillRunning),
          },
          { status: 409 }
        );
      }
      const cancelled = await orchestrator.cancelOrInterruptTask(
        auth.user.id,
        data.taskId,
        'cancelled',
        data.reason
      );
      return NextResponse.json({
        task: cancelled,
        localAgentStopped: stopRes.ok,
        ...(stopRes.error && !stopRes.ok ? { warning: stopRes.error } : {}),
      });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Unable to cancel task.' },
        { status: 400 }
      );
    }
  }

  if (!('mode' in data && data.mode !== 'submit') && isStopCommandIntent(data.command)) {
    const stopRes = await new LocalAgentBridge({ ownerUserId: auth.user.id }).stopDesktopTask('User issued stop command.');
    if (!stopRes.ok && stopRes.stillRunning) {
      return NextResponse.json(
        {
          taskId: stopRes.taskId || 'stop-command',
          status: 'failed',
          summary: `Unable to stop active Freefall desktop task: ${stopRes.error || 'task is still running.'}`,
          error: stopRes.error || 'Failed stopping active Freefall desktop task.',
          verified: false,
        },
        { status: 409 }
      );
    }
    const activeTasks = await repo
      .list('agent_tasks', auth.user.id, { orderBy: 'created_at', ascending: false })
      .catch(() => []);
    for (const item of activeTasks.filter((t) =>
      ['created', 'planning', 'awaiting_approval', 'approved', 'executing', 'verifying'].includes(t.status)
    )) {
      await orchestrator
        .cancelOrInterruptTask(auth.user.id, item.id, 'interrupted', 'Stopped by user voice/text command.')
        .catch(() => null);
    }
    return NextResponse.json({
      taskId: stopRes.taskId || 'stop-command',
      status: 'interrupted',
      summary: stopRes.ok
        ? 'Active desktop task stop signal sent to Windows Local Agent and running tasks interrupted.'
        : `Sent interrupt signal locally${stopRes.error ? ` (Windows Local Agent: ${stopRes.error})` : ''}.`,
      evidence: [{ type: 'guard', label: 'Stop Requested', detail: stopRes.ok ? 'Freefall stopped' : 'Local task stop attempted' }],
      verified: stopRes.ok,
    });
  }

  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  try {
    const result = await orchestrator.submitCommand({
      userId: auth.user.id,
      userEmail: auth.user.email,
      timeZone: profile.timezone,
      command: data.command,
      sourceChannel: data.sourceChannel,
      idempotencyKey: data.idempotencyKey,
    });

    if (result.status === 'failed' && result.error) {
      return NextResponse.json(result, { status: 502 });
    }
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (isMissingMigrationTableError(err)) {
      if (isCapabilityQuery(data.command) || isConversationalOrGeneralQuery(data.command)) {
        const registry = createBuiltInSkillRegistry(repo);
        const skillRes = await registry.invoke(
          'productivity',
          { command: data.command, params: {} },
          {
            taskId: 'unpersisted-read-only',
            userId: auth.user.id,
            userEmail: auth.user.email,
            timeZone: profile.timezone || 'Asia/Kolkata',
            sourceChannel: data.sourceChannel || 'web',
            privacyMode: 'hybrid',
            allowedDirectories: [process.cwd()],
            maxActions: 20,
            timeoutMs: 120000,
          }
        );
        return NextResponse.json(
          {
            taskId: 'unpersisted-read-only',
            status: skillRes.ok ? 'completed' : 'failed',
            summary: skillRes.summary,
            data: skillRes.data,
            evidence: skillRes.evidence,
            verified: skillRes.verified,
            error: skillRes.error,
            persisted: false,
            migrationRequired: true,
            migrationError: MIGRATION_0008_MESSAGE,
          },
          { status: skillRes.ok ? 200 : 502 }
        );
      }

      return NextResponse.json(
        { error: MIGRATION_0008_MESSAGE, code: 'MIGRATION_0008_REQUIRED' },
        { status: 503 }
      );
    }

    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Agent command failed.' },
      { status: 500 }
    );
  }
}
