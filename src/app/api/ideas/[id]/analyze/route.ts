import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAgentPreferencesSafe } from '@/guard/guard-engine';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { getTodayDateStr } from '@/lib/domain/calculations';
import { assessFounderWorkload, evaluateIdea } from '@/lib/domain/idea-incubator';
import { routeAndCompleteModel } from '@/models/router';

const analyzeIdeaSchema = z.object({
  question: z.string().min(1).max(1000),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = analyzeIdeaSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid analyst request.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone || 'Asia/Kolkata');

  const idea = await repo.getById('startup_ideas', auth.user.id, id);
  if (!idea) {
    return NextResponse.json({ error: 'Idea not found.' }, { status: 404 });
  }

  const [projects, tasks, contentItems, allIdeas, prefState] = await Promise.all([
    repo.list('projects', auth.user.id),
    repo.list('tasks', auth.user.id),
    repo.list('content_items', auth.user.id).catch(() => []),
    repo.list('startup_ideas', auth.user.id),
    getAgentPreferencesSafe(repo, auth.user.id),
  ]);

  const evalRes = evaluateIdea(idea, projects);
  const workload = assessFounderWorkload({
    projects,
    tasks,
    contentItems,
    dailyStudyGoalMinutes: profile.daily_study_goal_minutes || 0,
    todayStr,
  });

  const qLower = parsed.data.question.toLowerCase();
  const buildDeterministic = () => {
    if (/interview|question/.test(qLower)) {
      return [
        `Customer interview script for **${idea.title}** (unverified hypothesis draft):`,
        `1. Tell me about the last time you struggled with "${idea.problem_statement || idea.summary}".`,
        `2. How are you currently solving or working around this problem?`,
        `3. What does this problem cost you in time, money, or stress?`,
        `4. If a tool solved this reliably, what would make you switch or pay?`,
        `5. Who else experiences this most intensely?`,
      ].join('\n');
    }
    if (/mvp|low.?cost|prototype/.test(qLower)) {
      return [
        `Low-cost MVP suggestion for **${idea.title}** (unverified draft):`,
        `- Start with **one core promise** for ${idea.target_audience || 'a narrow early-adopter segment'}.`,
        `- Test demand using a simple landing page or concierge workflow before writing heavy backend code.`,
        `- Current recorded MVP scope: ${idea.mvp_scope || 'Not recorded yet — add 3 bullet features in Overview.'}`,
      ].join('\n');
    }
    if (/postpone|park|wait|overload|workload/.test(qLower)) {
      return [
        `Workload & timing assessment (**${workload.level}**, score ${workload.loadScore}/100):`,
        ...workload.signals.map((s) => `- ${s}`),
        `- Recommendation: **${workload.recommendation.replace(/_/g, ' ')}**.`,
        `- ${workload.summary}`,
      ].join('\n');
    }
    if (/compare|best|top/.test(qLower)) {
      const top = [...allIdeas]
        .map((i) => ({ i, ev: evaluateIdea(i, projects) }))
        .sort((a, b) => b.ev.overallScore - a.ev.overallScore)
        .slice(0, 3);
      return [
        `Top ${top.length} ideas by recorded heuristic score:`,
        ...top.map((t, idx) => `${idx + 1}. **${t.i.title}** — ${t.ev.overallScore}/100 (confidence: ${t.ev.confidenceLevel}, stage: ${t.i.stage})`),
      ].join('\n');
    }
    return [
      `Analysis snapshot for **${idea.title}** (stage: ${idea.stage}):`,
      `- Heuristic evaluation: **${evalRes.overallScore}/100** (evidence quality: ${evalRes.evidenceQualityPercent}%, confidence: ${evalRes.confidenceLevel})`,
      `- Missing information: ${evalRes.missingFields.length > 0 ? evalRes.missingFields.join(', ') : 'None'}`,
      `- Workload status: **${workload.level}** (${workload.recommendation.replace(/_/g, ' ')})`,
      `- Recommended next step: ${evalRes.recommendedNextStep}`,
      `\n_${evalRes.disclaimer}_`,
    ].join('\n');
  };

  const ideaContext = [
    `IDEA: ${idea.title} (stage:${idea.stage}, category:${idea.category})`,
    `ORIGINAL: ${idea.original_idea}`,
    `PROBLEM: ${idea.problem_statement || 'Missing'}`,
    `SOLUTION: ${idea.proposed_solution || 'Missing'}`,
    `AUDIENCE: ${idea.target_audience || 'Missing'}`,
    `MARKET RESEARCH: ${idea.market_research || 'Missing'}`,
    `COMPETITORS: ${idea.competitor_analysis || 'Missing'}`,
    `EVALUATION (HEURISTIC): ${evalRes.overallScore}/100, confidence=${evalRes.confidenceLevel}, missing=[${evalRes.missingFields.join(', ')}]`,
    `EXPERIMENTS: ${(idea.experiments || []).map((e) => `${e.title} (${e.outcome})`).join('; ') || 'None'}`,
    `ACTIVE PROJECTS (dynamic): ${projects.map((p) => `${p.name} (${p.status})`).join(', ') || 'None'}`,
    `FOUNDER WORKLOAD: ${workload.level} (${workload.loadScore}/100) — ${workload.signals.join('; ') || 'Light'}`,
  ].join('\n');

  try {
    const ai = await routeAndCompleteModel({
      messages: [
        {
          role: 'system',
          content: `You are ARC Idea Analyst. Help evaluate this startup idea using ONLY the recorded facts below. Clearly label any market hypothesis or external assumption as UNVERIFIED. Never fabricate market sizes, statistics, or guarantee success.\n\n${ideaContext}`,
        },
        { role: 'user', content: parsed.data.question },
      ],
      complexity: 'balanced',
      privacyMode: prefState.preferences.privacy_mode,
      preferredProvider: prefState.preferences.default_provider || 'groq',
      requireJson: false,
      temperature: 0.25,
      maxTokens: 750,
      timeoutMs: 14000,
    }, { userId: auth.user.id });
    return NextResponse.json({
      answer: ai.content,
      mode: 'ai_unverified_hypothesis',
      provider: ai.provider,
      model: ai.model,
      disclaimer:
        'AI-generated hypotheses are NOT independently verified market research. Validate assumptions with real customer evidence.',
    });
  } catch {
    return NextResponse.json({
      answer: buildDeterministic(),
      mode: 'deterministic_grounded',
      provider: null,
      model: null,
      disclaimer: evalRes.disclaimer,
    });
  }
}
