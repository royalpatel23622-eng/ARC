import { getAiEndpointConfig, resolveAiModel } from '@/lib/config';
import {
  AiBudgetExceededError,
  assertUserAiBudget,
  estimateTokenCount,
  recordModelUsageMetric,
} from '@/models/router';
import { stripReasoningMarkup } from '@/lib/ai/provider';
import { plannerSpecSchema, type PlannerSpec } from '@/lib/planner/spec';
import type { Chapter, Exam, Subject } from '@/lib/types';

export type PlannerLlmErrorCode =
  | 'unconfigured'
  | 'rate_limited'
  | 'truncated'
  | 'invalid_json'
  | 'schema_invalid'
  | 'provider_error';

export class PlannerLlmError extends Error {
  readonly code: PlannerLlmErrorCode;
  readonly retryAfterSeconds: number | null;

  constructor(code: PlannerLlmErrorCode, message: string, retryAfterSeconds: number | null = null) {
    super(message);
    this.name = 'PlannerLlmError';
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface PlannerContextSnapshot {
  todayDate: string;
  timezone: string;
  dailyStudyGoalMinutes: number;
  exams: Exam[];
  subjects: Subject[];
  chapters: Chapter[];
}

export function buildCompactPlannerContext(ctx: PlannerContextSnapshot): string {
  const examsText =
    ctx.exams.length === 0
      ? 'None'
      : ctx.exams
          .map((e) => `${e.name} (date:${e.exam_date || 'unset'}, target:${e.target_score ?? 'unset'})`)
          .join('; ');

  const subjById = new Map(ctx.subjects.map((s) => [s.id, s.name]));
  const subjectsText =
    ctx.subjects.length === 0
      ? 'None'
      : ctx.subjects.map((s) => `${s.name}${s.code ? ` (${s.code})` : ''}`).join(', ');

  const chaptersText =
    ctx.chapters.length === 0
      ? 'None'
      : ctx.chapters
          .slice(0, 120)
          .map((c) => `${subjById.get(c.subject_id) || 'General'}: ${c.name} [${c.status}]`)
          .join('\n');

  return [
    `Today: ${ctx.todayDate}`,
    `User timezone: ${ctx.timezone}`,
    `Current daily_study_goal_minutes: ${ctx.dailyStudyGoalMinutes}`,
    `Existing exams: ${examsText}`,
    `Existing subjects (REUSE exact names when matching): ${subjectsText}`,
    `Existing chapters (REUSE exact names when matching):\n${chaptersText}`,
  ].join('\n');
}

const PLANNER_SYSTEM_PROMPT = `You are ARC Planner Spec Compiler.
Your ONLY job is to convert the user's long study/preparation instruction (and any follow-up answers) into a COMPACT JSON plan specification matching the schema below.

CRITICAL RULES:
1. DO NOT expand every day into individual tasks. Emit compact \`templates\` + \`date_overrides\` + \`assignments\` + \`mocks\` + \`revision_rule\`. Deterministic TypeScript expands every day from your spec.
2. Output strictly valid JSON (no markdown fences, no extra prose).
3. Dates MUST be real \`YYYY-MM-DD\` strings. Times MUST be 24-hour \`HH:MM\` strings.
4. Time blocks inside each template MUST NOT overlap and MUST have \`end_time > start_time\`.
5. Reuse exact existing subject and chapter names from EXISTING USER RECORDS whenever they match.
6. NEVER invent mock test scores or mistake-based revisions. Planned mocks go in \`mocks\`, and \`revision_rule.include_mistakes_on_log_only\` stays \`true\`.
7. If any chapter's status is missing/ambiguous in the instruction (for example, whether a chapter is completed, in_progress, not_started, or intentionally skipped), mark it \`status: "unknown"\` AND add ONE consolidated question to \`open_questions\`. Never invent statuses!
8. If the user asks for something that cannot be stored as a normal task/revision/chapter (e.g., future mistake revisions, special notification reminders), note it in \`unsupported_items\`.
9. Respect hard constraints such as \`no_new_chapters_from\` (YYYY-MM-DD) and \`daily_study_goal_minutes\`.
10. Keep JSON concise so it fits cleanly without truncation.

JSON SCHEMA SHAPE:
{
  "title": string,
  "summary": string,
  "exam": { "name": string, "preset_type": string, "exam_date": "YYYY-MM-DD"|null, "target_score": number|null, "max_score": number|null, "notes": string } | null,
  "date_range": { "start_date": "YYYY-MM-DD", "end_date": "YYYY-MM-DD" },
  "timezone": "Asia/Kolkata",
  "daily_study_goal_minutes": number | null,
  "constraints": {
    "no_new_chapters_from": "YYYY-MM-DD" | null,
    "max_daily_minutes": number | null,
    "buffer_minutes_between_blocks": number,
    "avoid_dates": ["YYYY-MM-DD"],
    "notes": [string]
  },
  "briefings": { "morning_time": "HH:MM"|null, "nightly_time": "HH:MM"|null } | null,
  "subjects": [{ "name": string, "code": string, "color": "#FF6D1F", "target_hours": number }],
  "chapters": [{ "subject": string, "name": string, "status": "not_started"|"in_progress"|"completed"|"needs_revision"|"skipped"|"unknown", "confidence": 1..5|null, "notes": string }],
  "templates": [{
    "id": string,
    "label": string,
    "applies_to": "default"|"weekday"|"weekend"|"mock_day"|"revision_day"|"custom",
    "blocks": [{ "start_time": "HH:MM", "end_time": "HH:MM", "title": string, "kind": "study"|"practice"|"revision"|"mock"|"analysis"|"buffer"|"break", "subject": string|null, "priority": "low"|"medium"|"high"|"urgent", "notes": string }]
  }],
  "date_overrides": [{ "date": "YYYY-MM-DD", "template_id": string|null, "blocks": [...]?, "notes": string }],
  "assignments": [{ "date": "YYYY-MM-DD", "subject": string, "chapter": string, "kind": "new_chapter"|"practice"|"revision"|"backlog", "slot_hint": string|null, "notes": string }],
  "mocks": [{ "date": "YYYY-MM-DD", "name": string, "start_time": "HH:MM"|null, "end_time": "HH:MM"|null, "analysis_start_time": "HH:MM"|null, "analysis_end_time": "HH:MM"|null, "max_marks": number|null, "duration_minutes": number|null, "syllabus": string }],
  "revision_rule": { "intervals_days": [1,3,7], "include_new_chapters": true, "include_mocks": false, "include_mistakes_on_log_only": true, "title_prefix": "Revise" },
  "open_questions": [{ "id": string, "question": string, "field": string, "options": [string], "reason": string }],
  "unsupported_items": [string]
}`;

export function extractJsonFromModelText(raw: string): string {
  const cleaned = stripReasoningMarkup(raw).trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return cleaned.slice(firstBrace, lastBrace + 1);
  }
  return cleaned;
}

export interface CompileSpecParams {
  userId?: string;
  instruction: string;
  context: PlannerContextSnapshot;
  existingSpec?: PlannerSpec | null;
  followUpMessage?: string | null;
  maxAttempts?: number;
  sleepMs?: (ms: number) => Promise<void>;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export interface CompileSpecResult {
  spec: PlannerSpec;
  model: string;
  attempts: number;
}

const GROQ_PLANNER_FALLBACK_MODELS = [
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'qwen/qwen3.8-27b',
] as const;

export function parseRetryAfterSeconds(
  retryAfterHeader: string | null,
  errorBody: string,
  fallbackSeconds: number
): number {
  const parsedHeader = retryAfterHeader ? Number(retryAfterHeader) : NaN;
  if (Number.isFinite(parsedHeader) && parsedHeader > 0) {
    return Math.min(Math.ceil(parsedHeader), 20);
  }
  const secMatch = errorBody.match(/try again in\s+(\d+(?:\.\d+)?)\s*s\b/i);
  if (secMatch?.[1]) {
    const val = Number(secMatch[1]);
    if (Number.isFinite(val) && val > 0) return Math.min(Math.ceil(val), 20);
  }
  const msMatch = errorBody.match(/try again in\s+(\d+(?:\.\d+)?)\s*ms\b/i);
  if (msMatch?.[1]) {
    const val = Number(msMatch[1]) / 1000;
    if (Number.isFinite(val) && val > 0) return Math.min(Math.max(1, Math.ceil(val)), 20);
  }
  return fallbackSeconds;
}

export function computePlannerMaxTokens(params: {
  isGroq: boolean;
  promptTokensEstimate: number;
}): number {
  if (!params.isGroq) return 8192;
  // Groq free-tier models have an 8,000 TPM ceiling; keep prompt + completion reserve comfortably below it.
  const GROQ_SAFE_TPM_BUDGET = 7400;
  return Math.max(1536, Math.min(4096, GROQ_SAFE_TPM_BUDGET - Math.max(0, params.promptTokensEstimate)));
}

export function buildPlannerModelCandidates(primaryModel: string, isGroq: boolean): string[] {
  if (!isGroq) return [primaryModel];
  const ordered = [primaryModel, ...GROQ_PLANNER_FALLBACK_MODELS];
  return [...new Set(ordered.filter(Boolean))];
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function compilePlannerSpecWithRetry(
  params: CompileSpecParams
): Promise<CompileSpecResult> {
  const cfg = getAiEndpointConfig();
  if (!cfg.apiKey) {
    throw new PlannerLlmError(
      'unconfigured',
      'AI provider API key (GROQ_API_KEY) is not configured on the server. Add it in .env.local before using Planner Mode.'
    );
  }

  const primaryModel = resolveAiModel(process.env.ARC_AI_MODEL);
  const isGroq = cfg.baseUrl.includes('groq.com');
  const modelCandidates = buildPlannerModelCandidates(primaryModel, isGroq);
  const fetchFn = params.fetchImpl || fetch;
  const sleep = params.sleepMs || defaultSleep;
  const maxAttempts = Math.max(1, Math.min(4, params.maxAttempts ?? 3));

  const userParts: string[] = [
    'EXISTING USER RECORDS:',
    buildCompactPlannerContext(params.context),
  ];

  if (params.existingSpec && params.followUpMessage) {
    userParts.push(
      '',
      'CURRENT DRAFT SPEC (preserve unchanged fields and update only what the user answered/requested):',
      JSON.stringify(params.existingSpec),
      '',
      'USER FOLLOW-UP / CLARIFICATION REPLY:',
      params.followUpMessage
    );
  } else {
    userParts.push('', 'PLANNING INSTRUCTION:', params.instruction);
  }

  const baseMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: PLANNER_SYSTEM_PROMPT },
    { role: 'user', content: userParts.join('\n') },
  ];

  let lastError: PlannerLlmError | null = null;
  const messages = [...baseMessages];
  let modelIdx = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const model = modelCandidates[modelIdx] || primaryModel;
    try {
      assertUserAiBudget(params.userId);
    } catch (budgetErr) {
      if (budgetErr instanceof AiBudgetExceededError) {
        throw new PlannerLlmError('provider_error', budgetErr.message);
      }
      throw budgetErr;
    }
    const usesMaxCompletionTokens = isGroq || model.includes('gpt-oss');
    const promptTokensEstimate = estimateTokenCount(messages.map((m) => m.content).join('\n'));
    const maxOutputTokens = computePlannerMaxTokens({
      isGroq,
      promptTokensEstimate,
    });

    const payload: Record<string, unknown> = {
      model,
      messages,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      ...(usesMaxCompletionTokens
        ? { max_completion_tokens: maxOutputTokens }
        : { max_tokens: maxOutputTokens }),
    };

    let res: Response;
    try {
      res = await fetchFn(`${cfg.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: params.signal,
      });
    } catch (err) {
      lastError = new PlannerLlmError(
        'provider_error',
        `Could not reach AI provider: ${err instanceof Error ? err.message : 'network error'}`
      );
      if (attempt < maxAttempts) {
        await sleep(800 * attempt);
        continue;
      }
      throw lastError;
    }

    if (res.status === 429) {
      const errBody = await res.text().catch(() => '');
      const waitSec = parseRetryAfterSeconds(
        res.headers.get('retry-after'),
        errBody,
        attempt * 2
      );
      lastError = new PlannerLlmError(
        'rate_limited',
        `Groq rate limit reached (HTTP 429). Please wait about ${waitSec}s and retry — your draft was not overwritten.`,
        waitSec
      );
      if (attempt < maxAttempts) {
        // Rotate to the next Groq model's independent TPM bucket immediately when available
        if (modelIdx < modelCandidates.length - 1) {
          modelIdx += 1;
          await sleep(200);
        } else {
          await sleep(waitSec * 1000);
        }
        continue;
      }
      throw lastError;
    }

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      lastError = new PlannerLlmError(
        'provider_error',
        `AI provider error (${res.status}): ${errBody.slice(0, 220)}`
      );
      if (res.status >= 500 && attempt < maxAttempts) {
        await sleep(800 * attempt);
        continue;
      }
      throw lastError;
    }

    const data = (await res.json()) as {
      choices?: Array<{
        finish_reason?: string | null;
        message?: { content?: string | null };
      }>;
      model?: string;
    };

    const choice = data.choices?.[0];
    const finishReason = choice?.finish_reason || '';
    const rawContent = choice?.message?.content || '';
    const pTok = estimateTokenCount(messages.map((m) => m.content).join('\n'));
    const cTok = estimateTokenCount(rawContent);
    recordModelUsageMetric({
      userId: params.userId,
      timestamp: new Date().toISOString(),
      provider: 'groq',
      model: data.model || model,
      promptTokens: pTok,
      completionTokens: cTok,
      totalTokens: pTok + cTok,
      estimatedCostUsd: 0,
      latencyMs: 0,
    });

    if (finishReason === 'length') {
      lastError = new PlannerLlmError(
        'truncated',
        'The planner JSON response was truncated before finishing. Keeping templates compact and retrying usually resolves this; no partial plan was saved.'
      );
      if (attempt < maxAttempts) {
        messages.push({
          role: 'user',
          content:
            'Your previous JSON output was truncated (finish_reason=length). Return a MUCH MORE COMPACT valid JSON spec reusing fewer templates and concise notes so nothing is truncated.',
        });
        continue;
      }
      throw lastError;
    }

    const jsonText = extractJsonFromModelText(rawContent);
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(jsonText);
    } catch {
      lastError = new PlannerLlmError(
        'invalid_json',
        'The AI model returned invalid JSON for the planner spec. No partial plan was saved.'
      );
      if (attempt < maxAttempts) {
        messages.push({
          role: 'user',
          content:
            'Your previous reply was not valid JSON. Return ONLY a single valid JSON object matching the schema.',
        });
        continue;
      }
      throw lastError;
    }

    const validated = plannerSpecSchema.safeParse(parsedJson);
    if (!validated.success) {
      const issues = validated.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
        .join('; ');
      lastError = new PlannerLlmError(
        'schema_invalid',
        `The generated plan spec failed validation (${issues}). No partial plan was saved.`
      );
      if (attempt < maxAttempts) {
        messages.push({
          role: 'user',
          content: `Your JSON failed schema validation: ${issues}. Fix those fields and return the complete valid JSON object.`,
        });
        continue;
      }
      throw lastError;
    }

    return {
      spec: validated.data,
      model: data.model || model,
      attempts: attempt,
    };
  }

  throw (
    lastError ||
    new PlannerLlmError('provider_error', 'Planner compilation failed without returning a valid spec.')
  );
}
