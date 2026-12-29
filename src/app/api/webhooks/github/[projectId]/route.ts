import { NextResponse } from 'next/server';
import { verifyGitHubWebhookSignature } from '@/lib/integrations/github-connector';
import { ProjectIntegrationStore } from '@/lib/integrations/project-integration-store';

export async function POST(
  request: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await context.params;
  const eventType = request.headers.get('x-github-event') || '';
  const deliveryId = request.headers.get('x-github-delivery') || '';
  const signature = request.headers.get('x-hub-signature-256');

  if (!eventType || !deliveryId) {
    return NextResponse.json({ error: 'Missing required GitHub webhook headers.' }, { status: 400 });
  }

  const rawBody = await request.text();
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const repoSlug = String((payload.repository as { full_name?: string } | undefined)?.full_name || '');
  const store = new ProjectIntegrationStore();
  const candidates = await store.findWebhookConfigsForProject(projectId, repoSlug || undefined);

  if (candidates.length === 0) {
    return NextResponse.json({ error: 'No matching GitHub integration configured for this project.' }, { status: 404 });
  }

  let matchedConfig = null;
  for (const cfg of candidates) {
    const secret = store.decryptWebhookSecret(cfg);
    if (secret && verifyGitHubWebhookSignature(rawBody, signature, secret)) {
      matchedConfig = cfg;
      break;
    }
  }

  if (!matchedConfig) {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });
  }

  const deliveryCheck = await store.recordWebhookDelivery(deliveryId, projectId);
  if (deliveryCheck.duplicate) {
    return NextResponse.json({ ok: true, duplicate: true, deliveryId }, { status: 200 });
  }

  // Record idempotent actionable intelligence events without any autonomous external writes
  const eventsToAdd = [];
  if (eventType === 'workflow_run') {
    const run = payload.workflow_run as Record<string, unknown> | undefined;
    const conclusion = String(run?.conclusion || '');
    if (run && (conclusion === 'failure' || conclusion === 'timed_out')) {
      const name = String(run.name || 'CI workflow');
      const branch = String(run.head_branch || 'default');
      eventsToAdd.push({
        dedupeKey: `gh:failed_build:${repoSlug}:${String(run.id || deliveryId)}`,
        kind: 'failed_build' as const,
        title: `Build failed: ${name} (${branch})`,
        detail: `${repoSlug} workflow ended with ${conclusion}.`,
        sourceUrl: typeof run.html_url === 'string' ? run.html_url : null,
        suggestedTaskTitle: `Fix failing CI: ${name} on ${branch}`,
      });
    }
  } else if (eventType === 'issues' && payload.action === 'opened') {
    const issue = payload.issue as Record<string, unknown> | undefined;
    if (issue) {
      const num = Number(issue.number || 0);
      const title = String(issue.title || 'New issue');
      eventsToAdd.push({
        dedupeKey: `gh:issue:${repoSlug}:${num}`,
        kind: 'new_issue' as const,
        title: `Open issue #${num}: ${title}`,
        detail: `${repoSlug} issue opened via webhook.`,
        sourceUrl: typeof issue.html_url === 'string' ? issue.html_url : null,
        suggestedTaskTitle: `[${repoSlug}#${num}] ${title}`,
      });
    }
  } else if (eventType === 'release' && payload.action === 'published') {
    const rel = payload.release as Record<string, unknown> | undefined;
    if (rel) {
      const tag = String(rel.tag_name || 'release');
      eventsToAdd.push({
        dedupeKey: `gh:release:${repoSlug}:${String(rel.id || tag)}`,
        kind: 'new_release' as const,
        title: `Release ${tag}: ${String(rel.name || tag)}`,
        detail: `${repoSlug} release published.`,
        sourceUrl: typeof rel.html_url === 'string' ? rel.html_url : null,
        suggestedTaskTitle: null,
      });
    }
  }

  if (eventsToAdd.length > 0) {
    await store.addEventsDeduped(matchedConfig.userId, matchedConfig.projectId, eventsToAdd);
  }

  // Clear ETag so the next sync fetches fresh data
  await store.updateSyncState(matchedConfig.userId, matchedConfig.projectId, matchedConfig.id, {
    etag: null,
  });

  return NextResponse.json({
    ok: true,
    duplicate: false,
    eventType,
    eventsRecorded: eventsToAdd.length,
  });
}
