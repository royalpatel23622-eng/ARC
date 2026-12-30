import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getOrCreateAgentPreferences } from '@/guard/guard-engine';
import { isPathWithinAllowedDirectories } from '@/guard/policy-engine';
import { LeadSenseAdapter } from '@/integrations/leadsense/leadsense-adapter';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';

const leadsensePostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('inspect_local'),
    projectDir: z.string().min(1).max(400),
  }),
  z.object({
    action: z.literal('analyze_website'),
    url: z.string().url(),
  }),
  z.object({
    action: z.literal('draft_outreach'),
    prospectName: z.string().min(1).max(160),
    website: z.string().max(300).optional().default(''),
    confirmedFinding: z.string().min(1).max(500),
    serviceSuggestion: z.string().min(1).max(200),
  }),
]);

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const prefs = await getOrCreateAgentPreferences(repo, auth.user.id);
  const adapter = new LeadSenseAdapter({
    baseUrl: prefs.leadsense_base_url || undefined,
    cacheScope: auth.user.id,
  });
  const snapshot = await adapter.getPipelineSnapshot();

  return NextResponse.json({
    state: snapshot.state,
    health: snapshot.health,
    prospects: snapshot.prospects,
    prospectsCount: snapshot.prospectsCount,
    prospectsError: snapshot.prospectsError,
    stageDistribution: snapshot.stageDistribution,
    clientsCount: snapshot.clientsCount,
    clientsError: snapshot.clientsError,
    remindersCount: snapshot.remindersCount,
    remindersError: snapshot.remindersError,
    openOpportunities: snapshot.openOpportunities ?? null,
    dueFollowUps: snapshot.dueFollowUps ?? null,
    pendingTasks: snapshot.pendingTasks ?? null,
    pipelineValueTotal: snapshot.pipelineValueTotal ?? null,
    wonRevenueTotal: snapshot.wonRevenueTotal ?? null,
    recentActivities7d: snapshot.recentActivities7d ?? null,
    activityByKind7d: snapshot.activityByKind7d ?? null,
    conversionRatePercent: snapshot.conversionRatePercent ?? null,
    readOnlyAggregate: Boolean(snapshot.readOnlyAggregate),
    checkedAt: snapshot.checkedAt,
  });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = leadsensePostSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid LeadSense request.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const prefs = await getOrCreateAgentPreferences(repo, auth.user.id);
  const adapter = new LeadSenseAdapter({
    baseUrl: prefs.leadsense_base_url || undefined,
    cacheScope: auth.user.id,
  });

  if (parsed.data.action === 'inspect_local') {
    if (!isPathWithinAllowedDirectories(parsed.data.projectDir, prefs.allowed_directories)) {
      return NextResponse.json(
        { error: 'Directory is outside ARC Guard allowedDirectories.' },
        { status: 403 }
      );
    }
    const inspection = await adapter.inspectLocalLeadSenseProject(parsed.data.projectDir);
    return NextResponse.json({ inspection });
  }

  if (parsed.data.action === 'analyze_website') {
    try {
      const report = await adapter.analyzeWebsite(parsed.data.url);
      return NextResponse.json({ report });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Website analysis unavailable.' },
        { status: 502 }
      );
    }
  }

  const draft = adapter.prepareOutreachDraft(parsed.data);
  return NextResponse.json({ draft });
}
