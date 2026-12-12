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
