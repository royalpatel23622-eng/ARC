import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAgentPreferencesSafe } from '@/guard/guard-engine';
import { requireApiAuth } from '@/lib/auth/session';
import { gatherUnifiedContext } from '@/lib/chief-of-staff/context-engine';
import { syncIntelligenceInsights } from '@/lib/chief-of-staff/event-intelligence';
import { buildDailyPlanPreview } from '@/lib/chief-of-staff/planning-and-reports';
import {
  buildContextualRoutines,
  cancelActiveWorkflowRun,
  executeWorkflowRule,
  recoverInterruptedWorkflowRuns,
  resumeApprovedWorkflowRun,
  WORKFLOW_ACTIONS,
  WORKFLOW_TRIGGERS,
} from '@/lib/chief-of-staff/workflow-engine';
import { getRepository } from '@/lib/db';
import { getTodayDateStr } from '@/lib/domain/calculations';
import { getUsageDashboardSummary } from '@/models/router';
import type { ChiefOfStaffSettingsRecord, ProactiveEventType } from '@/lib/types';

function defaultSettings(userId: string): ChiefOfStaffSettingsRecord {
  const now = new Date().toISOString();
  return {
    id: 'default',
    user_id: userId,
    disabled_insight_types: [],
    allow_reversible_internal_actions: false,
    daily_briefing_shortcut: 'Ctrl+Alt+B',
    intelligence_inbox_shortcut: 'Ctrl+Alt+J',
    context_token_budget: 3000,
    custom_routines: [],
    created_at: now,
    updated_at: now,
  };
}

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const url = new URL(request.url);
  const skipSync = url.searchParams.get('sync') === '0';
  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone);

  const [
    settingsRows,
    prefState,
    projects,
    tasks,
    calendarEvents,
    contentItems,
    workflows,
    workflowRuns,
    approvals,
  ] = await Promise.all([
    repo.list('chief_of_staff_settings', auth.user.id).catch(() => []),
    getAgentPreferencesSafe(repo, auth.user.id),
    repo.list('projects', auth.user.id),
    repo.list('tasks', auth.user.id),
    repo.list('google_calendar_events', auth.user.id).catch(() => []),
    repo.list('content_items', auth.user.id).catch(() => []),
    repo.list('automation_rules', auth.user.id).catch(() => []),
    repo.list('workflow_runs', auth.user.id, { orderBy: 'created_at', ascending: false, limit: 30 }).catch(() => []),
    repo.list('agent_approvals', auth.user.id, { orderBy: 'created_at', ascending: false }).catch(() => []),
  ]);

  await recoverInterruptedWorkflowRuns(repo, auth.user.id).catch(() => 0);
  const settings = settingsRows[0] || defaultSettings(auth.user.id);

  const [insights, context, dailyPlan] = await Promise.all([
    skipSync
      ? repo.list('intelligence_insights', auth.user.id, { orderBy: 'updated_at', ascending: false }).catch(() => [])
      : syncIntelligenceInsights(repo, {
          userId: auth.user.id,
          timeZone: profile.timezone,
          todayStr,
          dailyStudyGoalMinutes: profile.daily_study_goal_minutes || 180,
          disabledTypes: settings.disabled_insight_types,
        }).catch(() => []),
    gatherUnifiedContext(repo, {
      userId: auth.user.id,
      timeZone: profile.timezone,
      tokenBudget: settings.context_token_budget,
      allowedCategories: profile.ai_allowed_categories,
      privacyMode:
        prefState.preferences.privacy_mode === 'cloud_preferred'
          ? 'cloud'
          : prefState.preferences.privacy_mode,
    }),
    Promise.resolve(
      buildDailyPlanPreview({
        date: todayStr,
        timeZone: profile.timezone,
        projects,
        tasks,
        calendarEvents,
        contentItems,
        dailyStudyGoalMinutes: profile.daily_study_goal_minutes || 180,
      })
    ),
  ]);

  const routines = buildContextualRoutines(projects, settings.custom_routines);
  const aiUsage = getUsageDashboardSummary(auth.user.id);

  return NextResponse.json({
    todayStr,
    settings,
    emergencyStop: prefState.preferences.emergency_stop,
    insights,
    openInsightsCount: insights.filter((i) => i.status === 'open').length,
    context,
    dailyPlan,
    workflows,
    workflowRuns: workflowRuns.slice(0, 30),
    routines,
    pendingApprovals: approvals.filter((a) => a.status === 'pending'),
    aiUsage,
    projects: projects.map((p) => ({ id: p.id, name: p.name, status: p.status })),
  });
}

const cosPostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('insight_action'),
    insight_id: z.string().min(1),
    op: z.enum(['accept', 'create_task', 'snooze', 'dismiss', 'resolve', 'disable_similar']),
    snooze_hours: z.number().int().min(1).max(168).optional().default(24),
  }),
  z.object({
    action: z.literal('save_settings'),
    daily_briefing_shortcut: z.string().trim().min(3).max(40).optional(),
    intelligence_inbox_shortcut: z.string().trim().min(3).max(40).optional(),
    allow_reversible_internal_actions: z.boolean().optional(),
    context_token_budget: z.number().int().min(500).max(16000).optional(),
    disabled_insight_types: z.array(z.string()).max(30).optional(),
  }),
  z.object({
    action: z.literal('create_workflow'),
    name: z.string().trim().min(2).max(120),
    trigger: z.enum(WORKFLOW_TRIGGERS),
    workflow_action: z.enum(WORKFLOW_ACTIONS),
    project_id: z.string().nullable().optional().default(null),
    condition_summary: z.string().max(200).optional().default(''),
    command_template: z.string().max(240).optional().default(''),
    cooldown_minutes: z.number().int().min(0).max(10080).optional().default(60),
    require_approval: z.boolean().optional().default(true),
    enabled: z.boolean().optional().default(false), // Opt-in default off
  }),
  z.object({
    action: z.literal('toggle_workflow'),
    rule_id: z.string().min(1),
    enabled: z.boolean(),
  }),
  z.object({
    action: z.literal('run_workflow'),
    rule_id: z.string().min(1),
    dry_run: z.boolean().optional().default(false),
  }),
  z.object({
    action: z.literal('delete_workflow'),
    rule_id: z.string().min(1),
  }),
  z.object({
    action: z.literal('cancel_run'),
    run_id: z.string().min(1),
  }),
  z.object({
    action: z.literal('resume_approved_run'),
    run_id: z.string().min(1),
  }),
  z.object({
    action: z.literal('apply_daily_plan'),
    approved: z.boolean(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    blocks: z
      .array(
        z.object({
          taskId: z.string().min(1),
          startMinute: z.number().int().min(0).max(1439),
          endMinute: z.number().int().min(1).max(1440),
        })
      )
      .max(25),
  }),
]);

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = cosPostSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid Chief of Staff request.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone);
  const data = parsed.data;

  if (data.action === 'insight_action') {
    const insight = await repo.getById('intelligence_insights', auth.user.id, data.insight_id);
    if (!insight) return NextResponse.json({ error: 'Insight not found.' }, { status: 404 });

    if (data.op === 'create_task') {
      if (insight.linked_task_id) {
        return NextResponse.json({ ok: true, insight, message: 'Task already linked.' });
      }
      const title = String(
        (insight.action_payload as Record<string, unknown>)?.suggestedTaskTitle || insight.title
      ).slice(0, 140);
      const task = await repo.insert('tasks', auth.user.id, {
        title,
        description: `${insight.what_happened}\n\nWhy it matters: ${insight.why_it_matters}\nRecommended: ${insight.recommended_action}`,
        status: 'todo',
        priority: insight.urgency === 'critical' ? 'urgent' : insight.urgency === 'high' ? 'high' : 'medium',
        due_date: todayStr,
        start_date: null,
        is_top_three: false,
        project_id: insight.project_id,
        goal_id: null,
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        recurrence: 'none',
        reminder_at: null,
        estimated_minutes: 45,
        actual_minutes: 0,
        completed_at: null,
      });
      const updated = await repo.update('intelligence_insights', auth.user.id, insight.id, {
        status: 'accepted',
        linked_task_id: task.id,
      });
      return NextResponse.json({ ok: true, insight: updated, task });
    }

    if (data.op === 'snooze') {
      const updated = await repo.update('intelligence_insights', auth.user.id, insight.id, {
        status: 'snoozed',
        snoozed_until: new Date(Date.now() + data.snooze_hours * 3_600_000).toISOString(),
      });
      return NextResponse.json({ ok: true, insight: updated });
    }

    if (data.op === 'disable_similar') {
      const rows = await repo.list('chief_of_staff_settings', auth.user.id);
      const current = rows[0];
      const nextDisabled = Array.from(
        new Set([...(current?.disabled_insight_types || []), insight.event_type])
      ) as ProactiveEventType[];
      if (current) {
        await repo.update('chief_of_staff_settings', auth.user.id, current.id, {
          disabled_insight_types: nextDisabled,
        });
      } else {
        await repo.insert('chief_of_staff_settings', auth.user.id, {
          disabled_insight_types: nextDisabled,
          allow_reversible_internal_actions: false,
          daily_briefing_shortcut: 'Ctrl+Alt+B',
          intelligence_inbox_shortcut: 'Ctrl+Alt+J',
          context_token_budget: 3000,
          custom_routines: [],
        });
      }
      const updated = await repo.update('intelligence_insights', auth.user.id, insight.id, {
        status: 'dismissed',
      });
      return NextResponse.json({ ok: true, insight: updated, disabledTypes: nextDisabled });
    }

    const nextStatus =
      data.op === 'accept' ? 'accepted' : data.op === 'resolve' ? 'resolved' : 'dismissed';
    const updated = await repo.update('intelligence_insights', auth.user.id, insight.id, {
      status: nextStatus,
    });
    return NextResponse.json({ ok: true, insight: updated });
  }

  if (data.action === 'save_settings') {
    const rows = await repo.list('chief_of_staff_settings', auth.user.id);
    const patch = {
      ...(data.daily_briefing_shortcut !== undefined
        ? { daily_briefing_shortcut: data.daily_briefing_shortcut }
        : {}),
      ...(data.intelligence_inbox_shortcut !== undefined
        ? { intelligence_inbox_shortcut: data.intelligence_inbox_shortcut }
        : {}),
      ...(data.allow_reversible_internal_actions !== undefined
        ? { allow_reversible_internal_actions: data.allow_reversible_internal_actions }
        : {}),
      ...(data.context_token_budget !== undefined
        ? { context_token_budget: data.context_token_budget }
        : {}),
      ...(data.disabled_insight_types !== undefined
        ? { disabled_insight_types: data.disabled_insight_types as ProactiveEventType[] }
        : {}),
    };
    const saved = rows[0]
      ? await repo.update('chief_of_staff_settings', auth.user.id, rows[0].id, patch)
      : await repo.insert('chief_of_staff_settings', auth.user.id, {
          disabled_insight_types: [],
          allow_reversible_internal_actions: false,
          daily_briefing_shortcut: 'Ctrl+Alt+B',
          intelligence_inbox_shortcut: 'Ctrl+Alt+J',
          context_token_budget: 3000,
          custom_routines: [],
          ...patch,
        });
    return NextResponse.json({ ok: true, settings: saved });
  }

  if (data.action === 'create_workflow') {
    const created = await repo.insert('automation_rules', auth.user.id, {
      name: data.name,
      trigger_type: data.trigger === 'weekly_schedule' ? 'schedule' : 'conditional',
      cron_expression: data.trigger === 'weekly_schedule' ? '0 9 * * 1' : '',
      condition_summary: data.condition_summary || `On ${data.trigger}`,
      command_template: data.command_template || data.name,
      execution_scope: {
        workflow_trigger: data.trigger,
        workflow_action: data.workflow_action,
        project_id: data.project_id,
        cooldown_minutes: data.cooldown_minutes,
        condition_summary: data.condition_summary,
      },
      require_approval: data.require_approval,
      enabled: data.enabled,
      max_retries: 2,
      expires_at: null,
      last_run_at: null,
      last_status: null,
    });
    return NextResponse.json({ ok: true, workflow: created }, { status: 201 });
  }

  if (data.action === 'toggle_workflow') {
    const updated = await repo.update('automation_rules', auth.user.id, data.rule_id, {
      enabled: data.enabled,
    });
    if (!updated) return NextResponse.json({ error: 'Workflow not found.' }, { status: 404 });
    return NextResponse.json({ ok: true, workflow: updated });
  }

  if (data.action === 'delete_workflow') {
    const ok = await repo.remove('automation_rules', auth.user.id, data.rule_id);
    if (!ok) return NextResponse.json({ error: 'Workflow not found.' }, { status: 404 });
    return NextResponse.json({ ok: true });
  }

  if (data.action === 'cancel_run') {
    cancelActiveWorkflowRun(data.run_id, auth.user.id);
    const updated = await repo.update('workflow_runs', auth.user.id, data.run_id, {
      status: 'cancelled',
      summary: 'Cancelled by user.',
      completed_at: new Date().toISOString(),
    });
    if (!updated) return NextResponse.json({ error: 'Run not found.' }, { status: 404 });
    return NextResponse.json({ ok: true, run: updated });
  }

  if (data.action === 'resume_approved_run') {
    const prefState = await getAgentPreferencesSafe(repo, auth.user.id);
    const res = await resumeApprovedWorkflowRun(repo, {
      userId: auth.user.id,
      runId: data.run_id,
      timeZone: profile.timezone,
      emergencyStop: prefState.preferences.emergency_stop,
    });
    return NextResponse.json(res, { status: res.ok ? 200 : 409 });
  }

  if (data.action === 'apply_daily_plan') {
    if (!data.approved) {
      return NextResponse.json(
        { error: 'Explicit approval (approved: true) is required before applying daily plan changes.' },
        { status: 400 }
      );
    }
    const fmt = (m: number) =>
      `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const appliedTaskIds: string[] = [];
    for (const blk of data.blocks) {
      if (blk.endMinute <= blk.startMinute) continue;
      const updated = await repo.update('tasks', auth.user.id, blk.taskId, {
        due_date: data.date,
        start_time: fmt(blk.startMinute),
        end_time: fmt(blk.endMinute),
      });
      if (updated) appliedTaskIds.push(updated.id);
    }
    return NextResponse.json({
      ok: true,
      appliedCount: appliedTaskIds.length,
      appliedTaskIds,
      date: data.date,
    });
  }

  // run_workflow
  const rule = await repo.getById('automation_rules', auth.user.id, data.rule_id);
  if (!rule) return NextResponse.json({ error: 'Workflow not found.' }, { status: 404 });
  const prefState = await getAgentPreferencesSafe(repo, auth.user.id);
  const res = await executeWorkflowRule(repo, {
    userId: auth.user.id,
    rule,
    idempotencyKey: `manual:${rule.id}:${todayStr}:${Date.now()}`,
    timeZone: profile.timezone,
    dryRun: data.dry_run,
    emergencyStop: prefState.preferences.emergency_stop,
  });
  return NextResponse.json({ ok: true, ...res });
}
