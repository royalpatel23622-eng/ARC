'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Check,
  MessageSquarePlus,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Settings,
  Shield,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { FormattedChatMessage } from '@/components/ai/FormattedChatMessage';
import {
  Badge,
  Button,
  Card,
  Input,
  LoadingCards,
} from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import { cleanTextForSpeech } from '@/lib/ai/speech-cleaner';
import {
  buildApprovalPromptSpeech,
  canSubmitVoiceTranscript,
  createBoundApprovalSession,
  evaluateSpokenApprovalAttempt,
  extractSpeechTranscripts,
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
}

type ConsoleState =
  | 'idle'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'awaiting_approval'
  | 'error';

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<SpeechResultItemLike> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

const SUGGESTED_PROMPTS = [
  'What are my top priorities today?',
  'Which JEE chapters need revision?',
  'Analyse my last five mock tests.',
  'Build a weekly study plan using my available schedule.',
  'Which founders need a follow-up?',
];

function ArcVoiceRing({
  state,
  compact,
  liveCaption,
}: {
  state: ConsoleState;
  compact: boolean;
  liveCaption?: string;
}) {
  const gradColors =
    state === 'error'
      ? { a: '#EF4444', b: '#F97316', c: '#FCA5A5' }
      : state === 'awaiting_approval'
        ? { a: '#FBBF24', b: '#FF6D1F', c: '#F5E7C6' }
        : state === 'speaking'
          ? { a: '#34D399', b: '#38BDF8', c: '#FBBF24' }
          : state === 'processing'
            ? { a: '#FBBF24', b: '#FF6D1F', c: '#38BDF8' }
            : state === 'listening'
              ? { a: '#FF6D1F', b: '#FBBF24', c: '#34D399' }
              : { a: '#FBBF24', b: '#FF6D1F', c: '#38BDF8' };

  const statusText =
    state === 'listening'
      ? liveCaption?.trim() || 'Listening... speak naturally'
      : state === 'processing'
        ? 'Searching saved records...'
        : state === 'speaking'
          ? 'Speaking response'
          : state === 'awaiting_approval'
            ? 'Confirmation required · Say Yes or No'
            : state === 'error'
              ? 'Voice interrupted · Retry or type below'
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
            className={state === 'processing' ? 'arc-orb-spin-fast' : 'arc-orb-spin'}
          >
            <path
              d="M110 26 C154 24, 189 58, 192 106 C195 152, 158 190, 108 192 C60 194, 24 156, 28 108 C32 58, 68 28, 110 26 Z"
              stroke="url(#arc-plasma-a)"
              strokeWidth={state === 'idle' ? '6' : '8'}
              strokeLinecap="round"
              filter="url(#arc-ring-glow)"
              opacity="0.92"
            />
          </g>

          <g
            style={{ transformOrigin: '110px 110px' }}
            className={state === 'processing' ? 'arc-orb-spin' : 'arc-orb-spin-rev'}
          >
            <path
              d="M112 31 C159 35, 192 70, 186 116 C180 162, 146 190, 102 187 C58 184, 28 144, 34 100 C40 56, 72 28, 112 31 Z"
              stroke="url(#arc-plasma-b)"
              strokeWidth="4.2"
              strokeLinecap="round"
              filter="url(#arc-ring-glow)"
              opacity="0.88"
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
        <p className="text-sm font-medium text-[#FAF3E1] break-words">{statusText}</p>
        {state === 'listening' && (
          <p className="mt-0.5 text-xs text-[#A39E93]">
            Submitting automatically when you pause
          </p>
        )}
        {state === 'awaiting_approval' && (
          <p className="mt-0.5 text-xs text-[#FBBF24]">
            Bound voice approval active · Or use buttons below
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
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [consoleState, setConsoleState] = useState<ConsoleState>('idle');
  const [voiceSpeakEnabled, setVoiceSpeakEnabled] = useState(true);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [undoIdsByMsg, setUndoIdsByMsg] = useState<Record<string, string>>({});
  const [activeApprovalSession, setActiveApprovalSession] =
    useState<BoundApprovalSession | null>(null);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const approvalSessionRef = useRef<BoundApprovalSession | null>(null);
  const approvalTimerRef = useRef<number | null>(null);
  const sendingRef = useRef(false);
  const lastVoiceSubmitRef = useRef<{ text: string; atMs: number }>({
    text: '',
    atMs: 0,
  });
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const startApprovalListeningRef = useRef<() => void>(() => {});
  const sendMessageRef = useRef<
    (textToSend?: string, forceNewChat?: boolean, origin?: 'text' | 'voice') => Promise<void>
  >(async () => {});
  const handleActionDecisionRef = useRef<
    (messageId: string, decision: 'confirm' | 'reject') => Promise<void>
  >(async () => {});

  const clearApprovalSession = useCallback(() => {
    if (approvalTimerRef.current !== null) {
      window.clearTimeout(approvalTimerRef.current);
      approvalTimerRef.current = null;
    }
    approvalSessionRef.current = null;
    setActiveApprovalSession(null);
  }, []);

  const stopListening = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore recognition stop hiccup
    }
    recognitionRef.current = null;
  }, []);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setConsoleState((prev) => (prev === 'speaking' ? 'idle' : prev));
  }, []);

  const speakCleanText = useCallback(
    (rawText: string, options?: { force?: boolean; onFinished?: () => void }) => {
      if (
        (!voiceSpeakEnabled && !options?.force) ||
        typeof window === 'undefined' ||
        !('speechSynthesis' in window)
      ) {
        options?.onFinished?.();
        return;
      }

      const spoken = cleanTextForSpeech(rawText);
      window.speechSynthesis.cancel();
      if (!spoken) {
        options?.onFinished?.();
        return;
      }

      const utterance = new SpeechSynthesisUtterance(spoken);
      utterance.rate = 1.02;
      utterance.onstart = () => setConsoleState('speaking');
      utterance.onend = () => {
        setConsoleState((prev) => (prev === 'speaking' ? 'idle' : prev));
        options?.onFinished?.();
      };
      utterance.onerror = () => {
        setConsoleState((prev) => (prev === 'speaking' ? 'idle' : prev));
        options?.onFinished?.();
      };
      window.speechSynthesis.speak(utterance);
    },
    [voiceSpeakEnabled]
  );

  const loadChat = useCallback(async (convId?: string | null) => {
    try {
      const qs = convId ? `?conversationId=${encodeURIComponent(convId)}` : '';
      const res = await fetch(`/api/ai/chat${qs}`);
      if (res.ok) {
        const json = (await res.json()) as AiChatState;
        setState(json);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadChat();
    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    if (typeof window !== 'undefined' && (w.SpeechRecognition || w.webkitSpeechRecognition)) {
      queueMicrotask(() => setSpeechSupported(true));
    }
    return () => {
      stopListening();
      clearApprovalSession();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [loadChat, stopListening, clearApprovalSession]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [state?.messages.length]);

  const handleActionDecision = useCallback(
    async (messageId: string, decision: 'confirm' | 'reject') => {
      setError('');
      stopListening();
      clearApprovalSession();

      const res = await fetch('/api/ai/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId, decision }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        result?: string;
        undoId?: string | null;
      };
      if (!res.ok) {
        const errMsg = json.error || 'Failed to process action.';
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
      setConsoleState('idle');
    },
    [clearApprovalSession, loadChat, showToast, state?.activeConversationId, stopListening]
  );

  const startApprovalListening = useCallback(() => {
    const session = approvalSessionRef.current;
    if (!session || session.locked || Date.now() > session.expiresAtMs) {
      clearApprovalSession();
      setConsoleState('idle');
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechCtor) {
      // Browser lacks SpeechRecognition -> fall back cleanly to visible Yes/No buttons
      setConsoleState('idle');
      return;
    }

    stopListening();
    try {
      const rec = new SpeechCtor();
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang = 'en-IN';

      let handledFinal = false;

      rec.onresult = (ev) => {
        if (handledFinal) return;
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
          speakCleanText('Confirmed. Applying your action now.', { force: true });
          void handleActionDecisionRef.current(evaluation.messageId, 'confirm');
          return;
        }

        if (evaluation.status === 'execute_reject') {
          if (approvalSessionRef.current) approvalSessionRef.current.locked = true;
          speakCleanText('Cancelled. No changes made.', { force: true });
          void handleActionDecisionRef.current(evaluation.messageId, 'reject');
          return;
        }

        // Ambiguous response -> ask again and allow a retry if window remains valid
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

      rec.onerror = () => {
        setInterimCaption('');
        setConsoleState((prev) => (prev === 'awaiting_approval' ? 'idle' : prev));
      };

      rec.onend = () => {
        recognitionRef.current = null;
        if (!handledFinal) {
          setInterimCaption('');
          setConsoleState((prev) => (prev === 'awaiting_approval' ? 'idle' : prev));
        }
      };

      recognitionRef.current = rec;
      rec.start();
      setConsoleState('awaiting_approval');
    } catch {
      setConsoleState('idle');
    }
  }, [clearApprovalSession, speakCleanText, stopListening]);

  const sendMessage = useCallback(
    async (
      textToSend?: string,
      forceNewChat = false,
      origin: 'text' | 'voice' = 'text'
    ) => {
      const content = (textToSend ?? prompt).trim();
      if (!content || sendingRef.current) return;

      clearApprovalSession();
      stopListening();
      stopSpeaking();
      setError('');
      setActionNotice('');
      setInterimCaption('');
      sendingRef.current = true;
      setSending(true);
      setConsoleState('processing');

      try {
        const res = await fetch('/api/ai/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            conversationId: forceNewChat ? null : state?.activeConversationId,
            message: content,
            newChat: forceNewChat,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          error?: string;
          conversationId?: string;
          assistantMessage?: AiMessage;
        };
        if (!res.ok) {
          const msg = json.error || 'Unable to contact ARC AI.';
          setError(msg);
          setConsoleState('error');
          showToast({ title: 'ARC request failed', description: msg, tone: 'red' });
          return;
        }
        if (!textToSend) setPrompt('');
        await loadChat(json.conversationId || state?.activeConversationId);

        const assistantMsg = json.assistantMessage;
        const shouldSpeak = origin === 'voice' || voiceSpeakEnabled;

        if (assistantMsg?.pending_action && assistantMsg.action_status === 'pending') {
          if (shouldSpeak && speechSupported) {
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
              force: origin === 'voice',
            });
          } else {
            setConsoleState('idle');
          }
          return;
        }

        if (shouldSpeak && assistantMsg?.content) {
          speakCleanText(assistantMsg.content, { force: origin === 'voice' });
        } else {
          setConsoleState('idle');
        }
      } finally {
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
      state?.activeConversationId,
      stopListening,
      stopSpeaking,
      voiceSpeakEnabled,
    ]
  );

  useEffect(() => {
    startApprovalListeningRef.current = startApprovalListening;
    sendMessageRef.current = sendMessage;
    handleActionDecisionRef.current = handleActionDecision;
  }, [startApprovalListening, sendMessage, handleActionDecision]);

  const startVoiceCommand = () => {
    if (consoleState === 'listening' || consoleState === 'awaiting_approval') {
      stopListening();
      clearApprovalSession();
      setInterimCaption('');
      setConsoleState('idle');
      return;
    }

    stopSpeaking();
    clearApprovalSession();

    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechCtor) {
      setError('Speech recognition is unavailable in this browser. Use the text box below.');
      setConsoleState('error');
      return;
    }

    setError('');
    setInterimCaption('');

    try {
      const rec = new SpeechCtor();
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang = 'en-IN';

      let submittedFinal = false;

      rec.onresult = (ev) => {
        if (submittedFinal) return;
        const { finalText, interimText, hasFinal } = extractSpeechTranscripts(ev.results);
        if (interimText) {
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

        submittedFinal = true;
        lastVoiceSubmitRef.current = { text: finalText, atMs: Date.now() };
        setInterimCaption('');
        rec.stop();
        void sendMessageRef.current(finalText, false, 'voice');
      };

      rec.onerror = (ev) => {
        setInterimCaption('');
        const msg =
          ev.error === 'not-allowed'
            ? 'Microphone permission was denied. Allow mic access or type below.'
            : ev.error === 'no-speech'
              ? 'No speech detected. Tap the microphone to try again.'
              : `Voice capture error (${ev.error}). Try again or use text input.`;
        setError(msg);
        setConsoleState('error');
      };

      rec.onend = () => {
        recognitionRef.current = null;
        if (!submittedFinal) {
          setInterimCaption('');
          setConsoleState((prev) => (prev === 'listening' ? 'idle' : prev));
        }
      };

      recognitionRef.current = rec;
      rec.start();
      setConsoleState('listening');
    } catch {
      setError('Unable to initialize microphone capture.');
      setConsoleState('error');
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
              stopSpeaking();
              clearApprovalSession();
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
                    stopSpeaking();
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
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <ArcVoiceRing
                  state={consoleState}
                  compact={hasConversation}
                  liveCaption={interimCaption}
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (consoleState === 'speaking') stopSpeaking();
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

                {consoleState === 'speaking' && (
                  <button
                    type="button"
                    onClick={stopSpeaking}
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
                      ? 'Hands-free voice capture automatically sends when you finish speaking.'
                      : 'Voice capture is unavailable in this browser; type any command below.'}
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  {SUGGESTED_PROMPTS.map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      disabled={!state.configured || sending}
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
                      {m.sources.slice(0, 4).map((s) => (
                        <span
                          key={`${m.id}-${s.id}`}
                          className="arc-mono rounded-full border border-[#2C2C34] bg-[#141418] px-2.5 py-0.5 text-[10px] text-[#A39E93]"
                        >
                          {s.type}: {s.title}
                        </span>
                      ))}
                    </div>
                  )}

                  {m.pending_action && (
                    <div className="w-full max-w-lg rounded-2xl border border-[#FF6D1F]/45 bg-[#19191E] p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="arc-mono text-[10px] font-semibold uppercase tracking-wider text-[#FF6D1F]">
                          Approval Required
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
                      {m.action_status === 'pending' ? (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            size="sm"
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
                              ? 'Confirmed & executed'
                              : 'Rejected'}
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
            <div ref={messagesEndRef} />
          </div>

          {error && (
            <div className="mx-4 mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D14949]/45 bg-[#D14949]/15 px-3.5 py-2.5 text-xs text-[#FCA5A5]">
              <span>{error}</span>
              {speechSupported && consoleState === 'error' && (
                <button
                  type="button"
                  onClick={startVoiceCommand}
                  className="inline-flex items-center gap-1 rounded-full border border-[#FCA5A5]/40 bg-[#D14949]/20 px-2.5 py-1 text-[11px] font-semibold text-[#FAF3E1] cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" /> Retry Mic
                </button>
              )}
            </div>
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
              <div className="flex flex-1 items-center rounded-full border border-[#32323A] bg-[#1C1C22] px-4 py-1 focus-within:border-[#FF6D1F]">
                <Input
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder={
                    state.configured
                      ? 'Ask anything or tap mic...'
                      : 'Configure GROQ_API_KEY in .env.local to enable ARC'
                  }
                  disabled={!state.configured || sending}
                  className="min-h-[42px] border-0 bg-transparent px-0 text-sm text-[#FAF3E1] placeholder:text-[#8E8A82] focus:ring-0"
                />
              </div>

              <button
                type="button"
                onClick={startVoiceCommand}
                disabled={!state.configured || sending}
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
                    stopSpeaking();
                    clearApprovalSession();
                    setConsoleState('idle');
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
                  disabled={!state.configured || sending}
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
