import type { GitHubRepoSnapshot } from '@/lib/integrations/github-connector';
import type { InfraSnapshot } from '@/lib/integrations/infra-connector';
import type { LeadSenseExtendedSnapshot } from '@/lib/integrations/leadsense-extended';
import type {
  MaskedProjectIntegration,
  ProjectIntegrationEventRecord,
} from '@/lib/integrations/project-integration-store';
import type { Milestone, Project, Task } from '@/lib/types';

export interface GeneratedEventCandidate {
  dedupeKey: string;
  kind: ProjectIntegrationEventRecord['kind'];
  title: string;
  detail: string;
  sourceUrl: string | null;
  suggestedTaskTitle: string | null;
}

export function extractEventsFromGitHubSnapshot(snapshot: GitHubRepoSnapshot): GeneratedEventCandidate[] {
  const out: GeneratedEventCandidate[] = [];

  for (const run of snapshot.failedRuns.slice(0, 5)) {
    out.push({
      dedupeKey: `gh:failed_build:${snapshot.repo}:${run.id}`,
      kind: 'failed_build',
      title: `Build failed: ${run.name} (${run.headBranch})`,
      detail: `${snapshot.repo} workflow run #${run.id} ended with ${run.conclusion || 'failure'}.`,
      sourceUrl: run.url || null,
      suggestedTaskTitle: `Fix failing CI: ${run.name} on ${run.headBranch}`,
    });
  }

  for (const issue of snapshot.issues.filter((i) => i.state === 'open').slice(0, 5)) {
    out.push({
      dedupeKey: `gh:issue:${snapshot.repo}:${issue.number}`,
      kind: 'new_issue',
      title: `Open issue #${issue.number}: ${issue.title}`,
      detail: `${snapshot.repo} · reported by ${issue.author}`,
      sourceUrl: issue.url || null,
      suggestedTaskTitle: `[${snapshot.repo}#${issue.number}] ${issue.title}`,
    });
  }

  for (const rel of snapshot.releases.slice(0, 3)) {
    out.push({
      dedupeKey: `gh:release:${snapshot.repo}:${rel.id}`,
      kind: 'new_release',
      title: `Release ${rel.tagName}: ${rel.name}`,
      detail: `${snapshot.repo}${rel.publishedAt ? ` · published ${rel.publishedAt.slice(0, 10)}` : ''}`,
      sourceUrl: rel.url || null,
      suggestedTaskTitle: null,
    });
  }

  return out;
}

export function extractEventsFromInfraSnapshot(snapshot: InfraSnapshot): GeneratedEventCandidate[] {
  const out: GeneratedEventCandidate[] = [];
  for (const dep of snapshot.deployments.filter((d) => d.failed).slice(0, 3)) {
    out.push({
      dedupeKey: `infra:failed_deploy:${snapshot.provider}:${dep.id}`,
      kind: 'failed_deployment',
      title: `${snapshot.provider.toUpperCase()} deployment failed`,
      detail: `Deployment ${dep.id} ended with state "${dep.state}"${dep.branchOrCommit ? ` (${dep.branchOrCommit})` : ''}.`,
      sourceUrl: dep.url || null,
      suggestedTaskTitle: `Investigate failed ${snapshot.provider} deployment (${dep.id.slice(0, 8)})`,
    });
  }
  return out;
}

export interface ProjectLiveSignals {
  failedBuildsCount: number;
  openIssuesCount: number;
  failedDeploymentsCount: number;
  staleIntegrations: string[];
  evidenceItems: Array<{ signal: string; detail: string; severity: 'critical' | 'warning' | 'info' }>;
}

export function deriveLiveSignalsFromIntegrations(
  integrations: MaskedProjectIntegration[]
): ProjectLiveSignals {
  let failedBuildsCount = 0;
  let openIssuesCount = 0;
  let failedDeploymentsCount = 0;
  const staleIntegrations: string[] = [];
  const evidenceItems: ProjectLiveSignals['evidenceItems'] = [];

  for (const cfg of integrations) {
    if (cfg.stale) {
      staleIntegrations.push(cfg.label);
    }
    const snap = cfg.cachedSnapshot as Record<string, unknown> | null;
    if (!snap) continue;

    if (cfg.provider === 'github_repo') {
      const fb = typeof snap.failedBuildsCount === 'number' ? snap.failedBuildsCount : 0;
      const oi = typeof snap.openIssuesCount === 'number' ? snap.openIssuesCount : 0;
      failedBuildsCount += fb;
      openIssuesCount += oi;
      if (fb > 0) {
        evidenceItems.push({
          signal: `Failing builds (${cfg.target})`,
          detail: `${fb} recent GitHub Actions run(s) failed or timed out.`,
          severity: 'critical',
        });
      }
      if (oi > 0) {
        evidenceItems.push({
          signal: `Open issues (${cfg.target})`,
          detail: `${oi} open GitHub issue(s) tracked.`,
          severity: oi >= 5 ? 'warning' : 'info',
        });
      }
    }

    if (cfg.provider === 'vercel' || cfg.provider === 'render') {
      const fd = typeof snap.failedDeploymentsCount === 'number' ? snap.failedDeploymentsCount : 0;
      failedDeploymentsCount += fd;
      if (fd > 0) {
        evidenceItems.push({
          signal: `Failed deployments (${cfg.label})`,
          detail: `${fd} recent ${cfg.provider} deployment(s) failed.`,
          severity: 'critical',
        });
      }
    }
  }

  if (staleIntegrations.length > 0) {
    evidenceItems.push({
      signal: 'Stale integration data',
      detail: `${staleIntegrations.join(', ')} exceeded refresh interval.`,
      severity: 'warning',
    });
  }

  return {
    failedBuildsCount,
    openIssuesCount,
    failedDeploymentsCount,
    staleIntegrations,
    evidenceItems,
  };
}

export interface WeeklyProjectReport {
  projectId: string;
  projectName: string;
  periodStart: string;
  periodEnd: string;
  generatedAt: string;
  tasksCompleted: number;
  tasksOpen: number;
  milestonesCompleted: number;
  recordedMinutes: number;
  commitsLast7Days: number | null;
  failedBuilds: number | null;
  openIssues: number | null;
  releasesCount: number | null;
  leadsense: {
    state: string;
    prospectsCount: number | null;
    clientsCount: number | null;
    conversionRatePercent: number | null;
  } | null;
  highlights: string[];
  risks: string[];
}

export function buildWeeklyProjectReport(params: {
  project: Project;
  tasks: Task[];
  milestones: Milestone[];
  recordedMinutes: number;
  integrations: MaskedProjectIntegration[];
  todayStr: string;
}): WeeklyProjectReport {
  const { project, tasks, milestones, recordedMinutes, integrations, todayStr } = params;
  const startDt = new Date(`${todayStr}T00:00:00.000Z`);
  startDt.setUTCDate(startDt.getUTCDate() - 6);
  const periodStart = startDt.toISOString().slice(0, 10);

  const tasksCompleted = tasks.filter(
    (t) => t.status === 'done' && (t.completed_at || '').slice(0, 10) >= periodStart
  ).length;
  const tasksOpen = tasks.filter((t) => t.status !== 'done').length;
  const milestonesCompleted = milestones.filter(
    (m) => m.completed && (m.completed_at || '').slice(0, 10) >= periodStart
  ).length;

  let commitsLast7Days: number | null = null;
  let failedBuilds: number | null = null;
  let openIssues: number | null = null;
  let releasesCount: number | null = null;
  let leadsense: WeeklyProjectReport['leadsense'] = null;
  const highlights: string[] = [];
  const risks: string[] = [];

  for (const cfg of integrations) {
    const snap = cfg.cachedSnapshot;
    if (!snap) continue;
    if (cfg.provider === 'github_repo') {
      const gh = snap as unknown as GitHubRepoSnapshot;
      const recentCommits = (gh.commits || []).filter((c) => c.date.slice(0, 10) >= periodStart).length;
      commitsLast7Days = (commitsLast7Days ?? 0) + recentCommits;
      if (typeof gh.failedBuildsCount === 'number') {
        failedBuilds = (failedBuilds ?? 0) + gh.failedBuildsCount;
      }
      if (typeof gh.openIssuesCount === 'number') {
        openIssues = (openIssues ?? 0) + gh.openIssuesCount;
      }
      releasesCount = (releasesCount ?? 0) + (gh.releases || []).length;
    } else if (cfg.provider === 'leadsense') {
      const ls = snap as unknown as LeadSenseExtendedSnapshot;
      leadsense = {
        state: ls.state,
        prospectsCount: ls.prospectsCount ?? null,
        clientsCount: ls.clientsCount ?? null,
        conversionRatePercent: ls.conversionRatePercent ?? null,
      };
    }
  }

  highlights.push(`${tasksCompleted} task(s) completed and ${milestonesCompleted} milestone(s) closed since ${periodStart}.`);
  if (commitsLast7Days !== null) highlights.push(`${commitsLast7Days} GitHub commit(s) recorded in the last 7 days.`);
  if (leadsense?.prospectsCount !== null && leadsense?.prospectsCount !== undefined) {
    highlights.push(`LeadSense pipeline: ${leadsense.prospectsCount} prospects, ${leadsense.clientsCount ?? '—'} clients.`);
  }

  if (failedBuilds && failedBuilds > 0) risks.push(`${failedBuilds} failing CI build(s) detected.`);
  if (project.risks_blockers.trim()) risks.push(`Blocker noted: ${project.risks_blockers.trim().slice(0, 140)}`);
  const overdue = tasks.filter((t) => t.status !== 'done' && t.due_date && t.due_date < todayStr).length;
  if (overdue > 0) risks.push(`${overdue} overdue task(s) need attention.`);

  return {
    projectId: project.id,
    projectName: project.name,
    periodStart,
    periodEnd: todayStr,
    generatedAt: new Date().toISOString(),
    tasksCompleted,
    tasksOpen,
    milestonesCompleted,
    recordedMinutes,
    commitsLast7Days,
    failedBuilds,
    openIssues,
    releasesCount,
    leadsense,
    highlights,
    risks,
  };
}
