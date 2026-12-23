'use client';

import { BrowserSpeechSetting } from '@/components/BrowserSpeechSetting';

import { browserSpeechAllowed, browserSpeechNotice, startBrowserSpeech } from '@/lib/ai/browser-speech';

import { responseLines } from '@/lib/ai/chat-stream';
import { ApprovalPayload } from '@/components/ApprovalPayload';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Check,
  MessageSquarePlus,
  Mic,
  MicOff,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Send,
  Settings,
  Shield,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { FormattedChatMessage } from '@/components/ai/FormattedChatMessage';
import { PlannerDraftCard } from '@/components/ai/PlannerDraftCard';
import {
  CHAT_MESSAGE_MAX_CHARS,
  CHAT_MESSAGE_TOO_LONG_ERROR,
} from '@/lib/planner/intent';
import type { PlannerDraftRecord, SavedPlanManifest } from '@/lib/planner/spec';
import {
  Badge,
  Button,
  Card,
  LoadingCards,
} from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import { cleanTextForSpeech } from '@/lib/ai/speech-cleaner';
import { playNeural } from '@/lib/ai/neural-playback';
import { planCommand } from '@/core/universal';
import {
  buildApprovalPromptSpeech,
  canSubmitVoiceTranscript,
  CONTINUOUS_INACTIVITY_MESSAGE,
  CONTINUOUS_INACTIVITY_MS,
  createBoundApprovalSession,
  evaluateSpokenApprovalAttempt,
  extractSpeechTranscripts,
  isVoiceShutdownCommand,
  recognitionRecovery,
  VOICE_SESSION_ENDED_MESSAGE,
  VoiceInactivityController,
  type BoundApprovalSession,
  type SpeechResultItemLike,
} from '@/lib/ai/voice-workflow';
import type { AiContextCategory, AiConversation, AiMessage } from '@/lib/types';

interface AiChatState {
  configured: boolean;
  provider: string;
  model: string;
  allowedCategories: AiContextCategory[];
  conversations: AiConversation[];
  activeConversationId: string | null;
  messages: AiMessage[];
  plannerDraft?: PlannerDraftRecord | null;
  savedPlans?: SavedPlanManifest[];
}

type ConsoleState =
  | 'idle'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'awaiting_approval'
  | 'paused'
  | 'paused_inactivity'
  | 'error';

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onspeechstart?: (() => void) | null;
  onresult: ((ev: { results: ArrayLike<SpeechResultItemLike> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

const SUGGESTED_PROMPTS = [
  "What's on my schedule today?",
  'What are my top priorities today?',
  'Check my scheduling conflicts.',
  'Suggest free 1-hour slots tomorrow.',
  'Schedule a LeadSense meeting tomorrow at 4 PM for 1 hour.',
  'Which JEE chapters need revision?',
];

function ArcVoiceRing({
  state,
  continuousMode,
  compact,
  liveCaption,
}: {
  state: ConsoleState;
  continuousMode: boolean;
  compact: boolean;
  liveCaption?: string;
}) {
  const gradColors =
    state === 'error'
      ? { a: '#EF4444', b: '#F97316', c: '#FCA5A5' }
      : state === 'paused_inactivity' || state === 'paused'
        ? { a: '#D99B26', b: '#A39E93', c: '#6B675E' }
        : state === 'awaiting_approval'
          ? { a: '#FBBF24', b: '#FF6D1F', c: '#F5E7C6' }
          : state === 'speaking'
            ? { a: '#34D399', b: '#38BDF8', c: '#FBBF24' }
            : state === 'processing'
              ? { a: '#FBBF24', b: '#FF6D1F', c: '#38BDF8' }
              : state === 'listening'
                ? continuousMode
                  ? { a: '#34D399', b: '#FF6D1F', c: '#FBBF24' }
                  : { a: '#FF6D1F', b: '#FBBF24', c: '#34D399' }
                : { a: '#FBBF24', b: '#FF6D1F', c: '#38BDF8' };

  const statusText =
    state === 'listening'
      ? liveCaption?.trim() ||
        (continuousMode ? 'Continuous listening · Speak naturally' : 'Listening · Speak naturally')
      : state === 'processing'
        ? 'Searching saved records...'
        : state === 'speaking'
          ? 'Speaking response'
          : state === 'awaiting_approval'
            ? 'Confirmation required · Say Yes or No'
            : state === 'paused_inactivity'
              ? CONTINUOUS_INACTIVITY_MESSAGE
              : state === 'paused'
                ? 'Continuous voice paused'
                : state === 'error'
                  ? 'Voice interrupted · Retry or type below'
                  : continuousMode
                    ? 'Continuous voice ready'
                    : 'Ready when you are';

  const containerSize = compact ? 'h-16 w-16 sm:h-20 sm:w-20' : 'h-40 w-40';
  const svgSize = compact ? 'h-16 w-16 sm:h-20 sm:w-20' : 'h-40 w-40';

  return (
    <div
      className={`flex items-center gap-3.5 select-none ${
        compact ? 'flex-row py-1.5 justify-start' : 'flex-col py-4 justify-center'
      }`}
    >
      <div className={`relative flex shrink-0 items-center justify-center ${containerSize}`}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2 rounded-full opacity-25 transition-all duration-300"
          style={{
            background: `radial-gradient(circle, ${gradColors.b}66 0%, ${gradColors.c}22 50%, transparent 75%)`,
          }}
        />

        <svg
          viewBox="0 0 220 220"
          className={`relative ${svgSize} ${
            state === 'listening' || state === 'speaking' || state === 'awaiting_approval'
              ? 'arc-orb-pulse'
              : ''
          }`}
          fill="none"
          role="img"
          aria-label={`ARC voice state: ${state}`}
        >
          <defs>
            <linearGradient
              id="arc-plasma-a"
              x1="20"
              y1="20"
              x2="200"
              y2="200"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor={gradColors.a} />
              <stop offset="50%" stopColor={gradColors.b} />
              <stop offset="100%" stopColor={gradColors.c} />
            </linearGradient>
            <linearGradient
              id="arc-plasma-b"
              x1="200"
              y1="30"
              x2="30"
              y2="190"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor={gradColors.c} />
              <stop offset="55%" stopColor={gradColors.b} />
              <stop offset="100%" stopColor={gradColors.a} />
            </linearGradient>
            <filter id="arc-ring-glow" x="-25%" y="-25%" width="150%" height="150%">
              <feGaussianBlur stdDeviation="4.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <g
            style={{ transformOrigin: '110px 110px' }}
            className={
              state === 'processing'
                ? 'arc-orb-spin-fast'
                : state === 'paused' || state === 'paused_inactivity'
                  ? ''
                  : 'arc-orb-spin'
            }
          >
            <path
              d="M110 26 C154 24, 189 58, 192 106 C195 152, 158 190, 108 192 C60 194, 24 156, 28 108 C32 58, 68 28, 110 26 Z"
              stroke="url(#arc-plasma-a)"
              strokeWidth={state === 'idle' || state === 'paused' || state === 'paused_inactivity' ? '5' : '8'}
              strokeLinecap="round"
              filter="url(#arc-ring-glow)"
              opacity={state === 'paused' || state === 'paused_inactivity' ? '0.48' : '0.92'}
            />
          </g>

          <g
            style={{ transformOrigin: '110px 110px' }}
            className={
              state === 'processing'
                ? 'arc-orb-spin'
                : state === 'paused' || state === 'paused_inactivity'
                  ? ''
                  : 'arc-orb-spin-rev'
            }
          >
            <path
              d="M112 31 C159 35, 192 70, 186 116 C180 162, 146 190, 102 187 C58 184, 28 144, 34 100 C40 56, 72 28, 112 31 Z"
              stroke="url(#arc-plasma-b)"
              strokeWidth="4.2"
              strokeLinecap="round"
              filter="url(#arc-ring-glow)"
              opacity={state === 'paused' || state === 'paused_inactivity' ? '0.4' : '0.88'}
            />
          </g>
        </svg>

        {state === 'processing' && !compact && (
          <div className="absolute -bottom-1 inline-flex items-center gap-2 rounded-full border border-[#3F3F46] bg-[#141417]/95 px-3.5 py-1 text-xs font-medium text-[#FAF3E1] shadow-lg">
            <span
              className="h-3.5 w-3.5 rounded-full border-2 border-transparent arc-orb-spin-fast"
              style={{
                borderTopColor: '#FF6D1F',
                borderRightColor: '#38BDF8',
                borderBottomColor: '#FBBF24',
              }}
            />
            <span>Thinking...</span>
          </div>
        )}
      </div>

      <div className={compact ? 'min-w-0 flex-1 text-left' : 'text-center px-4'}>
        <div className="flex flex-wrap items-center gap-2 justify-start">
          {continuousMode && !compact && <span className="sr-only">Continuous voice mode active</span>}
        </div>
        <p className="text-sm font-medium text-[#FAF3E1] break-words">{statusText}</p>
        {state === 'listening' && (
          <p className="mt-0.5 text-xs text-[#A39E93]">
            {continuousMode
              ? 'Continuous mode active · Pauses after 3 min silence'
              : 'Submitting automatically when you pause'}
          </p>
        )}
        {state === 'awaiting_approval' && (
          <p className="mt-0.5 text-xs text-[#FBBF24]">
            Bound voice approval active · Or tap buttons below
          </p>
        )}
      </div>
    </div>
  );
}

export default function ArcAssistantPage() {
  const { showToast } = useToast();
  const [state, setState] = useState<AiChatState | null>(null);
  const [loading, setLoading] = useState(true);
  const [prompt, setPrompt] = useState('');
  const [interimCaption, setInterimCaption] = useState('');
  const [streamText, setStreamText] = useState('');
  const [sending, setSending] = useState(false);
  const [wakeOwner, setWakeOwner] = useState('');
  const [hindi, setHindi] = useState(false);
  const [cloudSpeech,setCloudSpeech]=useState(false);
  const playback = useRef<AbortController | null>(null);
  const appApproval = useRef<{id:string;phrase:string;expires:number;owner:string} | null>(null);
  const [wakeLabel, setWakeLabel] = useState('Starting');
  const [error, setError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [consoleState, setConsoleState] = useState<ConsoleState>('idle');
  const [voiceSpeakEnabled, setVoiceSpeakEnabled] = useState(true);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceURI, setVoiceURI] = useState('');
  const [speed, setSpeed] = useState(1);
  useEffect(() => {
    if (!window.speechSynthesis) return;
    const refresh = () => setVoices(window.speechSynthesis.getVoices().filter(v => v.localService));
    queueMicrotask(refresh);
    window.speechSynthesis.addEventListener('voiceschanged', refresh);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', refresh);
  }, []);
  const [continuousMode, setContinuousMode] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [undoIdsByMsg, setUndoIdsByMsg] = useState<Record<string, string>>({});
  const [clarifyOptionsByMsg, setClarifyOptionsByMsg] = useState<
    Record<string, Array<{ label: string; resolvedCommand: string }>>
  >({});
  const [activeApprovalSession, setActiveApprovalSession] =
    useState<BoundApprovalSession | null>(null);

  const mountedRef = useRef(true);
  const continuousModeRef = useRef(false);
  const manuallyPausedRef = useRef(false);
  const voiceShutdownLockRef = useRef(false);
  const speechCancelledManuallyRef = useRef(false);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const recSessionIdRef = useRef(0);
  const silentRestartCountRef = useRef(0);
  const approvalSessionRef = useRef<BoundApprovalSession | null>(null);
  const approvalTimerRef = useRef<number | null>(null);
  const sendingRef = useRef(false);
  const lastVoiceSubmitRef = useRef<{ text: string; atMs: number }>({
    text: '',
    atMs: 0,
  });
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const startApprovalListeningRef = useRef<() => void>(() => {});
  const startContinuousCommandRef = useRef<() => void>(() => {});
  const startContinuousKeepDeadlineRef = useRef<() => void>(() => {});
  const sendMessageRef = useRef<
    (textToSend?: string, forceNewChat?: boolean, origin?: 'text' | 'voice') => Promise<void>
  >(async () => {});
  const handleActionDecisionRef = useRef<
    (messageId: string, decision: 'confirm' | 'reject') => Promise<void>
  >(async () => {});

  const retryTimer = useRef<number | undefined>(undefined);
  const stopListening = useCallback(() => {
    window.clearTimeout(retryTimer.current);
    recSessionIdRef.current += 1;
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      rec.onspeechstart = null;
      try {
        if (typeof rec.abort === 'function') {
          rec.abort();
        } else {
          rec.stop();
        }
      } catch {
        // ignore stop errors on teardown
      }
    }
  }, []);

  const inactivityCtrlRef = useRef<VoiceInactivityController | null>(null);

  const clearApprovalSession = useCallback(() => {
    if (approvalTimerRef.current !== null) {
      window.clearTimeout(approvalTimerRef.current);
      approvalTimerRef.current = null;
    }
    approvalSessionRef.current = null;
    setActiveApprovalSession(null);
  }, []);

  const stopSpeaking = useCallback((manual = true) => {
    playback.current?.abort();
    if (manual) {
      speechCancelledManuallyRef.current = true;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setConsoleState((prev) => (prev === 'speaking' ? 'idle' : prev));
  }, []);

  const shutdownVoiceSession = useCallback(
    (notice = VOICE_SESSION_ENDED_MESSAGE) => {
      voiceShutdownLockRef.current = true;
      continuousModeRef.current = false;
      manuallyPausedRef.current = false;
      setContinuousMode(false);
      localStorage.setItem('arc-continuous-voice', 'off');
      stopListening();
      stopSpeaking(true);
      clearApprovalSession();
      inactivityCtrlRef.current?.dispose();
      setInterimCaption('');
      setError('');
      setActionNotice(notice);
      setConsoleState('idle');
    },
    [clearApprovalSession, stopListening, stopSpeaking]
  );

  const speakCleanText = useCallback(
    (
      rawText: string,
      options?: { force?: boolean; onFinished?: () => void; allowContinuousFollowup?: boolean }
    ) => {
      const canSpeak =
        (voiceSpeakEnabled || options?.force) &&
        typeof window !== 'undefined' &&
        'speechSynthesis' in window;

      const spoken = canSpeak ? cleanTextForSpeech(rawText) : '';

      if (!canSpeak || !spoken) {
        if (options?.onFinished) {
          options.onFinished();
        } else if (
          options?.allowContinuousFollowup &&
          inactivityCtrlRef.current?.shouldAutoRestartAfterTts({
            continuousModeEnabled: continuousModeRef.current && !manuallyPausedRef.current,
            mounted: mountedRef.current,
          })
        ) {
          startContinuousCommandRef.current();
        } else {
          setConsoleState('idle');
        }
        return;
      }

      // Close microphone strictly while ARC is speaking; do not count TTS against 40s inactivity
      stopListening();
      inactivityCtrlRef.current?.enterNonListeningPhase();
      speechCancelledManuallyRef.current = false;
      playback.current?.abort();
      window.speechSynthesis.cancel();

      const utterance = new SpeechSynthesisUtterance(spoken);
      const voice = voices.find(v => v.voiceURI === voiceURI)
        || voices.find(v => /natural|neural/i.test(v.name) && v.lang.startsWith('en'))
        || voices.find(v => v.lang.startsWith('en')) || voices[0];
      if (!voice && voiceURI) {
        setConsoleState('idle');
        setError('No local voice available. Install a speech voice in Windows language settings.');
        return;
      }
      utterance.voice = voice || null;
      utterance.lang = voice?.lang || 'en-US';
      utterance.rate = speed;
      utterance.onstart = () => {
        if (mountedRef.current) setConsoleState('speaking');
      };

      const finish = () => {
        if (!mountedRef.current || voiceShutdownLockRef.current) return;
        const wasCancelled = speechCancelledManuallyRef.current;
        speechCancelledManuallyRef.current = false;

        if (wasCancelled) {
          setConsoleState((prev) =>
            prev === 'speaking'
              ? continuousModeRef.current && manuallyPausedRef.current
                ? 'paused'
                : 'idle'
              : prev
          );
          return;
        }

        if (options?.onFinished) {
          options.onFinished();
          return;
        }

        if (
          options?.allowContinuousFollowup &&
          inactivityCtrlRef.current?.shouldAutoRestartAfterTts({
            continuousModeEnabled: continuousModeRef.current && !manuallyPausedRef.current,
            mounted: mountedRef.current,
          })
        ) {
          startContinuousCommandRef.current();
          return;
        }

        setConsoleState((prev) => (prev === 'speaking' ? 'idle' : prev));
      };

      utterance.onend = finish;
      utterance.onerror = finish;
      if (!voiceURI) {
        const controller = playback.current = new AbortController();
        let audible = false;
        setConsoleState('speaking');
        void playNeural(spoken,speed,controller.signal,()=>{audible=true;}).then(()=>{
          if (!controller.signal.aborted) finish();
        }).catch(()=>{
          if (controller.signal.aborted) return;
          if (voice && !audible) window.speechSynthesis.speak(utterance);
          else { setError('Local speech playback interrupted.'); finish(); }
        });
        return;
      }
      window.speechSynthesis.speak(utterance);
    },
    [stopListening, voiceSpeakEnabled, speed, voices, voiceURI]
  );

  const loadChat = useCallback(async (convId?: string | null) => {
    try {
      const qs = convId ? `?conversationId=${encodeURIComponent(convId)}` : '';
      const res = await fetch(`/api/ai/chat${qs}`);
      if (res.ok) {
        const json = (await res.json()) as AiChatState;
        if (mountedRef.current) setState(json);
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    inactivityCtrlRef.current = new VoiceInactivityController({
      timeoutMs: CONTINUOUS_INACTIVITY_MS,
      onTimeout: () => {
        if (!mountedRef.current) return;
        stopListening();
        setInterimCaption('');
        setActionNotice('Voice paused after three minutes of inactivity. Tap Resume Listening.');
        setError('');
        setConsoleState('paused_inactivity');
      },
    });
    void loadChat();
    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    if (typeof window !== 'undefined' && (w.SpeechRecognition || w.webkitSpeechRecognition)) {
      queueMicrotask(() => {
        if (!mountedRef.current) return;
        setSpeechSupported(true);
        if (localStorage.getItem('arc-continuous-voice') === 'on') {
          continuousModeRef.current = true;
          manuallyPausedRef.current = true;
          setContinuousMode(true);
          setConsoleState('paused');
          setActionNotice('Continuous Mode is on. Tap Resume Listening to start the microphone.');
        }
      });
    }
    return () => {
      mountedRef.current = false;
      playback.current?.abort();
      continuousModeRef.current = false;
      stopListening();
      inactivityCtrlRef.current?.dispose();
      clearApprovalSession();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [loadChat, stopListening, clearApprovalSession]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [state?.messages.length]);

  useEffect(() => {
    if (streamText) messagesEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [streamText]);

  const handleActionDecision = useCallback(
    async (messageId: string, decision: 'confirm' | 'reject') => {
      appApproval.current = null;
      stopSpeaking();
      setError('');
      stopListening();
      clearApprovalSession();

      const targetMsg = state?.messages.find((m) => m.id === messageId);
      const expectedTaskIds = Array.isArray(targetMsg?.pending_action?.payload?.task_ids)
        ? (targetMsg!.pending_action!.payload.task_ids as unknown[]).map(String)
        : undefined;

      const res = await fetch('/api/ai/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageId,
          decision,
          ...(expectedTaskIds ? { expectedTaskIds } : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        result?: string;
        undoId?: string | null;
      };
      if (!res.ok) {
        const errMsg = json.error || 'Failed to process action.';
        if (targetMsg?.pending_action?.type === 'execute_computer_command') await loadChat(state?.activeConversationId);
        if (targetMsg?.pending_action?.type === 'execute_computer_command') speakCleanText(errMsg);
        setError(errMsg);
        setConsoleState('error');
        return;
      }
      const msg = json.result || 'Done.';
      if (decision === 'confirm' && json.undoId) {
        setUndoIdsByMsg((prev) => ({ ...prev, [messageId]: json.undoId! }));
      }
      setActionNotice(msg);
      showToast({
        title: decision === 'confirm' ? 'Action approved & applied' : 'Action cancelled',
        description: msg,
        tone: decision === 'confirm' ? 'green' : 'neutral',
      });
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      await loadChat(state?.activeConversationId);

      if (targetMsg?.pending_action?.type === 'execute_computer_command') {
        speakCleanText(msg);
        return;
      }
      // Resume continuous listening after spoken/manual confirmation if Continuous Mode remains enabled
      if (
        inactivityCtrlRef.current?.shouldAutoRestartAfterTts({
          continuousModeEnabled: continuousModeRef.current && !manuallyPausedRef.current,
          mounted: mountedRef.current,
        })
      ) {
        speakCleanText(msg, { force: true, allowContinuousFollowup: true });
      } else {
        setConsoleState('idle');
      }
    },
    [clearApprovalSession, loadChat, showToast, speakCleanText, state?.activeConversationId, state?.messages, stopListening, stopSpeaking]
  );

  const startApprovalListening = useCallback(() => {
    const session = approvalSessionRef.current;
    if (!mountedRef.current || !session || session.locked || Date.now() > session.expiresAtMs) {
      clearApprovalSession();
      setConsoleState('idle');
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    if (!browserSpeechAllowed()) { setError(browserSpeechNotice); return; }
    const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechCtor) {
      setConsoleState('idle');
      return;
    }

    stopListening();
    inactivityCtrlRef.current?.enterNonListeningPhase();
    const mySessionId = ++recSessionIdRef.current;

    try {
      const rec = new SpeechCtor();
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang = 'en-IN';

      let handledFinal = false;

      rec.onresult = (ev) => {
        if (handledFinal || mySessionId !== recSessionIdRef.current) return;
        const { finalText, interimText, hasFinal } = extractSpeechTranscripts(ev.results);
        if (interimText) setInterimCaption(interimText);
        if (!hasFinal) return;

        const evaluation = evaluateSpokenApprovalAttempt({
          session: approvalSessionRef.current,
          isFinalTranscript: true,
          transcript: finalText,
          nowMs: Date.now(),
        });

        if (evaluation.status === 'partial_ignored') return;
        handledFinal = true;
        setInterimCaption('');
        rec.stop();

        if (evaluation.status === 'expired' || evaluation.status === 'no_session') {
          clearApprovalSession();
          setActionNotice('Approval window expired. Confirm or Reject manually below.');
          setConsoleState('idle');
          return;
        }
        if (evaluation.status === 'already_processed') return;

        if (evaluation.status === 'execute_confirm') {
          if (approvalSessionRef.current) approvalSessionRef.current.locked = true;
          void handleActionDecisionRef.current(evaluation.messageId, 'confirm');
          return;
        }

        if (evaluation.status === 'execute_reject') {
          if (approvalSessionRef.current) approvalSessionRef.current.locked = true;
          void handleActionDecisionRef.current(evaluation.messageId, 'reject');
          return;
        }

        if (isVoiceShutdownCommand(finalText)) {
          shutdownVoiceSession(VOICE_SESSION_ENDED_MESSAGE);
          return;
        }

        // Ambiguous speech -> keep pending action untouched, ask again cleanly
        setActionNotice('Heard an unclear reply. Say "Yes" to confirm or "No" to cancel.');
        speakCleanText(evaluation.promptSpeech, {
          force: true,
          onFinished: () => {
            if (
              approvalSessionRef.current &&
              !approvalSessionRef.current.locked &&
              Date.now() < approvalSessionRef.current.expiresAtMs
            ) {
              startApprovalListeningRef.current();
            }
          },
        });
      };

      rec.onerror = (ev) => {
        if (mySessionId !== recSessionIdRef.current) return;
        handledFinal = true;
        setInterimCaption('');
        setError(recognitionRecovery(ev.error, false, 0).message);
        setConsoleState('error');
      };

      rec.onend = () => {
        if (mySessionId !== recSessionIdRef.current) return;
        recognitionRef.current = null;
        if (!handledFinal) {
          setInterimCaption('');
          setActionNotice('Voice approval ended. Tap Confirm or Reject, or retry voice approval.');
          setConsoleState('idle');
        }
      };

      recognitionRef.current = rec;
      startBrowserSpeech(rec);
      setConsoleState('awaiting_approval');
    } catch {
      setConsoleState('error');
      setError('Could not auto-start voice confirmation. Tap Confirm or Reject below.');
    }
  }, [clearApprovalSession, shutdownVoiceSession, speakCleanText, stopListening]);

  const activeConversationId = state?.activeConversationId;
  const sendMessage = useCallback(
    async (
      textToSend?: string,
      forceNewChat = false,
      origin: 'text' | 'voice' = 'text'
    ) => {
      const content = (textToSend ?? prompt).trim();
      if (!content || sendingRef.current) return;
      if (content.length > CHAT_MESSAGE_MAX_CHARS) {
        setError(CHAT_MESSAGE_TOO_LONG_ERROR);
        setConsoleState('error');
        showToast({
          title: 'Message too long',
          description: CHAT_MESSAGE_TOO_LONG_ERROR,
          tone: 'red',
        });
        return;
      }
      appApproval.current = null;

      clearApprovalSession();
      stopListening();
      stopSpeaking(true);
      inactivityCtrlRef.current?.enterNonListeningPhase();
      setError('');
      setActionNotice('');
      setInterimCaption('');
      sendingRef.current = true;
      setSending(true);
      setConsoleState('processing');

      try {
        const res = await fetch('/api/ai/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
          body: JSON.stringify({
            conversationId: forceNewChat ? null : activeConversationId,
            message: content,
            newChat: forceNewChat,
          }),
        });
        let json: {
          error?: string;
          conversationId?: string;
          assistantMessage?: AiMessage;
          clarificationOptions?: Array<{ label: string; resolvedCommand: string }>;
         } = {};
        if (res.body && res.headers.get('content-type')?.includes('application/x-ndjson')) {
          for await (const line of responseLines(res.body)) {
            if (!line) continue;
            const event = JSON.parse(line);
            if (typeof event.delta === 'string') setStreamText(previous => previous + event.delta);
            if (event.error) throw new Error(event.error);
            if (event.result) json = event.result;
          }
          if (!json.assistantMessage) throw new Error('Chat interrupted. Please retry.');
        } else {
          json = await res.json().catch(() => ({}));
        }
        if (!res.ok) {
          const msg = json.error || 'Unable to contact ARC AI.';
          setError(msg);
          setConsoleState('error');
          showToast({ title: 'ARC request failed', description: msg, tone: 'red' });
          return;
        }
        if (!textToSend) setPrompt('');
        await loadChat(json.conversationId || activeConversationId);

        const assistantMsg = json.assistantMessage;
        if (assistantMsg && !assistantMsg.pending_action) {
          setState(prev => prev && ({ ...prev, messages: prev.messages.map(m => m.id === assistantMsg.id ? assistantMsg : m) }));
        }
        if (assistantMsg && Array.isArray(json.clarificationOptions) && json.clarificationOptions.length > 0) {
          setClarifyOptionsByMsg((prev) => ({
            ...prev,
            [assistantMsg.id]: json.clarificationOptions!,
          }));
        }
        const shouldSpeak = voiceSpeakEnabled;

        if (assistantMsg?.pending_action && assistantMsg.action_status === 'pending') {
          const command = assistantMsg.pending_action.payload?.command;
          const plan = typeof command === 'string' ? planCommand(command) : null;
          if (origin === 'voice' && wakeOwner && assistantMsg.pending_action.type === 'execute_computer_command'
              && typeof command==='string' && (plan?.kind==='launch' || (plan?.kind==='search' && plan.chrome))) {
            const phrase=plan.kind==='search'?'confirm search':/^open (chrome|calculator|notepad)$/i.test(command)?'confirm '+command.toLowerCase():'confirm launch';
            appApproval.current = {owner:wakeOwner,id:assistantMsg.id,phrase,expires:Date.now()+30000};
            setActionNotice('Say “ARC '+phrase+'” within 30 seconds, or use Confirm.');
            if (shouldSpeak) speakCleanText('Review '+command+'. To approve, say my name followed by '+phrase+'.');
            else setConsoleState('awaiting_approval');
            return;
          }
          if (shouldSpeak && speechSupported && !wakeOwner && assistantMsg.pending_action.type !== 'execute_computer_command') {
            const session = createBoundApprovalSession(
              assistantMsg.id,
              assistantMsg.pending_action.summary
            );
            approvalSessionRef.current = session;
            setActiveApprovalSession(session);
            approvalTimerRef.current = window.setTimeout(() => {
              clearApprovalSession();
              stopListening();
              setConsoleState('idle');
              setActionNotice('Voice approval window timed out. Tap Confirm or Reject below.');
            }, session.expiresAtMs - session.createdAtMs);

            const approvalPrompt = buildApprovalPromptSpeech(assistantMsg.pending_action);
            speakCleanText(approvalPrompt, {
              force: true,
              onFinished: () => {
                startApprovalListeningRef.current();
              },
            });
          } else if (shouldSpeak) {
            speakCleanText(buildApprovalPromptSpeech(assistantMsg.pending_action), {
              force: origin === 'voice' || continuousModeRef.current,
            });
          } else {
            setConsoleState('idle');
          }
          return;
        }

        if (shouldSpeak && assistantMsg?.content) {
          speakCleanText(assistantMsg.content, {
            force: origin === 'voice' || continuousModeRef.current,
            allowContinuousFollowup: continuousModeRef.current && !manuallyPausedRef.current,
          });
        } else if (
          continuousModeRef.current &&
          !manuallyPausedRef.current &&
          inactivityCtrlRef.current?.shouldAutoRestartAfterTts({
            continuousModeEnabled: true,
            mounted: mountedRef.current,
          })
        ) {
          startContinuousCommandRef.current();
        } else {
          setConsoleState('idle');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to complete chat.');
        setConsoleState('error');
      } finally {
        setStreamText('');
        sendingRef.current = false;
        setSending(false);
      }
    },
    [
      clearApprovalSession,
      loadChat,
      prompt,
      showToast,
      speakCleanText,
      speechSupported,
      activeConversationId,
      stopListening,
      stopSpeaking,
      voiceSpeakEnabled,
      wakeOwner,
    ]
  );

  const launchRecognitionSession = useCallback(
    (options?: { continuousTurn?: boolean; keepInactivityDeadline?: boolean }) => {
      if (!mountedRef.current || sendingRef.current) return;

      const w = window as unknown as {
        SpeechRecognition?: new () => BrowserSpeechRecognition;
        webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
      };
      if (!browserSpeechAllowed()) { setError(browserSpeechNotice); return; }
    const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
      if (!SpeechCtor) {
        setError('Speech recognition is unavailable in this browser. Use text input below.');
        setConsoleState('error');
        return;
      }

      stopSpeaking(true);
      clearApprovalSession();
      stopListening();
      setError('');
      setInterimCaption('');

      const mySessionId = ++recSessionIdRef.current;

      try {
        const rec = new SpeechCtor();
        rec.continuous = false;
        rec.interimResults = true;
        rec.lang = 'en-IN';

        let submittedFinal = false;
        let lastInterim = '';
        let hadRecognitionError = false;

        if (options?.continuousTurn) {
          if (!options.keepInactivityDeadline) {
            silentRestartCountRef.current = 0;
            inactivityCtrlRef.current?.startListening();
          }
        } else {
          inactivityCtrlRef.current?.enterNonListeningPhase();
        }

        rec.onspeechstart = () => {
          if (mySessionId !== recSessionIdRef.current) return;
          silentRestartCountRef.current = 0;
          if (continuousModeRef.current) {
            inactivityCtrlRef.current?.recordSpeechActivity({
              hasSpeech: true,
              isSpeechStart: true,
            });
          }
        };

        rec.onresult = (ev) => {
          if (submittedFinal || mySessionId !== recSessionIdRef.current) return;
          const { finalText, interimText, hasFinal } = extractSpeechTranscripts(ev.results);
          const hasAnySpeech = interimText.length > 0 || finalText.length > 0;

          if (continuousModeRef.current && hasAnySpeech) {
            silentRestartCountRef.current = 0;
            inactivityCtrlRef.current?.recordSpeechActivity({
              hasSpeech: true,
              activityText: finalText || interimText,
            });
          }

          if (interimText) {
            lastInterim = interimText;
            setInterimCaption(interimText);
          }
          if (!hasFinal) return;

          const canSubmit = canSubmitVoiceTranscript({
            transcript: finalText,
            isFinal: true,
            inFlight: sendingRef.current,
            lastSubmittedText: lastVoiceSubmitRef.current.text,
            lastSubmittedAtMs: lastVoiceSubmitRef.current.atMs,
          });

          if (!canSubmit) return;

          if (isVoiceShutdownCommand(finalText)) {
            submittedFinal = true;
            lastVoiceSubmitRef.current = { text: finalText, atMs: Date.now() };
            shutdownVoiceSession(VOICE_SESSION_ENDED_MESSAGE);
            return;
          }

          submittedFinal = true;
          lastVoiceSubmitRef.current = { text: finalText, atMs: Date.now() };
          setInterimCaption('');
          stopListening();
          inactivityCtrlRef.current?.enterNonListeningPhase();
          void sendMessageRef.current(finalText, false, 'voice');
        };

        const recover = (reason: string) => {
          const continuous = continuousModeRef.current && !manuallyPausedRef.current && !sendingRef.current;
          const { retryMs, message } = recognitionRecovery(reason, continuous, silentRestartCountRef.current);
          if (retryMs !== null && inactivityCtrlRef.current?.continueSilentWindow().allowed) {
            silentRestartCountRef.current++;
            setActionNotice(message);
            retryTimer.current = window.setTimeout(() => {
              if (mountedRef.current && mySessionId === recSessionIdRef.current && !sendingRef.current) {
                startContinuousKeepDeadlineRef.current();
              }
            }, retryMs);
          } else if (mySessionId === recSessionIdRef.current) {
            inactivityCtrlRef.current?.enterNonListeningPhase();
            setError(message);
            setConsoleState('error');
          }
        };
        rec.onerror = (ev) => {
          if (mySessionId !== recSessionIdRef.current || voiceShutdownLockRef.current) return;
          hadRecognitionError = true;
          setInterimCaption('');
          recognitionRef.current = null;
          recover(ev.error);
        };

        rec.onend = () => {
          if (mySessionId !== recSessionIdRef.current || voiceShutdownLockRef.current) return;
          recognitionRef.current = null;
          if (submittedFinal) return;

          if (!hadRecognitionError && lastInterim.trim()) {
            const fallbackText = lastInterim.trim();
            const canSubmit = canSubmitVoiceTranscript({
              transcript: fallbackText,
              isFinal: true,
              inFlight: sendingRef.current,
              lastSubmittedText: lastVoiceSubmitRef.current.text,
              lastSubmittedAtMs: lastVoiceSubmitRef.current.atMs,
            });
            if (canSubmit) {
              if (isVoiceShutdownCommand(fallbackText)) {
                submittedFinal = true;
                lastVoiceSubmitRef.current = { text: fallbackText, atMs: Date.now() };
                shutdownVoiceSession(VOICE_SESSION_ENDED_MESSAGE);
                return;
              }
              submittedFinal = true;
              lastVoiceSubmitRef.current = { text: fallbackText, atMs: Date.now() };
              setInterimCaption('');
              inactivityCtrlRef.current?.enterNonListeningPhase();
              void sendMessageRef.current(fallbackText, false, 'voice');
              return;
            }
          }

          setInterimCaption('');
          if (!hadRecognitionError) recover('ended');
        };

        recognitionRef.current = rec;
        startBrowserSpeech(rec);
        setActionNotice('');
        setConsoleState('listening');
      } catch {
        inactivityCtrlRef.current?.enterNonListeningPhase();
        setError(
          continuousModeRef.current
            ? 'Automatic voice restart was blocked by the browser. Tap Resume Listening.'
            : 'Unable to initialize microphone capture.'
        );
        setConsoleState('error');
      }
    },
    [clearApprovalSession, shutdownVoiceSession, stopListening, stopSpeaking]
  );

  useEffect(() => {
    startApprovalListeningRef.current = startApprovalListening;
    startContinuousCommandRef.current = () => {
      launchRecognitionSession({ continuousTurn: true });
    };
    startContinuousKeepDeadlineRef.current = () => {
      launchRecognitionSession({ continuousTurn: true, keepInactivityDeadline: true });
    };
    sendMessageRef.current = sendMessage;
    handleActionDecisionRef.current = handleActionDecision;
  }, [startApprovalListening, launchRecognitionSession, sendMessage, handleActionDecision]);

  useEffect(() => {
    if (!wakeOwner) return;
    let closed = false;
    let turn=0;
    let queuedCommand='';
    function submit(text:string){
      if (sendingRef.current) {
        queuedCommand=text;
        setWakeLabel('Command queued');
      } else {
        queuedCommand='';
        void sendMessageRef.current(text,false,'voice');
      }
    }
    async function transcribe(encoded:string){
      if(!cloudSpeech)return;
      const id=++turn;
      try{
        const audio=new Blob([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],{type:'audio/wav'});
        if(closed||turn!==id)return;
        const response=await fetch('/api/wake/transcribe',{method:'POST',headers:{'Content-Type':'audio/wav','X-ARC-Speech-Consent':'groq'},body:audio});
        const result=await response.json();
        if(closed||turn!==id)return;
        if(!response.ok)throw Error(result.error||'Speech unavailable');
        setInterimCaption(result.text);
        submit(result.text);
      }catch(err){if(!closed&&turn===id)setActionNotice(err instanceof Error?err.message:'Missed command');}
    }
    let timer: number;
    const request = (action: string) => fetch('/api/wake/speech', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({action, owner: wakeOwner, hindi}), keepalive: action === 'stop',
    });
    const stop = () => {
      closed = true;
      turn++;
      appApproval.current = null;
      window.clearTimeout(timer);
      void request('stop').catch(() => undefined);
    };
    const poll = async (action: string) => {
      try {
        const response = await request(action);
        const data = await response.json();
        if (closed) return;
        if (!response.ok) throw new Error(data.error || 'Windows voice unavailable.');
        for (const event of data.events) {
          if (event.kind === 'listening' || event.kind === 'stop') {
            queuedCommand='';
            stopSpeaking(true);
          }
          if (event.kind === 'stop') {turn++;appApproval.current = null;}
          if(event.kind==='listening')turn++;
          if(event.kind==='wav' && cloudSpeech)void transcribe(event.value);
          if (event.kind === 'confirm') {
            turn++;
            stopSpeaking(true);
            const pending = appApproval.current;
            appApproval.current = null;
            if (pending && pending.owner === wakeOwner && pending.expires > Date.now() &&
                pending.phrase === event.value && !sendingRef.current) {
              void handleActionDecisionRef.current(pending.id,'confirm');
            } else setActionNotice('No matching voice approval. Check the action in chat.');
          }
          setWakeLabel(event.kind === 'listening' ? 'Listening' : event.kind === 'missed' ? 'Try again' : 'Wake on');
          if (event.kind === 'command') submit(event.value);
        }
        if(queuedCommand && !sendingRef.current)submit(queuedCommand);
        timer = window.setTimeout(() => void poll('poll'), 300);
      } catch (error) {
        if (!closed) {
          setError(error instanceof Error ? error.message : 'Voice connection lost.');
          setWakeOwner('');
        }
      }
    };
    void poll(cloudSpeech?'start-cloud':'start');
    window.addEventListener('pagehide', stop);
    return () => { window.removeEventListener('pagehide', stop); stop(); };
  }, [wakeOwner, stopSpeaking, hindi,cloudSpeech]);

  const pendingReview = state?.messages.at(-1)?.action_status === 'pending';
  useEffect(() => {
    if (!wakeOwner) return;
    const status = consoleState === 'speaking' ? 'speaking' : sending ? 'thinking' :
      pendingReview ? 'awaiting_approval' : consoleState === 'error' ? 'error' : 'sleeping';
    void fetch('/api/wake/speech', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({ action: 'state', owner: wakeOwner, state: status, detail: status === 'error' ? error?.slice(0, 400) : undefined }),
    }).catch(() => undefined);
  }, [consoleState, error, pendingReview, sending, wakeOwner]);

  useEffect(() => {
    const owner = crypto.randomUUID();
    let pending = false;
    let closed = false;
    const timer = window.setInterval(async () => {
      if (pending || sendingRef.current || document.hidden) return;
      pending = true;
      try {
        const response = await fetch('/api/wake/speech', {
          method: 'POST', headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({action: 'take', owner}),
        });
        if (!response.ok) return;
        const data = await response.json();
        if (!closed && data.command) await sendMessageRef.current(data.command, false, 'text');
      } catch { /* Local agent is optional for chat. */ }
      finally { pending = false; }
    }, 2500);
    return () => { closed = true; window.clearInterval(timer); };
  }, []);

  const toggleSingleMic = () => {
    if (consoleState === 'listening' || consoleState === 'awaiting_approval') {
      stopListening();
      if (continuousModeRef.current) {
        manuallyPausedRef.current = true;
        inactivityCtrlRef.current?.pauseManual();
        setConsoleState('paused');
      } else {
        inactivityCtrlRef.current?.dispose();
        setConsoleState('idle');
      }
      clearApprovalSession();
      setInterimCaption('');
      return;
    }

    voiceShutdownLockRef.current = false;
    manuallyPausedRef.current = false;
    setActionNotice('');
    launchRecognitionSession({ continuousTurn: continuousModeRef.current });
  };

  const toggleContinuousVoiceMode = () => {
    if (continuousMode) {
      shutdownVoiceSession('Continuous Mode is off.');
      return;
    }

    // Enter Continuous Voice Mode explicitly
    voiceShutdownLockRef.current = false;
    continuousModeRef.current = true;
    manuallyPausedRef.current = false;
    setContinuousMode(true);
    localStorage.setItem('arc-continuous-voice', 'on');
    setVoiceSpeakEnabled(true);
    setActionNotice('');
    launchRecognitionSession({ continuousTurn: true });
  };

  const handlePauseContinuous = () => {
    manuallyPausedRef.current = true;
    stopListening();
    stopSpeaking(true);
    inactivityCtrlRef.current?.pauseManual();
    setInterimCaption('');
    setConsoleState('paused');
  };

  const handleResumeContinuous = () => {
    voiceShutdownLockRef.current = false;
    manuallyPausedRef.current = false;
    continuousModeRef.current = true;
    setContinuousMode(true);
    setError('');
    setActionNotice('');
    launchRecognitionSession({ continuousTurn: true });
  };

  const [plannerBusy, setPlannerBusy] = useState(false);

  const handlePlannerAction = async (
    action: 'approve' | 'undo' | 'replan' | 'discard' | 'refresh_conflicts',
    planId: string,
    options?: { allowWithDefaults?: boolean }
  ) => {
    setError('');
    setPlannerBusy(true);
    try {
      const res = await fetch('/api/ai/planner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          planId,
          ...(options?.allowWithDefaults ? { allowWithDefaults: true } : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        activeDraft?: PlannerDraftRecord | null;
        savedPlans?: SavedPlanManifest[];
      };
      if (!res.ok) {
        const msg = json.error || 'Planner action failed.';
        setError(msg);
        showToast({ title: 'Planner action failed', description: msg, tone: 'red' });
        return;
      }
      setState((prev) =>
        prev
          ? {
              ...prev,
              ...(json.activeDraft !== undefined ? { plannerDraft: json.activeDraft } : {}),
              ...(json.savedPlans !== undefined ? { savedPlans: json.savedPlans } : {}),
            }
          : prev
      );
      if (json.message) {
        setActionNotice(json.message);
        showToast({ title: 'Planner updated', description: json.message, tone: 'green' });
      }
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      if (action === 'approve' || action === 'undo' || action === 'replan') {
        await loadChat(state?.activeConversationId);
      }
    } finally {
      setPlannerBusy(false);
    }
  };

  const handleUndoMessageAction = async (messageId: string, undoId: string) => {
    setError('');
    const res = await fetch('/api/ai/actions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'undo', undoId }),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string; result?: string };
    if (!res.ok) {
      setError(json.error || 'Unable to undo.');
      return;
    }
    setUndoIdsByMsg((prev) => {
      const next = { ...prev };
      delete next[messageId];
      return next;
    });
    const msg = json.result || 'Undid executed action.';
    setActionNotice(msg);
    showToast({ title: 'Action undone', description: msg, tone: 'neutral' });
    window.dispatchEvent(new CustomEvent('arc:data-updated'));
    await loadChat(state?.activeConversationId);
  };

  if (loading || !state) return <LoadingCards count={3} />;

  const hasConversation = state.messages.length > 0;

  return (
    <div className="space-y-4">
      {/* Focused Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="font-editorial text-3xl sm:text-4xl font-medium tracking-tight">
            ARC Intelligence
          </h1>
          <p className="text-xs text-[var(--arc-text-secondary)]">
            Grounded executive assistant · {state.model}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href="/settings">
            <Button size="sm" variant="secondary">
              <Shield className="h-4 w-4" /> AI Privacy ({state.allowedCategories.length})
            </Button>
          </Link>
          <Button
            size="sm"
            onClick={() => {
              stopListening();
              stopSpeaking(true);
              clearApprovalSession();
              inactivityCtrlRef.current?.enterNonListeningPhase();
              setState((prev) =>
                prev ? { ...prev, activeConversationId: null, messages: [] } : prev
              );
            }}
          >
            <MessageSquarePlus className="h-4 w-4" /> New Session
          </Button>
        </div>
      </div>

      {/* Unconfigured Provider Notice */}
          <BrowserSpeechSetting />
      {!state.configured && (
        <Card className="border-[var(--arc-warning)]/40 bg-[var(--arc-warning-soft)] space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--arc-warning)]">
            <AlertCircle className="h-4 w-4 shrink-0" />
            AI Provider Setup Required (No Simulated Responses)
          </div>
          <p className="text-xs text-[var(--arc-text-secondary)] leading-relaxed">
            ARC never simulates AI answers. Set <code className="arc-mono">GROQ_API_KEY</code> on the server to activate grounded reasoning.
          </p>
          <Link
            href="/settings"
            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--arc-accent-text)] hover:underline"
          >
            <Settings className="h-3.5 w-3.5" /> Configure AI &amp; Privacy
          </Link>
        </Card>
      )}

      {/* Sessions + Obsidian Voice & Chat Console */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        <Card className="lg:col-span-1 space-y-2.5 max-h-[42dvh] lg:max-h-[76dvh] overflow-y-auto">
          <div className="arc-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
            Sessions ({state.conversations.length})
          </div>
          {state.conversations.length === 0 ? (
            <p className="text-xs text-[var(--arc-text-muted)]">No previous sessions yet.</p>
          ) : (
            <div className="space-y-1.5">
              {state.conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    stopListening();
                    stopSpeaking(true);
                    clearApprovalSession();
                    void loadChat(c.id);
                  }}
                  className={`w-full text-left rounded-xl px-3 py-2 text-xs font-medium truncate cursor-pointer border transition-colors ${
                    state.activeConversationId === c.id
                      ? 'bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)] border-[var(--arc-accent)]/35'
                      : 'border-transparent hover:bg-[var(--arc-surface-elevated)]'
                  }`}
                >
                  {c.title}
                </button>
              ))}
            </div>
          )}
        </Card>

        {/* Obsidian Console Panel */}
        <section className="lg:col-span-3 flex flex-col rounded-[24px] border border-[#2C2C32] bg-[#0B0B0D] text-[#FAF3E1] min-h-[68dvh] max-h-[84dvh] overflow-hidden shadow-[0_24px_60px_-24px_rgba(0,0,0,0.8)]">
          {/* Streamlined Voice Ring Header */}
          <div className="border-b border-[#1E1E24] bg-[#111114] px-4 py-2.5 sm:px-5">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="min-w-0 flex-[1_1_18rem]">
                <ArcVoiceRing
                  state={consoleState}
                  continuousMode={continuousMode}
                  compact={hasConversation}
                  liveCaption={interimCaption}
                />
              </div>

              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                <select aria-label="Wake command language" disabled={!!wakeOwner} value={cloudSpeech?'groq':hindi?'hi':'en'}
                  className="max-w-full rounded-lg bg-[#19191D] p-2 text-xs" onChange={e=>{setHindi(e.target.value==='hi');setCloudSpeech(e.target.value==='groq');}}>
                  <option value="en">English</option>
                  <option value="hi">Hindi / Hinglish · experimental</option>
                  <option value="groq">Send command audio to Groq · multilingual</option>
                </select>
                <button type="button" aria-pressed={!!wakeOwner}
                  disabled={continuousMode}
                  title="Say ARC arise for app commands or ARC dictate for free text. Recognition runs locally. Chat may use your AI provider."
                  className="rounded-full border border-current px-3 py-2 text-xs aria-pressed:text-[#FF6D1F]"
                  onClick={() => {
                    stopListening();
                    setWakeLabel('Starting');
                    setWakeOwner(wakeOwner ? '' : crypto.randomUUID());
                  }}>
                  {wakeOwner ? wakeLabel + ' · Stop mic' : 'Enable ARC arise'}
                </button>
                {speechSupported && (
                  <button
                    type="button"
                    disabled={sending || !!wakeOwner}
                    onClick={toggleContinuousVoiceMode}
                    aria-pressed={continuousMode}
                    className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium cursor-pointer transition-colors disabled:opacity-40 ${
                      continuousMode
                        ? 'border-[#FF6D1F]/70 bg-[#FF6D1F]/20 text-[#FF6D1F]'
                        : 'border-[#2B2B32] bg-[#19191D] text-[#FAF3E1] hover:border-[#FF6D1F]/60'
                    }`}
                  >
                    <Radio className="h-3.5 w-3.5" />
                    {continuousMode ? 'Continuous Mode · On' : 'Continuous Mode · Off'}
                  </button>
                )}

                {continuousMode &&
                  (consoleState === 'paused' ||
                  consoleState === 'paused_inactivity' ||
                  consoleState === 'error' ? (
                    <button
                      type="button"
                      onClick={handleResumeContinuous}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[#3F9E6E]/60 bg-[#3F9E6E]/20 px-3 text-[11px] font-semibold text-[#6EE7B7] cursor-pointer hover:bg-[#3F9E6E]/30"
                    >
                      <Play className="h-3.5 w-3.5" /> Resume Listening
                    </button>
                  ) : (
                    consoleState === 'listening' && (
                      <button
                        type="button"
                        onClick={handlePauseContinuous}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[#D99B26]/55 bg-[#D99B26]/15 px-3 text-[11px] font-medium text-[#FCD34D] cursor-pointer hover:bg-[#D99B26]/25"
                      >
                        <Pause className="h-3.5 w-3.5" /> Pause Voice
                      </button>
                    )
                  ))}

                <button
                  type="button"
                  onClick={() => {
                    if (consoleState === 'speaking') stopSpeaking(true);
                    setVoiceSpeakEnabled((v) => !v);
                  }}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium cursor-pointer transition-colors ${
                    voiceSpeakEnabled
                      ? 'border-[#3F9E6E]/55 bg-[#3F9E6E]/15 text-[#52AD76]'
                      : 'border-[#2B2B32] bg-[#19191D] text-[#A39E93]'
                  }`}
                >
                  {voiceSpeakEnabled ? (
                    <>
                      <Volume2 className="h-3.5 w-3.5" /> Readback On
                    </>
                  ) : (
                    <>
                      <VolumeX className="h-3.5 w-3.5" /> Readback Off
                    </>
                  )}
                </button>

                {voiceSpeakEnabled && voices.length > 0 && (
                  <details className="relative text-xs">
                    <summary className="cursor-pointer">Voice · {speed}×</summary>
                    <div className="absolute right-0 z-20 mt-2 w-56 space-y-3 rounded-xl border border-[#36363D] bg-[#19191D] p-3">
                      <select aria-label="Local voice" className="w-full bg-[#19191D]" value={voiceURI} onChange={e => setVoiceURI(e.target.value)}>
                        <option value="">Kokoro with local fallback</option>
                        {voices.map(v => <option key={v.voiceURI} value={v.voiceURI}>{v.name}</option>)}
                      </select>
                      <input aria-label="Speech rate" type="range" min="0.7" max="1.5" step="0.1" value={speed} onChange={e => setSpeed(Number(e.target.value))} />
                    </div>
                  </details>
                )}
                {consoleState === 'speaking' && (
                  <button
                    type="button"
                    onClick={() => stopSpeaking(true)}
                    className="min-h-[34px] rounded-full border border-[#D14949]/55 bg-[#D14949]/20 px-3 text-[11px] font-medium text-[#FCA5A5] cursor-pointer hover:bg-[#D14949]/30"
                  >
                    Stop Speaking
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Spacious, Readable Chat Log */}
          <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6 space-y-5">
            {!hasConversation ? (
              <div className="space-y-5 py-4 max-w-xl mx-auto text-center">
                <div className="space-y-1.5">
                  <div className="font-editorial text-xl text-[#FAF3E1]">
                    Ask ARC or tap the microphone to speak
                  </div>
                  <p className="text-xs sm:text-sm text-[#A39E93] leading-relaxed">
                    {speechSupported
                      ? 'Hands-free voice capture submits when you finish speaking. Enable Continuous Mode for natural back-and-forth conversation.'
                      : 'Voice capture is unavailable in this browser; type any command below.'}
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  {SUGGESTED_PROMPTS.map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      disabled={sending}
                      onClick={() => void sendMessage(sp, true, 'text')}
                      className="rounded-full border border-[#32323A] bg-[#1A1A1F] px-3.5 py-2 text-xs text-[#F5E7C6] hover:border-[#FF6D1F] disabled:opacity-45 cursor-pointer transition-colors"
                    >
                      {sp}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              state.messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col gap-2 ${
                    m.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  {m.role === 'user' ? (
                    <div className="max-w-[90%] sm:max-w-[78%] rounded-2xl rounded-br-sm bg-[#FF6D1F] px-4 py-3 text-sm font-medium leading-[1.6] text-[#222222] break-words shadow-sm">
                      {m.content}
                    </div>
                  ) : (
                    <div className="w-full max-w-[96%] sm:max-w-[88%] rounded-2xl rounded-bl-sm border border-[#2C2C34] bg-[#18181D] px-4 py-4 sm:px-5 sm:py-4 text-[#FAF3E1] shadow-sm">
                      <FormattedChatMessage content={m.content} />
                    </div>
                  )}

                  {m.sources && m.sources.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pl-1">
                      {m.sources.slice(0, 10).map((s) => s.type==='search' && s.id.startsWith('https://') ? (
                        <a key={s.id} href={s.id} target="_blank" rel="noopener noreferrer" className="underline">{s.title}</a>
                      ) : (
                        <span
                          key={`${m.id}-${s.id}`}
                          className="arc-mono rounded-full border border-[#2C2C34] bg-[#141418] px-2.5 py-0.5 text-[10px] text-[#A39E93]"
                        >
                          {s.type}: {s.title}
                        </span>
                      ))}
                    </div>
                  )}

                  {clarifyOptionsByMsg[m.id] && clarifyOptionsByMsg[m.id].length > 0 && (
                    <div className="flex flex-wrap gap-2 pl-1">
                      {clarifyOptionsByMsg[m.id].map((opt) => (
                        <button
                          key={`${m.id}-${opt.label}`}
                          type="button"
                          disabled={sending}
                          onClick={() => void sendMessage(opt.resolvedCommand, false, 'text')}
                          className="rounded-full border border-[#FF6D1F]/45 bg-[#1C1C22] px-3 py-1.5 text-xs font-medium text-[#FAF3E1] hover:border-[#FF6D1F] cursor-pointer"
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {m.pending_action && (
                    <div className="w-full max-w-lg rounded-2xl border border-[#FF6D1F]/45 bg-[#19191E] p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="arc-mono text-[10px] font-semibold uppercase tracking-wider text-[#FF6D1F]">
                          {m.pending_action.type === 'delete_tasks'
                            ? 'Deletion Confirmation Required'
                            : 'Approval Required'}
                        </span>
                        {activeApprovalSession?.messageId === m.id &&
                          m.action_status === 'pending' && (
                            <span className="arc-mono text-[10px] text-[#FBBF24]">
                              Listening for Yes / No
                            </span>
                          )}
                      </div>
                      <p className="text-sm font-medium leading-snug text-[#FAF3E1] break-words">
                        {m.pending_action.summary}
                      </p>
                        <ApprovalPayload action={m.pending_action} />
                      {m.action_status === 'pending' ? (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            variant={m.pending_action.type === 'delete_tasks' ? 'danger' : 'primary'}
                            onClick={() => void handleActionDecision(m.id, 'confirm')}
                          >
                            <Check className="h-3.5 w-3.5" /> Confirm &amp; Apply
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void handleActionDecision(m.id, 'reject')}
                            className="bg-[#27272E] text-[#FAF3E1] border-[#3F3F48]"
                          >
                            <X className="h-3.5 w-3.5" /> Reject
                          </Button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            withStatusIcon
                            tone={m.action_status === 'confirmed' ? 'green' : 'neutral'}
                          >
                            {m.action_status === 'confirmed'
                              ? m.pending_action?.type === 'execute_computer_command' ? 'Approved' : 'Confirmed & executed'
                              : m.action_status === 'confirming' ? 'Processing' : 'Rejected'}
                          </Badge>
                          {m.action_status === 'confirmed' && undoIdsByMsg[m.id] && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleUndoMessageAction(m.id, undoIdsByMsg[m.id])
                              }
                              className="inline-flex items-center gap-1 rounded-full border border-[#4E4B45] bg-[#2A2A29] px-3 py-1 text-[11px] font-medium text-[#FAF3E1] hover:border-[#FF6D1F] cursor-pointer"
                            >
                              <RotateCcw className="h-3 w-3" /> Undo
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
            {streamText && <div className="whitespace-pre-wrap break-words p-4 text-sm">{streamText}</div>}
            <PlannerDraftCard
              draft={state.plannerDraft ?? null}
              savedPlans={state.savedPlans ?? []}
              busy={plannerBusy || sending}
              onAction={handlePlannerAction}
            />
            <div ref={messagesEndRef} />
          </div>

          {consoleState === 'paused_inactivity' && (
            <div className="mx-4 mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D99B26]/50 bg-[#D99B26]/15 px-3.5 py-2.5 text-xs text-[#FCD34D]">
              <span>{CONTINUOUS_INACTIVITY_MESSAGE}</span>
              <button
                type="button"
                onClick={handleResumeContinuous}
                className="inline-flex items-center gap-1 rounded-full border border-[#FCD34D]/45 bg-[#222222] px-3 py-1 text-[11px] font-semibold text-[#FAF3E1] cursor-pointer hover:border-[#FF6D1F]"
              >
                <Play className="h-3 w-3" /> Resume Listening
              </button>
            </div>
          )}

          {error && (
            <div className="mx-4 mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D14949]/45 bg-[#D14949]/15 px-3.5 py-2.5 text-xs text-[#FCA5A5]">
              <span>{error}</span>
              {speechSupported && (
                <button
                  type="button"
                  onClick={continuousMode ? handleResumeContinuous : toggleSingleMic}
                  className="inline-flex items-center gap-1 rounded-full border border-[#FCA5A5]/40 bg-[#D14949]/20 px-2.5 py-1 text-[11px] font-semibold text-[#FAF3E1] cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" /> Retry Mic
                </button>
              )}
            </div>
          )}

          {activeApprovalSession && !sending && consoleState !== 'awaiting_approval' && (
            <Button size="sm" onClick={startApprovalListening}>Retry voice approval</Button>
          )}
          {actionNotice && (
            <div className="mx-4 mb-2.5 rounded-xl border border-[#3F9E6E]/45 bg-[#3F9E6E]/15 px-3.5 py-2 text-xs text-[#6EE7B7]">
              {actionNotice}
            </div>
          )}

          {/* Clean Composer Pill */}
          <div className="border-t border-[#1E1E24] bg-[#111114] px-3 py-3 sm:px-5 sm:py-3.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(undefined, false, 'text');
              }}
              className="mx-auto flex items-center gap-2"
            >
              <div className="flex flex-1 flex-col rounded-2xl border border-[#32323A] bg-[#1C1C22] px-4 py-1.5 focus-within:border-[#FF6D1F]">
                <textarea
                  rows={prompt.includes('\n') || prompt.length > 140 ? Math.min(6, Math.max(2, prompt.split('\n').length)) : 1}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void sendMessage(undefined, false, 'text');
                    }
                  }}
                  placeholder={
                    state.configured
                      ? 'Ask anything, paste a full month study plan (up to 30,000 chars), or tap mic...'
                      : 'Ask Calendar / schedule commands, or configure GROQ_API_KEY for general AI...'
                  }
                  disabled={sending}
                  className="w-full min-h-[38px] max-h-40 resize-y border-0 bg-transparent py-2 text-sm leading-relaxed text-[#FAF3E1] placeholder:text-[#8E8A82] focus:outline-none"
                />
                {prompt.length >= 2000 && (
                  <div
                    className={`pb-1 text-right arc-mono text-[10px] ${
                      prompt.length > CHAT_MESSAGE_MAX_CHARS ? 'text-[#FCA5A5]' : 'text-[#A39E93]'
                    }`}
                  >
                    {prompt.length.toLocaleString()} / {CHAT_MESSAGE_MAX_CHARS.toLocaleString()} chars
                    {prompt.length > CHAT_MESSAGE_MAX_CHARS ? ' — too long' : ''}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={toggleSingleMic}
                disabled={sending}
                aria-label={
                  consoleState === 'listening' || consoleState === 'awaiting_approval'
                    ? 'Stop listening'
                    : 'Speak command'
                }
                title={
                  speechSupported
                    ? 'Tap to speak (auto-submits when finished)'
                    : 'Speech recognition unavailable in this browser'
                }
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border cursor-pointer transition-all disabled:opacity-40 ${
                  consoleState === 'listening' || consoleState === 'awaiting_approval'
                    ? 'border-[#FF6D1F] bg-[#FF6D1F] text-[#FAF3E1] scale-105'
                    : 'border-[#32323A] bg-[#1C1C22] text-[#FAF3E1] hover:border-[#FF6D1F]'
                }`}
              >
                {speechSupported ? (
                  <Mic className="h-4 w-4" />
                ) : (
                  <MicOff className="h-4 w-4 text-[#A39E93]" />
                )}
              </button>

              {(prompt ||
                consoleState === 'listening' ||
                consoleState === 'awaiting_approval' ||
                consoleState === 'speaking') && (
                <button
                  type="button"
                  onClick={() => {
                    setPrompt('');
                    setInterimCaption('');
                    stopListening();
                    stopSpeaking(true);
                    clearApprovalSession();
                    if (continuousModeRef.current) {
                      manuallyPausedRef.current = true;
                      inactivityCtrlRef.current?.pauseManual();
                      setConsoleState('paused');
                    } else {
                      inactivityCtrlRef.current?.dispose();
                      setConsoleState('idle');
                    }
                  }}
                  aria-label="Cancel or clear input"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#32323A] bg-[#1C1C22] text-[#A39E93] hover:text-[#FAF3E1] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}

              {prompt.trim() && (
                <button
                  type="submit"
                  disabled={sending}
                  aria-label="Send prompt"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#FF6D1F] text-[#FAF3E1] hover:opacity-90 disabled:opacity-40 cursor-pointer transition-opacity"
                >
                  <Send className="h-4 w-4" />
                </button>
              )}
            </form>
          </div>
        </section>
      </div>
    </div>
  );
}
