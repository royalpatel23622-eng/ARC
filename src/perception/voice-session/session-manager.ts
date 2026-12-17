import {
  matchesConfiguredWakePhrase,
  matchesSleepPhrase,
} from '@/perception/wake-word/wake-word-service';

export interface VoiceInteractionSessionState {
  awake: boolean;
  activatedAtMs: number | null;
  lastActivityAtMs: number | null;
  standbyTimeoutMs: number;
  continuousFollowUp: boolean;
  lastGreeting: string | null;
}

export function createVoiceInteractionSession(standbyTimeoutSeconds = 30): VoiceInteractionSessionState {
  return {
    awake: false,
    activatedAtMs: null,
    lastActivityAtMs: null,
    standbyTimeoutMs: Math.max(10_000, standbyTimeoutSeconds * 1000),
    continuousFollowUp: false,
    lastGreeting: null,
  };
}

export function activateVoiceSession(
  state: VoiceInteractionSessionState,
  nowMs = Date.now()
): VoiceInteractionSessionState {
  return {
    ...state,
    awake: true,
    activatedAtMs: nowMs,
    lastActivityAtMs: nowMs,
    continuousFollowUp: true,
    lastGreeting: "I'm awake. What should I do?",
  };
}

export function sleepVoiceSession(state: VoiceInteractionSessionState): VoiceInteractionSessionState {
  return {
    ...state,
    awake: false,
    continuousFollowUp: false,
    lastActivityAtMs: null,
  };
}

export function evaluateVoiceUtterance(
  state: VoiceInteractionSessionState,
  transcript: string,
  options?: { wakePhrases?: string[]; nowMs?: number }
): {
  action: 'wake' | 'sleep' | 'command' | 'ignore_standby';
  nextState: VoiceInteractionSessionState;
  cleanedCommand: string;
  spokenReply?: string;
} {
  const nowMs = options?.nowMs ?? Date.now();

  if (matchesSleepPhrase(transcript)) {
    return {
      action: 'sleep',
      nextState: sleepVoiceSession(state),
      cleanedCommand: '',
      spokenReply: 'Standing by.',
    };
  }

  const matchedWake = matchesConfiguredWakePhrase(transcript, options?.wakePhrases);
  if (matchedWake) {
    const awakeState = activateVoiceSession(state, nowMs);
    const escaped = matchedWake.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const remainder = transcript
      .replace(new RegExp(`^\\s*${escaped}[,.!\\s]*`, 'i'), '')
      .trim();
    if (!remainder) {
      return {
        action: 'wake',
        nextState: awakeState,
        cleanedCommand: '',
        spokenReply: "I'm awake. What should I do?",
      };
    }
    return {
      action: 'command',
      nextState: awakeState,
      cleanedCommand: remainder,
    };
  }

  // If already awake and within follow-up timeout window, accept direct follow-up without repeating wake word
  if (state.awake && state.lastActivityAtMs && nowMs - state.lastActivityAtMs <= state.standbyTimeoutMs) {
    return {
      action: 'command',
      nextState: {
        ...state,
        lastActivityAtMs: nowMs,
      },
      cleanedCommand: transcript.trim(),
    };
  }

  return {
    action: 'ignore_standby',
    nextState: sleepVoiceSession(state),
    cleanedCommand: '',
  };
}
