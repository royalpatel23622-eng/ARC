import crypto from 'node:crypto';
import { isValidGitHubRepoSlug } from '@/lib/integrations/ssrf-guard';

export interface GitHubCommitItem {
  sha: string;
  message: string;
  author: string;
  date: string;
  url: string;
}

export interface GitHubContributorItem {
  login: string;
  contributions: number;
  avatarUrl: string;
  url: string;
}

export interface GitHubIssueItem {
  number: number;
  title: string;
  state: 'open' | 'closed';
  labels: string[];
  author: string;
  updatedAt: string;
  url: string;
}

export interface GitHubPullRequestItem {
  number: number;
  title: string;
  state: 'open' | 'closed';
  draft: boolean;
  author: string;
  updatedAt: string;
  reviewState: string;
  url: string;
}

export interface GitHubBranchItem {
  name: string;
  protected: boolean;
  sha: string;
}

export interface GitHubReleaseItem {
  id: number;
  tagName: string;
  name: string;
  publishedAt: string | null;
  prerelease: boolean;
  url: string;
}

export interface GitHubWorkflowRunItem {
  id: number;
  name: string;
  headBranch: string;
  status: string;
  conclusion: string | null;
  createdAt: string;
  updatedAt: string;
  url: string;
}

export interface GitHubRepoSnapshot {
  repo: string;
  fetchedAt: string;
  notModified: boolean;
  defaultBranch: string | null;
  openIssuesCount: number | null;
  openPullRequestsCount: number | null;
  failedBuildsCount: number | null;
  commits: GitHubCommitItem[];
  contributors: GitHubContributorItem[];
  issues: GitHubIssueItem[];
  pullRequests: GitHubPullRequestItem[];
  branches: GitHubBranchItem[];
  releases: GitHubReleaseItem[];
  workflowRuns: GitHubWorkflowRunItem[];
  failedRuns: GitHubWorkflowRunItem[];
  endpointErrors: string[];
  rateLimitRemaining: number | null;
  rateLimitResetAt: string | null;
  etag: string | null;
}

const GITHUB_API_BASE = 'https://api.github.com';

function buildHeaders(token: string | null, etag?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'ARC-Founder-OS/2.0',
  };
  if (token && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  if (etag && etag.trim()) {
    headers['If-None-Match'] = etag.trim();
  }
  return headers;
}

function parseRateLimit(headers: Headers): { remaining: number | null; resetAt: string | null } {
  const remRaw = headers.get('x-ratelimit-remaining');
  const resetRaw = headers.get('x-ratelimit-reset');
  const remaining = remRaw !== null && Number.isFinite(Number(remRaw)) ? Number(remRaw) : null;
  const resetAt =
    resetRaw !== null && Number.isFinite(Number(resetRaw))
      ? new Date(Number(resetRaw) * 1000).toISOString()
      : null;
  return { remaining, resetAt };
}

/**
 * Verifies GitHub webhook HMAC-SHA256 signature (`x-hub-signature-256`) using constant-time comparison.
 */
export function verifyGitHubWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string
): boolean {
  if (!secret || !signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  const suppliedHex = signatureHeader.slice('sha256='.length).trim();
  if (!/^[0-9a-fA-F]{64}$/.test(suppliedHex)) {
    return false;
  }
  const expectedHex = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  return crypto.timingSafeEqual(Buffer.from(suppliedHex, 'hex'), Buffer.from(expectedHex, 'hex'));
}

async function fetchGhJson<T>(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 10000
): Promise<{ data: T | null; status: number; headers: Headers; notModified: boolean }> {
  const res = await fetch(url, {
    headers,
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 304) {
    return { data: null, status: 304, headers: res.headers, notModified: true };
  }
  if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') {
    const rl = parseRateLimit(res.headers);
    throw new Error(
      `GitHub API rate limit exhausted${rl.resetAt ? ` (resets at ${rl.resetAt})` : ''}. Add a read-only token or wait before refreshing.`
    );
  }
  if (!res.ok) {
    throw new Error(`GitHub API HTTP ${res.status} for ${url}`);
  }
  const data = (await res.json()) as T;
  return { data, status: res.status, headers: res.headers, notModified: false };
}

/**
 * Fetches read-only GitHub repository intelligence using free REST endpoints,
 * ETag conditional caching (`If-None-Match`), and per-endpoint failure isolation.
 */
export async function syncGitHubRepository(params: {
  repo: string;
  token?: string | null;
  previousEtag?: string | null;
}): Promise<GitHubRepoSnapshot> {
  const slug = params.repo.trim();
  if (!isValidGitHubRepoSlug(slug)) {
    throw new Error(`Invalid GitHub repository slug "${slug}". Expected "owner/repo".`);
  }

  const baseHeaders = buildHeaders(params.token || null);
  const fetchedAt = new Date().toISOString();

  // Check repo metadata with ETag first — 304 Not Modified costs 0 rate-limit quota
  const repoMetaRes = await fetchGhJson<{ default_branch?: string; open_issues_count?: number }>(
    `${GITHUB_API_BASE}/repos/${slug}`,
    buildHeaders(params.token || null, params.previousEtag)
  );
  const rlMeta = parseRateLimit(repoMetaRes.headers);
  const nextEtag = repoMetaRes.headers.get('etag') || params.previousEtag || null;

  if (repoMetaRes.notModified) {
    return {
      repo: slug,
      fetchedAt,
      notModified: true,
      defaultBranch: null,
      openIssuesCount: null,
      openPullRequestsCount: null,
      failedBuildsCount: null,
      commits: [],
      contributors: [],
      issues: [],
      pullRequests: [],
      branches: [],
      releases: [],
      workflowRuns: [],
      failedRuns: [],
      endpointErrors: [],
      rateLimitRemaining: rlMeta.remaining,
      rateLimitResetAt: rlMeta.resetAt,
      etag: nextEtag,
    };
  }

  const endpointErrors: string[] = [];
  const [commitsRes, contributorsRes, issuesRes, pullsRes, branchesRes, releasesRes, actionsRes] =
    await Promise.allSettled([
      fetchGhJson<Array<Record<string, unknown>>>(`${GITHUB_API_BASE}/repos/${slug}/commits?per_page=15`, baseHeaders),
      fetchGhJson<Array<Record<string, unknown>>>(`${GITHUB_API_BASE}/repos/${slug}/contributors?per_page=8`, baseHeaders),
      fetchGhJson<Array<Record<string, unknown>>>(`${GITHUB_API_BASE}/repos/${slug}/issues?state=all&per_page=20`, baseHeaders),
      fetchGhJson<Array<Record<string, unknown>>>(`${GITHUB_API_BASE}/repos/${slug}/pulls?state=all&per_page=15`, baseHeaders),
      fetchGhJson<Array<Record<string, unknown>>>(`${GITHUB_API_BASE}/repos/${slug}/branches?per_page=15`, baseHeaders),
      fetchGhJson<Array<Record<string, unknown>>>(`${GITHUB_API_BASE}/repos/${slug}/releases?per_page=10`, baseHeaders),
      fetchGhJson<{ workflow_runs?: Array<Record<string, unknown>> }>(`${GITHUB_API_BASE}/repos/${slug}/actions/runs?per_page=15`, baseHeaders),
    ]);

  let lastRl = rlMeta;
  const pickRl = (h?: Headers) => {
    if (!h) return;
    const rl = parseRateLimit(h);
    if (rl.remaining !== null) lastRl = rl;
  };

  const commits: GitHubCommitItem[] = [];
  if (commitsRes.status === 'fulfilled' && Array.isArray(commitsRes.value.data)) {
    pickRl(commitsRes.value.headers);
    for (const c of commitsRes.value.data) {
      const commitObj = (c.commit as Record<string, unknown> | undefined) || {};
      const authorObj = (commitObj.author as Record<string, unknown> | undefined) || {};
      commits.push({
        sha: String(c.sha || '').slice(0, 7),
        message: String(commitObj.message || '').split('\n')[0].slice(0, 160),
        author: String(authorObj.name || (c.author as Record<string, unknown> | undefined)?.login || 'Unknown'),
        date: String(authorObj.date || ''),
        url: String(c.html_url || ''),
      });
    }
  } else if (commitsRes.status === 'rejected') {
    endpointErrors.push(`commits: ${commitsRes.reason instanceof Error ? commitsRes.reason.message : 'failed'}`);
  }

  const contributors: GitHubContributorItem[] = [];
  if (contributorsRes.status === 'fulfilled' && Array.isArray(contributorsRes.value.data)) {
    pickRl(contributorsRes.value.headers);
    for (const u of contributorsRes.value.data) {
      contributors.push({
        login: String(u.login || 'unknown'),
        contributions: Number(u.contributions || 0),
        avatarUrl: String(u.avatar_url || ''),
        url: String(u.html_url || ''),
      });
    }
  } else if (contributorsRes.status === 'rejected') {
    endpointErrors.push(`contributors: ${contributorsRes.reason instanceof Error ? contributorsRes.reason.message : 'failed'}`);
  }

  const issues: GitHubIssueItem[] = [];
  let openIssuesCount: number | null = null;
  if (issuesRes.status === 'fulfilled' && Array.isArray(issuesRes.value.data)) {
    pickRl(issuesRes.value.headers);
    for (const i of issuesRes.value.data) {
      // GitHub /issues also returns pull requests; exclude PRs here
      if (i.pull_request) continue;
      issues.push({
        number: Number(i.number || 0),
        title: String(i.title || ''),
        state: i.state === 'closed' ? 'closed' : 'open',
        labels: Array.isArray(i.labels)
          ? i.labels.map((l) => (typeof l === 'string' ? l : String((l as { name?: string }).name || ''))).filter(Boolean)
          : [],
        author: String((i.user as { login?: string } | undefined)?.login || 'unknown'),
        updatedAt: String(i.updated_at || ''),
        url: String(i.html_url || ''),
      });
    }
    openIssuesCount = issues.filter((i) => i.state === 'open').length;
  } else if (issuesRes.status === 'rejected') {
    endpointErrors.push(`issues: ${issuesRes.reason instanceof Error ? issuesRes.reason.message : 'failed'}`);
  }

  const pullRequests: GitHubPullRequestItem[] = [];
  let openPullRequestsCount: number | null = null;
  if (pullsRes.status === 'fulfilled' && Array.isArray(pullsRes.value.data)) {
    pickRl(pullsRes.value.headers);
    for (const p of pullsRes.value.data) {
      const requestedReviewers = Array.isArray(p.requested_reviewers) ? p.requested_reviewers.length : 0;
      pullRequests.push({
        number: Number(p.number || 0),
        title: String(p.title || ''),
        state: p.state === 'closed' ? 'closed' : 'open',
        draft: Boolean(p.draft),
        author: String((p.user as { login?: string } | undefined)?.login || 'unknown'),
        updatedAt: String(p.updated_at || ''),
        reviewState: p.merged_at ? 'merged' : p.draft ? 'draft' : requestedReviewers > 0 ? 'review_requested' : p.state === 'open' ? 'open' : 'closed',
        url: String(p.html_url || ''),
      });
    }
    openPullRequestsCount = pullRequests.filter((p) => p.state === 'open').length;
  } else if (pullsRes.status === 'rejected') {
    endpointErrors.push(`pulls: ${pullsRes.reason instanceof Error ? pullsRes.reason.message : 'failed'}`);
  }

  const branches: GitHubBranchItem[] = [];
  if (branchesRes.status === 'fulfilled' && Array.isArray(branchesRes.value.data)) {
    pickRl(branchesRes.value.headers);
    for (const b of branchesRes.value.data) {
      branches.push({
        name: String(b.name || ''),
        protected: Boolean(b.protected),
        sha: String((b.commit as { sha?: string } | undefined)?.sha || '').slice(0, 7),
      });
    }
  } else if (branchesRes.status === 'rejected') {
    endpointErrors.push(`branches: ${branchesRes.reason instanceof Error ? branchesRes.reason.message : 'failed'}`);
  }

  const releases: GitHubReleaseItem[] = [];
  if (releasesRes.status === 'fulfilled' && Array.isArray(releasesRes.value.data)) {
    pickRl(releasesRes.value.headers);
    for (const r of releasesRes.value.data) {
      releases.push({
        id: Number(r.id || 0),
        tagName: String(r.tag_name || ''),
        name: String(r.name || r.tag_name || ''),
        publishedAt: typeof r.published_at === 'string' ? r.published_at : null,
        prerelease: Boolean(r.prerelease),
        url: String(r.html_url || ''),
      });
    }
  } else if (releasesRes.status === 'rejected') {
    endpointErrors.push(`releases: ${releasesRes.reason instanceof Error ? releasesRes.reason.message : 'failed'}`);
  }

  const workflowRuns: GitHubWorkflowRunItem[] = [];
  let failedBuildsCount: number | null = null;
  if (actionsRes.status === 'fulfilled' && Array.isArray(actionsRes.value.data?.workflow_runs)) {
    pickRl(actionsRes.value.headers);
    for (const run of actionsRes.value.data.workflow_runs) {
      workflowRuns.push({
        id: Number(run.id || 0),
        name: String(run.name || 'Workflow'),
        headBranch: String(run.head_branch || ''),
        status: String(run.status || ''),
        conclusion: typeof run.conclusion === 'string' ? run.conclusion : null,
        createdAt: String(run.created_at || ''),
        updatedAt: String(run.updated_at || ''),
        url: String(run.html_url || ''),
      });
    }
    failedBuildsCount = workflowRuns.filter((w) => w.conclusion === 'failure' || w.conclusion === 'timed_out').length;
  } else if (actionsRes.status === 'rejected') {
    endpointErrors.push(`actions: ${actionsRes.reason instanceof Error ? actionsRes.reason.message : 'failed'}`);
  }

  const failedRuns = workflowRuns.filter((w) => w.conclusion === 'failure' || w.conclusion === 'timed_out');

  return {
    repo: slug,
    fetchedAt,
    notModified: false,
    defaultBranch: repoMetaRes.data?.default_branch || null,
    openIssuesCount,
    openPullRequestsCount,
    failedBuildsCount,
    commits,
    contributors,
    issues,
    pullRequests,
    branches,
    releases,
    workflowRuns,
    failedRuns,
    endpointErrors,
    rateLimitRemaining: lastRl.remaining,
    rateLimitResetAt: lastRl.resetAt,
    etag: nextEtag,
  };
}
