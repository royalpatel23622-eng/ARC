'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Check,
  Command,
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
import {
  Badge,
  Button,
  Card,
  Input,
  LoadingCards,
} from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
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

type ConsoleState = 'idle' | 'listening' | 'processing' | 'speaking' | 'error';

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const SUGGESTED_PROMPTS = [
  'What are my top priorities today?',
  'Which JEE chapters need revision?',
  'Analyse my last five mock tests.',
  'Build a weekly study plan using my available schedule.',
  'Which founders need a follow-up?',
  'What is delaying my project?',
];

/**
 * Futuristic Luminous Multi-Filament Voice Ring (directly inspired by Reference 5 Libraries.dev Voice Ring).
 * Features layered organic curves, isolated luminous filter glow, directional dotted azimuth reticle,
 * miniature Thinking pill badge, and crisp visual states for idle, listening, processing, speaking, and error.
 */
function ArcVoiceRing({
  state,
  liveCaption,
}: {
  state: ConsoleState;
  liveCaption?: string;
}) {
  const gradColors =
    state === 'error'
      ? { a: '#EF4444', b: '#F97316', c: '#FCA5A5' }
      : state === 'speaking'
      ? { a: '#34D399', b: '#38BDF8', c: '#FBBF24' }
      : state === 'processing'
      ? { a: '#FBBF24', b: '#FF6D1F', c: '#38BDF8' }
      : state === 'listening'
      ? { a: '#FF6D1F', b: '#FBBF24', c: '#34D399' }
      : { a: '#FBBF24', b: '#FF6D1F', c: '#38BDF8' };

  const statusTag =
    state === 'listening'
      ? 'LISTENING · LIVE VOICE'
      : state === 'processing'
      ? 'THINKING · SEARCHING RECORDS'
      : state === 'speaking'
      ? 'SPEAKING · EXECUTIVE BRIEF'
      : state === 'error'
      ? 'SIGNAL INTERRUPTED'
      : 'VOICE RING · STANDBY';

  return (
    <div className="relative flex flex-col items-center justify-center py-6 select-none overflow-hidden">
      {/* Subtle Dotted Radial Compass Reticle on Right (Reference 5 detail) */}
      <svg
        viewBox="0 0 120 120"
        className="pointer-events-none absolute right-4 top-6 hidden h-28 w-28 opacity-55 sm:block"
        fill="none"
        aria-hidden="true"
      >
        <circle cx="72" cy="60" r="34" stroke="#52525B" strokeWidth="1" strokeDasharray="1.5 4.5" />
        <circle cx="72" cy="60" r="24" stroke="#71717A" strokeWidth="1" strokeDasharray="1.5 3.5" />
        <path
          d="M36 22 A48 48 0 0 0 36 98"
          stroke="#A1A1AA"
          strokeWidth="2"
          strokeDasharray="1.5 7.5"
          strokeLinecap="round"
        />
        <line x1="0" y1="60" x2="26" y2="60" stroke="#52525B" strokeWidth="1.2" strokeDasharray="1.5 5" />
        <circle cx="72" cy="60" r="6" fill="#FAF3E1" />
      </svg>

      {/* Main Luminous Plasma Ring Stack */}
      <div className="relative flex h-52 w-52 items-center justify-center">
        {/* Soft ambient radial wash behind ring only */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute h-40 w-40 rounded-full opacity-25 transition-all duration-500"
          style={{
            background: `radial-gradient(circle, ${gradColors.b}66 0%, ${gradColors.c}22 45%, transparent 72%)`,
          }}
        />

        <svg
          viewBox="0 0 220 220"
          className={`relative h-48 w-48 ${
            state === 'listening' || state === 'speaking' ? 'arc-orb-pulse' : ''
          }`}
          fill="none"
          role="img"
          aria-label={`ARC voice ring state: ${state}`}
        >
          <defs>
            <linearGradient id="arc-plasma-a" x1="20" y1="20" x2="200" y2="200" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor={gradColors.a} />
              <stop offset="50%" stopColor={gradColors.b} />
              <stop offset="100%" stopColor={gradColors.c} />
            </linearGradient>
            <linearGradient id="arc-plasma-b" x1="200" y1="30" x2="30" y2="190" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor={gradColors.c} />
              <stop offset="55%" stopColor={gradColors.b} />
              <stop offset="100%" stopColor={gradColors.a} />
            </linearGradient>
            <filter id="arc-ring-glow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="5.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Filament 1: Outer rotating organic contour with luminous glow */}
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

          {/* Filament 2: Counter-rotating interwoven wave */}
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

          {/* Filament 3: Crisp core highlight ribbon */}
          <g
            style={{ transformOrigin: '110px 110px' }}
            className="arc-orb-spin"
          >
            <path
              d="M110 35 C150 35, 182 66, 182 110 C182 152, 150 184, 110 184 C70 184, 38 152, 38 110 C38 66, 70 35, 110 35 Z"
              stroke="#FAF3E1"
              strokeWidth="1.8"
              strokeDasharray="65 45 25 75"
              strokeLinecap="round"
              opacity="0.82"
            />
          </g>
        </svg>

        {/* Reference 5 Floating "Thinking..." Capsule Badge */}
        {state === 'processing' && (
          <div className="absolute -bottom-1 inline-flex items-center gap-2.5 rounded-full border border-[#3F3F46] bg-[#141417]/95 px-4 py-1.5 text-sm font-medium text-[#FAF3E1] shadow-[0_12px_30px_rgba(0,0,0,0.65)]">
            <span className="relative flex h-5 w-5 items-center justify-center">
              <span
                className="h-4 w-4 rounded-full border-2 border-transparent arc-orb-spin-fast"
                style={{
                  borderTopColor: '#FF6D1F',
                  borderRightColor: '#38BDF8',
                  borderBottomColor: '#FBBF24',
                }}
              />
            </span>
            <span>
              Think<span className="text-[#A39E93]">ing...</span>
            </span>
          </div>
        )}
      </div>

      {/* Live spoken / status subtitle beneath the Voice Ring */}
      <p className="mt-2 max-w-md px-4 text-center text-sm font-medium text-[#FAF3E1]/90">
        {liveCaption?.trim()
          ? `"${liveCaption.trim()}"`
          : state === 'listening'
            ? 'Listening for your voice command...'
            : state === 'speaking'
              ? 'Reading ARC summary aloud...'
              : 'Ready when you are.'}
      </p>
      <div className="arc-mono mt-1.5 text-[10px] tracking-[0.2em] uppercase text-[#7E7A72]">
        {statusTag}
      </div>
    </div>
  );
}

export default function ArcAssistantPage() {
  const { showToast } = useToast();
  const [state, setState] = useState<AiChatState | null>(null);
  const [loading, setLoading] = useState(true);
  const [prompt, setPrompt] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [consoleState, setConsoleState] = useState<ConsoleState>('idle');
  const [voiceSpeakEnabled, setVoiceSpeakEnabled] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [undoIdsByMsg, setUndoIdsByMsg] = useState<Record<string, string>>({});
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);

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
      recognitionRef.current?.stop();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [loadChat]);

  const speakResponse = (text: string) => {
    if (!voiceSpeakEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }
    window.speechSynthesis.cancel();
    const clean = text.replace(/```[\s\S]*?```/g, '').slice(0, 500);
    if (!clean.trim()) return;
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.rate = 1.02;
    utterance.onstart = () => setConsoleState('speaking');
    utterance.onend = () => setConsoleState('idle');
    utterance.onerror = () => setConsoleState('idle');
    window.speechSynthesis.speak(utterance);
  };

  const stopSpeaking = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setConsoleState('idle');
  };

  const sendMessage = async (textToSend?: string, forceNewChat = false) => {
    const content = (textToSend ?? prompt).trim();
    if (!content) return;
    setError('');
    setActionNotice('');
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
      if (voiceSpeakEnabled && json.assistantMessage?.content) {
        speakResponse(json.assistantMessage.content);
      } else {
        setConsoleState('idle');
      }
    } finally {
      setSending(false);
    }
  };

  const toggleMicrophone = () => {
    if (consoleState === 'listening') {
      recognitionRef.current?.stop();
      setConsoleState('idle');
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechCtor) {
      setError('Browser SpeechRecognition is unavailable on this browser. Use text input below.');
      setConsoleState('error');
      return;
    }

    setError('');
    try {
      const rec = new SpeechCtor();
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang = 'en-IN';
      rec.onresult = (ev) => {
        const lastIdx = ev.results.length - 1;
        if (lastIdx >= 0) {
          const spoken = ev.results[lastIdx][0]?.transcript || '';
          setPrompt(spoken);
        }
      };
      rec.onerror = (ev) => {
        setError(`Microphone input error: ${ev.error}`);
        setConsoleState('error');
      };
      rec.onend = () => {
        setConsoleState((prev) => (prev === 'listening' ? 'idle' : prev));
      };
      recognitionRef.current = rec;
      rec.start();
      setConsoleState('listening');
    } catch {
      setError('Unable to initialize microphone capture.');
      setConsoleState('error');
    }
  };

  const handleActionDecision = async (
    messageId: string,
    decision: 'confirm' | 'reject'
  ) => {
    setError('');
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
      setError(json.error || 'Failed to process action.');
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

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <div className="arc-mono flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--arc-accent-text)]">
            <Command className="h-3.5 w-3.5" />
            Voice &amp; Grounded Intelligence
          </div>
          <h1 className="font-editorial mt-1 text-3xl sm:text-4xl font-medium tracking-tight">
            ARC Console
          </h1>
          <p className="text-xs text-[var(--arc-text-secondary)]">
            Grounded executive assistant · {state.provider} ({state.model})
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
              stopSpeaking();
              setState((prev) =>
                prev ? { ...prev, activeConversationId: null, messages: [] } : prev
              );
            }}
          >
            <MessageSquarePlus className="h-4 w-4" /> New Session
          </Button>
        </div>
      </div>

      {/* Unconfigured Provider Notice (No Simulated Responses) */}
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

      {/* Futuristic Dark Voice Stage + Conversation History Split */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        {/* Session History Sidebar */}
        <Card className="lg:col-span-1 space-y-2.5 max-h-[58dvh] overflow-y-auto">
          <div className="arc-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
            Sessions ({state.conversations.length})
          </div>
          {state.conversations.length === 0 ? (
            <p className="text-xs text-[var(--arc-text-muted)]">No previous conversations yet.</p>
          ) : (
            <div className="space-y-1.5">
              {state.conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => void loadChat(c.id)}
                  className={`w-full text-left rounded px-3 py-2 text-xs font-medium truncate cursor-pointer border transition-colors ${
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

        {/* Dedicated Dark Obsidian Voice Console (always deep pitch obsidian stage) */}
        <section className="lg:col-span-3 flex flex-col rounded-[24px] border border-[#2C2C32] bg-[#0B0B0D] text-[#FAF3E1] min-h-[64dvh] max-h-[80dvh] overflow-hidden shadow-[0_24px_60px_-24px_rgba(0,0,0,0.8)]">
          {/* Top Voice Stage + Telemetry Strip */}
          <div className="border-b border-[#1E1E24] bg-[#111114] arc-dot-grid px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="arc-mono text-[#A39E93]">
                SRC · VOICE RING · {state.allowedCategories.length} SCOPES
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (consoleState === 'speaking') stopSpeaking();
                    setVoiceSpeakEnabled((v) => !v);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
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
                    className="rounded-full border border-[#D14949]/50 bg-[#D14949]/15 px-3 py-1 text-[11px] text-[#FCA5A5] cursor-pointer"
                  >
                    Stop Audio
                  </button>
                )}
              </div>
            </div>

            <ArcVoiceRing
              state={consoleState}
              liveCaption={
                prompt ||
                state.messages
                  .filter((m) => m.role === 'assistant')
                  .slice(-1)[0]?.content?.split('\n')[0]
                  ?.slice(0, 96)
              }
            />
          </div>

          {/* Conversational Transcript Log */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {state.messages.length === 0 ? (
              <div className="space-y-4 py-2">
                <div className="text-center space-y-1">
                  <div className="font-editorial text-lg text-[#FAF3E1]">
                    Ask ARC or tap the microphone to speak
                  </div>
                  <p className="text-xs text-[#ADA38D]">
                    {speechSupported
                      ? 'Web Speech input is available in your browser. Replies stay grounded in saved data.'
                      : 'Live browser speech recognition is unavailable here; type any command below.'}
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  {SUGGESTED_PROMPTS.map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      disabled={!state.configured || sending}
                      onClick={() => void sendMessage(sp, true)}
                      className="rounded border border-[#363532] bg-[#222222] px-3 py-2 text-xs text-[#F5E7C6] hover:border-[#FF6D1F] disabled:opacity-45 cursor-pointer transition-colors"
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
                  className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[92%] sm:max-w-[82%] rounded px-4 py-3 text-xs sm:text-sm whitespace-pre-wrap leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-[#FF6D1F] text-[#222222] font-medium'
                        : 'bg-[#222222] border border-[#363532] text-[#FAF3E1]'
                    }`}
                  >
                    {m.content}
                  </div>

                  {m.sources && m.sources.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {m.sources.slice(0, 4).map((s) => (
                        <span
                          key={`${m.id}-${s.id}`}
                          className="arc-mono rounded border border-[#363532] bg-[#222222] px-2 py-0.5 text-[10px] text-[#ADA38D]"
                        >
                          {s.type}: {s.title}
                        </span>
                      ))}
                    </div>
                  )}

                  {m.pending_action && (
                    <div className="mt-2.5 w-full max-w-md rounded border border-[#FF6D1F]/45 bg-[#222222] p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="arc-mono text-[10px] uppercase tracking-wider text-[#FF6D1F]">
                          Approval Required
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-[#FAF3E1]">
                        {m.pending_action.summary}
                      </div>
                      {m.action_status === 'pending' ? (
                        <div className="flex gap-2">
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
                            className="bg-[#2A2A29] text-[#FAF3E1] border-[#4E4B45]"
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
                              className="inline-flex items-center gap-1 rounded-full border border-[#4E4B45] bg-[#2A2A29] px-2.5 py-0.5 text-[11px] font-medium text-[#FAF3E1] hover:border-[#FF6D1F] cursor-pointer"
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
          </div>

          {error && (
            <div className="mx-4 mb-2 rounded border border-[#E46C64]/45 bg-[#E46C64]/15 px-3 py-2 text-xs text-[#E46C64]">
              {error}
            </div>
          )}
          {actionNotice && (
            <div className="mx-4 mb-2 rounded border border-[#52AD76]/45 bg-[#52AD76]/15 px-3 py-2 text-xs text-[#52AD76]">
              {actionNotice}
            </div>
          )}

          {/* Compact Floating Command Prompt Dock (Reference 5 Ask anything + Mic + X) */}
          <div className="border-t border-[#1E1E24] bg-[#111114] p-3 sm:px-5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage();
              }}
              className="mx-auto flex items-center gap-2"
            >
              <div className="flex flex-1 items-center rounded-full border border-[#32323A] bg-[#202026] px-4 py-1 focus-within:border-[#FF6D1F]">
                <Input
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder={
                    state.configured
                      ? 'Ask anything'
                      : 'Configure GROQ_API_KEY in .env.local to enable ARC'
                  }
                  disabled={!state.configured || sending}
                  className="min-h-[40px] border-0 bg-transparent px-0 text-sm text-[#FAF3E1] placeholder:text-[#8E8A82] focus:ring-0"
                />
              </div>

              <button
                type="button"
                onClick={toggleMicrophone}
                disabled={!state.configured || sending}
                aria-label={consoleState === 'listening' ? 'Stop listening' : 'Speak command'}
                title={
                  speechSupported
                    ? 'Toggle voice input'
                    : 'Voice capture unavailable in this browser'
                }
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border cursor-pointer transition-all disabled:opacity-40 ${
                  consoleState === 'listening'
                    ? 'border-[#FF6D1F] bg-[#FF6D1F] text-[#FAF3E1] scale-105'
                    : 'border-[#32323A] bg-[#202026] text-[#FAF3E1] hover:border-[#FF6D1F]'
                }`}
              >
                {speechSupported ? (
                  <Mic className="h-4 w-4" />
                ) : (
                  <MicOff className="h-4 w-4 text-[#A39E93]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (prompt) setPrompt('');
                  if (consoleState === 'speaking') stopSpeaking();
                  if (consoleState === 'listening') recognitionRef.current?.stop();
                  if (consoleState === 'error') setConsoleState('idle');
                }}
                aria-label="Reset or cancel voice console input"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#32323A] bg-[#202026] text-[#A39E93] hover:text-[#FAF3E1] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>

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
