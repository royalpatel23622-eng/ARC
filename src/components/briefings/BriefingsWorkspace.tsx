'use client';

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  Bell,
  BookOpen,
  Briefcase,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Flame,
  Mail,
  Moon,
  Pause,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Sun,
  Volume2,
  Zap,
} from 'lucide-react';
import { ArcCompanion, type ArcCompanionState } from '@/components/brand/ArcCompanion';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  LoadingCards,
  Select,
  cn,
} from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import { cleanTextForSpeech } from '@/lib/ai/speech-cleaner';
import {
  chunkSpeechText,
  formatVoiceLabel,
  isNaturalVoice,
  pickNaturalVoice,
  rankNaturalVoices,
} from '@/lib/ai/voice-selector';
import {
  buildCreativeBriefingView,
  type BriefingChapter,
  type BriefingPersonaChoice,
} from '@/lib/briefings/creative';
import type { BriefingReport, BriefingReportType } from '@/lib/types';

const VOICE_URI_STORAGE_KEY = 'arc-briefing-voice-uri';
const VOICE_RATE_STORAGE_KEY = 'arc-briefing-voice-rate';
const PERSONA_STORAGE_KEY = 'arc-briefing-persona';
const TTS_ENGINE_STORAGE_KEY = 'arc-briefing-tts-engine';
const PREF_EVENT = 'arc-briefing-voice-pref';
const VOICE_RATE_OPTIONS = [0.85, 0.98, 1.1, 1.25] as const;
const DEFAULT_VOICE_RATE = 0.98;

type BriefingTtsEngineChoice = 'auto' | 'cartesia' | 'google' | 'browser';

const PERSONA_OPTIONS: Array<{ value: BriefingPersonaChoice; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'executive', label: 'Executive' },
  { value: 'witty', label: 'Witty' },
  { value: 'calm', label: 'Calm' },
  { value: 'flash', label: '30s Flash' },
  { value: 'victory', label: 'Victory' },
];

const GMAIL_CATEGORY_META: Record<
  string,
  { label: string; tone: 'red' | 'accent' | 'amber' | 'green' | 'neutral' }
> = {
  deadline: { label: 'Deadline', tone: 'red' },
  academic: { label: 'Academic', tone: 'accent' },
  finance: { label: 'Finance', tone: 'amber' },
  actionable: { label: 'Action', tone: 'green' },
  fyi: { label: 'FYI', tone: 'neutral' },
};

function subscribeBriefingPrefs(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('storage', callback);
  window.addEventListener(PREF_EVENT, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(PREF_EVENT, callback);
  };
}

function readStoredVoiceUri(): string {
  try {
    return window.localStorage.getItem(VOICE_URI_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function readStoredVoiceRate(): number {
  try {
    const parsed = Number(window.localStorage.getItem(VOICE_RATE_STORAGE_KEY));
    return Number.isFinite(parsed) && parsed >= 0.7 && parsed <= 1.5
      ? parsed
      : DEFAULT_VOICE_RATE;
  } catch {
    return DEFAULT_VOICE_RATE;
  }
}

function readStoredPersona(): BriefingPersonaChoice {
  try {
    const raw = window.localStorage.getItem(PERSONA_STORAGE_KEY);
    if (
      raw === 'auto' ||
      raw === 'executive' ||
      raw === 'witty' ||
      raw === 'calm' ||
      raw === 'flash' ||
      raw === 'victory'
    ) {
      return raw;
    }
    return 'auto';
  } catch {
    return 'auto';
  }
}

function readStoredTtsEngine(): BriefingTtsEngineChoice {
  try {
    const raw = window.localStorage.getItem(TTS_ENGINE_STORAGE_KEY);
    if (raw === 'cartesia' || raw === 'google' || raw === 'browser' || raw === 'auto') {
      return raw;
    }
    return 'auto';
  } catch {
    return 'auto';
  }
}

function writeBriefingPref(key: string, value: string | null) {
  try {
    if (value === null) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, value);
    }
    window.dispatchEvent(new Event(PREF_EVENT));
  } catch {
    // Ignore storage errors in restricted browsers.
  }
}

export function BriefingsWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedReportId = searchParams?.get('reportId') || '';
  const autoplayRequested = searchParams?.get('autoplay') === '1';
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [reports, setReports] = useState<BriefingReport[]>([]);
  const [selectedReport, setSelectedReport] = useState<BriefingReport | null>(null);
  const [missingReportNotice, setMissingReportNotice] = useState('');
  const [generatingType, setGeneratingType] = useState<BriefingReportType | null>(null);
  const [nudgingTasks, setNudgingTasks] = useState(false);

  const [isSpeaking, setIsSpeaking] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [playerVisible, setPlayerVisible] = useState(false);
  const [activeChapterIdx, setActiveChapterIdx] = useState(0);
  const [ttsError, setTtsError] = useState('');
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [cartesiaConfigured, setCartesiaConfigured] = useState(false);
  const [googleCloudConfigured, setGoogleCloudConfigured] = useState(false);
  const [ttsConfigLoaded, setTtsConfigLoaded] = useState(false);
  const [cartesiaFallbackActive, setCartesiaFallbackActive] = useState(false);
  const [activeAudioProvider, setActiveAudioProvider] = useState<'cartesia' | 'google' | 'browser'>('browser');
  const [companionTapMood, setCompanionTapMood] = useState<ArcCompanionState | null>(null);
  const [completedTaskIds, setCompletedTaskIds] = useState<Record<string, boolean>>({});
  const [completedRevIds, setCompletedRevIds] = useState<Record<string, boolean>>({});

  const selectedVoiceUri = useSyncExternalStore(
    subscribeBriefingPrefs,
    readStoredVoiceUri,
    () => ''
  );
  const voiceRate = useSyncExternalStore(
    subscribeBriefingPrefs,
    readStoredVoiceRate,
    () => DEFAULT_VOICE_RATE
  );
  const personaChoice = useSyncExternalStore<BriefingPersonaChoice>(
    subscribeBriefingPrefs,
    readStoredPersona,
    () => 'auto'
  );
  const ttsEngineChoice = useSyncExternalStore<BriefingTtsEngineChoice>(
    subscribeBriefingPrefs,
    readStoredTtsEngine,
    () => 'auto'
  );

  const speechSessionRef = useRef(0);
  const autoplayedReportKeyRef = useRef('');
  const tapTimerRef = useRef<number | null>(null);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioCacheRef = useRef<
    Map<string, { url: string; provider: 'cartesia' | 'google' }>
  >(new Map());
  const inFlightAudioRef = useRef<
    Map<
      string,
      Promise<{
        url: string;
        provider: 'cartesia' | 'google';
      } | { fallback: true; reason?: string }>
    >
  >(new Map());
  const cartesiaExhaustedRef = useRef(false);
  const fallbackToastShownRef = useRef(false);

  const [questionInput, setQuestionInput] = useState('');
  const [asking, setAsking] = useState(false);
  const [qaHistory, setQaHistory] = useState<
    Array<{ id: string; question: string; answer: string; speechText: string; usedAi: boolean }>
  >([]);

  const stopSpeech = useCallback((hidePlayer = true) => {
    speechSessionRef.current += 1;
    if (activeAudioRef.current) {
      activeAudioRef.current.onended = null;
      activeAudioRef.current.onerror = null;
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    setAutoplayBlocked(false);
    if (hidePlayer) {
      setPlayerVisible(false);
      setActiveChapterIdx(0);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/briefings/tts')
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          json: {
            cartesiaConfigured?: boolean;
            googleCloudConfigured?: boolean;
          } | null
        ) => {
          if (active && json) {
            setCartesiaConfigured(Boolean(json.cartesiaConfigured));
            setGoogleCloudConfigured(Boolean(json.googleCloudConfigured));
          }
        }
      )
      .catch(() => {})
      .finally(() => {
        if (active) setTtsConfigLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const cache = audioCacheRef.current;
    if (typeof window === 'undefined') return;
    const hasSynth = 'speechSynthesis' in window;
    const synth = hasSynth ? window.speechSynthesis : null;
    const loadVoices = () => {
      if (!synth) return;
      const next = synth.getVoices();
      if (next.length > 0) {
        setAvailableVoices(next);
      }
    };
    const prevHandler = synth?.onvoiceschanged ?? null;
    if (synth) {
      loadVoices();
      synth.addEventListener?.('voiceschanged', loadVoices);
      if (!synth.addEventListener) {
        synth.onvoiceschanged = loadVoices;
      }
    }

    return () => {
      speechSessionRef.current += 1;
      if (tapTimerRef.current) {
        window.clearTimeout(tapTimerRef.current);
      }
      if (activeAudioRef.current) {
        activeAudioRef.current.onended = null;
        activeAudioRef.current.onerror = null;
        activeAudioRef.current.pause();
        activeAudioRef.current = null;
      }
      const uniqueUrls = new Set(Array.from(cache.values()).map((entry) => entry.url));
      for (const objectUrl of uniqueUrls) {
        URL.revokeObjectURL(objectUrl);
      }
      cache.clear();
      if (synth) {
        synth.removeEventListener?.('voiceschanged', loadVoices);
        if (!synth.addEventListener) {
          synth.onvoiceschanged = prevHandler;
        }
        synth.cancel();
      }
    };
  }, []);

  const rankedVoices = useMemo(
    () => rankNaturalVoices(availableVoices, 'en'),
    [availableVoices]
  );

  const pickerVoices = useMemo(() => {
    const english = rankedVoices.filter((v) =>
      v.lang.toLowerCase().replace('_', '-').startsWith('en')
    );
    return english.length > 0 ? english.slice(0, 24) : rankedVoices.slice(0, 24);
  }, [rankedVoices]);

  const activeVoice = useMemo(
    () => pickNaturalVoice(availableVoices, selectedVoiceUri || null, 'en'),
    [availableVoices, selectedVoiceUri]
  );

  const activeVoiceIsNatural = activeVoice ? isNaturalVoice(activeVoice) : false;

  const morningBenchmark = useMemo(() => {
    if (!selectedReport || selectedReport.report_type !== 'nightly') return null;
    return (
      reports.find(
        (r) => r.report_type === 'morning' && r.report_date === selectedReport.report_date
      ) || null
    );
  }, [reports, selectedReport]);

  const creative = useMemo(() => {
    if (!selectedReport) return null;
    return buildCreativeBriefingView(selectedReport, personaChoice, morningBenchmark);
  }, [selectedReport, personaChoice, morningBenchmark]);

  const safeChapterIdx = useMemo(() => {
    if (!creative || creative.chapters.length === 0) return 0;
    return Math.min(activeChapterIdx, creative.chapters.length - 1);
  }, [activeChapterIdx, creative]);

  const currentChapter: BriefingChapter | null = creative
    ? creative.chapters[safeChapterIdx] || creative.chapters[0] || null
    : null;

  const companionMood: ArcCompanionState =
    companionTapMood ||
    (isSpeaking && currentChapter ? currentChapter.mood : null) ||
    creative?.defaultMood ||
    'idle';

  const triggerCompanionWink = () => {
    if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    setCompanionTapMood('wink');
    tapTimerRef.current = window.setTimeout(() => {
      setCompanionTapMood(null);
    }, 1500);
  };

  const loadBriefings = useCallback(async (reportIdToLoad?: string) => {
    try {
      const query = reportIdToLoad
        ? `?reportId=${encodeURIComponent(reportIdToLoad)}`
        : '';
      const res = await fetch(`/api/briefings${query}`);
      if (res.status === 404 && reportIdToLoad) {
        setMissingReportNotice(
          'The requested notification briefing report could not be found. Showing your latest briefings instead.'
        );
        const fallbackRes = await fetch('/api/briefings');
        if (fallbackRes.ok) {
          const fbJson = (await fallbackRes.json()) as {
            selectedReport: BriefingReport | null;
            reports: BriefingReport[];
          };
          setReports(fbJson.reports || []);
          setSelectedReport(fbJson.selectedReport || null);
        }
        return;
      }
      if (res.ok) {
        const json = (await res.json()) as {
          selectedReport: BriefingReport | null;
          reports: BriefingReport[];
        };
        setMissingReportNotice('');
        setReports(json.reports || []);
        setSelectedReport(json.selectedReport || null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBriefings(requestedReportId || undefined);
  }, [loadBriefings, requestedReportId]);

  const handleSelectReport = (report: BriefingReport) => {
    stopSpeech(true);
    setSelectedReport(report);
    setQaHistory([]);
    router.replace(`/briefings?reportId=${encodeURIComponent(report.id)}`);
  };

  const handleGenerate = async (reportType: BriefingReportType) => {
    stopSpeech(true);
    setGeneratingType(reportType);
    try {
      const res = await fetch('/api/briefings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reportType }),
      });
      const json = (await res.json()) as { report?: BriefingReport; error?: string };
      if (!res.ok || !json.report) {
        showToast({
          title: 'Could not generate briefing',
          description: json.error || 'Please try again.',
          tone: 'red',
        });
        return;
      }

      const generated = json.report;
      setSelectedReport(generated);
      setQaHistory([]);
      setReports((prev) => [
        generated,
        ...prev.filter((r) => r.id !== generated.id),
      ]);
      router.replace(`/briefings?reportId=${encodeURIComponent(generated.id)}`);
      showToast({
        title:
          reportType === 'morning'
            ? 'Morning Launch ready'
            : 'Nightly Debrief ready',
        description: generated.sections.gmailHighlights.connected
          ? `${generated.sections.gmailHighlights.messages.length} email(s) synced.`
          : undefined,
        tone: 'green',
      });
    } finally {
      setGeneratingType(null);
    }
  };

  const handlePushPendingTasksNow = async () => {
    setNudgingTasks(true);
    try {
      const res = await fetch('/api/push/pending-tasks', { method: 'POST' });
      const json = (await res.json()) as {
        ok?: boolean;
        action?: string;
        message?: string;
        error?: string;
        summary?: { openCount: number; overdueCount: number };
        result?: { succeeded: number; attempted: number };
      };
      if (!res.ok) {
        showToast({
          title: 'Push nudge not sent',
          description: json.error || 'Enable Web Push in Settings first.',
          tone: 'amber',
        });
        return;
      }
      if (json.action === 'no_pending_items') {
        showToast({
          title: 'Board is clear',
          description: json.message || 'No pending tasks or revisions to nudge.',
          tone: 'green',
        });
        return;
      }
      showToast({
        title: json.ok ? 'Pending-task push sent' : 'Push delivery failed',
        description: json.ok
          ? `Sent to ${json.result?.succeeded || 0}/${json.result?.attempted || 0} device(s) · ${json.summary?.openCount || 0} pending.`
          : 'Check your device subscription in Settings.',
        tone: json.ok ? 'green' : 'red',
      });
    } finally {
      setNudgingTasks(false);
    }
  };

  const speakChunksWithSession = useCallback(
    (
      rawText: string,
      sessionId: number,
      onComplete: () => void
    ) => {
      const cleaned = cleanTextForSpeech(rawText, { maxLength: 2400 });
      if (!cleaned) {
        onComplete();
        return;
      }
      const chunks = chunkSpeechText(cleaned, 220);
      if (chunks.length === 0) {
        onComplete();
        return;
      }
      const synth = window.speechSynthesis;
      const liveVoices = synth.getVoices();
      const pool = liveVoices.length > 0 ? liveVoices : availableVoices;
      if (liveVoices.length > 0 && availableVoices.length === 0) {
        setAvailableVoices(liveVoices);
      }
      const chosenVoice = pickNaturalVoice(pool, selectedVoiceUri || null, 'en');

      const speakChunk = (chunkIdx: number) => {
        if (speechSessionRef.current !== sessionId) return;
        if (chunkIdx >= chunks.length) {
          onComplete();
          return;
        }
        const utterance = new SpeechSynthesisUtterance(chunks[chunkIdx]);
        if (chosenVoice) {
          utterance.voice = chosenVoice;
          utterance.lang = chosenVoice.lang || 'en-US';
        } else {
          utterance.lang = 'en-US';
        }
        utterance.rate = voiceRate;
        utterance.pitch = 1.0;

        utterance.onend = () => {
          if (speechSessionRef.current !== sessionId) return;
          speakChunk(chunkIdx + 1);
        };
        utterance.onerror = (event) => {
          if (speechSessionRef.current !== sessionId) return;
          const code = event?.error;
          if (code === 'canceled' || code === 'interrupted') {
            setIsSpeaking(false);
            return;
          }
          setTtsError('Could not finish reading aloud. Try switching the voice.');
          setIsSpeaking(false);
        };
        synth.speak(utterance);
      };

      speakChunk(0);
    },
    [availableVoices, selectedVoiceUri, voiceRate]
  );

  const resolveCloudAudio = useCallback(
    (
      rawText: string
    ): Promise<
      | { url: string; provider: 'cartesia' | 'google' }
      | { fallback: true; reason?: string }
    > | null => {
      const cleaned = cleanTextForSpeech(rawText, { maxLength: 1200 });
      if (!cleaned) return null;

      const anyCloudConfigured = cartesiaConfigured || googleCloudConfigured;
      const requestedConfigured =
        ttsEngineChoice === 'cartesia'
          ? cartesiaConfigured
          : ttsEngineChoice === 'google'
            ? googleCloudConfigured
            : anyCloudConfigured;
      const shouldTryCloud =
        ttsEngineChoice !== 'browser' &&
        requestedConfigured &&
        !(ttsEngineChoice === 'auto' && cartesiaExhaustedRef.current);

      if (!shouldTryCloud) return null;

      const preferredProvider: 'auto' | 'cartesia' | 'google' =
        ttsEngineChoice === 'cartesia' || ttsEngineChoice === 'google'
          ? ttsEngineChoice
          : 'auto';
      const clientCacheKey = `${preferredProvider}:${cleaned}`;

      const cached = audioCacheRef.current.get(clientCacheKey);
      if (cached) {
        return Promise.resolve(cached);
      }

      const existingPromise = inFlightAudioRef.current.get(clientCacheKey);
      if (existingPromise) {
        return existingPromise;
      }

      const requestPromise = (async (): Promise<
        | { url: string; provider: 'cartesia' | 'google' }
        | { fallback: true; reason?: string }
      > => {
        try {
          const res = await fetch('/api/briefings/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: cleaned, preferredProvider }),
          });

          const contentType = res.headers.get('content-type') || '';
          const respProvider: 'cartesia' | 'google' =
            res.headers.get('x-arc-tts-provider') === 'google'
              ? 'google'
              : 'cartesia';

          if (res.ok && contentType.startsWith('audio/')) {
            const blob = await res.blob();
            if (blob.size > 0) {
              const url = URL.createObjectURL(blob);
              const entry = { url, provider: respProvider };
              audioCacheRef.current.set(clientCacheKey, entry);
              audioCacheRef.current.set(`${respProvider}:${cleaned}`, entry);
              return entry;
            }
            return { fallback: true, reason: 'empty_audio' };
          }

          const data = (await res.json().catch(() => null)) as {
            reason?: string;
          } | null;
          return { fallback: true, reason: data?.reason };
        } catch {
          return { fallback: true, reason: 'network_error' };
        } finally {
          inFlightAudioRef.current.delete(clientCacheKey);
        }
      })();

      inFlightAudioRef.current.set(clientCacheKey, requestPromise);
      return requestPromise;
    },
    [cartesiaConfigured, googleCloudConfigured, ttsEngineChoice]
  );

  const speakWithFallback = useCallback(
    async (rawText: string, sessionId: number, onComplete: () => void) => {
      const cleaned = cleanTextForSpeech(rawText, { maxLength: 1200 });
      if (!cleaned) {
        onComplete();
        return;
      }

      const playBrowserVoice = () => {
        if (speechSessionRef.current !== sessionId) return;
        setActiveAudioProvider('browser');
        if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
          setTtsError('Speech synthesis is unavailable in this browser.');
          setIsSpeaking(false);
          return;
        }
        speakChunksWithSession(rawText, sessionId, onComplete);
      };

      const cloudPromise = resolveCloudAudio(rawText);
      if (!cloudPromise) {
        playBrowserVoice();
        return;
      }

      const result = await cloudPromise;
      if (speechSessionRef.current !== sessionId) return;

      if ('fallback' in result) {
        if (
          result.reason === 'quota_exhausted' ||
          result.reason === 'auth_failed'
        ) {
          if (ttsEngineChoice === 'auto') {
            cartesiaExhaustedRef.current = true;
            setCartesiaFallbackActive(true);
          }
          if (!fallbackToastShownRef.current) {
            fallbackToastShownRef.current = true;
            showToast({
              title: 'Switched to free natural voice',
              description:
                result.reason === 'quota_exhausted'
                  ? 'Cloud voice limit reached — continuing seamlessly with your free browser voice.'
                  : 'Cloud voice unavailable — continuing with your free browser voice.',
              tone: 'amber',
            });
          }
        }
        playBrowserVoice();
        return;
      }

      try {
        if (activeAudioRef.current) {
          activeAudioRef.current.onended = null;
          activeAudioRef.current.onerror = null;
          activeAudioRef.current.pause();
        }
        const audio = new Audio(result.url);
        audio.playbackRate = voiceRate;
        activeAudioRef.current = audio;
        setActiveAudioProvider(result.provider);

        audio.onended = () => {
          if (speechSessionRef.current !== sessionId) return;
          if (activeAudioRef.current === audio) activeAudioRef.current = null;
          onComplete();
        };
        audio.onerror = () => {
          if (speechSessionRef.current !== sessionId) return;
          if (activeAudioRef.current === audio) activeAudioRef.current = null;
          playBrowserVoice();
        };

        void audio.play().then(
          () => {
            if (speechSessionRef.current !== sessionId) return;
            setAutoplayBlocked(false);
          },
          (err: unknown) => {
            if (speechSessionRef.current !== sessionId) return;
            if (activeAudioRef.current === audio) activeAudioRef.current = null;
            const errName =
              err && typeof err === 'object' && 'name' in err
                ? String((err as { name?: unknown }).name)
                : '';
            if (errName === 'NotAllowedError') {
              // Keep fetched cloud audio warm in cache; let one casual tap unlock playback cleanly.
              setIsSpeaking(false);
              setAutoplayBlocked(true);
              return;
            }
            playBrowserVoice();
          }
        );
      } catch {
        playBrowserVoice();
      }
    },
    [resolveCloudAudio, showToast, speakChunksWithSession, ttsEngineChoice, voiceRate]
  );

  const playFromChapter = useCallback(
    (startIndex: number) => {
      setTtsError('');
      if (!creative || creative.chapters.length === 0) return;

      const clampedStart = Math.max(
        0,
        Math.min(startIndex, creative.chapters.length - 1)
      );
      const sessionId = speechSessionRef.current + 1;
      speechSessionRef.current = sessionId;

      if (activeAudioRef.current) {
        activeAudioRef.current.onended = null;
        activeAudioRef.current.onerror = null;
        activeAudioRef.current.pause();
        activeAudioRef.current = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      setAutoplayBlocked(false);
      setPlayerVisible(true);
      setIsSpeaking(true);

      const prefetchAhead = (currentIdx: number) => {
        const next1 = creative.chapters[currentIdx + 1];
        const next2 = creative.chapters[currentIdx + 2];
        if (next1) {
          const p1 = resolveCloudAudio(next1.text);
          if (p1 && next2) {
            void p1.then(() => {
              if (speechSessionRef.current !== sessionId) return;
              void resolveCloudAudio(next2.text);
            });
          }
        }
      };

      const playChapter = (idx: number) => {
        if (speechSessionRef.current !== sessionId) return;
        if (idx >= creative.chapters.length) {
          setIsSpeaking(false);
          setActiveChapterIdx(creative.chapters.length - 1);
          return;
        }
        setActiveChapterIdx(idx);
        // Immediately warm the next chapters in the background so switching is instant
        prefetchAhead(idx);
        void speakWithFallback(creative.chapters[idx].text, sessionId, () => {
          playChapter(idx + 1);
        });
      };

      playChapter(clampedStart);
    },
    [creative, resolveCloudAudio, speakWithFallback]
  );

  // Auto-start speaking once when opened from a briefing push notification (&autoplay=1)
  useEffect(() => {
    if (!autoplayRequested || loading || !ttsConfigLoaded || !selectedReport || !creative) return;
    if (creative.chapters.length === 0) return;
    if (requestedReportId && selectedReport.id !== requestedReportId) return;

    const triggerKey = `${selectedReport.id}`;
    if (autoplayedReportKeyRef.current === triggerKey) return;
    autoplayedReportKeyRef.current = triggerKey;

    // Strip autoplay=1 so refreshing the page later won't replay unexpectedly
    router.replace(`/briefings?reportId=${encodeURIComponent(selectedReport.id)}`);

    const cloudAvailable =
      (ttsEngineChoice !== 'browser' && (cartesiaConfigured || googleCloudConfigured)) &&
      !cartesiaExhaustedRef.current;

    const activation =
      typeof navigator !== 'undefined' && 'userActivation' in navigator
        ? (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } }).userActivation
        : undefined;

    if (!cloudAvailable && activation && activation.hasBeenActive === false) {
      queueMicrotask(() => {
        setAutoplayBlocked(true);
        setPlayerVisible(true);
      });
      return;
    }

    queueMicrotask(() => {
      playFromChapter(0);
    });
  }, [
    autoplayRequested,
    cartesiaConfigured,
    creative,
    googleCloudConfigured,
    loading,
    playFromChapter,
    requestedReportId,
    router,
    selectedReport,
    ttsConfigLoaded,
    ttsEngineChoice,
  ]);

  const speakSingleText = (rawSpeech: string) => {
    setTtsError('');
    const sessionId = speechSessionRef.current + 1;
    speechSessionRef.current = sessionId;
    if (activeAudioRef.current) {
      activeAudioRef.current.onended = null;
      activeAudioRef.current.onerror = null;
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(true);
    void speakWithFallback(rawSpeech, sessionId, () => setIsSpeaking(false));
  };

  const handleToggleTaskDone = async (taskId: string, title: string) => {
    const nextDone = !completedTaskIds[taskId];
    setCompletedTaskIds((prev) => ({ ...prev, [taskId]: nextDone }));
    try {
      const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextDone ? 'done' : 'todo' }),
      });
      if (!res.ok) throw new Error('task_toggle_failed');
      if (nextDone) {
        if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
        setCompanionTapMood('excited');
        tapTimerRef.current = window.setTimeout(() => setCompanionTapMood(null), 1600);
      }
      showToast({
        title: nextDone ? 'Task completed' : 'Task reopened',
        description: title,
        tone: nextDone ? 'green' : 'neutral',
      });
    } catch {
      setCompletedTaskIds((prev) => ({ ...prev, [taskId]: !nextDone }));
      showToast({ title: 'Could not update task', tone: 'red' });
    }
  };

  const handleCompleteRevision = async (revId: string, title: string) => {
    if (completedRevIds[revId]) return;
    setCompletedRevIds((prev) => ({ ...prev, [revId]: true }));
    try {
      const res = await fetch('/api/study', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'complete_revision',
          id: revId,
          confidence_after: 4,
          schedule_next: true,
        }),
      });
      if (!res.ok) throw new Error('rev_complete_failed');
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
      setCompanionTapMood('success');
      tapTimerRef.current = window.setTimeout(() => setCompanionTapMood(null), 1600);
      showToast({
        title: 'Revision completed',
        description: `${title} · next review scheduled.`,
        tone: 'green',
      });
    } catch {
      setCompletedRevIds((prev) => ({ ...prev, [revId]: false }));
      showToast({ title: 'Could not complete revision', tone: 'red' });
    }
  };

  const handleAskSubmit = async (e?: React.FormEvent, presetQuestion?: string) => {
    e?.preventDefault();
    if (!selectedReport) return;
    const q = (presetQuestion ?? questionInput).trim();
    if (!q || asking) return;

    setAsking(true);
    try {
      const res = await fetch('/api/briefings/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reportId: selectedReport.id,
          question: q,
        }),
      });
      const json = (await res.json()) as {
        answer?: string;
        speechText?: string;
        usedAi?: boolean;
        error?: string;
      };
      if (!res.ok || !json.answer) {
        showToast({
          title: 'Unable to answer briefing question',
          description: json.error || 'Request failed.',
          tone: 'red',
        });
        return;
      }
      setQaHistory((prev) => [
        {
          id: `${Date.now()}`,
          question: q,
          answer: json.answer!,
          speechText: json.speechText || json.answer!,
          usedAi: Boolean(json.usedAi),
        },
        ...prev,
      ]);
      if (!presetQuestion) setQuestionInput('');
    } finally {
      setAsking(false);
    }
  };

  if (loading && !selectedReport) {
    return (
      <div className="space-y-4">
        <div className="border-b border-[var(--arc-border)] pb-4">
          <div className="arc-mono text-[11px] uppercase tracking-[0.16em] text-[var(--arc-accent-text)]">
            Daily Intelligence Reports
          </div>
          <h1 className="font-editorial text-2xl sm:text-3xl font-medium">
            Executive Briefings
          </h1>
        </div>
        <LoadingCards count={4} />
      </div>
    );
  }

  const latestMorning = reports.find((r) => r.report_type === 'morning') || null;
  const latestNightly = reports.find((r) => r.report_type === 'nightly') || null;
  const chapterCount = creative?.chapters.length || 1;
  const chapterProgress = Math.round(((safeChapterIdx + 1) / chapterCount) * 100);

  return (
    <div className={cn('space-y-5', playerVisible && 'pb-28')}>
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--arc-border)] pb-5">
        <div className="min-w-0">
          <div className="arc-mono text-[11px] uppercase tracking-[0.16em] text-[var(--arc-accent-text)]">
            07:00 Morning &amp; 21:00 Nightly · Living Briefing Desk
          </div>
          <h1 className="font-editorial text-2xl sm:text-3xl font-medium mt-1">
            Daily Briefings
          </h1>
          <p className="text-xs text-[var(--arc-text-muted)] mt-1">
            Data-grounded morning launches, nightly verdicts, live Gmail highlights, and natural voice playback.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => void handleGenerate('morning')}
            loading={generatingType === 'morning'}
          >
            <Sun className="h-4 w-4 text-[var(--arc-accent-text)]" />
            Generate Morning
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => void handleGenerate('nightly')}
            loading={generatingType === 'nightly'}
          >
            <Moon className="h-4 w-4 text-[var(--arc-accent-text)]" />
            Generate Nightly
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => void handlePushPendingTasksNow()}
            loading={nudgingTasks}
            title="Send a privacy-safe pending-task push notification to your devices right now"
          >
            <Bell className="h-4 w-4 text-[var(--arc-accent-text)]" />
            Nudge Tasks
          </Button>
          {selectedReport && (
            <Button
              type="button"
              size="sm"
              onClick={() => (isSpeaking ? stopSpeech(false) : playFromChapter(0))}
            >
              {isSpeaking ? (
                <>
                  <Pause className="h-3.5 w-3.5" /> Pause Brief
                </>
              ) : (
                <>
                  <Volume2 className="h-4 w-4" /> Listen
                </>
              )}
            </Button>
          )}
        </div>
      </div>

      {missingReportNotice && (
        <div className="rounded-xl border border-[var(--arc-amber)]/35 bg-[var(--arc-amber-soft)] px-3 py-2 text-xs">
          {missingReportNotice}
        </div>
      )}

      {ttsError && (
        <div className="rounded-xl border border-[var(--arc-danger)]/35 bg-[var(--arc-danger-soft)] px-3 py-2 text-xs">
          {ttsError}
        </div>
      )}

      {autoplayBlocked && selectedReport && creative && (
        <button
          type="button"
          onClick={() => playFromChapter(activeChapterIdx || 0)}
          className="arc-spring-btn w-full flex items-center justify-between gap-4 rounded-2xl border border-[var(--arc-accent)]/60 bg-[var(--arc-accent-soft)] px-4 py-3.5 text-left shadow-[0_10px_28px_-14px_rgba(255,109,31,0.65)] hover:border-[var(--arc-accent)] cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <ArcCompanion
              state="excited"
              className="h-12 w-12 shrink-0 drop-shadow-[0_4px_10px_rgba(238,89,81,0.3)]"
            />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[var(--arc-text)] truncate">
                Your briefing is ready — tap anywhere here to play
              </div>
              <div className="text-xs text-[var(--arc-text-secondary)] truncate">
                Your phone paused auto-playback until one tap. Audio is queued and starts instantly.
              </div>
            </div>
          </div>
          <span className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-[var(--arc-accent)] px-4 text-xs font-bold text-[#222222] shadow-sm">
            <Volume2 className="h-4 w-4" /> Play now
          </span>
        </button>
      )}

      {/* Switcher Row: Morning/Nightly + Greeting Style + Voice Controls */}
      {(latestMorning || latestNightly || selectedReport) && (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {latestMorning && (
                <button
                  type="button"
                  onClick={() => handleSelectReport(latestMorning)}
                  className={cn(
                    'inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium cursor-pointer transition-all duration-150',
                    selectedReport?.id === latestMorning.id
                      ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)] shadow-sm'
                      : 'border-[var(--arc-border)] bg-[var(--arc-surface)] hover:border-[var(--arc-border-strong)]'
                  )}
                >
                  <Sun className="h-3.5 w-3.5" />
                  Morning · {latestMorning.report_date}
                </button>
              )}
              {latestNightly && (
                <button
                  type="button"
                  onClick={() => handleSelectReport(latestNightly)}
                  className={cn(
                    'inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium cursor-pointer transition-all duration-150',
                    selectedReport?.id === latestNightly.id
                      ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)] shadow-sm'
                      : 'border-[var(--arc-border)] bg-[var(--arc-surface)] hover:border-[var(--arc-border-strong)]'
                  )}
                >
                  <Moon className="h-3.5 w-3.5" />
                  Nightly · {latestNightly.report_date}
                </button>
              )}
            </div>

            {selectedReport && (
              <div className="arc-liquid-glass flex flex-wrap items-center gap-2 rounded-2xl sm:rounded-full px-2.5 py-1.5 max-w-full">
                <Volume2 className="h-3.5 w-3.5 shrink-0 text-[var(--arc-accent-text)]" />
                <Select
                  aria-label="Briefing voice"
                  value={selectedVoiceUri}
                  onChange={(e) =>
                    writeBriefingPref(
                      VOICE_URI_STORAGE_KEY,
                      e.target.value || null
                    )
                  }
                  className="min-h-[34px] h-[34px] w-auto min-w-[155px] max-w-[220px] rounded-full py-1 pl-2.5 pr-7 text-xs"
                >
                  <option value="">
                    {activeVoice && !selectedVoiceUri
                      ? `Auto · ${formatVoiceLabel(activeVoice)}`
                      : 'Auto (Best Natural)'}
                  </option>
                  {pickerVoices.map((voice) => (
                    <option key={voice.voiceURI} value={voice.voiceURI}>
                      {formatVoiceLabel(voice)}
                    </option>
                  ))}
                </Select>
                <Select
                  aria-label="Briefing voice speed"
                  value={String(voiceRate)}
                  onChange={(e) =>
                    writeBriefingPref(VOICE_RATE_STORAGE_KEY, e.target.value)
                  }
                  className="min-h-[34px] h-[34px] w-[74px] rounded-full py-1 pl-2.5 pr-6 text-xs tabular-nums"
                >
                  {VOICE_RATE_OPTIONS.map((rate) => (
                    <option key={rate} value={String(rate)}>
                      {rate}×
                    </option>
                  ))}
                </Select>
                {cartesiaConfigured || googleCloudConfigured ? (
                  <Select
                    aria-label="Audio voice engine"
                    value={cartesiaFallbackActive && ttsEngineChoice === 'auto' ? 'browser' : ttsEngineChoice}
                    onChange={(e) => {
                      const next = e.target.value as BriefingTtsEngineChoice;
                      cartesiaExhaustedRef.current = false;
                      fallbackToastShownRef.current = false;
                      setCartesiaFallbackActive(false);
                      writeBriefingPref(TTS_ENGINE_STORAGE_KEY, next);
                    }}
                    className={cn(
                      'min-h-[34px] h-[34px] w-auto min-w-[104px] rounded-full py-1 pl-2.5 pr-6 text-xs font-medium',
                      cartesiaFallbackActive && ttsEngineChoice === 'auto'
                        ? 'text-[var(--arc-amber)]'
                        : ttsEngineChoice !== 'browser'
                          ? 'text-[var(--arc-accent-text)]'
                          : 'text-[var(--arc-text-secondary)]'
                    )}
                  >
                    <option value="auto">Auto</option>
                    {cartesiaConfigured && <option value="cartesia">Cartesia</option>}
                    {googleCloudConfigured && <option value="google">Google (Kore)</option>}
                    <option value="browser">Free</option>
                  </Select>
                ) : (
                  availableVoices.length > 0 && (
                    <Badge tone={activeVoiceIsNatural ? 'green' : 'neutral'}>
                      {activeVoiceIsNatural ? 'Natural' : 'Standard'}
                    </Badge>
                  )
                )}
              </div>
            )}
          </div>

          {selectedReport && creative && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="arc-mono text-[10px] uppercase tracking-wider text-[var(--arc-text-muted)] mr-1">
                Style:
              </span>
              {PERSONA_OPTIONS.map((opt) => {
                const active = personaChoice === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => writeBriefingPref(PERSONA_STORAGE_KEY, opt.value)}
                    className={cn(
                      'rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-all duration-150',
                      active
                        ? 'border-[var(--arc-accent)] bg-[var(--arc-accent)] text-[#222222] shadow-sm'
                        : 'border-[var(--arc-border)] bg-[var(--arc-surface)]/80 text-[var(--arc-text-secondary)] hover:border-[var(--arc-border-strong)]'
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
              {personaChoice === 'auto' && (
                <span className="text-[11px] text-[var(--arc-text-muted)] ml-1">
                  → <strong className="text-[var(--arc-text)]">{creative.personaLabel}</strong> ({creative.autoReason})
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {selectedReport && availableVoices.length > 0 && !activeVoiceIsNatural && (
        <p className="text-[11px] text-[var(--arc-text-muted)] -mt-2">
          Tip: Open ARC in Microsoft Edge for free built-in Online Natural voices (Neerja / Aria), or install an Enhanced voice on macOS/iOS.
        </p>
      )}

      {!selectedReport || !creative ? (
        <EmptyState
          icon={<FileText className="h-6 w-6" />}
          title="No daily briefings generated yet"
          description="Generate your first Morning Launch or Nightly Debrief above, or configure automatic scheduled Web Push notifications in Settings."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => void handleGenerate('morning')}
                loading={generatingType === 'morning'}
              >
                <Sun className="h-4 w-4" /> Generate Morning Launch
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => void handleGenerate('nightly')}
                loading={generatingType === 'nightly'}
              >
                <Moon className="h-4 w-4" /> Generate Nightly Debrief
              </Button>
            </div>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Primary Report View */}
          <div className="lg:col-span-8 space-y-5 min-w-0">
            {/* Living Anchor Hero Card */}
            <Card className="space-y-4 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="accent">
                    {selectedReport.report_type === 'morning'
                      ? 'Morning Launch'
                      : 'Nightly Debrief'}
                  </Badge>
                  <Badge tone={creative.dayTheme.tone}>{creative.dayTheme.label}</Badge>
                  <Badge tone="neutral">{selectedReport.report_date}</Badge>
                  <Badge tone="neutral">{creative.personaLabel}</Badge>
                </div>
                <span className="text-[11px] text-[var(--arc-text-muted)]">
                  Updated {new Date(selectedReport.updated_at).toLocaleString()}
                </span>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <button
                  type="button"
                  onClick={triggerCompanionWink}
                  aria-label="ARC briefing anchor mascot"
                  className="shrink-0 self-start sm:self-center rounded-2xl bg-[var(--arc-surface-elevated)] border border-[var(--arc-border)] p-2.5 cursor-pointer transition-transform duration-150 hover:scale-105 active:scale-95"
                >
                  <ArcCompanion state={companionMood} className="h-16 w-16 sm:h-20 sm:w-20" />
                </button>

                <div className="min-w-0 space-y-1.5 flex-1">
                  <h2 className="font-editorial text-xl sm:text-2xl font-medium leading-snug">
                    {creative.greeting}
                  </h2>
                  <p className="text-xs sm:text-sm text-[var(--arc-text-muted)] leading-relaxed">
                    {creative.dayTheme.summary}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Link
                      href="/study"
                      className="arc-glass-btn-primary inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold"
                    >
                      <Play className="h-3 w-3" /> Start Focus
                    </Link>
                    <button
                      type="button"
                      onClick={() => playFromChapter(0)}
                      className="arc-glass-btn-secondary inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                    >
                      <Volume2 className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
                      Play {creative.chapters.length} chapter{creative.chapters.length === 1 ? '' : 's'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Bold Move + Biggest Trap */}
              <div className={cn('grid grid-cols-1 gap-3', creative.biggestTrap && 'md:grid-cols-2')}>
                <div className="rounded-xl border-l-4 border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] px-4 py-3">
                  <div className="flex items-center gap-1.5 arc-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--arc-accent-text)]">
                    <Zap className="h-3 w-3" /> One Bold Move
                  </div>
                  <p className="mt-1 text-xs sm:text-sm font-medium text-[var(--arc-text)] leading-relaxed">
                    {creative.oneBoldMove}
                  </p>
                </div>

                {creative.biggestTrap && (
                  <div className="rounded-xl border-l-4 border-[var(--arc-amber)] bg-[var(--arc-amber-soft)] px-4 py-3">
                    <div className="flex items-center gap-1.5 arc-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--arc-amber)]">
                      <ShieldAlert className="h-3 w-3" /> Watch Out
                    </div>
                    <p className="mt-1 text-xs sm:text-sm font-medium text-[var(--arc-text)] leading-relaxed">
                      {creative.biggestTrap}
                    </p>
                  </div>
                )}
              </div>

              {/* Morning ↔ Nightly Story Arc */}
              {creative.morningVerdict && (
                <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-4 py-3 flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-1.5 arc-mono text-[10px] uppercase tracking-wider text-[var(--arc-accent-text)]">
                      <Flame className="h-3 w-3" /> Morning → Nightly Check
                    </div>
                    <div className="text-sm font-semibold">{creative.morningVerdict.headline}</div>
                    <p className="text-xs text-[var(--arc-text-muted)]">{creative.morningVerdict.detail}</p>
                  </div>
                  <Badge
                    tone={
                      creative.morningVerdict.status === 'nailed'
                        ? 'green'
                        : creative.morningVerdict.status === 'partial'
                          ? 'accent'
                          : creative.morningVerdict.status === 'pending'
                            ? 'amber'
                            : 'neutral'
                    }
                  >
                    {creative.morningVerdict.status === 'nailed'
                      ? 'Nailed it'
                      : creative.morningVerdict.status === 'partial'
                        ? 'Progress'
                        : creative.morningVerdict.status === 'pending'
                          ? 'Open'
                          : 'No AM brief'}
                  </Badge>
                </div>
              )}

              {/* Mood-matched quote */}
              <div className="border-t border-[var(--arc-border)] pt-3 flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-editorial italic text-xs sm:text-sm text-[var(--arc-text-secondary)]">
                  &ldquo;{creative.quote.text}&rdquo;
                </p>
                <span className="arc-mono text-[10px] uppercase tracking-wider text-[var(--arc-text-muted)] shrink-0">
                  — {creative.quote.author}
                </span>
              </div>
            </Card>

            {/* Attention Areas */}
            {selectedReport.sections.attentionAreas.length > 0 && (
              <Card className="space-y-2 border-[var(--arc-amber)]/40">
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--arc-amber)]">
                  <AlertTriangle className="h-4 w-4" />
                  Areas Requiring Attention
                </div>
                <ul className="space-y-1 text-xs text-[var(--arc-text)] list-disc pl-5">
                  {selectedReport.sections.attentionAreas.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </Card>
            )}

            {/* Calendar Summary */}
            <Card className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <CalendarDays className="h-4 w-4 text-[var(--arc-accent-text)]" />
                  Calendar &amp; Time Windows
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone="neutral">
                    {selectedReport.sections.calendarSummary.events.length} events
                  </Badge>
                  {selectedReport.sections.calendarSummary.conflicts.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleAskSubmit(undefined, 'How should I resolve my calendar conflicts today?')
                      }
                      className="text-[11px] text-[var(--arc-accent-text)] hover:underline cursor-pointer"
                    >
                      Ask fix
                    </button>
                  )}
                </div>
              </div>
              <p className="text-xs text-[var(--arc-text-muted)]">
                {selectedReport.sections.calendarSummary.headline}
              </p>

              {selectedReport.sections.calendarSummary.events.length > 0 && (
                <div className="space-y-2">
                  {selectedReport.sections.calendarSummary.events.map((ev, i) => (
                    <div
                      key={`${ev.summary}-${i}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium truncate">{ev.summary}</div>
                        <div className="text-[11px] text-[var(--arc-text-muted)]">
                          {ev.calendarName}
                          {ev.location ? ` · ${ev.location}` : ''}
                        </div>
                      </div>
                      <Badge tone="neutral">{ev.timeLabel}</Badge>
                    </div>
                  ))}
                </div>
              )}

              {selectedReport.sections.calendarSummary.conflicts.length > 0 && (
                <div className="rounded-xl border border-[var(--arc-danger)]/35 bg-[var(--arc-danger-soft)] px-3 py-2 text-xs">
                  <div className="font-semibold">Schedule Conflicts:</div>
                  <ul className="mt-1 list-disc pl-4 space-y-0.5">
                    {selectedReport.sections.calendarSummary.conflicts.map((c, idx) => (
                      <li key={idx}>{c}</li>
                    ))}
                  </ul>
                </div>
              )}

              {selectedReport.sections.calendarSummary.freeSlots.length > 0 && (
                <div className="text-xs text-[var(--arc-text-muted)]">
                  <span className="font-medium text-[var(--arc-text)]">Open Focus Windows: </span>
                  {selectedReport.sections.calendarSummary.freeSlots.join(' · ')}
                </div>
              )}
            </Card>

            {/* Priorities, Tasks & Study Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Card className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <CheckCircle2 className="h-4 w-4 text-[var(--arc-accent-text)]" />
                    Priorities &amp; Tasks
                  </div>
                  <Badge tone="neutral">
                    {selectedReport.sections.prioritiesAndTasks.totalOpenCount} open
                  </Badge>
                </div>

                {selectedReport.sections.prioritiesAndTasks.topThree.length > 0 && (
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)] mb-1">
                      Top Priorities (tap to tick)
                    </div>
                    <ul className="space-y-1.5 text-xs">
                      {selectedReport.sections.prioritiesAndTasks.topThree.map((t) => {
                        const done = Boolean(completedTaskIds[t.id]);
                        return (
                          <li
                            key={t.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2.5 py-1.5"
                          >
                            <button
                              type="button"
                              onClick={() => void handleToggleTaskDone(t.id, t.title)}
                              className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
                            >
                              <span
                                className={cn(
                                  'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
                                  done
                                    ? 'border-[var(--arc-success)] bg-[var(--arc-success)] text-white'
                                    : 'border-[var(--arc-border-strong)] bg-[var(--arc-surface)]'
                                )}
                              >
                                {done && <Check className="h-3 w-3" />}
                              </span>
                              <span className={cn('truncate', done && 'line-through opacity-60')}>
                                {t.title}
                              </span>
                            </button>
                            <Badge tone={t.priority === 'urgent' || t.priority === 'high' ? 'accent' : 'neutral'}>
                              {t.priority}
                            </Badge>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {selectedReport.sections.prioritiesAndTasks.overdue.length > 0 && (
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--arc-danger)] mb-1">
                      Overdue ({selectedReport.sections.prioritiesAndTasks.overdue.length})
                    </div>
                    <ul className="space-y-1 text-xs">
                      {selectedReport.sections.prioritiesAndTasks.overdue.slice(0, 5).map((t) => {
                        const done = Boolean(completedTaskIds[t.id]);
                        return (
                          <li key={t.id}>
                            <button
                              type="button"
                              onClick={() => void handleToggleTaskDone(t.id, t.title)}
                              className="flex items-center gap-2 w-full text-left text-[var(--arc-text-muted)] hover:text-[var(--arc-text)] cursor-pointer"
                            >
                              <span
                                className={cn(
                                  'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border',
                                  done
                                    ? 'border-[var(--arc-success)] bg-[var(--arc-success)] text-white'
                                    : 'border-[var(--arc-danger)]/50'
                                )}
                              >
                                {done && <Check className="h-2.5 w-2.5" />}
                              </span>
                              <span className={cn('truncate', done && 'line-through opacity-60')}>
                                {t.title} {t.dueDate ? `(${t.dueDate})` : ''}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {selectedReport.report_type === 'nightly' && (
                  <div className="pt-1 border-t border-[var(--arc-border)] text-xs">
                    <span className="font-medium">Completed Today (Verified): </span>
                    {selectedReport.sections.prioritiesAndTasks.completedToday?.length || 0} task(s)
                  </div>
                )}
              </Card>

              <Card className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <BookOpen className="h-4 w-4 text-[var(--arc-accent-text)]" />
                    Study &amp; JEE Summary
                  </div>
                  <Badge tone="neutral">
                    {selectedReport.sections.studySummary.completedTodayMinutes} /{' '}
                    {selectedReport.sections.studySummary.targetMinutes}m
                  </Badge>
                </div>

                <div className="text-xs text-[var(--arc-text-muted)] flex items-center justify-between gap-2">
                  <span>
                    Focus sessions today:{' '}
                    <strong className="text-[var(--arc-text)]">
                      {selectedReport.sections.studySummary.sessionsRecordedCount}
                    </strong>
                  </span>
                  <Link
                    href="/study"
                    className="text-[11px] font-medium text-[var(--arc-accent-text)] hover:underline"
                  >
                    Open Timer →
                  </Link>
                </div>

                {selectedReport.sections.studySummary.dueRevisions.length > 0 && (
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)] mb-1">
                      Due Revisions
                    </div>
                    <ul className="space-y-1.5 text-xs">
                      {selectedReport.sections.studySummary.dueRevisions.slice(0, 5).map((r) => {
                        const done = Boolean(completedRevIds[r.id]);
                        return (
                          <li key={r.id} className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => void handleCompleteRevision(r.id, r.title)}
                              className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
                            >
                              <span
                                className={cn(
                                  'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border',
                                  done
                                    ? 'border-[var(--arc-success)] bg-[var(--arc-success)] text-white'
                                    : 'border-[var(--arc-border-strong)]'
                                )}
                              >
                                {done && <Check className="h-2.5 w-2.5" />}
                              </span>
                              <span className={cn('truncate', done && 'line-through opacity-60')}>
                                {r.title}
                              </span>
                            </button>
                            {r.overdue && !done && <Badge tone="red">Overdue</Badge>}
                            {done && <Badge tone="green">Done</Badge>}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {selectedReport.sections.studySummary.studyTodosPending.length > 0 && (
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)] mb-1">
                      Pending Study To-Dos
                    </div>
                    <ul className="space-y-1 text-xs text-[var(--arc-text-muted)]">
                      {selectedReport.sections.studySummary.studyTodosPending.slice(0, 4).map((t) => (
                        <li key={t.id} className="truncate">• {t.title}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {selectedReport.sections.studySummary.activeExams.length > 0 && (
                  <div className="text-[11px] text-[var(--arc-text-muted)]">
                    Upcoming Exam:{' '}
                    {selectedReport.sections.studySummary.activeExams[0].name}
                    {selectedReport.sections.studySummary.activeExams[0].examDate
                      ? ` (${selectedReport.sections.studySummary.activeExams[0].examDate})`
                      : ''}
                  </div>
                )}
              </Card>
            </div>

            {/* Business & Gmail Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Card className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Briefcase className="h-4 w-4 text-[var(--arc-accent-text)]" />
                    Business &amp; LeadSense
                  </div>
                  <Badge tone="neutral">
                    {selectedReport.sections.businessSummary.businessTasks.length} tasks
                  </Badge>
                </div>

                {selectedReport.sections.businessSummary.businessTasks.length > 0 ? (
                  <ul className="space-y-1 text-xs">
                    {selectedReport.sections.businessSummary.businessTasks.slice(0, 5).map((t) => (
                      <li key={t.id} className="flex items-center justify-between gap-2">
                        <span className="truncate">{t.title}</span>
                        {t.dueDate && (
                          <span className="text-[11px] text-[var(--arc-text-muted)] shrink-0">
                            {t.dueDate}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-[var(--arc-text-muted)]">
                    No open LeadSense or business tasks recorded.
                  </p>
                )}

                {selectedReport.sections.businessSummary.dueFollowUps.length > 0 && (
                  <div className="pt-1 border-t border-[var(--arc-border)]">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)] mb-1">
                      Follow-Ups Due
                    </div>
                    <ul className="space-y-1 text-xs">
                      {selectedReport.sections.businessSummary.dueFollowUps.slice(0, 4).map((f, i) => (
                        <li key={i} className="truncate">
                          • {f.name}
                          {f.company ? ` (${f.company})` : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Card>

              <Card className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Mail className="h-4 w-4 text-[var(--arc-accent-text)]" />
                    Email Highlights (Gmail)
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={selectedReport.sections.gmailHighlights.connected ? 'green' : 'neutral'}>
                      {selectedReport.sections.gmailHighlights.connected
                        ? 'Synced'
                        : 'Not Connected'}
                    </Badge>
                    <button
                      type="button"
                      onClick={() => void handleGenerate(selectedReport.report_type)}
                      disabled={generatingType !== null}
                      aria-label="Refresh Gmail and regenerate briefing"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] hover:border-[var(--arc-accent)] cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={cn(
                          'h-3 w-3',
                          generatingType === selectedReport.report_type && 'animate-spin'
                        )}
                      />
                    </button>
                  </div>
                </div>

                <p className="text-xs text-[var(--arc-text-muted)]">
                  {selectedReport.sections.gmailHighlights.statusNote}
                </p>

                {selectedReport.sections.gmailHighlights.messages.length > 0 ? (
                  <div className="space-y-2 max-h-[320px] overflow-y-auto pr-0.5">
                    {selectedReport.sections.gmailHighlights.messages.map((m) => {
                      const cat = GMAIL_CATEGORY_META[m.category || 'fyi'] || GMAIL_CATEGORY_META.fyi;
                      return (
                        <div
                          key={m.id}
                          className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-2 text-xs space-y-1"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {m.isUnread !== false && (
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full bg-[var(--arc-accent)]"
                                  aria-label="Unread"
                                />
                              )}
                              <span className="font-medium truncate">{m.subject}</span>
                            </div>
                            <Badge tone={cat.tone} className="shrink-0">
                              {cat.label}
                            </Badge>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--arc-text-muted)]">
                            <span className="truncate">{m.from}</span>
                            <button
                              type="button"
                              onClick={() =>
                                void handleAskSubmit(undefined, `Summarize what matters in the email "${m.subject}"`)
                              }
                              className="shrink-0 text-[var(--arc-accent-text)] hover:underline cursor-pointer"
                            >
                              Ask
                            </button>
                          </div>
                          {m.snippet && (
                            <p className="text-[11px] text-[var(--arc-text-muted)] line-clamp-2 leading-relaxed">
                              {m.snippet}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : !selectedReport.sections.gmailHighlights.connected ? (
                  <Link
                    href="/settings"
                    className="inline-flex text-xs font-medium text-[var(--arc-accent-text)] hover:underline"
                  >
                    Connect Gmail in Settings →
                  </Link>
                ) : null}
              </Card>
            </div>

            {/* Tomorrow Preview */}
            {selectedReport.sections.tomorrowPreview && (
              <Card className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Clock className="h-4 w-4 text-[var(--arc-accent-text)]" />
                    Tomorrow Preview ({selectedReport.sections.tomorrowPreview.date})
                  </div>
                  <Badge tone="neutral">
                    {selectedReport.sections.tomorrowPreview.events.length} events ·{' '}
                    {selectedReport.sections.tomorrowPreview.tasksDue.length} tasks
                  </Badge>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)] mb-1">
                      Calendar
                    </div>
                    {selectedReport.sections.tomorrowPreview.events.length > 0 ? (
                      <ul className="space-y-1">
                        {selectedReport.sections.tomorrowPreview.events.slice(0, 5).map((e, i) => (
                          <li key={i} className="truncate">
                            • {e.summary} ({e.timeLabel})
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[var(--arc-text-muted)]">No scheduled events tomorrow.</p>
                    )}
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)] mb-1">
                      Tasks &amp; Revisions Due
                    </div>
                    {selectedReport.sections.tomorrowPreview.tasksDue.length > 0 ||
                    selectedReport.sections.tomorrowPreview.revisionsDue.length > 0 ? (
                      <ul className="space-y-1">
                        {selectedReport.sections.tomorrowPreview.tasksDue.map((t) => (
                          <li key={t.id} className="truncate">• [Task] {t.title}</li>
                        ))}
                        {selectedReport.sections.tomorrowPreview.revisionsDue.map((r) => (
                          <li key={r.id} className="truncate">• [Revision] {r.title}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[var(--arc-text-muted)]">Nothing due tomorrow yet.</p>
                    )}
                  </div>
                </div>
              </Card>
            )}
          </div>

          {/* Right Column: Ask ARC + Previous Reports Archive */}
          <div className="lg:col-span-4 space-y-5 min-w-0">
            <Card className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Sparkles className="h-4 w-4 text-[var(--arc-accent-text)]" />
                Ask ARC About This Briefing
              </div>
              <p className="text-xs text-[var(--arc-text-muted)]">
                Ask typed follow-up questions grounded strictly in this saved briefing. Microphone is never activated automatically.
              </p>

              <div className="flex flex-wrap gap-1.5">
                {[
                  'What should I do first?',
                  'Any calendar conflicts?',
                  'How is my study progress?',
                  'Any important emails?',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => void handleAskSubmit(undefined, preset)}
                    disabled={asking}
                    className="rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2.5 py-1 text-[11px] hover:border-[var(--arc-accent)] cursor-pointer transition-colors"
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <form onSubmit={handleAskSubmit} className="flex gap-2">
                <Input
                  value={questionInput}
                  onChange={(e) => setQuestionInput(e.target.value)}
                  placeholder="Ask about this report..."
                  aria-label="Ask ARC about this briefing"
                />
                <Button type="submit" size="sm" loading={asking} aria-label="Send question">
                  <Send className="h-4 w-4" />
                </Button>
              </form>

              {qaHistory.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-[var(--arc-border)]">
                  {qaHistory.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 space-y-1.5"
                    >
                      <div className="text-[11px] font-semibold text-[var(--arc-accent-text)]">
                        {item.question}
                      </div>
                      <p className="text-xs leading-relaxed">{item.answer}</p>
                      <div className="flex items-center justify-between pt-1">
                        <Badge tone="neutral">
                          {item.usedAi ? 'ARC AI + Report' : 'Report Grounded'}
                        </Badge>
                        <button
                          type="button"
                          onClick={() => speakSingleText(item.speechText)}
                          className="inline-flex items-center gap-1 text-[11px] text-[var(--arc-accent-text)] hover:underline cursor-pointer"
                        >
                          <Volume2 className="h-3 w-3" /> Read answer
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <FileText className="h-4 w-4 text-[var(--arc-accent-text)]" />
                Previous Reports ({reports.length})
              </div>
              <div className="space-y-1.5 max-h-[420px] overflow-y-auto pr-1">
                {reports.map((rep) => {
                  const active = rep.id === selectedReport.id;
                  return (
                    <button
                      key={rep.id}
                      type="button"
                      onClick={() => handleSelectReport(rep)}
                      className={cn(
                        'w-full text-left rounded-xl border px-3 py-2 text-xs cursor-pointer transition-colors',
                        active
                          ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)]'
                          : 'border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] hover:border-[var(--arc-border-strong)]'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium truncate">
                          {rep.report_type === 'morning' ? 'Morning' : 'Nightly'} · {rep.report_date}
                        </span>
                        <Badge tone="neutral">{rep.generated_by}</Badge>
                      </div>
                      <p className="mt-1 text-[11px] text-[var(--arc-text-muted)] line-clamp-2">
                        {rep.recommended_first_priority || rep.summary_text}
                      </p>
                    </button>
                  );
                })}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* Floating Mini Podcast / Chapter Audio Player */}
      {playerVisible && creative && currentChapter && (
        <div
          role="region"
          aria-label="Briefing audio player"
          className="arc-liquid-glass-panel fixed bottom-3 left-1/2 -translate-x-1/2 z-40 w-[min(94vw,680px)] rounded-2xl p-3 shadow-xl border border-[var(--arc-border-strong)]"
        >
          <div className="flex items-center gap-3">
            <ArcCompanion
              state={isSpeaking ? currentChapter.mood : 'idle'}
              className="h-9 w-9 shrink-0"
              preserveGrain={false}
            />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold truncate">
                  {currentChapter.label} · {creative.personaLabel}
                </span>
                <span className="arc-mono text-[10px] text-[var(--arc-text-muted)] shrink-0">
                  {activeAudioProvider === 'cartesia'
                    ? 'Cartesia · '
                    : activeAudioProvider === 'google'
                      ? 'Google · '
                      : 'Free · '}
                  {safeChapterIdx + 1}/{creative.chapters.length}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--arc-border)]">
                <div
                  className="h-full rounded-full bg-[var(--arc-accent)] transition-all duration-300"
                  style={{ width: `${chapterProgress}%` }}
                />
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                aria-label="Previous chapter"
                disabled={safeChapterIdx <= 0}
                onClick={() => playFromChapter(safeChapterIdx - 1)}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] hover:border-[var(--arc-accent)] disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label={isSpeaking ? 'Pause briefing' : 'Resume briefing'}
                onClick={() =>
                  isSpeaking ? stopSpeech(false) : playFromChapter(safeChapterIdx)
                }
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--arc-accent)] text-[#222222] shadow cursor-pointer"
              >
                {isSpeaking ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </button>
              <button
                type="button"
                aria-label="Next chapter"
                disabled={safeChapterIdx >= creative.chapters.length - 1}
                onClick={() => playFromChapter(safeChapterIdx + 1)}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] hover:border-[var(--arc-accent)] disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Close audio player"
                onClick={() => stopSpeech(true)}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] hover:text-[var(--arc-danger)] cursor-pointer"
              >
                <Square className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {creative.chapters.length > 1 && (
            <div className="mt-2 flex gap-1.5 overflow-x-auto pb-0.5">
              {creative.chapters.map((ch, idx) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => playFromChapter(idx)}
                  className={cn(
                    'shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-medium cursor-pointer transition-colors',
                    idx === safeChapterIdx
                      ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
                      : 'border-[var(--arc-border)] bg-[var(--arc-surface)]/70 text-[var(--arc-text-muted)] hover:text-[var(--arc-text)]'
                  )}
                >
                  {ch.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
