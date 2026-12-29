import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAgentPreferencesSafe } from '@/guard/guard-engine';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { formatCurrency, getTodayDateStr } from '@/lib/domain/calculations';
import {
  calculateProjectHealth,
  calculateProjectMetrics,
  prioritizeNextTasks,
} from '@/lib/domain/project-intelligence';
import { deriveLiveSignalsFromIntegrations } from '@/lib/domain/project-events';
import type { GitHubRepoSnapshot } from '@/lib/integrations/github-connector';
import type { LeadSenseExtendedSnapshot } from '@/lib/integrations/leadsense-extended';
import { ProjectIntegrationStore } from '@/lib/integrations/project-integration-store';
import { routeAndCompleteModel } from '@/models/router';

const analyzeSchema = z.object({
  question: z.string().min(1, 'Question is required').max(1000),
});

interface Citation {
  type: 'project' | 'task' | 'milestone' | 'finance';
  id: string;
  label: string;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = analyzeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid analyst request.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone || 'Asia/Kolkata');

  const project = await repo.getById('projects', auth.user.id, id);
  if (!project) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }

  const integrationStore = new ProjectIntegrationStore();
  const [allTasks, allMilestones, allTx, allSessions, prefState, maskedIntegrations] = await Promise.all([
    repo.list('tasks', auth.user.id),
    repo.list('milestones', auth.user.id),
    repo.list('transactions', auth.user.id),
    repo.list('study_sessions', auth.user.id),
    getAgentPreferencesSafe(repo, auth.user.id),
    integrationStore.listMasked(auth.user.id, id).catch(() => []),
  ]);
  const liveSignals = deriveLiveSignalsFromIntegrations(maskedIntegrations);
  const ghSnapshots = maskedIntegrations
    .filter((c) => c.provider === 'github_repo' && c.cachedSnapshot)
    .map((c) => c.cachedSnapshot as unknown as GitHubRepoSnapshot);
  const lsSnapshots = maskedIntegrations
    .filter((c) => c.provider === 'leadsense' && c.cachedSnapshot)
    .map((c) => c.cachedSnapshot as unknown as LeadSenseExtendedSnapshot);

  const tasks = allTasks.filter((t) => t.project_id === id);
  const milestones = allMilestones.filter((m) => m.project_id === id);
  const transactions = allTx.filter((t) => t.project_id === id);

  const health = calculateProjectHealth({ project, tasks, milestones, todayStr });
  const metrics = calculateProjectMetrics({
    project,
    milestones,
    tasks,
    transactions,
    studySessions: allSessions,
  });
  const topNext = prioritizeNextTasks({
    tasks,
    projects: [project],
    milestones,
    todayStr,
    limit: 5,
  });

  const openTasks = tasks.filter((t) => t.status !== 'done');
  const overdueTasks = openTasks.filter((t) => Boolean(t.due_date && t.due_date < todayStr));
  const openMilestones = milestones.filter((m) => !m.completed);

  const citations: Citation[] = [
    { type: 'project', id: project.id, label: `${project.name} (${health.label})` },
    ...topNext.slice(0, 3).map((r) => ({
      type: 'task' as const,
      id: r.task.id,
      label: r.task.title,
    })),
    ...openMilestones.slice(0, 2).map((m) => ({
      type: 'milestone' as const,
      id: m.id,
      label: m.title,
    })),
  ];

  // Deterministic grounded summary (always accurate, works offline with zero AI keys)
  const currency = profile.currency || 'INR';
  const qLower = parsed.data.question.toLowerCase();
  const buildDeterministicAnswer = () => {
    if (/\b(spend|spent|cost|expense|revenue|income|finance|budget|money)\b/.test(qLower)) {
      return [
        `Finance snapshot for **${project.name}** (from ${transactions.length} linked transaction${transactions.length === 1 ? '' : 's'}):`,
        `- Income: ${formatCurrency(metrics.totalIncome, currency)}`,
        `- Expense: ${formatCurrency(metrics.totalExpense, currency)}`,
        `- Net cashflow: ${formatCurrency(metrics.netCashflow, currency)}`,
        transactions.length === 0
          ? 'No transactions are linked to this project yet — add one in the Finance tab.'
          : `Most recent transaction date: ${transactions[0]?.transaction_date || 'n/a'}.`,
      ].join('\n');
    }

    if (/\b(build|ci|workflow|action|deploy)\b/.test(qLower)) {
      const failedRuns = ghSnapshots.flatMap((g) =>
        (g.failedRuns || []).map((r) => `- ${g.repo}: **${r.name}** (${r.headBranch}) → ${r.conclusion} (${r.updatedAt.slice(0, 10)})`)
      );
      if (failedRuns.length === 0) {
        return ghSnapshots.length === 0
          ? `No GitHub repositories are connected to **${project.name}** yet. Connect one in the **Engineering** or **Integrations** tab to monitor CI builds.`
          : `No failed GitHub Actions builds found in the latest cached snapshots for **${project.name}**.`;
      }
      return [`Latest failing builds for **${project.name}**:`, ...failedRuns.slice(0, 6)].join('\n');
    }

    if (/\b(issue|bug|pr|pull request|release)\b/.test(qLower)) {
      const openIssues = ghSnapshots.flatMap((g) =>
        (g.issues || []).filter((i) => i.state === 'open').map((i) => `- ${g.repo}#${i.number}: **${i.title}** (${i.labels.join(', ') || 'unlabeled'})`)
      );
      if (openIssues.length === 0) {
        return ghSnapshots.length === 0
          ? `No GitHub repositories connected to **${project.name}**.`
          : `Zero open issues in the latest synced snapshot for **${project.name}**.`;
      }
      return [`Open GitHub issues to review first for **${project.name}**:`, ...openIssues.slice(0, 8)].join('\n');
    }

    if (/\b(leadsense|prospect|client|growth|growing|pipeline|conversion)\b/.test(qLower)) {
      const ls = lsSnapshots[0];
      if (!ls) {
        return `LeadSense live data is not connected to **${project.name}** yet. Connect LeadSense in the **Integrations** tab to track real prospects, clients, and conversion metrics.`;
      }
      return [
        `LeadSense pipeline snapshot (**${ls.state}**):`,
        `- Prospects: ${ls.prospectsCount ?? '—'}`,
        `- Clients: ${ls.clientsCount ?? '—'}`,
        `- Conversion: ${ls.conversionRatePercent !== null ? `${ls.conversionRatePercent}%` : '—'}`,
        `- Reminders: ${ls.remindersCount ?? '—'}`,
        `- Activities: ${ls.activitiesCount ?? '—'}`,
      ].join('\n');
    }

    if (/\b(block|risk|slow|stuck|problem|alert|health)\b/.test(qLower)) {
      return [
        `Health status for **${project.name}**: **${health.label}**.`,
        ...health.evidence.map((e) => `- ${e.signal}: ${e.detail}`),
        ...liveSignals.evidenceItems.map((e) => `- ${e.signal}: ${e.detail}`),
        project.risks_blockers.trim()
          ? `- Recorded blockers: ${project.risks_blockers.trim()}`
          : '- No written blockers recorded in Risks & Blockers.',
        `Recommended next step: ${health.nextAction}`,
      ].join('\n');
    }

    if (/\b(today|next|focus|priority|prioritize|work on|should i)\b/.test(qLower)) {
      if (topNext.length === 0) {
        return `**${project.name}** has no open tasks recorded. Next step: ${health.nextAction}`;
      }
      return [
        `Top recommended task for **${project.name}**:`,
        `1. **${topNext[0].task.title}** (${topNext[0].task.priority}) — ${topNext[0].explanation}`,
        ...(topNext.slice(1, 3).map((r, i) => `${i + 2}. ${r.task.title} (${r.task.priority}) — ${r.explanation}`)),
      ].join('\n');
    }

    return [
      `Status briefing for **${project.name}** (${todayStr}):`,
      `- Health: **${health.label}**`,
      `- Progress: ${metrics.progress.percent}% (${metrics.progress.completedTasks}/${metrics.progress.totalTasks} tasks, ${metrics.progress.completedMilestones}/${metrics.progress.totalMilestones} milestones)`,
      `- Overdue tasks: ${overdueTasks.length} · Recorded time: ${metrics.totalRecordedMinutes}m`,
      `- Net cashflow: ${formatCurrency(metrics.netCashflow, currency)} (In ${formatCurrency(metrics.totalIncome, currency)} / Out ${formatCurrency(metrics.totalExpense, currency)})`,
      topNext[0]
        ? `- Next best task: **${topNext[0].task.title}** (${topNext[0].explanation})`
        : `- Next action: ${health.nextAction}`,
    ].join('\n');
  };

  // Optional AI synthesis grounded strictly in the saved project snapshot
  const groundedContext = [
    `PROJECT: ${project.name} (id:${project.id}, status:${project.status}, category:${project.category}, deadline:${project.deadline || 'none'})`,
    `HEALTH: ${health.label}. Evidence: ${health.evidence.map((e) => `${e.signal} (${e.detail})`).join('; ')}`,
    `PROGRESS: ${metrics.progress.percent}% (${metrics.progress.completedTasks}/${metrics.progress.totalTasks} tasks, ${metrics.progress.completedMilestones}/${metrics.progress.totalMilestones} milestones)`,
    `PRODUCTIVITY: ${metrics.totalRecordedMinutes}m recorded (task:${metrics.recordedTaskMinutes}m, focus sessions:${metrics.recordedSessionMinutes}m)`,
    `FINANCE (${currency}): income=${metrics.totalIncome}, expense=${metrics.totalExpense}, net=${metrics.netCashflow}, txCount=${transactions.length}`,
    `BLOCKERS: ${project.risks_blockers || 'None recorded'}`,
    `DECISIONS: ${project.decisions_log ? project.decisions_log.slice(0, 600) : 'None recorded'}`,
    `TOP OPEN TASKS: ${topNext.map((r) => `[${r.task.priority}] ${r.task.title} (due:${r.task.due_date || 'none'}, score:${r.score}, why:${r.explanation})`).join('; ') || 'None'}`,
    `OPEN MILESTONES: ${openMilestones.map((m) => `${m.title} (due:${m.due_date || 'none'})`).join('; ') || 'None'}`,
    `LIVE SIGNALS: failedBuilds=${liveSignals.failedBuildsCount}, openIssues=${liveSignals.openIssuesCount}, failedDeploys=${liveSignals.failedDeploymentsCount}, stale=${liveSignals.staleIntegrations.join(',') || 'none'}`,
    `GITHUB REPOS: ${ghSnapshots.map((g) => `${g.repo} (commits:${g.commits.length}, openIssues:${g.openIssuesCount ?? 'n/a'}, failedBuilds:${g.failedBuildsCount ?? 'n/a'}, latestRelease:${g.releases[0]?.tagName || 'none'})`).join('; ') || 'None connected'}`,
    `LEADSENSE: ${lsSnapshots[0] ? `state=${lsSnapshots[0].state}, prospects=${lsSnapshots[0].prospectsCount ?? 'n/a'}, clients=${lsSnapshots[0].clientsCount ?? 'n/a'}, conv=${lsSnapshots[0].conversionRatePercent ?? 'n/a'}%` : 'Not connected'}`,
  ].join('\n');

  try {
    const ai = await routeAndCompleteModel({
      messages: [
        {
          role: 'system',
          content: `You are ARC Project Analyst. Answer strictly using the saved project snapshot below. Cite task/milestone titles explicitly. Never fabricate numbers, GitHub commits, revenue, or unconfigured integrations.\n\n${groundedContext}`,
        },
        { role: 'user', content: parsed.data.question },
      ],
      complexity: 'balanced',
      privacyMode: prefState.preferences.privacy_mode,
      preferredProvider: prefState.preferences.default_provider || 'groq',
      requireJson: false,
      temperature: 0.2,
      maxTokens: 700,
      timeoutMs: 12000,
    }, { userId: auth.user.id });

    return NextResponse.json({
      answer: ai.content,
      mode: 'ai_grounded',
      provider: ai.provider,
      model: ai.model,
      citations,
      note: 'AI narrative grounded in saved ARC project records (not independently verified externally).',
    });
  } catch {
    return NextResponse.json({
      answer: buildDeterministicAnswer(),
      mode: 'deterministic_grounded',
      provider: null,
      model: null,
      citations,
      note: 'Answered deterministically from saved ARC project records (no AI provider available or offline).',
    });
  }
}
