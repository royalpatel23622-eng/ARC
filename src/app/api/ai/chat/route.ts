import { visibleChatPrefix } from '@/lib/ai/chat-stream';
import { stageTimer } from '@/lib/ai/stage-timer';
import { recordHandlingRule, untrustedRecords } from '@/lib/ai/untrusted-records';
import { NextResponse } from 'next/server';
import {planCommand,normalizeCommand} from '@/core/universal';
import {searchArc} from '@/core/search-engine';
import { z } from 'zod';
import {
  buildCapabilitiesSummary,
  isCapabilityQuery,
  isAutoRunDesktopLaunch,
  isComputerCommandIntent,
  isStopCommandIntent,
  isDesktopObservationIntent,
} from '@/core/command-intent';
import { getAgentPreferencesSafe } from '@/guard/guard-engine';
import { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';
import { requireApiAuth } from '@/lib/auth/session';
import { getAiEndpointConfig, resolveAiModel } from '@/lib/config';
import { getRepository } from '@/lib/db';
import { executeConfirmedAiAction, parseProposedActionFromText } from '@/lib/ai/actions';
import { retrieveGroundedAiContext } from '@/lib/ai/context';
import { getAiProvider } from '@/lib/ai/provider';
import { resolveCalendarCommandOrQuery } from '@/lib/ai/calendar-intelligence';
import {
  isTaskDeletionIntent,
  resolveTaskDeletionQuery,
} from '@/lib/ai/task-deletion';
import {
  CHAT_MESSAGE_MAX_CHARS,
  CHAT_MESSAGE_TOO_LONG_ERROR,
  isLongPlanningInstruction,
  isPlannerDraftReply,
} from '@/lib/planner/intent';
import { PlannerLlmError } from '@/lib/planner/llm';
import {
  compileAndSavePlannerDraft,
  formatPlannerDraftSummary,
  getActivePlannerDraft,
  listSavedPlanManifests,
} from '@/lib/planner/service';
import type { AiPendingAction } from '@/lib/types';
import { isProviderConfigured } from '@/models/registry';
import {
  AiBudgetExceededError,
  assertUserAiBudget,
  estimateTokenCount,
  listProviderHealthStatuses,
  recordModelUsageMetric,
  routeAndCompleteModel,
} from '@/models/router';
import type { ModelProviderId } from '@/models/types';
import { createBuiltInSkillRegistry } from '@/skills/core-skills';

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const conversationId = searchParams.get('conversationId');

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const conversations = await repo.list('ai_conversations', auth.user.id, {
    orderBy: 'updated_at',
    ascending: false,
  });

  const activeConvId = conversationId || conversations[0]?.id || null;
  const messages = activeConvId
    ? await repo.list('ai_messages', auth.user.id, {
        eq: { conversation_id: activeConvId },
        orderBy: 'created_at',
        ascending: true,
      })
    : [];

  const [endpointCfg, prefState, plannerDraft, savedPlans] = [
    getAiEndpointConfig(),
    await getAgentPreferencesSafe(repo, auth.user.id),
    await getActivePlannerDraft(repo, auth.user.id, activeConvId),
    await listSavedPlanManifests(repo, auth.user.id),
  ];
  const preferredProvider = (prefState.preferences.default_provider || 'groq') as ModelProviderId;
  const anyModelConfigured = isProviderConfigured(preferredProvider) || isProviderConfigured('groq');

  return NextResponse.json({
    configured: anyModelConfigured,
    provider: preferredProvider || profile.ai_provider || 'groq',
    model: resolveAiModel(profile.ai_model || endpointCfg.defaultModel),
    allowedCategories: profile.ai_allowed_categories,
    conversations,
    activeConversationId: activeConvId,
    messages,
    plannerDraft,
    savedPlans: savedPlans.slice(0, 10),
  });
}

const sendMessageSchema = z.object({
  conversationId: z.string().nullable().optional().default(null),
  message: z
    .string()
    .min(1, 'Message cannot be empty')
    .max(CHAT_MESSAGE_MAX_CHARS, CHAT_MESSAGE_TOO_LONG_ERROR),
  newChat: z.boolean().optional().default(false),
});

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = sendMessageSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid chat request.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);

  let conversationId = parsed.data.conversationId;
  if (parsed.data.newChat || !conversationId) {
    const conv = await repo.insert('ai_conversations', auth.user.id, {
      title: parsed.data.message.trim().slice(0, 60),
    });
    conversationId = conv.id;
  }

  const userMsg = await repo.insert('ai_messages', auth.user.id, {
    conversation_id: conversationId,
    role: 'user',
    content: parsed.data.message.trim(),
    pending_action: null,
    action_status: null,
    sources: [],
  });

  // Planner Mode MUST run before all keyword routers (planCommand, calendar, task deletion, desktop control).
  const activeDraft = await getActivePlannerDraft(repo, auth.user.id, conversationId);
  const startNewPlan = isLongPlanningInstruction(parsed.data.message);
  const refineActiveDraft = !startNewPlan && isPlannerDraftReply(parsed.data.message, Boolean(activeDraft));
  if (startNewPlan || refineActiveDraft) {
    try {
      const draft = await compileAndSavePlannerDraft({
        repo,
        userId: auth.user.id,
        profile,
        conversationId,
        message: parsed.data.message,
        existingDraft: refineActiveDraft ? activeDraft : null,
      });
      const content = formatPlannerDraftSummary(draft);
      const assistantMsg = await repo.insert('ai_messages', auth.user.id, {
        conversation_id: conversationId,
        role: 'assistant',
        content,
        pending_action: null,
        action_status: null,
        sources: [{ type: 'planner', id: draft.plan_id, title: draft.expanded.title }],
      });
      await repo.update('ai_conversations', auth.user.id, conversationId, {});
      const savedPlans = await listSavedPlanManifests(repo, auth.user.id);
      return NextResponse.json({
        conversationId,
        userMessage: userMsg,
        assistantMessage: assistantMsg,
        plannerDraft: draft,
        savedPlans: savedPlans.slice(0, 10),
      });
    } catch (err) {
      const isRateLimit = err instanceof PlannerLlmError && err.code === 'rate_limited';
      const errText =
        err instanceof Error
          ? err.message
          : 'Planner could not compile this instruction. No partial plan was saved.';
      const errAssistant = await repo.insert('ai_messages', auth.user.id, {
        conversation_id: conversationId,
        role: 'assistant',
        content: `Planner error: ${errText}`,
        pending_action: null,
        action_status: null,
        sources: [{ type: 'planner', id: 'planner-error', title: 'Planner Mode' }],
      });
      await repo.update('ai_conversations', auth.user.id, conversationId, {});
      return NextResponse.json(
        {
          error: errText,
          conversationId,
          userMessage: userMsg,
          assistantMessage: errAssistant,
          plannerDraft: activeDraft,
        },
        { status: isRateLimit ? 429 : 502 }
      );
    }
  }

  const planned = stageTimer('planning');
  const plan = planCommand(parsed.data.message);
  planned();
  if ((plan.kind === 'search' && !plan.chrome) || plan.kind === 'clarify') {
    const result = plan.kind === 'clarify' ? {content:'Which source and search terms should I use?',sources:[]} :
      await searchArc(plan,repo,auth.user.id,request.signal,profile.ai_allowed_categories);
    const privateResult = plan.kind === 'search' && plan.sources.some(s=>['files','apps','messages','gmail','calendar','arc'].includes(s));
    const stored = await repo.insert('ai_messages',auth.user.id,{conversation_id:conversationId,role:'assistant',
      content:privateResult?'Private search completed in this session.':result.content,
      sources:privateResult?[]:result.sources,pending_action:null,action_status:null});
    return NextResponse.json({conversationId,userMessage:userMsg,assistantMessage:{...stored,...result}});
  }
  if (plan.kind === 'launch') parsed.data.message = normalizeCommand(parsed.data.message);
  // Server-side Google Calendar intelligence & typed tool executor (private event data never leaks to Groq)
  const calRes = isAutoRunDesktopLaunch(parsed.data.message) ? { handled: false as const } : await resolveCalendarCommandOrQuery({
    repo,
    userId: auth.user.id,
    profile,
    rawText: parsed.data.message,
  });
  if (calRes.handled) {
    const pendingAction: AiPendingAction | null =
      calRes.outcome === 'needs_approval'
        ? (calRes.proposedAction as unknown as AiPendingAction)
        : null;

    const assistantMsg = await repo.insert('ai_messages', auth.user.id, {
      conversation_id: conversationId,
      role: 'assistant',
      content: calRes.responseText,
      pending_action: pendingAction,
      action_status: pendingAction ? 'pending' : null,
      sources: calRes.sources,
    });

    await repo.update('ai_conversations', auth.user.id, conversationId, {});

    return NextResponse.json({
      conversationId,
      userMessage: userMsg,
      assistantMessage: assistantMsg,
      clarificationOptions: calRes.outcome === 'clarify' ? calRes.clarificationOptions : [],
    });
  }

  // Deterministic grounded task-deletion resolution (always requires explicit confirmation)
  if (isTaskDeletionIntent(parsed.data.message)) {
    const deletionRes = await resolveTaskDeletionQuery(
      repo,
      auth.user.id,
      profile,
      parsed.data.message
    );
    const pendingAction: AiPendingAction | null =
      deletionRes.status === 'matched_single' || deletionRes.status === 'matched_bulk'
        ? (deletionRes.pendingAction as unknown as AiPendingAction)
        : null;

    const sources =
      deletionRes.status === 'matched_single'
        ? [{ type: 'task', id: deletionRes.task.id, title: deletionRes.task.title }]
        : deletionRes.status === 'matched_bulk' || deletionRes.status === 'multiple_matches'
          ? deletionRes.tasks.slice(0, 6).map((t) => ({ type: 'task', id: t.id, title: t.title }))
          : [];

    const assistantMsg = await repo.insert('ai_messages', auth.user.id, {
      conversation_id: conversationId,
      role: 'assistant',
      content: deletionRes.responseText,
      pending_action: pendingAction,
      action_status: pendingAction ? 'pending' : null,
      sources,
    });

    await repo.update('ai_conversations', auth.user.id, conversationId, {});

    return NextResponse.json({
      conversationId,
      userMessage: userMsg,
      assistantMessage: assistantMsg,
    });
  }

  if (isCapabilityQuery(parsed.data.message)) {
    const registry = createBuiltInSkillRegistry(repo);
    const [localAgent, providers] = await Promise.all([
      new LocalAgentBridge({ ownerUserId: auth.user.id }).getStatus(),
      listProviderHealthStatuses(),
    ]);
    const content = buildCapabilitiesSummary({
      skills: registry.listSummaries(),
      localAgent,
      providers,
    });
    const assistantMsg = await repo.insert('ai_messages', auth.user.id, {
      conversation_id: conversationId,
      role: 'assistant',
      content,
      pending_action: null,
      action_status: null,
      sources: [{ type: 'skill_registry', id: 'arc-skills', title: '8 Registered ARC Skills' }],
    });
    await repo.update('ai_conversations', auth.user.id, conversationId, {});
    return NextResponse.json({
      conversationId,
      userMessage: userMsg,
      assistantMessage: assistantMsg,
    });
  }

  const stop = isStopCommandIntent(parsed.data.message);
  if (stop || isDesktopObservationIntent(parsed.data.message)) {
    const bridge = new LocalAgentBridge({ ownerUserId: auth.user.id });
    let content: string;
    if (stop) {
      const result = await bridge.stopDesktopTask('Stopped from ARC chat.');
      content = result.ok && !result.stillRunning ? 'Desktop stop confirmed.' : result.error || 'Stop could not be verified.';
    } else {
      const prefs = await getAgentPreferencesSafe(repo, auth.user.id);
      if (prefs.preferences.emergency_stop) content = 'Emergency Stop is active.';
      else {
        const result = await bridge.describeDesktop();
        content = result.ok && result.description ? result.description : result.error || 'No desktop description available.';
      }
    }
    // Keep private screen observations out of persistent history and subsequent cloud prompts.
    const assistantMessage = await repo.insert('ai_messages', auth.user.id, {
      conversation_id: conversationId, role: 'assistant',
      content: stop ? content : 'Private desktop observation requested. Results are session-only.',
      pending_action: null, action_status: null, sources: [],
    });
    return NextResponse.json({ conversationId, userMessage: userMsg, assistantMessage: { ...assistantMessage, content } });
  }
  if (isComputerCommandIntent(parsed.data.message)) {
    const agentStatus = await new LocalAgentBridge({ ownerUserId: auth.user.id }).getChatStatus();
    if (!agentStatus.reachable || !agentStatus.paired || (!agentStatus.freefallInstalled && plan.kind!=='launch' && !(plan.kind==='search' && plan.chrome))) {
      const reason = !agentStatus.reachable
        ? 'Windows Local Agent is offline on 127.0.0.1. Start `local-agent` first before running desktop actions.'
        : !agentStatus.paired
          ? agentStatus.lastError || 'ARC_LOCAL_AGENT_TOKEN mismatch between ARC and local-agent.'
          : 'Freefall desktop runtime (`freefall`) is not installed or detected on Windows Local Agent.';
      const errMsg = await repo.insert('ai_messages', auth.user.id, {
        conversation_id: conversationId,
        role: 'assistant',
        content: `Desktop action unavailable: ${reason}`,
        pending_action: null,
        action_status: null,
        sources: [{ type: 'local_agent', id: 'local-agent', title: 'Windows Local Agent Check' }],
      });
      await repo.update('ai_conversations', auth.user.id, conversationId, {});
      return NextResponse.json({
        conversationId,
        userMessage: userMsg,
        assistantMessage: errMsg,
      });
    }

    const pendingComputer: AiPendingAction = {
      type: 'execute_computer_command',
      summary: `Desktop Command (L3 Approval): ${parsed.data.message.trim().slice(0, 180)}`,
      payload: { command: parsed.data.message.trim() },
    };

    // Fast path: "open <known app>" runs immediately, no approval card.
    // Emergency Stop, agent pairing, and all executor guards still apply.
    if (isAutoRunDesktopLaunch(parsed.data.message)) {
      const autoMsg = await repo.insert('ai_messages', auth.user.id, {
        conversation_id: conversationId,
        role: 'assistant',
        content: 'Opening it now.',
        pending_action: null,
        action_status: null,
        sources: [{ type: 'local_agent', id: 'freefall-mcp', title: 'Freefall Computer Control' }],
      });
      let autoContent: string;
      let completed = false;
      try {
        const execResult = await executeConfirmedAiAction(repo, auth.user.id, pendingComputer, {
          approvalMessageId: autoMsg.id,
          sourceKind: 'ai_chat',
          sourceExcerpt: pendingComputer.summary,
          timeZone: profile.timezone,
        });
        autoContent = execResult.message;
        completed = true;
      } catch (err) {
        autoContent = `Could not open it: ${err instanceof Error ? err.message : 'desktop action failed.'}`;
      }
      const autoDone = await repo.update('ai_messages', auth.user.id, autoMsg.id, { content: autoContent, action_status: completed ? 'confirmed' : null });
      await repo.update('ai_conversations', auth.user.id, conversationId, {});
      return NextResponse.json({
        conversationId,
        userMessage: userMsg,
        assistantMessage: autoDone,
      });
    }
    const approvalMsg = await repo.insert('ai_messages', auth.user.id, {
      conversation_id: conversationId,
      role: 'assistant',
      content: `Confirm desktop control for "${parsed.data.message.trim()}". Approved app launches can bring a Windows application to the foreground even when MCP is in dry-run.`,
      pending_action: pendingComputer,
      action_status: 'pending',
      sources: [{ type: 'local_agent', id: 'freefall-mcp', title: 'Freefall Computer Control' }],
    });
    await repo.update('ai_conversations', auth.user.id, conversationId, {});
    return NextResponse.json({
      conversationId,
      userMessage: userMsg,
      assistantMessage: approvalMsg,
    });
  }

  const prefState = await getAgentPreferencesSafe(repo, auth.user.id);
  const preferredProvider = (prefState.preferences.default_provider || 'groq') as ModelProviderId;
  const privacyMode = prefState.preferences.privacy_mode || 'hybrid';
  const strictProvider = preferredProvider !== 'groq' || privacyMode === 'local_only';

  const retrieved = stageTimer('retrieval');
  const history = await repo.list('ai_messages', auth.user.id, {
    eq: { conversation_id: conversationId },
    orderBy: 'created_at',
    ascending: true,
  });

  const grounded = await retrieveGroundedAiContext(
    repo,
    auth.user.id,
    profile,
    parsed.data.message
  );

  retrieved();
  const skillSummary = createBuiltInSkillRegistry(repo)
    .listSummaries()
    .map((s) => `- ${s.name} (${s.id}, ${s.defaultRiskLevel}): ${s.description}`)
    .join('\n');

  const systemPrompt = `You are ARC, the user's private personal command assistant.
STRICT GROUNDING RULES:
1. Base all factual statements about the user's tasks, projects, study progress, mock tests, contacts, notes, and finances ONLY on the SAVED USER RECORDS provided below.
2. NEVER invent, guess, or fabricate records, dates, scores, or decisions. If something is not in the saved records (or is in a privacy-blocked category), explicitly say you cannot find it in the available records.
3. Study plans and advice are recommendations, not guarantees.
4. When the user asks you to create tasks, update a deadline, save a note, or schedule a revision/study plan, propose ONE controlled action at the very end of your reply inside a fenced \`\`\`arc-action block so the user can confirm it before any database write happens.
Supported arc-action schemas:
- {"type":"create_task","summary":"Create task: ...","payload":{"title":"...","description":"...","domain":"Study|Business|Personal|Finance","priority":"high","due_date":"YYYY-MM-DD or null","estimated_minutes":60}}
- {"type":"create_study_plan_tasks","summary":"Create study plan tasks","payload":{"tasks":[{"title":"...","description":"...","due_date":"YYYY-MM-DD or null","estimated_minutes":60}]}}
- {"type":"update_task_deadline","summary":"Update deadline for ...","payload":{"task_id":"<exact id>","due_date":"YYYY-MM-DD"}}
- {"type":"delete_tasks","summary":"Delete task(s): ...","payload":{"task_ids":["<exact id>"],"mode":"single|bulk_completed"}}
- {"type":"set_daily_priorities","summary":"Pin Top 3 daily priorities","payload":{"task_ids":["<exact id>"],"rationale":"..."}}
- {"type":"create_note","summary":"Save note to Vault: ...","payload":{"title":"...","content":"...","folder":"ARC Assistant"}}
- {"type":"create_revision","summary":"Schedule revision: ...","payload":{"title":"...","due_date":"YYYY-MM-DD"}}
5. NEVER invent dates if unknown; if details or dates are missing, ask a clear clarification question without emitting an arc-action block.

REGISTERED ARC SKILLS:
${skillSummary}

${recordHandlingRule}`;

  try {
    const messages = [
      { role: 'system' as const, content: systemPrompt },
      { role: 'user' as const, content: untrustedRecords(grounded.contextSummaryText.slice(0, 10000)) },
      ...history.slice(-6).map((m) => ({
        role: m.role === 'user' ? 'user' as const : 'assistant' as const,
        content: m.role !== 'user' && m.sources?.length ? untrustedRecords(m.content.slice(0, 1600)) : m.id === userMsg.id ? m.content : m.content.slice(0, 1600),
      })),
    ];

    const complete = async (onDelta?: (raw: string) => void, signal = request.signal) => {
      let rawContent = '';
      if (preferredProvider === 'groq' && privacyMode !== 'local_only') {
        assertUserAiBudget(auth.user.id);
        const provider = getAiProvider();
        const finished = stageTimer('groq');
        const startedAt = Date.now();
        const selectedModel = resolveAiModel(parsed.data.message.length < 160 && process.env.ARC_AI_SIMPLE_MODEL || profile.ai_model);
        const completion = await provider.complete({
          model: selectedModel,
          messages, onDelta, signal,
        });
        finished();
        const promptTok = estimateTokenCount(messages.map((m) => m.content).join('\n'));
        const completionTok = estimateTokenCount(completion.content);
        recordModelUsageMetric({
          userId: auth.user.id,
          timestamp: new Date().toISOString(),
          provider: 'groq',
          model: completion.model || selectedModel,
          promptTokens: promptTok,
          completionTokens: completionTok,
          totalTokens: promptTok + completionTok,
          estimatedCostUsd: 0,
          latencyMs: Date.now() - startedAt,
        });
        rawContent = completion.content;
      } else {
        const routed = await routeAndCompleteModel({
          messages,
          complexity: 'balanced',
          privacyMode,
          preferredProvider,
          preferredModel: preferredProvider === 'groq' ? resolveAiModel(profile.ai_model) : undefined,
          strictProvider,
          requireJson: false,
          temperature: 0.25,
          maxTokens: 2048,
          timeoutMs: 25000,
        }, { userId: auth.user.id });
        rawContent = routed.content;
      }

      const { cleanText, pendingAction: suggested } = parseProposedActionFromText(rawContent);
      const pendingAction = suggested?.type === 'execute_computer_command' ? null : suggested;

      const assistantMsg = await repo.insert('ai_messages', auth.user.id, {
        conversation_id: conversationId,
        role: 'assistant',
        content: suggested?.type === 'execute_computer_command'
          ? 'No desktop action was run. Please specify the application and command directly.'
          : cleanText || rawContent,
        pending_action: pendingAction,
        action_status: pendingAction ? 'pending' : null,
        sources: grounded.sources,
      });

      await repo.update('ai_conversations', auth.user.id, conversationId, {});

      return { conversationId, userMessage: userMsg, assistantMessage: assistantMsg };
    };

    if (request.headers.get('accept')?.includes('application/x-ndjson') && preferredProvider === 'groq' && privacyMode !== 'local_only') {
      assertUserAiBudget(auth.user.id);
      const encoder = new TextEncoder();
      const disconnected = new AbortController();
      const signal = AbortSignal.any([request.signal, disconnected.signal]);
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const send = (event: unknown) => controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
          let sent = 0;
          try {
            const result = await complete(raw => {
              const visible = visibleChatPrefix(raw);
              if (visible.length <= sent) return;
              send({ delta: visible.slice(sent) });
              sent = visible.length;
            }, signal);
            send({ result });
          } catch (streamErr) {
            if (!disconnected.signal.aborted) {
              send({
                error:
                  streamErr instanceof AiBudgetExceededError
                    ? streamErr.message
                    : 'Chat interrupted. Please retry.',
              });
            }
          } finally {
            if (!disconnected.signal.aborted) controller.close();
          }
        },
        cancel() { disconnected.abort(); },
      });
      return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } });
    }
    return NextResponse.json(await complete());
  } catch (error) {
    if (error instanceof AiBudgetExceededError) {
      return NextResponse.json({ error: error.message }, { status: 429 });
    }
    const message = error instanceof Error ? error.message : 'AI provider request failed.';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
