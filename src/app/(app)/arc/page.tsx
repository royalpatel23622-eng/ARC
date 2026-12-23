'use client';

import { browserSpeechAllowed, browserSpeechNotice, startBrowserSpeech } from '@/lib/ai/browser-speech';

import { responseLines } from '@/lib/ai/chat-stream';
import { ApprovalPayload } from '@/components/ApprovalPayload';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import gsap from 'gsap';
import { Flip } from 'gsap/Flip';
import { SplitText } from 'gsap/SplitText';
import { useGSAP } from '@gsap/react';

gsap.registerPlugin(useGSAP, Flip, SplitText);
import {
  AlertCircle,
  CalendarDays,
  Check,
  Copy,
  History,
  MessageSquarePlus,
  Mic,
  MicOff,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Shield,
  Sparkles,
  Target,
  BookOpen,
  X,
} from 'lucide-react';
import { ArcChatOrb, getOrbStatusLabel, type ArcOrbVisualState } from '@/components/ai/ArcChatOrb';
import { ChatSessionSidebar } from '@/components/ai/ChatSessionSidebar';
import { FormattedChatMessage } from '@/components/ai/FormattedChatMessage';
import { PlannerDraftCard } from '@/components/ai/PlannerDraftCard';
import { VoiceSettingsPopover } from '@/components/ai/VoiceSettingsPopover';
import {
  CHAT_MESSAGE_MAX_CHARS,
  CHAT_MESSAGE_TOO_LONG_ERROR,
} from '@/lib/planner/intent';
import type { PlannerDraftRecord, SavedPlanManifest } from '@/lib/planner/spec';
import {
  Badge,
  Button,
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

const SUGGESTION_CARDS: Array<{
  title: string;
  subtitle: string;
  prompt: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    title: 'Today’s schedule',
    subtitle: 'Agenda, blocks & calendar conflicts',
    prompt: "What's on my schedule today?",
    icon: CalendarDays,
  },
  {
    title: 'Top priorities',
    subtitle: 'Focus on what moves the needle',
    prompt: 'What are my top priorities today?',
    icon: Target,
  },
  {
    title: 'Plan a study month',
    subtitle: 'Build a full schedule with revisions',
    prompt: 'Check my syllabus and help me plan my upcoming study schedule.',
    icon: BookOpen,
  },
  {
    title: 'Free time slots',
    subtitle: 'Find 1-hour windows tomorrow',
    prompt: 'Suggest free 1-hour slots tomorrow.',
    icon: Sparkles,
  },
];

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning.';
  if (hour < 17) return 'Good afternoon.';
  return 'Good evening.';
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
  const [modelOptions, setModelOptions] = useState<Array<{ id: string; label: string }>>([]);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [voicePopoverOpen, setVoicePopoverOpen] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [textError, setTextError] = useState('');
  const [micError, setMicError] = useState('');
  const [aiSuccessFlash, setAiSuccessFlash] = useState(false);
  const successFlashTimerRef = useRef<number | null>(null);
  const triggerAiSuccess = useCallback(() => {
    setAiSuccessFlash(true);
    if (successFlashTimerRef.current !== null) {
      window.clearTimeout(successFlashTimerRef.current);
    }
    successFlashTimerRef.current = window.setTimeout(() => {
      setAiSuccessFlash(false);
      successFlashTimerRef.current = null;
    }, 2400);
  }, []);
  useEffect(() => {
    return () => {
      if (successFlashTimerRef.current !== null) {
        window.clearTimeout(successFlashTimerRef.current);
      }
    };
  }, []);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const autoResizeTextarea = useCallback((el?: HTMLTextAreaElement | null) => {
    const target = el ?? textareaRef.current;
    if (!target) return;
    target.style.height = 'auto';
    const maxPx = 192; // ~8 lines
    target.style.height = `${Math.min(target.scrollHeight, maxPx)}px`;
    target.style.overflowY = target.scrollHeight > maxPx ? 'auto' : 'hidden';
  }, []);
  useEffect(() => {
    autoResizeTextarea();
  }, [prompt, autoResizeTextarea]);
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
  const pageScopeRef = useRef<HTMLDivElement | null>(null);
  const orbFlipStateRef = useRef<Flip.FlipState | null>(null);
  const prevMsgCountRef = useRef<number>(0);
  const prevHasConvRef = useRef<boolean>(false);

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
      setTextError('');
      setMicError('');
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
        setMicError('No local voice available. Install a speech voice in Windows language settings.');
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
          else { setMicError('Local speech playback interrupted.'); finish(); }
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
        setMicError('');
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
      setTextError('');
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
        setTextError(errMsg);
        setConsoleState('idle');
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
    if (!browserSpeechAllowed()) { setMicError(browserSpeechNotice); return; }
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
        setMicError(recognitionRecovery(ev.error, false, 0).message);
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
      setMicError('Could not auto-start voice confirmation. Tap Confirm or Reject below.');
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
        setTextError(CHAT_MESSAGE_TOO_LONG_ERROR);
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
      setTextError('');
      setMicError('');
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
          setTextError(msg);
          setConsoleState('idle');
          showToast({ title: 'ARC request failed', description: msg, tone: 'red' });
          return;
        }
        if (!textToSend) setPrompt('');
        await loadChat(json.conversationId || activeConversationId);

        const assistantMsg = json.assistantMessage;
        if (assistantMsg && !assistantMsg.pending_action) {
          setState(prev => prev && ({ ...prev, messages: prev.messages.map(m => m.id === assistantMsg.id ? assistantMsg : m) }));
          triggerAiSuccess();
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
        setTextError(err instanceof Error ? err.message : 'Unable to complete chat.');
        setConsoleState('idle');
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
      triggerAiSuccess,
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
      if (!browserSpeechAllowed()) { setMicError(browserSpeechNotice); return; }
    const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
      if (!SpeechCtor) {
        setMicError('Speech recognition is unavailable in this browser. Use text input below.');
        setConsoleState('error');
        return;
      }

      stopSpeaking(true);
      clearApprovalSession();
      stopListening();
      setMicError('');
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
            setMicError(message);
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
        setMicError(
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
          setMicError(error instanceof Error ? error.message : 'Voice connection lost.');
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
      body: JSON.stringify({ action: 'state', owner: wakeOwner, state: status, detail: status === 'error' ? micError?.slice(0, 400) : undefined }),
    }).catch(() => undefined);
  }, [consoleState, micError, pendingReview, sending, wakeOwner]);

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
    setMicError('');
    setActionNotice('');
    launchRecognitionSession({ continuousTurn: true });
  };

  const [plannerBusy, setPlannerBusy] = useState(false);

  const handlePlannerAction = async (
    action: 'approve' | 'undo' | 'replan' | 'discard' | 'refresh_conflicts',
    planId: string,
    options?: { allowWithDefaults?: boolean }
  ) => {
    setTextError('');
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
        setTextError(msg);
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
    setTextError('');
    const res = await fetch('/api/ai/actions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'undo', undoId }),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string; result?: string };
    if (!res.ok) {
      setTextError(json.error || 'Unable to undo.');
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

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/models')
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { registry?: Array<{ id: string; displayName?: string; provider?: string }> } | null) => {
        if (cancelled || !json?.registry) return;
        const opts = json.registry.map((m) => ({
          id: m.id,
          label: m.displayName ? `${m.displayName}` : m.id,
        }));
        setModelOptions(opts);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const messageCount = state?.messages.length ?? 0;
  const hasConversationNow = messageCount > 0;

  // Staggered page-load entrance + SplitText on greeting only (respects prefers-reduced-motion)
  useGSAP(
    () => {
      if (loading || !state) return;
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from('[data-arc-header]', {
          y: -10,
          opacity: 0,
          duration: 0.34,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        });
        gsap.from('[data-arc-sidebar]', {
          x: 16,
          opacity: 0,
          duration: 0.38,
          delay: 0.05,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        });
        const cards = gsap.utils.toArray<HTMLElement>('[data-arc-suggestion]');
        if (cards.length > 0) {
          gsap.from(cards, {
            y: 12,
            opacity: 0,
            duration: 0.34,
            stagger: 0.05,
            delay: 0.1,
            ease: 'power2.out',
            clearProps: 'transform,opacity',
          });
        }
        // Subtle hover/press feedback on send button and suggestion cards
        const cleanups: Array<() => void> = [];
        const interactive = gsap.utils.toArray<HTMLElement>('[data-arc-suggestion], [data-arc-send]');
        for (const el of interactive) {
          const onEnter = () => gsap.to(el, { scale: 1.02, duration: 0.16, ease: 'power2.out' });
          const onLeave = () => gsap.to(el, { scale: 1, duration: 0.18, ease: 'power2.out' });
          const onDown = () => gsap.to(el, { scale: 0.96, duration: 0.1, ease: 'power2.out' });
          const onUp = () => gsap.to(el, { scale: 1.02, duration: 0.14, ease: 'power2.out' });
          el.addEventListener('pointerenter', onEnter);
          el.addEventListener('pointerleave', onLeave);
          el.addEventListener('pointerdown', onDown);
          el.addEventListener('pointerup', onUp);
          cleanups.push(() => {
            el.removeEventListener('pointerenter', onEnter);
            el.removeEventListener('pointerleave', onLeave);
            el.removeEventListener('pointerdown', onDown);
            el.removeEventListener('pointerup', onUp);
          });
        }
        return () => cleanups.forEach((fn) => fn());
      });
      return () => mm.revert();
    },
    { scope: pageScopeRef, dependencies: [loading] }
  );

  // SplitText entrance on empty-state greeting ONLY
  useGSAP(
    () => {
      if (loading || !state || hasConversationNow) return;
      const greetingEl = pageScopeRef.current?.querySelector('[data-arc-greeting]');
      if (!greetingEl) return;
      const mm = gsap.matchMedia();
      let split: SplitText | null = null;
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        split = SplitText.create(greetingEl, { type: 'words' });
        gsap.from(split.words, {
          y: 12,
          opacity: 0,
          duration: 0.4,
          stagger: 0.04,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        });
      });
      return () => {
        mm.revert();
        split?.revert();
      };
    },
    { scope: pageScopeRef, dependencies: [loading, hasConversationNow] }
  );

  // Flip transition for orb hero <-> compact + new message slide/fade in
  useGSAP(
    () => {
      if (loading || !state) return;
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        if (prevHasConvRef.current !== hasConversationNow && orbFlipStateRef.current) {
          Flip.from(orbFlipStateRef.current, {
            duration: 0.42,
            ease: 'power2.inOut',
            scale: true,
            absolute: true,
          });
        }
        orbFlipStateRef.current = null;

        if (messageCount > prevMsgCountRef.current) {
          const allMsgs = gsap.utils.toArray<HTMLElement>('[data-arc-message]');
          const newlyAdded = allMsgs.slice(prevMsgCountRef.current);
          if (newlyAdded.length > 0) {
            gsap.from(newlyAdded, {
              y: 10,
              opacity: 0,
              duration: 0.28,
              stagger: 0.04,
              ease: 'power2.out',
              clearProps: 'transform,opacity',
            });
          }
        }
      });
      prevHasConvRef.current = hasConversationNow;
      prevMsgCountRef.current = messageCount;
      return () => mm.revert();
    },
    { scope: pageScopeRef, dependencies: [loading, hasConversationNow, messageCount] }
  );

  const captureOrbFlip = useCallback(() => {
    if (
      typeof window !== 'undefined' &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches &&
      pageScopeRef.current?.querySelector('[data-flip-id="arc-orb"]')
    ) {
      orbFlipStateRef.current = Flip.getState('[data-flip-id="arc-orb"]');
    }
  }, []);

  if (loading || !state) return <LoadingCards count={3} />;

  const handleModelChange = async (nextModel: string) => {
    if (!nextModel) return;
    setState((prev) => (prev ? { ...prev, model: nextModel } : prev));
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ai_model: nextModel }),
      });
      if (res.ok) {
        showToast({ title: 'Model updated', description: nextModel, tone: 'neutral', durationMs: 2000 });
      }
    } catch {
      // keep optimistic label
    }
  };

  const handleCopyReply = async (msgId: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMsgId(msgId);
      window.setTimeout(() => setCopiedMsgId((prev) => (prev === msgId ? null : prev)), 1600);
    } catch {
      showToast({ title: 'Copy unavailable', description: 'Clipboard permission denied.', tone: 'red' });
    }
  };

  const handleRegenerateReply = (assistantMsgIndex: number) => {
    if (!state || sendingRef.current) return;
    for (let i = assistantMsgIndex - 1; i >= 0; i--) {
      if (state.messages[i].role === 'user') {
        void sendMessage(state.messages[i].content, false, 'text');
        return;
      }
    }
  };

  const orbVisualState: ArcOrbVisualState =
    consoleState === 'processing'
      ? 'thinking'
      : consoleState === 'error'
        ? micError
          ? 'error'
          : 'idle'
        : textError && consoleState === 'idle'
          ? 'error'
          : aiSuccessFlash && consoleState === 'idle'
            ? 'success'
            : consoleState;

  const hasConversation = state.messages.length > 0;
  const isOverLimit = prompt.length > CHAT_MESSAGE_MAX_CHARS;

  const startNewSession = () => {
    captureOrbFlip();
    stopListening();
    stopSpeaking(true);
    clearApprovalSession();
    setTextError('');
    setMicError('');
    inactivityCtrlRef.current?.enterNonListeningPhase();
    setState((prev) =>
      prev ? { ...prev, activeConversationId: null, messages: [] } : prev
    );
  };

  const selectConversation = (id: string) => {
    captureOrbFlip();
    stopListening();
    stopSpeaking(true);
    clearApprovalSession();
    setTextError('');
    void loadChat(id);
  };

  const effectiveModelOptions =
    modelOptions.some((o) => o.id === state.model)
      ? modelOptions
      : [{ id: state.model, label: state.model }, ...modelOptions];

  return (
    <div ref={pageScopeRef} className="mx-auto w-full max-w-[1440px] h-full min-h-0 flex flex-col gap-2.5 overflow-hidden">
      {/* Compact One-Line Header */}
      <header
        data-arc-header
        className="shrink-0 flex items-center justify-between gap-2 rounded-full arc-liquid-glass px-3.5 py-1.5 sm:px-4"
      >
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="font-editorial text-lg sm:text-xl font-medium tracking-tight text-[var(--arc-text)] whitespace-nowrap truncate">
            ARC Intelligence
          </h1>
          <select
            aria-label="Select AI model"
            value={state.model}
            onChange={(e) => void handleModelChange(e.target.value)}
            className="hidden sm:block max-w-[11rem] md:max-w-[13rem] truncate rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--arc-text-secondary)] hover:border-[var(--arc-border-strong)] focus:border-[var(--arc-accent)] focus:outline-none cursor-pointer"
          >
            {effectiveModelOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Link
            href="/settings"
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2.5 text-[11px] font-medium text-[var(--arc-text-secondary)] hover:border-[var(--arc-border-strong)] hover:text-[var(--arc-text)] transition-colors whitespace-nowrap"
            title="AI Privacy settings"
          >
            <Shield className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
            <span className="hidden md:inline">AI Privacy ({state.allowedCategories.length})</span>
            <span className="md:hidden arc-mono text-[10px]">{state.allowedCategories.length}</span>
          </Link>
          <button
            type="button"
            onClick={startNewSession}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--arc-accent)] hover:bg-[var(--arc-accent-hover)] px-2.5 sm:px-3 text-[11px] font-semibold text-[var(--arc-accent-ink)] transition-colors cursor-pointer whitespace-nowrap"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">New Session</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (window.matchMedia('(min-width: 1024px)').matches) {
                setSidebarOpen((v) => !v);
              } else {
                setMobileDrawerOpen(true);
              }
            }}
            aria-label="Toggle session history"
            title="History"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-[var(--arc-text-secondary)] hover:border-[var(--arc-border-strong)] hover:text-[var(--arc-text)] transition-colors cursor-pointer"
          >
            <History className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main 2-Column Workspace: Chat + Collapsible Right History Sidebar */}
      <div className="flex-1 min-h-0 flex gap-3 overflow-hidden">
        {/* Main Soft-Glass Chat Panel */}
        <section className="relative flex-1 min-w-0 min-h-0 flex flex-col rounded-[28px] arc-liquid-glass text-[var(--arc-text)] overflow-hidden">
          {/* Subtle theme-aware ambient glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -left-24 h-72 w-72 rounded-full opacity-20"
            style={{
              background: 'radial-gradient(circle, var(--arc-accent) 0%, transparent 70%)',
              filter: 'blur(48px)',
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 -right-20 h-72 w-72 rounded-full opacity-15"
            style={{
              background: 'radial-gradient(circle, var(--arc-sand) 0%, transparent 70%)',
              filter: 'blur(52px)',
            }}
          />

          {/* Compact Active-Conversation Orb Status Bar (appears after first message) */}
          {hasConversation && (
            <div className="relative z-10 shrink-0 flex items-center justify-between gap-2 border-b border-[var(--arc-border)] bg-[var(--arc-surface-elevated)]/65 backdrop-blur-md px-4 py-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <ArcChatOrb
                  state={orbVisualState}
                  variant="compact"
                  continuousMode={continuousMode}
                  liveCaption={interimCaption}
                  onClick={toggleSingleMic}
                />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[var(--arc-text)] truncate">
                    {orbVisualState === 'error' && !micError
                      ? 'Request failed · Check message below'
                      : getOrbStatusLabel(orbVisualState, continuousMode, interimCaption)}
                  </p>
                  <p className="text-[10px] text-[var(--arc-text-muted)] truncate">
                    {state.configured ? state.model : 'Provider not configured'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {consoleState === 'speaking' && (
                  <button
                    type="button"
                    onClick={() => stopSpeaking(true)}
                    className="rounded-full border border-[var(--arc-danger)]/50 bg-[var(--arc-danger-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--arc-danger)] cursor-pointer"
                  >
                    Stop
                  </button>
                )}
                {continuousMode &&
                  (consoleState === 'paused' || consoleState === 'paused_inactivity' || orbVisualState === 'error' ? (
                    <button
                      type="button"
                      onClick={handleResumeContinuous}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-success)]/50 bg-[var(--arc-success-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--arc-success)] cursor-pointer"
                    >
                      <Play className="h-3 w-3" /> Resume
                    </button>
                  ) : consoleState === 'listening' ? (
                    <button
                      type="button"
                      onClick={handlePauseContinuous}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-warning)]/50 bg-[var(--arc-warning-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--arc-warning)] cursor-pointer"
                    >
                      <Pause className="h-3 w-3" /> Pause
                    </button>
                  ) : null)}
              </div>
            </div>
          )}

          {/* Unconfigured Provider Notice (compact, non-blocking) */}
          {!state.configured && (
            <div className="relative z-10 shrink-0 mx-3 mt-2.5 sm:mx-5 flex items-center gap-2 rounded-xl border border-[var(--arc-warning)]/40 bg-[var(--arc-warning-soft)] px-3 py-2 text-[11px] text-[var(--arc-text-secondary)]">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--arc-warning)]" />
              <span className="min-w-0 truncate">
                Set <code className="arc-mono font-semibold">GROQ_API_KEY</code> on the server to enable live AI replies.
              </span>
            </div>
          )}

          {/* Scrollable Message Area / Centered Empty State */}
          <div className="relative z-10 flex-1 min-h-0 flex flex-col overflow-y-auto px-3 py-3 sm:px-6 sm:py-4 space-y-4">
            {!hasConversation ? (
              <div className="flex flex-col items-center justify-center gap-3 sm:gap-4 my-auto py-2 sm:py-4 max-w-2xl mx-auto">
                <div className="flex flex-col items-center gap-2 sm:gap-3 text-center">
                  <ArcChatOrb
                    state={orbVisualState}
                    variant="hero"
                    continuousMode={continuousMode}
                    liveCaption={interimCaption}
                    onClick={toggleSingleMic}
                  />
                  <div className="space-y-1">
                    <h2
                      data-arc-greeting
                      className="font-editorial text-xl sm:text-3xl font-medium tracking-tight text-[var(--arc-text)]"
                    >
                      {getTimeGreeting()} What shall we focus on?
                    </h2>
                    <p className="text-xs sm:text-sm text-[var(--arc-text-muted)]">
                      {orbVisualState === 'idle'
                        ? 'Ask grounded questions, speak a command, or paste a full month study plan.'
                        : getOrbStatusLabel(orbVisualState, continuousMode, interimCaption)}
                    </p>
                  </div>
                </div>

                {/* 4 Soft-Glass Suggestion Cards */}
                <div className="grid w-full grid-cols-2 gap-2 sm:gap-3">
                  {SUGGESTION_CARDS.map((card) => {
                    const Icon = card.icon;
                    return (
                      <button
                        key={card.title}
                        type="button"
                        disabled={sending}
                        data-arc-suggestion
                        onClick={() => {
                          captureOrbFlip();
                          void sendMessage(card.prompt, true, 'text');
                        }}
                        className="group flex flex-col items-start gap-1.5 rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)]/80 backdrop-blur-md p-2.5 sm:p-4 text-left hover:border-[var(--arc-accent)]/55 transition-colors disabled:opacity-45 cursor-pointer"
                      >
                        <span className="flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface)] text-[var(--arc-accent-text)] group-hover:border-[var(--arc-accent)]/40 transition-colors">
                          <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                        </span>
                        <span className="text-xs sm:text-sm font-semibold text-[var(--arc-text)] leading-tight">
                          {card.title}
                        </span>
                        <span className="hidden sm:block text-[11px] text-[var(--arc-text-muted)] leading-snug">
                          {card.subtitle}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              state.messages.map((m, msgIdx) => (
                <div
                  key={m.id}
                  data-arc-message
                  className={`flex flex-col gap-1.5 ${
                    m.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  {m.role === 'user' ? (
                    <div className="max-w-[90%] sm:max-w-[78%] rounded-2xl rounded-br-sm bg-[var(--arc-accent)] px-4 py-2.5 text-sm font-medium leading-[1.6] text-[var(--arc-accent-ink)] break-words shadow-sm">
                      {m.content}
                    </div>
                  ) : (
                    <div className="w-full max-w-[96%] sm:max-w-[86%] space-y-1.5">
                      <div className="rounded-2xl rounded-bl-sm border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)]/90 backdrop-blur-sm px-4 py-3.5 sm:px-5 sm:py-4 text-[var(--arc-text)] shadow-sm">
                        <FormattedChatMessage content={m.content} />
                      </div>
                      {/* Subtle Copy & Regenerate Actions */}
                      <div className="flex items-center gap-1 pl-1">
                        <button
                          type="button"
                          onClick={() => void handleCopyReply(m.id, m.content)}
                          aria-label="Copy reply"
                          title="Copy"
                          className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-elevated)] hover:text-[var(--arc-text)] transition-colors cursor-pointer"
                        >
                          {copiedMsgId === m.id ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-[var(--arc-success)]" />
                              <span className="text-[var(--arc-success)]">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              <span className="hidden sm:inline">Copy</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() => handleRegenerateReply(msgIdx)}
                          aria-label="Regenerate reply"
                          title="Regenerate"
                          className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-elevated)] hover:text-[var(--arc-text)] transition-colors disabled:opacity-40 cursor-pointer"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">Regenerate</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {m.sources && m.sources.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pl-1">
                      {m.sources.slice(0, 10).map((s) =>
                        s.type === 'search' && s.id.startsWith('https://') ? (
                          <a
                            key={s.id}
                            href={s.id}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs text-[var(--arc-accent-text)] underline"
                          >
                            {s.title}
                          </a>
                        ) : (
                          <span
                            key={`${m.id}-${s.id}`}
                            className="arc-mono rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)]/70 px-2.5 py-0.5 text-[10px] text-[var(--arc-text-muted)]"
                          >
                            {s.type}: {s.title}
                          </span>
                        )
                      )}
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
                          className="rounded-full border border-[var(--arc-accent)]/45 bg-[var(--arc-surface-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--arc-text)] hover:border-[var(--arc-accent)] cursor-pointer"
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {m.pending_action && (
                    <div className="w-full max-w-lg rounded-2xl border border-[var(--arc-accent)]/45 bg-[var(--arc-surface-elevated)] p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="arc-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--arc-accent-text)]">
                          {m.pending_action.type === 'delete_tasks'
                            ? 'Deletion Confirmation Required'
                            : 'Approval Required'}
                        </span>
                        {activeApprovalSession?.messageId === m.id &&
                          m.action_status === 'pending' && (
                            <span className="arc-mono text-[10px] text-[var(--arc-warning)]">
                              Listening for Yes / No
                            </span>
                          )}
                      </div>
                      <p className="text-sm font-medium leading-snug text-[var(--arc-text)] break-words">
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
                              ? m.pending_action?.type === 'execute_computer_command'
                                ? 'Approved'
                                : 'Confirmed & executed'
                              : m.action_status === 'confirming'
                                ? 'Processing'
                                : 'Rejected'}
                          </Badge>
                          {m.action_status === 'confirmed' && undoIdsByMsg[m.id] && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleUndoMessageAction(m.id, undoIdsByMsg[m.id])
                              }
                              className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-1 text-[11px] font-medium text-[var(--arc-text)] hover:border-[var(--arc-accent)] cursor-pointer"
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
            {streamText && (
              <div className="w-full max-w-[86%] rounded-2xl rounded-bl-sm border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)]/90 px-4 py-3 text-sm whitespace-pre-wrap break-words text-[var(--arc-text)]">
                {streamText}
              </div>
            )}
            <PlannerDraftCard
              draft={state.plannerDraft ?? null}
              savedPlans={state.savedPlans ?? []}
              busy={plannerBusy || sending}
              onAction={handlePlannerAction}
            />
            <div ref={messagesEndRef} />
          </div>

          {/* Inline Banners (text errors separated cleanly from mic errors) */}
          {consoleState === 'paused_inactivity' && (
            <div className="relative z-10 shrink-0 mx-3 sm:mx-5 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--arc-warning)]/45 bg-[var(--arc-warning-soft)] px-3 py-2 text-xs text-[var(--arc-warning)]">
              <span>{CONTINUOUS_INACTIVITY_MESSAGE}</span>
              <button
                type="button"
                onClick={handleResumeContinuous}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-warning)]/45 bg-[var(--arc-surface)] px-3 py-1 text-[11px] font-semibold text-[var(--arc-text)] cursor-pointer"
              >
                <Play className="h-3 w-3" /> Resume Listening
              </button>
            </div>
          )}

          {textError && (
            <div className="relative z-10 shrink-0 mx-3 sm:mx-5 mb-2 flex items-center justify-between gap-2 rounded-xl border border-[var(--arc-danger)]/45 bg-[var(--arc-danger-soft)] px-3 py-2 text-xs text-[var(--arc-danger)]">
              <span className="min-w-0 break-words">{textError}</span>
              <button
                type="button"
                onClick={() => setTextError('')}
                className="shrink-0 hover:opacity-80 cursor-pointer"
                aria-label="Dismiss error"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {micError && (
            <div className="relative z-10 shrink-0 mx-3 sm:mx-5 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--arc-danger)]/45 bg-[var(--arc-danger-soft)] px-3 py-2 text-xs text-[var(--arc-danger)]">
              <span className="min-w-0 break-words">{micError}</span>
              {speechSupported && (
                <button
                  type="button"
                  onClick={continuousMode ? handleResumeContinuous : toggleSingleMic}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-danger)]/40 bg-[var(--arc-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--arc-text)] cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" /> Retry Mic
                </button>
              )}
            </div>
          )}

          {activeApprovalSession && !sending && consoleState !== 'awaiting_approval' && (
            <div className="relative z-10 shrink-0 px-3 sm:px-5 mb-2">
              <Button size="sm" onClick={startApprovalListening}>Retry voice approval</Button>
            </div>
          )}

          {actionNotice && (
            <div className="relative z-10 shrink-0 mx-3 sm:mx-5 mb-2 rounded-xl border border-[var(--arc-success)]/45 bg-[var(--arc-success-soft)] px-3 py-1.5 text-xs text-[var(--arc-success)]">
              {actionNotice}
            </div>
          )}

          {/* Pinned Soft-Glass Composer */}
          <div className="relative z-20 shrink-0 px-2.5 pb-2.5 pt-1 sm:px-5 sm:pb-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!isOverLimit && prompt.trim()) {
                  if (!hasConversation) captureOrbFlip();
                  void sendMessage(undefined, false, 'text');
                }
              }}
              className={`rounded-2xl border bg-[var(--arc-surface-elevated)]/95 backdrop-blur-md px-3 py-2 shadow-sm transition-colors ${
                isOverLimit
                  ? 'border-[var(--arc-danger)]'
                  : 'border-[var(--arc-border-strong)] focus-within:border-[var(--arc-accent)]'
              }`}
            >
              <textarea
                ref={textareaRef}
                rows={1}
                value={prompt}
                onChange={(e) => {
                  setPrompt(e.target.value);
                  autoResizeTextarea(e.target);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (!isOverLimit && prompt.trim()) {
                      if (!hasConversation) captureOrbFlip();
                      void sendMessage(undefined, false, 'text');
                    }
                  }
                }}
                placeholder={
                  state.configured
                    ? 'Ask ARC anything or paste a study plan...'
                    : 'Ask Calendar / schedule commands...'
                }
                disabled={sending}
                className="w-full min-h-[24px] max-h-[192px] resize-none overflow-y-hidden border-0 bg-transparent px-1 py-0.5 text-sm leading-6 text-[var(--arc-text)] placeholder:text-[var(--arc-text-muted)] focus:outline-none"
              />

              <div className="mt-1.5 flex items-center justify-between gap-2">
                <div
                  className={`min-w-0 truncate arc-mono text-[10px] ${
                    isOverLimit
                      ? 'text-[var(--arc-danger)] font-medium'
                      : prompt.length > CHAT_MESSAGE_MAX_CHARS * 0.85
                        ? 'text-[var(--arc-warning)]'
                        : 'text-[var(--arc-text-muted)]'
                  }`}
                >
                  {isOverLimit
                    ? `Over limit by ${(prompt.length - CHAT_MESSAGE_MAX_CHARS).toLocaleString()} chars`
                    : `${prompt.length.toLocaleString()} / ${CHAT_MESSAGE_MAX_CHARS.toLocaleString()}`}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <VoiceSettingsPopover
                    open={voicePopoverOpen}
                    onToggle={() => setVoicePopoverOpen((v) => !v)}
                    onClose={() => setVoicePopoverOpen(false)}
                    speechSupported={speechSupported}
                    sending={sending}
                    wakeOwner={wakeOwner}
                    wakeLabel={wakeLabel}
                    onToggleWake={() => {
                      stopListening();
                      setWakeLabel('Starting');
                      setWakeOwner(wakeOwner ? '' : crypto.randomUUID());
                    }}
                    hindi={hindi}
                    cloudSpeech={cloudSpeech}
                    onChangeLanguage={(val) => {
                      setHindi(val === 'hi');
                      setCloudSpeech(val === 'groq');
                    }}
                    continuousMode={continuousMode}
                    consoleState={consoleState}
                    onToggleContinuous={toggleContinuousVoiceMode}
                    onPauseContinuous={handlePauseContinuous}
                    onResumeContinuous={handleResumeContinuous}
                    voiceSpeakEnabled={voiceSpeakEnabled}
                    onToggleReadback={() => {
                      if (consoleState === 'speaking') stopSpeaking(true);
                      setVoiceSpeakEnabled((v) => !v);
                    }}
                    voices={voices}
                    voiceURI={voiceURI}
                    onChangeVoiceURI={setVoiceURI}
                    speed={speed}
                    onChangeSpeed={setSpeed}
                  />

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
                    className={`flex h-10 w-10 items-center justify-center rounded-full border cursor-pointer transition-all disabled:opacity-40 ${
                      consoleState === 'listening' || consoleState === 'awaiting_approval'
                        ? 'border-[var(--arc-accent)] bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] scale-105'
                        : 'border-[var(--arc-border)] bg-[var(--arc-surface)] text-[var(--arc-text)] hover:border-[var(--arc-accent)]'
                    }`}
                  >
                    {speechSupported ? (
                      <Mic className="h-4 w-4" />
                    ) : (
                      <MicOff className="h-4 w-4 text-[var(--arc-text-muted)]" />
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
                      className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] text-[var(--arc-text-muted)] hover:text-[var(--arc-text)] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}

                  <button
                    type="submit"
                    data-arc-send
                    disabled={sending || isOverLimit || !prompt.trim()}
                    aria-label="Send prompt"
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] hover:bg-[var(--arc-accent-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </form>
          </div>
        </section>

        {/* Collapsible Right History Sidebar (Desktop) & Slide-Over Drawer (Mobile) */}
        <ChatSessionSidebar
          conversations={state.conversations}
          activeConversationId={state.activeConversationId}
          desktopOpen={sidebarOpen}
          mobileOpen={mobileDrawerOpen}
          onCloseMobile={() => setMobileDrawerOpen(false)}
          onSelectConversation={selectConversation}
          onNewSession={startNewSession}
        />
      </div>
    </div>
  );
}
