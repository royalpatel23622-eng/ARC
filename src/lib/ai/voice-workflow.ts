import type { AiPendingAction } from '@/lib/types';
import { cleanTextForSpeech } from '@/lib/ai/speech-cleaner';

export const APPROVAL_WINDOW_MS = 25_000;
export const DUPLICATE_VOICE_WINDOW_MS = 2_500;
export const CONTINUOUS_INACTIVITY_MS = 180_000;
export const MAX_SILENT_RESTARTS_WITHIN_WINDOW = 6;

export function recognitionRecovery(reason: string, continuous: boolean, attempts: number) {
  const recoverable = ['no-speech', 'aborted', 'network', 'ended'].includes(reason);
  const retryMs = continuous && recoverable && attempts < MAX_SILENT_RESTARTS_WITHIN_WINDOW
    ? Math.min(500 * 2 ** attempts, 8000) : null;
  const reasons: Record<string, string> = {
    'no-speech': 'No speech detected.', ended: 'The microphone stopped listening.',
    aborted: 'The browser interrupted voice capture.', network: 'The speech service lost its connection.',
    'not-allowed': 'Microphone access was denied. Allow it in the browser.',
    'service-not-allowed': 'The browser blocked the speech service.',
    'audio-capture': 'No working microphone was found.',
  };
  const message = reasons[reason] || 'Speech recognition stopped.';
  return { retryMs, message: retryMs === null ? message + ' Tap the microphone to retry.' : message + ' Retrying…' };
}

export const CONTINUOUS_INACTIVITY_MESSAGE = 'Voice paused after 3 minutes of inactivity.';
export const VOICE_SESSION_ENDED_MESSAGE = 'Voice session ended.';

const NON_STANDALONE_SIGNAL_PATTERN =
  /\b(schedule|create|book|add|remind|task|tasks|meeting|meetings|calendar|event|events|email|emails|delete|cancel|remove|update|rename|reschedule|move|check|show|find|search|summarize|what|when|where|who|why|how|tell|give|note|notes|study|finance|project|goal|contact|priority|priorities|conflict|conflicts|free|available|slot|slots)\b|[?]/i;

const CONTINUATION_CLAUSE_PATTERN =
  /\b(now|next|also|then|after\s+that|except|wait|actually|because|about|regarding)\b/i;

const EXPLICIT_SHUTDOWN_PATTERNS: RegExp[] = [
  /^(?:(?:ok|okay|alright|please)\s+)?(?:stop\s+(?:the\s+)?listening|stop\s+(?:the\s+)?(?:voice|mic|microphone)(?:\s+(?:mode|session|capture))?|turn\s+off\s+(?:the\s+)?(?:voice|mic|microphone)|mute\s+(?:the\s+)?mic(?:rophone)?|close\s+(?:the\s+)?(?:voice|mic|microphone)(?:\s+(?:mode|session))?)$/i,
  /^(?:(?:ok|okay|alright|please)\s+)?(?:end\s+(?:the\s+)?(?:conversation|voice(?:\s+(?:mode|session))?|session|chat)|close\s+(?:the\s+)?(?:conversation|session)|exit\s+(?:the\s+)?(?:voice(?:\s+(?:mode|session|listening))?|conversation)|quit\s+(?:voice(?:\s+(?:mode|session|listening))?|listening))$/i,
  /^(?:(?:ok|okay|alright|please)\s+)?(?:go\s+offline|go\s+to\s+sleep|sleep\s+now|stand\s+down|shut\s+down\s+voice|power\s+down\s+voice|dismiss\s+voice)$/i,
  /^(?:(?:ok|okay|alright|cool|great|fine)\s+)?(?:good\s*bye|bye(?:\s+bye)?|see\s+you(?:\s+later|\s+soon|\s+tomorrow)?|catch\s+you\s+later|talk\s+to\s+you\s+later|talk\s+later|take\s+care|good\s*night)(?:\s+(?:for\s+now|then))?$/i,
  /^(?:(?:ok|okay|alright|cool|great|fine)\s+)?(?:(?:thank\s+you|thanks)(?:\s+(?:very\s+much|so\s+much|a\s+lot))?\s*)?(?:that'?s\s+(?:it|all)|that\s+is\s+(?:it|all)|that\s+will\s+be\s+all|all\s+done|i'?m\s+(?:all\s+)?done|we'?re\s+(?:all\s+)?done|we\s+are\s+done|nothing\s+else|no\s+more(?:\s+questions)?)(?:\s+(?:for\s+now|today|thanks|thank\s+you|bye|goodbye))*$/i,
];

/**
 * Detects whether a finalized voice transcript is a standalone conversation-ending phrase
 * (e.g. "Okay, thanks.", "Thanks, that's all.", "Goodbye.", "Stop listening.", "ARC, go offline.").
 * Strictly returns `false` when embedded in a longer actionable request or question.
 */
export function isVoiceShutdownCommand(rawTranscript: string): boolean {
  const trimmed = rawTranscript.trim();
  if (!trimmed) return false;
  if (trimmed.includes('?')) return false;

  // Reject immediately if the utterance contains actionable task/calendar/question signals
  if (NON_STANDALONE_SIGNAL_PATTERN.test(trimmed)) {
    return false;
  }

  let normalized = trimmed
    .toLowerCase()
    .replace(/[.!,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip optional leading wake word ("arc", "hey arc", "ok arc", "okay arc")
  normalized = normalized
    .replace(/^(?:hey|hi|ok|okay|alright)\s+arc\b\s*/i, '')
    .replace(/^arc\b\s*/i, '')
    .trim();

  // Strip optional trailing wake word or politeness filler ("arc", "please")
  normalized = normalized
    .replace(/\s+\b(?:arc|please)\b$/i, '')
    .trim();

  if (!normalized) return false;

  if (CONTINUATION_CLAUSE_PATTERN.test(normalized)) {
    return false;
  }

  const words = normalized.split(' ');
  if (words.length > 8) return false;

  return EXPLICIT_SHUTDOWN_PATTERNS.some((pat) => pat.test(normalized));
}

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
  if (action.type === 'delete_tasks') {
    return `Please confirm deletion. Should I ${cleanSummary}? Say yes to confirm, or no to cancel.`;
  }
  if (
    action.type === 'create_google_calendar_event' ||
    action.type === 'update_google_calendar_event' ||
    action.type === 'delete_google_calendar_event'
  ) {
    return `Please confirm this Google Calendar action. Should I ${cleanSummary}? Say yes to confirm, or no to cancel.`;
  }
  return `I understood. Should I apply: ${cleanSummary}? Please say yes to confirm, or no to cancel.`;
}

export type InactivityPhase =
  | 'idle'
  | 'active'
  | 'paused_manual'
  | 'paused_inactivity'
  | 'non_listening';

/**
 * Deterministic three-minute continuous-voice inactivity controller.
 * - Starts only when active listening begins
 * - Resets only on real speech activity (not repeated empty/identical interim events)
 * - Cancels and invalidates stale timers during TTS playback, command processing, manual pause, exit, or unmount
 * - Never restarts automatically after timing out into `paused_inactivity`
 */
export class VoiceInactivityController {
  private timerId: ReturnType<typeof setTimeout> | null = null;
  private sessionToken = 0;
  private deadlineMs = 0;
  private phase: InactivityPhase = 'idle';
  private lastActivityKey = '';
  private readonly timeoutMs: number;
  private readonly onTimeout: (token: number) => void;

  constructor(options: { timeoutMs?: number; onTimeout: (token: number) => void }) {
    this.timeoutMs = options.timeoutMs ?? CONTINUOUS_INACTIVITY_MS;
    this.onTimeout = options.onTimeout;
  }

  private clearTimerOnly() {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  private scheduleTimer(durationMs: number, expectedToken: number) {
    this.clearTimerOnly();
    this.timerId = setTimeout(() => {
      if (this.sessionToken !== expectedToken || this.phase !== 'active') {
        return;
      }
      this.phase = 'paused_inactivity';
      this.timerId = null;
      this.deadlineMs = 0;
      this.onTimeout(expectedToken);
    }, durationMs);
  }

  /**
   * Starts a fresh three-minute inactivity window for a live recognition session.
   */
  startListening(nowMs = Date.now()): number {
    this.sessionToken += 1;
    const token = this.sessionToken;
    this.phase = 'active';
    this.lastActivityKey = '';
    this.deadlineMs = nowMs + this.timeoutMs;
    this.scheduleTimer(this.timeoutMs, token);
    return token;
  }

  /**
   * Continues a live recognition window after browser `no-speech` within the remaining
   * three-minute budget without resetting the timeout baseline.
   */
  continueSilentWindow(nowMs = Date.now()): { allowed: boolean; token: number } {
    if (this.phase !== 'active') {
      return { allowed: false, token: this.sessionToken };
    }
    const remaining = this.deadlineMs - nowMs;
    if (remaining <= 0) {
      const token = this.sessionToken;
      this.clearTimerOnly();
      this.phase = 'paused_inactivity';
      this.deadlineMs = 0;
      this.onTimeout(token);
      return { allowed: false, token };
    }
    return { allowed: true, token: this.sessionToken };
  }

  /**
   * Resets the three-minute timer ONLY when real new speech activity occurs.
   * Empty or duplicate/unchanged interim events do NOT reset the timer.
   */
  recordSpeechActivity(
    params: { hasSpeech: boolean; activityText?: string; isSpeechStart?: boolean },
    nowMs = Date.now()
  ): boolean {
    if (this.phase !== 'active') return false;
    if (!params.hasSpeech) return false;

    const normalized = (params.activityText || '').trim().toLowerCase();
    if (!params.isSpeechStart) {
      if (!normalized || normalized === this.lastActivityKey) {
        return false;
      }
      this.lastActivityKey = normalized;
    }

    const token = this.sessionToken;
    this.deadlineMs = nowMs + this.timeoutMs;
    this.scheduleTimer(this.timeoutMs, token);
    return true;
  }

  /**
   * Pauses/clears timer during non-listening phases (processing command, ARC TTS speaking,
   * or bound spoken approval) so ARC's own work never counts toward silence timeout.
   */
  enterNonListeningPhase() {
    this.sessionToken += 1;
    this.clearTimerOnly();
    this.deadlineMs = 0;
    if (this.phase !== 'paused_manual' && this.phase !== 'paused_inactivity') {
      this.phase = 'non_listening';
    }
  }

  /**
   * Explicit manual pause — timers are invalidated and cannot override this state.
   */
  pauseManual() {
    this.sessionToken += 1;
    this.clearTimerOnly();
    this.deadlineMs = 0;
    this.phase = 'paused_manual';
  }

  /**
   * Exits voice mode or disposes cleanly on unmount.
   */
  dispose() {
    this.sessionToken += 1;
    this.clearTimerOnly();
    this.deadlineMs = 0;
    this.lastActivityKey = '';
    this.phase = 'idle';
  }

  shouldAutoRestartAfterTts(params: {
    continuousModeEnabled: boolean;
    mounted: boolean;
  }): boolean {
    if (!params.continuousModeEnabled || !params.mounted) return false;
    return this.phase !== 'paused_manual' && this.phase !== 'paused_inactivity';
  }

  getPhase(): InactivityPhase {
    return this.phase;
  }

  getToken(): number {
    return this.sessionToken;
  }

  getRemainingMs(nowMs = Date.now()): number {
    if (this.phase !== 'active') return 0;
    return Math.max(0, this.deadlineMs - nowMs);
  }
}
