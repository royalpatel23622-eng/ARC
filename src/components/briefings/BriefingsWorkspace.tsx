'use client';

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  BookOpen,
  Briefcase,
  CalendarDays,
  CheckCircle2,
  Clock,
  FileText,
  Mail,
  Moon,
  Send,
  Sparkles,
  Square,
  Sun,
  Volume2,
} from 'lucide-react';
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
import type { BriefingReport, BriefingReportType } from '@/lib/types';

const VOICE_URI_STORAGE_KEY = 'arc-briefing-voice-uri';
const VOICE_RATE_STORAGE_KEY = 'arc-briefing-voice-rate';
const VOICE_PREF_EVENT = 'arc-briefing-voice-pref';
const VOICE_RATE_OPTIONS = [0.85, 0.98, 1.1, 1.25] as const;
const DEFAULT_VOICE_RATE = 0.98;

function subscribeVoicePrefs(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('storage', callback);
  window.addEventListener(VOICE_PREF_EVENT, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(VOICE_PREF_EVENT, callback);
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

export function BriefingsWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedReportId = searchParams?.get('reportId') || '';
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [reports, setReports] = useState<BriefingReport[]>([]);
  const [selectedReport, setSelectedReport] = useState<BriefingReport | null>(null);
  const [missingReportNotice, setMissingReportNotice] = useState('');
  const [generatingType, setGeneratingType] = useState<BriefingReportType | null>(null);

  const [isSpeaking, setIsSpeaking] = useState(false);
  const [ttsError, setTtsError] = useState('');
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const selectedVoiceUri = useSyncExternalStore(
    subscribeVoicePrefs,
    readStoredVoiceUri,
    () => ''
  );
  const voiceRate = useSyncExternalStore(
    subscribeVoicePrefs,
    readStoredVoiceRate,
    () => DEFAULT_VOICE_RATE
  );
  const speechSessionRef = useRef(0);

  const [questionInput, setQuestionInput] = useState('');
  const [asking, setAsking] = useState(false);
  const [qaHistory, setQaHistory] = useState<
    Array<{ id: string; question: string; answer: string; speechText: string; usedAi: boolean }>
  >([]);

  const stopSpeech = useCallback(() => {
    speechSessionRef.current += 1;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const synth = window.speechSynthesis;
    const loadVoices = () => {
      const next = synth.getVoices();
      if (next.length > 0) {
        setAvailableVoices(next);
      }
    };
    loadVoices();
    synth.addEventListener?.('voiceschanged', loadVoices);
    const prevHandler = synth.onvoiceschanged;
    if (!synth.addEventListener) {
      synth.onvoiceschanged = loadVoices;
    }

    return () => {
      speechSessionRef.current += 1;
      synth.removeEventListener?.('voiceschanged', loadVoices);
      if (!synth.addEventListener) {
        synth.onvoiceschanged = prevHandler ?? null;
      }
      synth.cancel();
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

  const handleVoiceChange = (nextUri: string) => {
    try {
      if (nextUri) {
        window.localStorage.setItem(VOICE_URI_STORAGE_KEY, nextUri);
      } else {
        window.localStorage.removeItem(VOICE_URI_STORAGE_KEY);
      }
      window.dispatchEvent(new Event(VOICE_PREF_EVENT));
    } catch {
      // Ignore storage errors.
    }
  };

  const handleRateChange = (nextRate: number) => {
    try {
      window.localStorage.setItem(VOICE_RATE_STORAGE_KEY, String(nextRate));
      window.dispatchEvent(new Event(VOICE_PREF_EVENT));
    } catch {
      // Ignore storage errors.
    }
  };

  const loadBriefings = useCallback(
    async (reportIdToLoad?: string) => {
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
    },
    []
  );

  useEffect(() => {
    void loadBriefings(requestedReportId || undefined);
  }, [loadBriefings, requestedReportId]);

  const handleSelectReport = (report: BriefingReport) => {
    stopSpeech();
    setSelectedReport(report);
    setQaHistory([]);
    router.replace(`/briefings?reportId=${encodeURIComponent(report.id)}`);
  };

  const handleGenerate = async (reportType: BriefingReportType) => {
    stopSpeech();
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
            ? 'Morning Briefing ready'
            : 'Nightly Review ready',
        tone: 'green',
      });
    } finally {
      setGeneratingType(null);
    }
  };

  const speakText = (rawSpeech: string) => {
    setTtsError('');
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setTtsError('Speech synthesis is unavailable in this browser.');
      return;
    }

    const cleaned = cleanTextForSpeech(rawSpeech, { maxLength: 2400 });
    if (!cleaned) return;

    const chunks = chunkSpeechText(cleaned, 220);
    if (chunks.length === 0) return;

    const synth = window.speechSynthesis;
    const liveVoices = synth.getVoices();
    const pool = liveVoices.length > 0 ? liveVoices : availableVoices;
    if (liveVoices.length > 0 && availableVoices.length === 0) {
      setAvailableVoices(liveVoices);
    }

    const chosenVoice = pickNaturalVoice(pool, selectedVoiceUri || null, 'en');
    const sessionId = speechSessionRef.current + 1;
    speechSessionRef.current = sessionId;

    synth.cancel();
    setIsSpeaking(true);

    const speakChunk = (index: number) => {
      if (speechSessionRef.current !== sessionId) return;
      if (index >= chunks.length) {
        setIsSpeaking(false);
        return;
      }

      const utterance = new SpeechSynthesisUtterance(chunks[index]);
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
        speakChunk(index + 1);
      };

      utterance.onerror = (event) => {
        if (speechSessionRef.current !== sessionId) return;
        const code = event?.error;
        if (code === 'canceled' || code === 'interrupted') {
          setIsSpeaking(false);
          return;
        }
        setTtsError('Could not finish reading the briefing aloud. Try switching the voice.');
        setIsSpeaking(false);
      };

      synth.speak(utterance);
    };

    speakChunk(0);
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

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--arc-border)] pb-5">
        <div className="min-w-0">
          <div className="arc-mono text-[11px] uppercase tracking-[0.16em] text-[var(--arc-accent-text)]">
            07:00 Morning &amp; 21:00 Nightly · Executive Desk
          </div>
          <h1 className="font-editorial text-2xl sm:text-3xl font-medium mt-1">
            Daily Briefings
          </h1>
          <p className="text-xs text-[var(--arc-text-muted)] mt-1">
            Data-grounded morning plans, nightly progress reviews, and saved report history.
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
          {selectedReport && (
            <Button
              type="button"
              size="sm"
              onClick={() =>
                isSpeaking
                  ? stopSpeech()
                  : speakText(selectedReport.speech_text || selectedReport.summary_text)
              }
            >
              {isSpeaking ? (
                <>
                  <Square className="h-3.5 w-3.5" /> Stop Reading
                </>
              ) : (
                <>
                  <Volume2 className="h-4 w-4" /> Read Aloud
                </>
              )}
            </Button>
          )}
        </div>
      </div>

      {missingReportNotice && (
        <div className="rounded border border-[var(--arc-amber)]/35 bg-[var(--arc-amber-soft)] px-3 py-2 text-xs">
          {missingReportNotice}
        </div>
      )}

      {ttsError && (
        <div className="rounded border border-[var(--arc-danger)]/35 bg-[var(--arc-danger-soft)] px-3 py-2 text-xs">
          {ttsError}
        </div>
      )}

      {/* Quick switcher between latest Morning / Nightly + Voice picker */}
      {(latestMorning || latestNightly || selectedReport) && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {latestMorning && (
              <button
                type="button"
                onClick={() => handleSelectReport(latestMorning)}
                className={cn(
                  'inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium cursor-pointer transition-colors',
                  selectedReport?.id === latestMorning.id
                    ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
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
                  'inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium cursor-pointer transition-colors',
                  selectedReport?.id === latestNightly.id
                    ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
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
                onChange={(e) => handleVoiceChange(e.target.value)}
                className="min-h-[34px] h-[34px] w-auto min-w-[160px] max-w-[230px] rounded-full py-1 pl-2.5 pr-7 text-xs"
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
                onChange={(e) => handleRateChange(Number(e.target.value))}
                className="min-h-[34px] h-[34px] w-[74px] rounded-full py-1 pl-2.5 pr-6 text-xs tabular-nums"
              >
                {VOICE_RATE_OPTIONS.map((rate) => (
                  <option key={rate} value={String(rate)}>
                    {rate}×
                  </option>
                ))}
              </Select>
              {availableVoices.length > 0 && (
                <Badge tone={activeVoiceIsNatural ? 'green' : 'neutral'}>
                  {activeVoiceIsNatural ? 'Natural' : 'Standard'}
                </Badge>
              )}
            </div>
          )}
        </div>
      )}

      {selectedReport && availableVoices.length > 0 && !activeVoiceIsNatural && (
        <p className="text-[11px] text-[var(--arc-text-muted)] -mt-3">
          Tip: Your browser only exposed standard OS voices here. Open ARC in Microsoft Edge (free Online Natural voices) or install an Enhanced voice on macOS/iOS for the most human briefing voice.
        </p>
      )}

      {!selectedReport ? (
        <EmptyState
          icon={<FileText className="h-6 w-6" />}
          title="No daily briefings generated yet"
          description="Generate your first Morning Briefing or Nightly Review above, or configure automatic scheduled Web Push notifications in Settings."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => void handleGenerate('morning')}
                loading={generatingType === 'morning'}
              >
                <Sun className="h-4 w-4" /> Generate Morning Briefing
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => void handleGenerate('nightly')}
                loading={generatingType === 'nightly'}
              >
                <Moon className="h-4 w-4" /> Generate Nightly Review
              </Button>
            </div>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Primary Report View */}
          <div className="lg:col-span-8 space-y-5 min-w-0">
            {/* Editorial Overview + First Priority */}
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="accent">
                    {selectedReport.report_type === 'morning'
                      ? 'Morning Briefing'
                      : 'Nightly Review'}
                  </Badge>
                  <Badge tone="neutral">{selectedReport.report_date}</Badge>
                  <Badge tone="neutral">{selectedReport.timezone}</Badge>
                  <Badge tone="neutral">{selectedReport.generated_by}</Badge>
                </div>
                <span className="text-[11px] text-[var(--arc-text-muted)]">
                  Updated {new Date(selectedReport.updated_at).toLocaleString()}
                </span>
              </div>

              <h2 className="font-editorial text-xl sm:text-2xl font-medium">
                {selectedReport.title}
              </h2>

              <p className="text-sm leading-relaxed text-[var(--arc-text-muted)]">
                {selectedReport.summary_text}
              </p>

              {selectedReport.recommended_first_priority && (
                <div className="rounded border-l-4 border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] px-4 py-3">
                  <div className="arc-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--arc-accent-text)]">
                    Recommended First Priority
                  </div>
                  <p className="mt-1 text-sm font-medium text-[var(--arc-text)]">
                    {selectedReport.recommended_first_priority}
                  </p>
                </div>
              )}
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
                <Badge tone="neutral">
                  {selectedReport.sections.calendarSummary.events.length} events
                </Badge>
              </div>
              <p className="text-xs text-[var(--arc-text-muted)]">
                {selectedReport.sections.calendarSummary.headline}
              </p>

              {selectedReport.sections.calendarSummary.events.length > 0 && (
                <div className="space-y-2">
                  {selectedReport.sections.calendarSummary.events.map((ev, i) => (
                    <div
                      key={`${ev.summary}-${i}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-2 text-xs"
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
                <div className="rounded border border-[var(--arc-danger)]/35 bg-[var(--arc-danger-soft)] px-3 py-2 text-xs">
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
                      Top Priorities
                    </div>
                    <ul className="space-y-1 text-xs">
                      {selectedReport.sections.prioritiesAndTasks.topThree.map((t) => (
                        <li
                          key={t.id}
                          className="flex items-center justify-between gap-2 rounded border border-[var(--arc-border)] px-2.5 py-1.5"
                        >
                          <span className="truncate">{t.title}</span>
                          <Badge tone={t.priority === 'urgent' || t.priority === 'high' ? 'accent' : 'neutral'}>
                            {t.priority}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {selectedReport.sections.prioritiesAndTasks.overdue.length > 0 && (
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--arc-danger)] mb-1">
                      Overdue ({selectedReport.sections.prioritiesAndTasks.overdue.length})
                    </div>
                    <ul className="space-y-1 text-xs">
                      {selectedReport.sections.prioritiesAndTasks.overdue.slice(0, 5).map((t) => (
                        <li key={t.id} className="truncate text-[var(--arc-text-muted)]">
                          • {t.title} {t.dueDate ? `(${t.dueDate})` : ''}
                        </li>
                      ))}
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

                <div className="text-xs text-[var(--arc-text-muted)]">
                  Recorded focus sessions today:{' '}
                  <strong className="text-[var(--arc-text)]">
                    {selectedReport.sections.studySummary.sessionsRecordedCount}
                  </strong>
                </div>

                {selectedReport.sections.studySummary.dueRevisions.length > 0 && (
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)] mb-1">
                      Due Revisions
                    </div>
                    <ul className="space-y-1 text-xs">
                      {selectedReport.sections.studySummary.dueRevisions.slice(0, 5).map((r) => (
                        <li key={r.id} className="flex items-center justify-between gap-2">
                          <span className="truncate">{r.title}</span>
                          {r.overdue && <Badge tone="red">Overdue</Badge>}
                        </li>
                      ))}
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
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Mail className="h-4 w-4 text-[var(--arc-accent-text)]" />
                    Important Messages (Gmail)
                  </div>
                  <Badge tone={selectedReport.sections.gmailHighlights.connected ? 'green' : 'neutral'}>
                    {selectedReport.sections.gmailHighlights.connected
                      ? 'Connected'
                      : 'Not Connected'}
                  </Badge>
                </div>

                <p className="text-xs text-[var(--arc-text-muted)]">
                  {selectedReport.sections.gmailHighlights.statusNote}
                </p>

                {selectedReport.sections.gmailHighlights.messages.length > 0 && (
                  <div className="space-y-1.5">
                    {selectedReport.sections.gmailHighlights.messages.map((m) => (
                      <div
                        key={m.id}
                        className="rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2.5 py-2 text-xs"
                      >
                        <div className="font-medium truncate">{m.subject}</div>
                        <div className="text-[11px] text-[var(--arc-text-muted)] truncate">
                          {m.from}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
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
                  'Any LeadSense follow-ups?',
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
                      className="rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 space-y-1.5"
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
                          onClick={() => speakText(item.speechText)}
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
                        'w-full text-left rounded border px-3 py-2 text-xs cursor-pointer transition-colors',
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
    </div>
  );
}
