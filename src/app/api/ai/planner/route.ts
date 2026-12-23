import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import {
  approveAndSavePlan,
  detectPlanConflicts,
  discardPlannerDraft,
  getActivePlannerDraft,
  getPlannerDraftById,
  listSavedPlanManifests,
  replanUnfinishedPlanTasks,
  savePlannerDraft,
  undoSavedPlan,
} from '@/lib/planner/service';

const plannerActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('approve'),
    planId: z.string().trim().min(1),
    allowWithDefaults: z.boolean().optional().default(false),
  }),
  z.object({
    action: z.literal('undo'),
    planId: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal('replan'),
    planId: z.string().trim().min(1),
    fromDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  }),
  z.object({
    action: z.literal('discard'),
    planId: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal('refresh_conflicts'),
    planId: z.string().trim().min(1),
  }),
]);

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const conversationId = searchParams.get('conversationId');

  const repo = getRepository();
  const [activeDraft, savedPlans] = await Promise.all([
    getActivePlannerDraft(repo, auth.user.id, conversationId),
    listSavedPlanManifests(repo, auth.user.id),
  ]);

  return NextResponse.json({
    activeDraft,
    savedPlans: savedPlans.slice(0, 10),
  });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = plannerActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid planner request.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const data = parsed.data;

  try {
    if (data.action === 'approve') {
      const manifest = await approveAndSavePlan({
        repo,
        userId: auth.user.id,
        profile,
        planId: data.planId,
        allowWithDefaults: data.allowWithDefaults,
      });
      const [activeDraft, savedPlans] = await Promise.all([
        getActivePlannerDraft(repo, auth.user.id),
        listSavedPlanManifests(repo, auth.user.id),
      ]);
      const msg =
        manifest.status === 'partial'
          ? `Partially saved "${manifest.title}": created ${manifest.counts.tasks_created} tasks, ${manifest.counts.revisions_created} revisions; skipped ${
              manifest.counts.tasks_skipped + manifest.counts.revisions_skipped
            }; FAILED ${manifest.counts.tasks_failed + manifest.counts.revisions_failed}. Retry is safe and will not create duplicates.`
          : `Saved "${manifest.title}": created ${manifest.counts.tasks_created} tasks and ${manifest.counts.revisions_created} revisions (skipped ${
              manifest.counts.tasks_skipped + manifest.counts.revisions_skipped
            } already saved). Verified ${manifest.verified_readback.tasks_present} tasks and ${manifest.verified_readback.revisions_present} revisions in storage.`;

      return NextResponse.json({
        ok: true,
        message: msg,
        manifest,
        activeDraft,
        savedPlans: savedPlans.slice(0, 10),
      });
    }

    if (data.action === 'undo') {
      const result = await undoSavedPlan(repo, auth.user.id, data.planId);
      const [activeDraft, savedPlans] = await Promise.all([
        getActivePlannerDraft(repo, auth.user.id),
        listSavedPlanManifests(repo, auth.user.id),
      ]);
      return NextResponse.json({
        ok: true,
        message: result.message,
        undo: result,
        activeDraft,
        savedPlans: savedPlans.slice(0, 10),
      });
    }

    if (data.action === 'replan') {
      const result = await replanUnfinishedPlanTasks({
        repo,
        userId: auth.user.id,
        profile,
        planId: data.planId,
        fromDate: data.fromDate,
      });
      const msg = `Replanned ${result.moved.length} unfinished task(s)${
        result.blocked_by_constraint.length > 0
          ? `; ${result.blocked_by_constraint.length} blocked by no-new-chapters rule`
          : ''
      }${result.unplaced.length > 0 ? `; ${result.unplaced.length} could not fit in free slots` : ''}.`;
      return NextResponse.json({
        ok: true,
        message: msg,
        replan: result,
      });
    }

    if (data.action === 'discard') {
      const discarded = await discardPlannerDraft(repo, auth.user.id, data.planId);
      if (!discarded) {
        return NextResponse.json({ error: 'Planner draft not found.' }, { status: 404 });
      }
      return NextResponse.json({
        ok: true,
        message: 'Planner draft discarded. Nothing was modified in your saved schedule.',
        activeDraft: await getActivePlannerDraft(repo, auth.user.id),
      });
    }

    // refresh_conflicts
    const draftRecord = await getPlannerDraftById(repo, auth.user.id, data.planId);
    if (!draftRecord) {
      return NextResponse.json({ error: 'Planner draft not found.' }, { status: 404 });
    }
    const conflicts = await detectPlanConflicts(repo, auth.user.id, draftRecord.draft.expanded);
    const updated = await savePlannerDraft(repo, auth.user.id, {
      ...draftRecord.draft,
      conflicts,
      updated_at: new Date().toISOString(),
    });
    return NextResponse.json({
      ok: true,
      activeDraft: updated,
      message: `Checked conflicts: ${conflicts.length} found.`,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Planner action failed.' },
      { status: 400 }
    );
  }
}
