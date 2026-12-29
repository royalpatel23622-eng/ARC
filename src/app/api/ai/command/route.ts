import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import {
  executeConfirmedAiAction,
  undoExecutedAction,
} from '@/lib/ai/actions';
import {
  interpretNaturalCommand,
  recommendDailyPriorities,
} from '@/lib/ai/command-engine';
import {
  structuredPendingActionSchema,
  type TaskSourceAttribution,
} from '@/lib/ai/schemas';
import { getRepository } from '@/lib/db';
import { extractIdeaDraftFromText } from '@/lib/domain/idea-incubator';
import { gatherUnifiedContext } from '@/lib/chief-of-staff/context-engine';
import { syncIntelligenceInsights } from '@/lib/chief-of-staff/event-intelligence';
import { buildFounderIntelligenceReport } from '@/lib/chief-of-staff/planning-and-reports';
import { getTodayDateStr } from '@/lib/domain/calculations';

const commandPostSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('interpret').optional().default('interpret'),
    command: z.string().trim().min(1, 'Please enter a command.').max(1000),
    autoExecute: z.boolean().optional().default(true),
    useAiEnhancement: z.boolean().optional().default(true),
  }),
  z.object({
    mode: z.literal('approve'),
    proposedAction: structuredPendingActionSchema,
    sourceExcerpt: z.string().max(500).optional(),
    domain: z.enum(['Study', 'Business', 'Personal', 'Finance']).optional(),
  }),
  z.object({
    mode: z.literal('undo'),
    undoId: z.string().trim().min(1),
  }),
]);

// Backwards-compatible fallback when caller omits explicit `mode`
const flexiblePostSchema = z.union([
  commandPostSchema,
  z.object({
    command: z.string().trim().min(1, 'Please enter a command.').max(1000),
    autoExecute: z.boolean().optional().default(true),
    useAiEnhancement: z.boolean().optional().default(true),
  }),
]);

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const [recommendations, memories] = await Promise.all([
    recommendDailyPriorities(repo, auth.user.id, profile),
    repo.list('ai_memories', auth.user.id, {
      eq: { category: 'task_attribution' },
      orderBy: 'created_at',
      ascending: false,
    }),
  ]);

  const attributions: Array<{ memoryId: string } & TaskSourceAttribution> = [];
  for (const m of memories.slice(0, 20)) {
    try {
      const parsed = JSON.parse(m.content) as TaskSourceAttribution;
      attributions.push({ memoryId: m.id, ...parsed });
    } catch {
      // ignore corrupted entry
    }
  }

  return NextResponse.json({
    recommendations,
    attributions,
  });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = flexiblePostSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid command request.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const data = parsed.data;

  if ('mode' in data && data.mode === 'undo') {
    try {
      const result = await undoExecutedAction(repo, auth.user.id, data.undoId);
      return NextResponse.json({ outcome: 'undone', ...result });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Unable to undo action.' },
        { status: 404 }
      );
    }
  }

  if ('mode' in data && data.mode === 'approve') {
    try {
      const exec = await executeConfirmedAiAction(repo, auth.user.id, data.proposedAction, {
        sourceKind: 'command',
        sourceExcerpt: data.sourceExcerpt || data.proposedAction.summary,
        domain: data.domain,
        timeZone: profile.timezone,
      });
      return NextResponse.json(
        {
          outcome: 'approved',
          message: exec.message,
          createdIds: exec.createdIds,
          undoId: exec.undoId,
          attribution: exec.attribution,
        },
        { status: 201 }
      );
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Approval execution failed.' },
        { status: 400 }
      );
    }
  }

  // Natural project Focus Mode intent ("ARC, let's work on <project>.")
  const workOnMatch = data.command.match(
    /(?:let(?:'|’)?s\s+work\s+on|start\s+working\s+on|focus\s+on\s+project)\s+([a-zA-Z0-9 _-]{2,60}?)(?:[.!?]|$)/i
  );
  if (workOnMatch) {
    const requestedName = workOnMatch[1].trim().toLowerCase();
    const [projects, tasks] = await Promise.all([
      repo.list('projects', auth.user.id),
      repo.list('tasks', auth.user.id),
    ]);
    const matched = projects.find((p) => {
      const n = p.name.toLowerCase();
      return n === requestedName || n.includes(requestedName) || requestedName.includes(n);
    });
    if (matched) {
      const recommendedTasks = tasks
        .filter((t) => t.project_id === matched.id && t.status !== 'done')
        .slice(0, 5)
        .map((t) => ({
          id: t.id,
          title: t.title,
          priority: t.priority,
          due_date: t.due_date,
          estimated_minutes: t.estimated_minutes,
        }));
      return NextResponse.json({
        outcome: 'focus_mode_ready',
        message: `Ready to focus on "${matched.name}" (${recommendedTasks.length} open task(s)). Open the workspace or launch a 45m project Focus Mode session.`,
        project: { id: matched.id, name: matched.name, href: `/projects/${matched.id}` },
        recommendedTasks,
        suggestedFocusMinutes: 45,
      });
    }
  }

  // Chief of Staff cross-module natural queries (deterministic, grounded, offline-safe)
  const cmdLower = data.command.toLowerCase();
  if (/\b(?:brief me|what should i work on|neglect(?:ed|ing)|weekly founder report|what is blocking|prepare.*interview|accomplish this week|review tomorrow)\b/.test(cmdLower)) {
    const todayStr = getTodayDateStr(profile.timezone);
    if (/weekly founder report/.test(cmdLower)) {
      const [projects, tasks, milestones, goals, studySessions, transactions, contentItems, startupIdeas] =
        await Promise.all([
          repo.list('projects', auth.user.id),
          repo.list('tasks', auth.user.id),
          repo.list('milestones', auth.user.id),
          repo.list('goals', auth.user.id),
          repo.list('study_sessions', auth.user.id),
          repo.list('transactions', auth.user.id),
          repo.list('content_items', auth.user.id).catch(() => []),
          repo.list('startup_ideas', auth.user.id).catch(() => []),
        ]);
      const report = buildFounderIntelligenceReport({
        period: 'weekly',
        todayStr,
        timeZone: profile.timezone,
        dailyStudyGoalMinutes: profile.daily_study_goal_minutes || 180,
        projects,
        tasks,
        milestones,
        goals,
        studySessions,
        transactions,
        contentItems,
        startupIdeas,
        leadSenseConfigured: Boolean(process.env.LEADSENSE_API_URL?.trim()),
      });
      return NextResponse.json({
        outcome: 'chief_of_staff_answer',
        message: report.markdown,
        href: '/chief-of-staff?tab=reports',
      });
    }
    const [ctx, insights] = await Promise.all([
      gatherUnifiedContext(repo, {
        userId: auth.user.id,
        timeZone: profile.timezone,
        query: data.command,
        allowedCategories: profile.ai_allowed_categories,
      }),
      syncIntelligenceInsights(repo, {
        userId: auth.user.id,
        timeZone: profile.timezone,
        todayStr,
        dailyStudyGoalMinutes: profile.daily_study_goal_minutes || 180,
      }).catch(() => []),
    ]);
    const openTop = insights.filter((i) => i.status === 'open').slice(0, 4);
    const lines = [
      `Chief of Staff snapshot (${todayStr}) — ${ctx.snippets.length} grounded source(s), ~${ctx.approxTokensUsed} tokens:`,
      ...openTop.map((i) => `- [${i.urgency.toUpperCase()}] ${i.title}: ${i.recommended_action}`),
      ...(openTop.length === 0 ? ['- No urgent proactive alerts open right now.'] : []),
    ];
    return NextResponse.json({
      outcome: 'chief_of_staff_answer',
      message: lines.join('\n'),
      href: '/chief-of-staff',
      citations: ctx.snippets.map((s) => s.evidenceRef),
    });
  }

  // Natural idea capture ("ARC, save an idea about ...") -> Idea Incubator directly
  if (/\b(?:save|capture|add|log|record|note)\s+(?:an?\s+)?(?:startup\s+)?idea\b/i.test(data.command)) {
    const draft = extractIdeaDraftFromText(data.command);
    const createdIdea = await repo.insert('startup_ideas', auth.user.id, {
      title: draft.title,
      original_idea: draft.original_idea,
      summary: draft.summary,
      category: draft.category,
      stage: 'captured',
      problem_statement: '',
      proposed_solution: '',
      target_audience: '',
      market_research: '',
      competitor_analysis: '',
      unique_value_prop: '',
      business_model: '',
      technical_requirements: '',
      estimated_resources: '',
      estimated_cost: null,
      estimated_hours: null,
      risks_assumptions: '',
      mvp_scope: '',
      experiments: [],
      feedback: [],
      decision_history: [],
      evaluation_weights: null,
      score_overrides: null,
      linked_task_ids: [],
      linked_document_urls: [],
      converted_project_id: null,
      priority_override: null,
      capture_source: 'ai_command',
    });
    return NextResponse.json(
      {
        outcome: 'auto_created',
        message: `Saved idea "${createdIdea.title}" (${createdIdea.category}) to Idea Incubator.`,
        idea: createdIdea,
      },
      { status: 201 }
    );
  }

  // Interpret (and optionally auto-create if clearly understood)
  const interpretation = await interpretNaturalCommand({
    repo,
    userId: auth.user.id,
    profile,
    rawCommand: data.command,
    useAiEnhancement: data.useAiEnhancement,
  });

  const isExternalCalendarMutation =
    interpretation.proposedAction?.type === 'create_google_calendar_event' ||
    interpretation.proposedAction?.type === 'update_google_calendar_event' ||
    interpretation.proposedAction?.type === 'delete_google_calendar_event';

  if (
    data.autoExecute &&
    !isExternalCalendarMutation &&
    interpretation.outcome === 'auto_create' &&
    interpretation.proposedAction
  ) {
    try {
      const entityLabel =
        interpretation.matchedEntities.projectName ||
        interpretation.matchedEntities.subjectName ||
        interpretation.matchedEntities.examName ||
        null;

      const exec = await executeConfirmedAiAction(
        repo,
        auth.user.id,
        interpretation.proposedAction,
        {
          sourceKind: 'command',
          sourceExcerpt: data.command,
          domain: interpretation.domain,
          confidence: interpretation.confidence,
          matchedEntityLabel: entityLabel,
        }
      );

      return NextResponse.json(
        {
          outcome: 'auto_created',
          interpretation,
          message: exec.message,
          createdIds: exec.createdIds,
          undoId: exec.undoId,
          attribution: exec.attribution,
        },
        { status: 201 }
      );
    } catch (err) {
      return NextResponse.json(
        {
          outcome: 'needs_approval',
          interpretation,
          error: err instanceof Error ? err.message : 'Auto-execution blocked.',
        },
        { status: 409 }
      );
    }
  }

  return NextResponse.json({
    outcome: interpretation.outcome,
    interpretation,
  });
}
