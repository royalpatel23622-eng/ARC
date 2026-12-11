import type { AiPendingAction } from '@/lib/types';
import { cleanTextForSpeech } from '@/lib/ai/speech-cleaner';

export const APPROVAL_WINDOW_MS = 25_000;
export const DUPLICATE_VOICE_WINDOW_MS = 2_500;

export interface SpeechResultItemLike {
  isFinal?: boolean;
  0?: { transcript?: string };
}

export interface SpeechTranscriptExtraction {
  interimText: string;
  finalText: string;
  hasFinal: boolean;
}

/**
 * Separates final recognized segments from interim segments cleanly so partial transcripts
 * are only used for live captions and NEVER trigger automatic command or approval execution.
 */
export function extractSpeechTranscripts(
  results: ArrayLike<SpeechResultItemLike>
): SpeechTranscriptExtraction {
  const finalParts: string[] = [];
  const interimParts: string[] = [];

  for (let i = 0; i < results.length; i += 1) {
    const item = results[i];
    const spoken = (item?.[0]?.transcript || '').trim();
    if (!spoken) continue;
    if (item?.isFinal) {
      finalParts.push(spoken);
    } else {
      interimParts.push(spoken);
    }
  }

  const finalText = finalParts.join(' ').replace(/\s+/g, ' ').trim();
  const interimText = interimParts.join(' ').replace(/\s+/g, ' ').trim();

  return {
    finalText,
    interimText,
    hasFinal: finalText.length > 0,
  };
}

/**
 * Prevents duplicate command submissions from repeated Web Speech onresult / onend events
 * or concurrent network requests.
 */
export function canSubmitVoiceTranscript(params: {
  transcript: string;
  isFinal: boolean;
  inFlight: boolean;
  lastSubmittedText: string;
  lastSubmittedAtMs: number;
  nowMs?: number;
}): boolean {
  if (!params.isFinal || params.inFlight) return false;
  const normalized = params.transcript.trim().toLowerCase();
  if (!normalized) return false;

  const now = params.nowMs ?? Date.now();
  if (
    normalized === params.lastSubmittedText.trim().toLowerCase() &&
    now - params.lastSubmittedAtMs < DUPLICATE_VOICE_WINDOW_MS
  ) {
    return false;
  }
  return true;
}

export type SpokenApprovalIntent = 'confirm' | 'reject' | 'ambiguous';

const CONFIRM_PHRASES = new Set([
  'yes',
  'yes please',
  'yes approve',
  'yes confirm',
  'yes go ahead',
  'approve',
  'approved',
  'confirm',
  'confirmed',
  'confirm and apply',
  'proceed',
  'go ahead',
  'do it',
  'yep',
  'yeah',
  'yeah approve',
  'sure yes',
  'okay yes',
  'ok yes',
]);

const REJECT_PHRASES = new Set([
  'no',
  'no cancel',
  'no reject',
  'no thanks',
  'nope',
  'cancel',
  'cancel it',
  'reject',
  'stop',
  'abort',
  'dont',
  "don't",
  'do not',
  'never mind',
  'nevermind',
  'skip',
]);

/**
 * Strict spoken approval classifier. Only explicit allowlisted confirmation or rejection phrases
 * resolve cleanly; uncertain, mixed, or conversational transcripts always return 'ambiguous'.
 */
export function classifySpokenApproval(transcript: string): SpokenApprovalIntent {
  const normalized = transcript
    .toLowerCase()
    .replace(/[^\w\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return 'ambiguous';

  if (CONFIRM_PHRASES.has(normalized)) return 'confirm';
  if (REJECT_PHRASES.has(normalized)) return 'reject';

  // Reject mixed contradictory statements ("yes no", "yes wait cancel")
  const hasYesSignal = /\b(yes|approve|confirm|confirmed|proceed)\b/.test(normalized);
  const hasNoSignal = /\b(no|cancel|reject|stop|abort|don't|dont|not)\b/.test(normalized);

  if (hasYesSignal && hasNoSignal) return 'ambiguous';

  // Only allow short direct phrases anchored clearly with "yes" or "confirm" or "cancel"
  const words = normalized.split(' ');
  if (words.length <= 4 && !/\b(maybe|wait|change|instead|but|if|what|why|when|tomorrow|later)\b/.test(normalized)) {
    if (/\b(yes|approve|confirm)\b/.test(normalized) && !hasNoSignal) {
      return 'confirm';
    }
    if (/\b(no|cancel|reject)\b/.test(normalized) && !hasYesSignal) {
      return 'reject';
    }
  }

  return 'ambiguous';
}

export interface BoundApprovalSession {
  messageId: string;
  summary: string;
  createdAtMs: number;
  expiresAtMs: number;
  locked: boolean;
}

export function createBoundApprovalSession(
  messageId: string,
  summary: string,
  nowMs = Date.now(),
  ttlMs = APPROVAL_WINDOW_MS
): BoundApprovalSession {
  return {
    messageId,
    summary,
    createdAtMs: nowMs,
    expiresAtMs: nowMs + ttlMs,
    locked: false,
  };
}

export type SpokenApprovalEvaluation =
  | { status: 'no_session' }
  | { status: 'partial_ignored' }
  | { status: 'already_processed' }
  | { status: 'expired'; messageId: string }
  | { status: 'execute_confirm'; messageId: string }
  | { status: 'execute_reject'; messageId: string }
  | { status: 'ask_again'; messageId: string; promptSpeech: string };

/**
 * Enforces all security invariants on spoken approvals before touching any API/database mutation:
 * - Binds strictly to an active pending messageId
 * - Ignores interim / partial transcripts
 * - Rejects expired sessions
 * - Blocks duplicate execution if session is locked
 * - Rejects ambiguous spoken phrases and prompts cleanly again
 */
export function evaluateSpokenApprovalAttempt(params: {
  session: BoundApprovalSession | null;
  targetMessageId?: string;
  isFinalTranscript: boolean;
  transcript: string;
  nowMs?: number;
}): SpokenApprovalEvaluation {
  const { session, isFinalTranscript, transcript } = params;
  if (!session) return { status: 'no_session' };
  if (params.targetMessageId && params.targetMessageId !== session.messageId) {
    return { status: 'no_session' };
  }
  if (!isFinalTranscript) return { status: 'partial_ignored' };
  if (session.locked) return { status: 'already_processed' };

  const now = params.nowMs ?? Date.now();
  if (now > session.expiresAtMs) {
    return { status: 'expired', messageId: session.messageId };
  }

  const intent = classifySpokenApproval(transcript);
  if (intent === 'confirm') {
    return { status: 'execute_confirm', messageId: session.messageId };
  }
  if (intent === 'reject') {
    return { status: 'execute_reject', messageId: session.messageId };
  }

  return {
    status: 'ask_again',
    messageId: session.messageId,
    promptSpeech:
      'Sorry, that was unclear. Please say yes to confirm, or no to cancel.',
  };
}

export function buildApprovalPromptSpeech(action: AiPendingAction): string {
  const cleanSummary = cleanTextForSpeech(action.summary, { maxLength: 180 }).replace(
    /[.!?]+$/,
    ''
  );
  if (!cleanSummary) {
    return 'This action requires confirmation. Should I apply it? Please say yes or no.';
  }
  return `I understood. Should I apply: ${cleanSummary}? Please say yes to confirm, or no to cancel.`;
}
