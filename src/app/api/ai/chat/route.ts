import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getAiEndpointConfig, isAiConfigured, resolveAiModel } from '@/lib/config';
import { getRepository } from '@/lib/db';
import { parseProposedActionFromText } from '@/lib/ai/actions';
import { retrieveGroundedAiContext } from '@/lib/ai/context';
import { getAiProvider } from '@/lib/ai/provider';
import {
  isCalendarIntent,
  resolveCalendarCommandOrQuery,
} from '@/lib/ai/calendar-intelligence';
import {
  isTaskDeletionIntent,
  resolveTaskDeletionQuery,
} from '@/lib/ai/task-deletion';
import type { AiPendingAction } from '@/lib/types';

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

  const endpointCfg = getAiEndpointConfig();

  return NextResponse.json({
    configured: isAiConfigured(),
    provider: profile.ai_provider || 'groq',
    model: resolveAiModel(profile.ai_model || endpointCfg.defaultModel),
    allowedCategories: profile.ai_allowed_categories,
    conversations,
    activeConversationId: activeConvId,
    messages,
  });
}

const sendMessageSchema = z.object({
  conversationId: z.string().nullable().optional().default(null),
  message: z.string().min(1, 'Message cannot be empty').max(4000),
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

  // Deterministic Google Calendar intelligence (privacy boundary: NEVER forwarded to Groq)
  if (isCalendarIntent(parsed.data.message)) {
    const calRes = await resolveCalendarCommandOrQuery({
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

  if (!isAiConfigured()) {
    const offlineMsg = await repo.insert('ai_messages', auth.user.id, {
      conversation_id: conversationId,
      role: 'assistant',
      content:
        'General AI provider credentials (GROQ_API_KEY) are not configured. You can still ask ARC about your Google Calendar schedule, free slots, conflicts, or schedule/update/delete events deterministically.',
      pending_action: null,
      action_status: null,
      sources: [],
    });
    return NextResponse.json({
      conversationId,
      userMessage: userMsg,
      assistantMessage: offlineMsg,
    });
  }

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

SAVED USER RECORDS:
${grounded.contextSummaryText}`;

  try {
    const provider = getAiProvider();
    const completion = await provider.complete({
      model: resolveAiModel(profile.ai_model),
      messages: [
        { role: 'system', content: systemPrompt },
        ...history.slice(-10).map((m) => ({
          role: m.role as 'user' | 'assistant' | 'system',
          content: m.content,
        })),
      ],
    });

    const { cleanText, pendingAction } = parseProposedActionFromText(completion.content);

    const assistantMsg = await repo.insert('ai_messages', auth.user.id, {
      conversation_id: conversationId,
      role: 'assistant',
      content: cleanText || completion.content,
      pending_action: pendingAction,
      action_status: pendingAction ? 'pending' : null,
      sources: grounded.sources,
    });

    await repo.update('ai_conversations', auth.user.id, conversationId, {});

    return NextResponse.json({
      conversationId,
      userMessage: userMsg,
      assistantMessage: assistantMsg,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'AI provider request failed.';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
