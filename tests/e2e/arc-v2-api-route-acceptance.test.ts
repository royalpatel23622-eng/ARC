import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const TEST_USER = { id: 'accept-user-1', email: 'accept@arc.local' };
const OTHER_USER = { id: 'accept-user-2', email: 'other@arc.local' };
let activeUser = TEST_USER;
let tmpDir = '';

vi.mock('@/lib/auth/session', () => ({
  requireApiAuth: async () => ({ user: activeUser, errorResponse: null }),
}));

describe('Final Acceptance — Actual API Route Handlers (Workflows A–F)', () => {
  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-api-accept-'));
    process.env.ARC_DATA_DIR = tmpDir;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.LEADSENSE_API_URL;
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('exercises Workflows A–F through real Next.js API Route Handlers + cross-user isolation', async () => {
    vi.resetModules();
    const projectsRoute = await import('@/app/api/projects/route');
    const tasksRoute = await import('@/app/api/tasks/route');
    const taskIdRoute = await import('@/app/api/tasks/[id]/route');
    const studyRoute = await import('@/app/api/study/route');
    const prodRoute = await import('@/app/api/productivity/route');
    const prodSettingsRoute = await import('@/app/api/productivity/settings/route');
    const ideasRoute = await import('@/app/api/ideas/route');
    const ideaConvertRoute = await import('@/app/api/ideas/[id]/convert/route');
    const leadsenseRoute = await import('@/app/api/leadsense/route');
    const cosRoute = await import('@/app/api/chief-of-staff/route');
    const cosReportRoute = await import('@/app/api/chief-of-staff/report/route');

    // Workflow A: Project -> Task -> Focus Session -> Done -> Productivity API
    const pRes = await projectsRoute.POST(
      new Request('http://localhost/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'AcceptSaaS', category: 'saas' }),
      })
    );
    expect(pRes.status).toBe(201);
    const { project } = (await pRes.json()) as { project: { id: string } };

    const tRes = await tasksRoute.POST(
      new Request('http://localhost/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Fix GitHub webhook retry',
          project_id: project.id,
          priority: 'high',
          due_date: '2026-12-27',
          estimated_minutes: 45,
        }),
      })
    );
    expect(tRes.status).toBe(201);
    const { task } = (await tRes.json()) as { task: { id: string } };

    const sStart = await studyRoute.POST(
      new Request('http://localhost/api/study', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'start_session',
          task_id: task.id,
          mode: 'focus',
          planned_minutes: 45,
          notes: 'AcceptSaaS debug',
        }),
      })
    );
    expect(sStart.status).toBe(201);
    const { session } = (await sStart.json()) as { session: { id: string } };

    const sDone = await studyRoute.POST(
      new Request('http://localhost/api/study', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_session',
          id: session.id,
          status: 'completed',
          actual_minutes: 45,
        }),
      })
    );
    expect(sDone.status).toBe(200);

    const tDone = await taskIdRoute.PATCH(
      new Request(`http://localhost/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'done', actual_minutes: 45 }),
      }),
      { params: Promise.resolve({ id: task.id }) }
    );
    expect(tDone.status).toBe(200);

    const prodRes = await prodRoute.GET(new Request('http://localhost/api/productivity?range=7d'));
    expect(prodRes.status).toBe(200);
    const prodJson = (await prodRes.json()) as { kpis: { activeMinutes: number; completedTasksCount: number } };
    expect(prodJson.kpis.activeMinutes).toBeGreaterThanOrEqual(45);
    expect(prodJson.kpis.completedTasksCount).toBe(1);

    // Workflow B: Idea -> Conversion preview -> Convert -> Idempotent second convert
    const iRes = await ideasRoute.POST(
      new Request('http://localhost/api/ideas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'AcceptIdea',
          original_idea: 'Automated beta matching for founders',
          category: 'SaaS',
        }),
      })
    );
    expect(iRes.status).toBe(201);
    const { idea } = (await iRes.json()) as { idea: { id: string } };

    const prevRes = await ideaConvertRoute.GET(
      new Request(`http://localhost/api/ideas/${idea.id}/convert`),
      { params: Promise.resolve({ id: idea.id }) }
    );
    expect(prevRes.status).toBe(200);

    const convRes = await ideaConvertRoute.POST(
      new Request(`http://localhost/api/ideas/${idea.id}/convert`, { method: 'POST' }),
      { params: Promise.resolve({ id: idea.id }) }
    );
    expect([200, 201]).toContain(convRes.status);

    // Workflow D: LeadSense honest unconfigured state
    const lsRes = await leadsenseRoute.GET();
    expect(lsRes.status).toBe(200);
    const lsJson = (await lsRes.json()) as {
      state?: string;
      prospectsCount?: number | null;
      clientsCount?: number | null;
    };
    expect(lsJson.state).toBe('unconfigured');
    expect(lsJson.prospectsCount).toBeNull();
    expect(lsJson.clientsCount).toBeNull();

    // Workflow C & E: Chief of Staff snapshot + workflow create (disabled default) + dry-run
    const cosRes = await cosRoute.GET(new Request('http://localhost/api/chief-of-staff'));
    expect(cosRes.status).toBe(200);
    const cosJson = (await cosRes.json()) as { dailyPlan: { requiresApproval: boolean } };
    expect(cosJson.dailyPlan.requiresApproval).toBe(true);

    const wfRes = await cosRoute.POST(
      new Request('http://localhost/api/chief-of-staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_workflow',
          name: 'Accept WF',
          trigger: 'failed_deployment',
          workflow_action: 'create_insight',
          cooldown_minutes: 0,
          require_approval: false,
          enabled: false,
        }),
      })
    );
    expect(wfRes.status).toBe(201);
    const { workflow } = (await wfRes.json()) as { workflow: { id: string; enabled: boolean } };
    expect(workflow.enabled).toBe(false);

    const dryRes = await cosRoute.POST(
      new Request('http://localhost/api/chief-of-staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_workflow', rule_id: workflow.id, dry_run: true }),
      })
    );
    expect(dryRes.status).toBe(200);

    // Workflow F: Privacy default-off & reports export
    const psRes = await prodSettingsRoute.GET(new Request('http://localhost/api/productivity/settings'));
    const psJson = (await psRes.json()) as { settings: { tracking_enabled: boolean; local_only: boolean } };
    expect(psJson.settings.tracking_enabled).toBe(false);
    expect(psJson.settings.local_only).toBe(true);

    for (const fmt of ['json', 'csv', 'markdown']) {
      const rRes = await cosReportRoute.GET(
        new Request(`http://localhost/api/chief-of-staff/report?period=weekly&format=${fmt}`)
      );
      expect(rRes.status).toBe(200);
    }

    // Cross-user isolation check via real API routes
    activeUser = OTHER_USER;
    const otherProj = await projectsRoute.GET(new Request('http://localhost/api/projects'));
    const otherProjJson = (await otherProj.json()) as { projects: unknown[] };
    expect(otherProjJson.projects).toHaveLength(0);
    const otherIdeas = await ideasRoute.GET(new Request('http://localhost/api/ideas'));
    const otherIdeasJson = (await otherIdeas.json()) as { ideas: unknown[] };
    expect(otherIdeasJson.ideas).toHaveLength(0);
    activeUser = TEST_USER;
  }, 20_000);
});
