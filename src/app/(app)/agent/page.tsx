'use client';

import { browserSpeechAllowed, browserSpeechNotice, startBrowserSpeech } from '@/lib/ai/browser-speech';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Cpu,
  MessageSquare,
  Mic,
  MicOff,
  OctagonAlert,
  Send,
  ShieldAlert,
  Sparkles,
  Terminal,
  XCircle,
} from 'lucide-react';
import { FormattedChatMessage } from '@/components/ai/FormattedChatMessage';
import { DesktopAgentControlPanel } from '@/components/agent/DesktopAgentControlPanel';
import { ArcOrb } from '@/components/presence/ArcOrb';
import { Badge, Button, Card, Input, LoadingCards } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import {
  canSubmitVoiceTranscript,
  extractSpeechTranscripts,
  type SpeechResultItemLike,
} from '@/lib/ai/voice-workflow';
import type {
  AgentApprovalRecord,
  AgentEventRecord,
  AgentTaskRecord,
} from '@/lib/types';
import type { ArcOrbState } from '@/presence/orb-state';

interface SkillSummary {
  id: string;
  name: string;
  description: string;
  defaultRiskLevel: string;
  enabled: boolean;
}

interface DiagnosticsPayload {
  migrationRequired?: boolean;
  migrationError?: string | null;
  preferences: {
    default_provider: string;
    privacy_mode: string;
    emergency_stop: boolean;
    wake_enabled: boolean;
    wake_engine: string;
  };
  diagnostics: {
    localAgent: {
      reachable: boolean;
      paired?: boolean;
      pairingConfigured?: boolean;
      emergencyStop?: boolean;
      freefallInstalled: boolean;
      freefallConnected: boolean;
      wakeActive: boolean;
      orbState: string;
      lastError?: string | null;
    };
    freefall: { installed: boolean; windowsPreviewNote: string };
    leadsense: { configured: boolean; reachable: boolean; statusNote: string };
  };
}

interface CommandExchange {
  id: string;
  command: string;
  source: 'web' | 'voice';
  status: string;
  approvalStatus?: string;
  executionState?: string;
  canRetry?: boolean;
  summary: string;
  error?: string;
  providerLabel?: string;
  approvalRequired?: AgentApprovalRecord | null;
  retryApproval?: AgentApprovalRecord | null;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<SpeechResultItemLike> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export default function LiveAgentPage() {
  const { showToast } = useToast();
  const [command, setCommand] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [orbState, setOrbState] = useState<ArcOrbState>('listening');
  const [orbDetail, setOrbDetail] = useState('Ready for command');
  const [tasks, setTasks] = useState<AgentTaskRecord[]>([]);
  const [events, setEvents] = useState<AgentEventRecord[]>([]);
  const [approvals, setApprovals] = useState<AgentApprovalRecord[]>([]);
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [diag, setDiag] = useState<DiagnosticsPayload | null>(null);
  const [migrationWarning, setMigrationWarning] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [exchanges, setExchanges] = useState<CommandExchange[]>([]);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [listeningVoice, setListeningVoice] = useState(false);
  const [voiceInterim, setVoiceInterim] = useState('');
  const [loading, setLoading] = useState(true);
  const [desktopRefreshSeq, setDesktopRefreshSeq] = useState(0);
  const [busyApprovals, setBusyApprovals] = useState<Record<string, 'dispatching' | 'running'>>({});
  const approvalInFlightRef = useRef<Set<string>>(new Set());
  const recRef = useRef<BrowserSpeechRecognition | null>(null);
  const submitInFlightRef = useRef(false);
  const lastVoiceRef = useRef({ text: '', atMs: 0 });

  const loadAll = useCallback(async () => {
    try {
      const [tasksRes, appRes, skillRes, prefRes] = await Promise.all([
        fetch('/api/agent/tasks'),
        fetch('/api/approvals'),
        fetch('/api/skills'),
        fetch('/api/agent/preferences'),
      ]);
      if (tasksRes.ok) {
        const j = await tasksRes.json();
        setTasks(j.tasks || []);
        setEvents(j.events || []);
        if (j.migrationRequired && j.migrationError) {
          setMigrationWarning(j.migrationError);
        }
      } else {
        const j = await tasksRes.json().catch(() => ({}));
        if (j.error) setApiError(j.error);
      }
      if (appRes.ok) {
        const j = await appRes.json();
        setApprovals((j.approvals || []).filter((a: AgentApprovalRecord) => a.status === 'pending'));
      }
      if (skillRes.ok) {
        const j = await skillRes.json();
        setSkills(j.skills || []);
      }
      if (prefRes.ok) {
        const j = await prefRes.json();
        setDiag(j);
        if (j.migrationRequired && j.migrationError) {
          setMigrationWarning(j.migrationError);
        } else {
          setMigrationWarning(null);
        }
        if (j.preferences?.emergency_stop || j.diagnostics?.localAgent?.emergencyStop) {
          setOrbState('error');
          setOrbDetail('Emergency stop active');
        }
      }
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Unable to reach ARC backend.');
    } finally {
      setLoading(false);
      setDesktopRefreshSeq((n) => n + 1);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadAll();
    });
    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    if (typeof window !== 'undefined' && (w.SpeechRecognition || w.webkitSpeechRecognition)) {
      queueMicrotask(() => setSpeechSupported(true));
    }
    const es = new EventSource('/api/agent/events');
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as AgentEventRecord & { eventType?: string };
        if (parsed.eventType && parsed.eventType !== 'stream.connected') {
          void loadAll();
        }
      } catch {
        // ignore keepalive
      }
    };
    return () => {
      es.close();
      try {
        recRef.current?.stop();
      } catch {
        // ignore
      }
    };
  }, [loadAll]);

  const submitAgentCommand = useCallback(
    async (rawText: string, sourceChannel: 'web' | 'voice' = 'web') => {
      const text = rawText.trim();
      if (!text || submitInFlightRef.current) return;
      submitInFlightRef.current = true;
      setSubmitting(true);
      setApiError(null);
      setOrbState('thinking');
      setOrbDetail('Planning & checking ARC Guard...');
      try {
        const res = await fetch('/api/agent/tasks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'submit', command: text, sourceChannel }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          taskId?: string;
          status?: string;
          summary?: string;
          error?: string;
          data?: { provider?: string; model?: string };
          approvalRequired?: AgentApprovalRecord | null;
          migrationRequired?: boolean;
          migrationError?: string;
        };

        if (json.migrationRequired && json.migrationError) {
          setMigrationWarning(json.migrationError);
        }

        if (!res.ok) {
          const errMsg = json.error || json.summary || `Command failed (HTTP ${res.status}).`;
          setApiError(errMsg);
          setOrbState('error');
          setOrbDetail(errMsg);
          setExchanges((prev) => [
            {
              id: `ex-${Date.now()}`,
              command: text,
              source: sourceChannel,
              status: 'failed',
              summary: errMsg,
              error: errMsg,
            },
            ...prev,
          ]);
          showToast({ title: 'ARC Command Failed', description: errMsg, tone: 'red' });
          return;
        }

        if (sourceChannel === 'web') setCommand('');
        const providerLabel =
          json.data?.provider && json.data?.model
            ? `${json.data.provider}/${json.data.model}`
            : undefined;
        setExchanges((prev) => [
          {
            id: json.taskId || `ex-${Date.now()}`,
            command: text,
            source: sourceChannel,
            status: json.status || 'completed',
            summary: json.summary || 'Task recorded.',
            providerLabel,
            approvalRequired: json.approvalRequired || null,
          },
          ...prev,
        ]);

        if (json.status === 'awaiting_approval') {
          setOrbState('awaiting_approval');
          setOrbDetail('Confirmation required in Approval Center');
        } else if (json.status === 'failed') {
          setOrbState('error');
          setOrbDetail(json.summary || 'Execution failed');
        } else {
          setOrbState('success');
          setOrbDetail('Completed');
        }
        void loadAll();
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Network error sending command.';
        setApiError(errMsg);
        setOrbState('error');
        setOrbDetail(errMsg);
        showToast({ title: 'Network Error', description: errMsg, tone: 'red' });
      } finally {
        submitInFlightRef.current = false;
        setSubmitting(false);
      }
    },
    [loadAll, showToast]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitAgentCommand(command, 'web');
  };

  const toggleVoiceCapture = () => {
    if (listeningVoice) {
      try {
        recRef.current?.stop();
      } catch {
        // ignore
      }
      setListeningVoice(false);
      setVoiceInterim('');
      setOrbState('listening');
      setOrbDetail('Ready for command');
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    if (!browserSpeechAllowed()) { setApiError(browserSpeechNotice); return; }
    const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechCtor) {
      setApiError('Speech recognition is unavailable in this browser. Type your command below.');
      return;
    }

    setApiError(null);
    setVoiceInterim('');
    const rec = new SpeechCtor();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = 'en-IN';
    let submitted = false;
    let lastInterim = '';
    let hadError = false;

    rec.onresult = (ev) => {
      if (submitted) return;
      const { finalText, interimText, hasFinal } = extractSpeechTranscripts(ev.results);
      if (interimText) {
        lastInterim = interimText;
        setVoiceInterim(interimText);
      }
      if (!hasFinal) return;
      if (
        !canSubmitVoiceTranscript({
          transcript: finalText,
          isFinal: true,
          inFlight: submitInFlightRef.current,
          lastSubmittedText: lastVoiceRef.current.text,
          lastSubmittedAtMs: lastVoiceRef.current.atMs,
        })
      ) {
        return;
      }
      submitted = true;
      lastVoiceRef.current = { text: finalText, atMs: Date.now() };
      setListeningVoice(false);
      setVoiceInterim('');
      rec.stop();
      void submitAgentCommand(finalText, 'voice');
    };

    rec.onerror = (ev) => {
      hadError = true;
      setListeningVoice(false);
      setVoiceInterim('');
      const msg =
        ev.error === 'not-allowed' || ev.error === 'service-not-allowed'
          ? 'Microphone permission denied. Allow microphone access in browser settings or type below.'
          : ev.error === 'no-speech'
            ? 'No speech detected. Tap the microphone and speak clearly.'
            : `Voice recognition error (${ev.error}).`;
      setApiError(msg);
      setOrbState('error');
      setOrbDetail(msg);
    };

    rec.onend = () => {
      recRef.current = null;
      setListeningVoice(false);
      setVoiceInterim('');
      if (!submitted && !hadError && lastInterim.trim()) {
        const candidate = lastInterim.trim();
        if (
          canSubmitVoiceTranscript({
            transcript: candidate,
            isFinal: true,
            inFlight: submitInFlightRef.current,
            lastSubmittedText: lastVoiceRef.current.text,
            lastSubmittedAtMs: lastVoiceRef.current.atMs,
          })
        ) {
          submitted = true;
          lastVoiceRef.current = { text: candidate, atMs: Date.now() };
          void submitAgentCommand(candidate, 'voice');
        }
      }
    };

    recRef.current = rec;
    try {
      startBrowserSpeech(rec);
      setListeningVoice(true);
      setOrbState('listening');
      setOrbDetail('Listening to microphone...');
    } catch {
      setApiError('Unable to initialize browser microphone capture.');
    }
  };

  const toggleEmergencyStop = async (active: boolean) => {
    const res = await fetch('/api/agent/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'emergency_stop', active }),
    });
    const json = (await res.json().catch(() => ({}))) as { warning?: string; error?: string };
    if (!res.ok) {
      setApiError(json.error || 'Emergency Stop update failed. Refresh the status and try again.');
      return;
    }
    setApiError(null);
    if (res.ok) {
      setOrbState(active ? 'error' : 'listening');
      setOrbDetail(active ? 'Emergency Stop engaged' : 'Ready for command');
      showToast({
        title: active ? 'Emergency Stop activated across ARC.' : 'Emergency Stop cleared.',
        description: json.warning || undefined,
        tone: json.warning ? 'amber' : active ? 'red' : 'green',
      });
      await loadAll();
    }
  };

  const handleApproval = useCallback(
    async (
      approvalId: string,
      decision: 'approve' | 'reject',
      expectedPayloadHash?: string,
      mode: 'decide' | 'execute' | 'retry' = 'decide'
    ) => {
      if (approvalInFlightRef.current.has(approvalId)) {
        return;
      }
      approvalInFlightRef.current.add(approvalId);
      setBusyApprovals((prev) => ({
        ...prev,
        [approvalId]: decision === 'approve' ? 'dispatching' : 'running',
      }));
      setApiError(null);

      if (decision === 'approve') {
        setOrbState('executing');
        setOrbDetail('Approved — dispatching execution...');
        setExchanges((prev) =>
          prev.map((ex) =>
            ex.approvalRequired?.id === approvalId || ex.retryApproval?.id === approvalId
              ? {
                  ...ex,
                  status: 'executing',
                  approvalStatus: 'approved',
                  executionState: 'queued',
                  canRetry: false,
                  summary: 'Approved — dispatching to Windows Local Agent & verifying...',
                }
              : ex
          )
        );
      }

      const phaseTimer =
        decision === 'approve'
          ? setTimeout(() => {
              setBusyApprovals((prev) =>
                prev[approvalId] ? { ...prev, [approvalId]: 'running' } : prev
              );
              setOrbDetail('Running action & verifying desktop outcome...');
              setExchanges((prev) =>
                prev.map((ex) =>
                  ex.approvalRequired?.id === approvalId || ex.retryApproval?.id === approvalId
                    ? { ...ex, executionState: 'running' }
                    : ex
                )
              );
            }, 250)
          : null;

      try {
        const res = await fetch('/api/approvals', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            approvalId,
            decision,
            mode,
            ...(expectedPayloadHash ? { expectedPayloadHash } : {}),
            channel: 'ui',
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          summary?: string;
          approvalStatus?: string;
          executionState?: string;
          alreadyDispatched?: boolean;
          canRetry?: boolean;
          outcome?: {
            status?: string;
            summary?: string;
            error?: string;
            verified?: boolean;
            approvalStatus?: string;
            executionState?: string;
            alreadyDispatched?: boolean;
            canRetry?: boolean;
          };
        };

        const outcome = json.outcome;
        const approvalStatus = outcome?.approvalStatus || json.approvalStatus;
        const executionState = outcome?.executionState || json.executionState;
        const alreadyDispatched = Boolean(outcome?.alreadyDispatched ?? json.alreadyDispatched);
        const canRetry = Boolean(outcome?.canRetry ?? json.canRetry);
        const outcomeSummary =
          outcome?.summary || json.summary || json.error || 'Approval request failed.';

        if (alreadyDispatched && executionState === 'running') {
          setOrbState('executing');
          setOrbDetail(outcomeSummary);
          setExchanges((prev) =>
            prev.map((ex) =>
              ex.approvalRequired?.id === approvalId || ex.retryApproval?.id === approvalId
                ? {
                    ...ex,
                    status: 'executing',
                    approvalStatus: approvalStatus || 'approved',
                    executionState: 'running',
                    summary: outcomeSummary,
                    approvalRequired: null,
                  }
                : ex
            )
          );
          void loadAll();
          return;
        }

        const executionFailed =
          !res.ok ||
          json.ok === false ||
          outcome?.status === 'failed' ||
          executionState === 'failed' ||
          executionState === 'verification_failed';

        if (executionFailed) {
          const isApprovalGateErr =
            res.status === 409 && !approvalStatus && !executionState;
          const toastTitle = isApprovalGateErr
            ? 'Approval could not be updated'
            : canRetry
              ? 'Approved — execution failed before dispatch'
              : 'Approved — execution failed';
          setApiError(outcomeSummary);
          setOrbState('error');
          setOrbDetail(outcomeSummary);
          setExchanges((prev) =>
            prev.map((ex) =>
              ex.approvalRequired?.id === approvalId || ex.retryApproval?.id === approvalId
                ? {
                    ...ex,
                    status: 'failed',
                    approvalStatus: approvalStatus || (decision === 'approve' ? 'approved' : undefined),
                    executionState: executionState || 'failed',
                    canRetry,
                    summary: outcomeSummary,
                    retryApproval: canRetry ? ex.approvalRequired || ex.retryApproval || null : null,
                    approvalRequired: null,
                  }
                : ex
            )
          );
          showToast({ title: toastTitle, description: outcomeSummary, tone: 'red' });
          void loadAll();
          return;
        }

        const completed = decision === 'approve' && outcome?.status === 'completed';
        setExchanges((prev) =>
          prev.map((ex) =>
            ex.approvalRequired?.id === approvalId || ex.retryApproval?.id === approvalId
              ? {
                  ...ex,
                  status: decision === 'approve' ? outcome?.status || 'completed' : 'cancelled',
                  approvalStatus: approvalStatus || (decision === 'approve' ? 'executed' : 'denied'),
                  executionState:
                    executionState || (completed ? 'completed' : decision === 'reject' ? 'blocked' : 'running'),
                  canRetry: false,
                  summary: outcomeSummary,
                  retryApproval: null,
                  approvalRequired: null,
                }
              : ex
          )
        );
        setOrbState(decision === 'approve' ? 'success' : 'listening');
        setOrbDetail(outcomeSummary);
        showToast({
          title:
            decision === 'approve'
              ? completed
                ? 'Approved, executed & verified.'
                : 'Approved — execution dispatched.'
              : 'Action denied.',
          tone: 'green',
        });
        void loadAll();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Network error sending approval request.';
        setApiError(msg);
        setOrbState('error');
        setOrbDetail(msg);
        showToast({ title: 'Approval network error', description: msg, tone: 'red' });
      } finally {
        if (phaseTimer) clearTimeout(phaseTimer);
        approvalInFlightRef.current.delete(approvalId);
        setBusyApprovals((prev) => {
          const next = { ...prev };
          delete next[approvalId];
          return next;
        });
      }
    },
    [loadAll, showToast]
  );

  if (loading) return <LoadingCards count={4} />;

  const emergencyActive = Boolean(diag?.preferences.emergency_stop || diag?.diagnostics.localAgent.emergencyStop);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Bot className="h-6 w-6 text-[#FF6D1F]" />
            ARC Live Agent OS
          </h1>
          <p className="text-xs text-[var(--arc-text-muted)]">
            Stateful orchestrator, ARC Guard policy gate, local Windows companion status & live execution stream.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={emergencyActive ? 'primary' : 'danger'}
            size="sm"
            onClick={() => void toggleEmergencyStop(!emergencyActive)}
          >
            <OctagonAlert className="h-4 w-4 mr-1.5" />
            {emergencyActive ? 'Clear Emergency Stop' : 'Emergency Stop'}
          </Button>
          <Link href="/approvals">
            <Button variant="secondary" size="sm">
              Approvals ({approvals.length})
            </Button>
          </Link>
        </div>
      </div>

      {/* Migration or API Diagnostic Banner */}
      {migrationWarning && (
        <div className="rounded-xl border border-[#D99B26]/50 bg-[#D99B26]/12 px-4 py-3 text-xs text-[#F5E7C6] flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 text-[#D99B26] shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-[#FCD34D]">Supabase Migration 0008 Required for Full Persistence</p>
            <p className="opacity-90 mt-0.5">{migrationWarning}</p>
          </div>
        </div>
      )}

      {apiError && (
        <div className="rounded-xl border border-[#D14949]/50 bg-[#D14949]/15 px-4 py-3 text-xs text-[#FCA5A5] flex items-center justify-between gap-2">
          <span>{apiError}</span>
          <button
            type="button"
            onClick={() => setApiError(null)}
            className="text-[11px] underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Central Presence + Command Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2 flex flex-col justify-between gap-4 bg-[#0D0E11] text-[#FAF3E1] border-[#26272B]">
          <div className="flex flex-col sm:flex-row items-center gap-6">
            <ArcOrb state={orbState} size="lg" detail={orbDetail} />
            <div className="flex-1 space-y-3 w-full">
              <div className="flex flex-wrap gap-2">
                <Badge
                  tone={
                    diag?.diagnostics.localAgent.reachable
                      ? diag.diagnostics.localAgent.paired
                        ? 'green'
                        : 'amber'
                      : 'amber'
                  }
                >
                  Local Agent:{' '}
                  {diag?.diagnostics.localAgent.reachable
                    ? diag.diagnostics.localAgent.paired
                      ? 'Connected & Paired'
                      : 'Token Mismatch'
                    : 'Offline'}
                </Badge>
                <Badge tone={diag?.diagnostics.localAgent.freefallConnected ? 'green' : 'neutral'}>
                  Freefall MCP: {diag?.diagnostics.localAgent.freefallConnected ? 'Connected' : diag?.diagnostics.localAgent.freefallInstalled ? 'Installed, offline' : 'Unavailable'}
                </Badge>
                <Badge tone={diag?.diagnostics.leadsense.reachable ? 'green' : 'neutral'}>
                  LeadSense: {diag?.diagnostics.leadsense.reachable ? 'Online' : 'Unconfigured'}
                </Badge>
                <Badge tone="neutral">
                  Provider: {diag?.preferences.default_provider || 'groq'} ({diag?.preferences.privacy_mode || 'hybrid'})
                </Badge>
              </div>

              <form onSubmit={handleSubmit} className="flex gap-2">
                <Input
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  placeholder='Ask "Hello ARC.", "What can you do?", or "Open Chrome."'
                  className="bg-[#16171C] border-[#2C2D33] text-[#FAF3E1]"
                />
                <Button
                  type="button"
                  variant={listeningVoice ? 'danger' : 'secondary'}
                  onClick={toggleVoiceCapture}
                  disabled={submitting}
                  aria-label={listeningVoice ? 'Stop voice capture' : 'Speak command'}
                  title={speechSupported ? 'Speak command' : 'Speech recognition unavailable'}
                >
                  {speechSupported ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
                </Button>
                <Button type="submit" disabled={submitting}>
                  <Send className="h-4 w-4 mr-1" />
                  {submitting ? 'Running' : 'Execute'}
                </Button>
              </form>

              {voiceInterim && (
                <div className="rounded-lg border border-[#FF6D1F]/40 bg-[#1B1612] px-3 py-1.5 text-xs text-[#F5E7C6]">
                  Hearing: &ldquo;{voiceInterim}&rdquo;
                </div>
              )}

              <div className="flex flex-wrap gap-1.5 text-[11px]">
                {[
                  'Hello ARC.',
                  'What can you do?',
                  'ARC, describe my desktop',
                  'Open Chrome.',
                  'Investigate my LeadSense project and identify technical improvements.',
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => setCommand(sample)}
                    className="rounded-md border border-[#2C2D33] bg-[#16171C] px-2 py-1 text-left text-[#A39E93] hover:text-[#FAF3E1] cursor-pointer"
                  >
                    {sample}
                  </button>
                ))}
              </div>

              {exchanges.length > 0 && (
                <div className="space-y-2.5 max-h-80 overflow-y-auto pt-1">
                  {exchanges.slice(0, 6).map((ex) => (
                    <div
                      key={ex.id}
                      className="rounded-lg border border-[#2C2D33] bg-[#14151A] p-3 text-xs space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-[#A39E93]">
                        <span className="font-medium text-[#FAF3E1]">
                          [{ex.source === 'voice' ? 'Voice' : 'Typed'}] {ex.command}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {ex.providerLabel && <Badge tone="neutral">{ex.providerLabel}</Badge>}
                          {ex.approvalStatus && (
                            <Badge
                              tone={
                                ex.approvalStatus === 'executed' || ex.approvalStatus === 'approved'
                                  ? 'green'
                                  : ex.approvalStatus === 'denied'
                                    ? 'red'
                                    : 'amber'
                              }
                            >
                              Approval: {ex.approvalStatus}
                            </Badge>
                          )}
                          <Badge
                            tone={
                              ex.status === 'failed' || ex.executionState === 'verification_failed'
                                ? 'red'
                                : ex.status === 'awaiting_approval' || ex.status === 'executing'
                                  ? 'amber'
                                  : 'green'
                            }
                          >
                            {ex.executionState || ex.status}
                          </Badge>
                        </div>
                      </div>
                      <div className="text-[#F5E7C6]">
                        <FormattedChatMessage content={ex.summary} />
                      </div>
                      {ex.approvalRequired && ex.approvalRequired.status === 'pending' && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <Button
                            size="sm"
                            disabled={Boolean(busyApprovals[ex.approvalRequired.id])}
                            onClick={() => {
                              const ap = ex.approvalRequired!;
                              const hash =
                                (ap as unknown as { payloadHash?: string }).payloadHash ?? ap.payload_hash;
                              void handleApproval(ap.id, 'approve', hash, 'decide');
                            }}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                            {busyApprovals[ex.approvalRequired.id] === 'dispatching'
                              ? 'Approved — dispatching…'
                              : busyApprovals[ex.approvalRequired.id] === 'running'
                                ? 'Running…'
                                : 'Approve & Run'}
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={Boolean(busyApprovals[ex.approvalRequired.id])}
                            onClick={() => {
                              const ap = ex.approvalRequired!;
                              const hash =
                                (ap as unknown as { payloadHash?: string }).payloadHash ?? ap.payload_hash;
                              void handleApproval(ap.id, 'reject', hash, 'decide');
                            }}
                          >
                            <XCircle className="h-3.5 w-3.5 mr-1" /> Cancel
                          </Button>
                        </div>
                      )}
                      {ex.canRetry && ex.retryApproval && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <Button
                            size="sm"
                            disabled={Boolean(busyApprovals[ex.retryApproval.id])}
                            onClick={() => {
                              const ap = ex.retryApproval!;
                              const hash =
                                (ap as unknown as { payloadHash?: string }).payloadHash ?? ap.payload_hash;
                              void handleApproval(ap.id, 'approve', hash, 'retry');
                            }}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                            {busyApprovals[ex.retryApproval.id] ? 'Retrying execution…' : 'Retry Execution'}
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Card>

        {/* Pending Approvals Side Panel */}
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold flex items-center gap-1.5">
              <ShieldAlert className="h-4 w-4 text-[#FF6D1F]" />
              Pending Approvals ({approvals.length})
            </h2>
            <Link href="/approvals" className="text-xs text-[#FF6D1F] hover:underline">
              Open Center
            </Link>
          </div>
          {approvals.length === 0 ? (
            <p className="text-xs text-[var(--arc-text-muted)]">
              No pending L2–L5 actions waiting for confirmation.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-64 overflow-y-auto">
              {approvals.slice(0, 4).map((a) => (
                <div key={a.id} className="rounded-lg border border-[var(--arc-border)] p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold truncate">{a.title}</span>
                    <Badge tone="amber">{a.risk_level}</Badge>
                  </div>
                  <p className="text-[11px] text-[var(--arc-text-muted)] line-clamp-2">{a.summary}</p>
                  <div className="flex gap-1.5">
                    <Button
                      size="sm"
                      disabled={Boolean(busyApprovals[a.id])}
                      onClick={() => void handleApproval(a.id, 'approve', a.payload_hash, 'decide')}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                      {busyApprovals[a.id] === 'dispatching'
                        ? 'Dispatching…'
                        : busyApprovals[a.id] === 'running'
                          ? 'Running…'
                          : 'Approve'}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={Boolean(busyApprovals[a.id])}
                      onClick={() => void handleApproval(a.id, 'reject', a.payload_hash, 'decide')}
                    >
                      <XCircle className="h-3.5 w-3.5 mr-1" /> Reject
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Freefall + Local Ollama Vision Control Panel */}
      <DesktopAgentControlPanel refreshTrigger={desktopRefreshSeq} />

      {/* Active Skills + Live Event Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-[#FF6D1F]" />
              Registered ARC Skills ({skills.length})
            </h2>
            <div className="flex gap-2 text-xs">
              <Link href="/messaging" className="text-[#FF6D1F] hover:underline flex items-center gap-1">
                <MessageSquare className="h-3.5 w-3.5" /> Messaging
              </Link>
              <Link href="/settings/models" className="text-[#FF6D1F] hover:underline flex items-center gap-1">
                <Cpu className="h-3.5 w-3.5" /> Models
              </Link>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {skills.map((s) => (
              <div key={s.id} className="rounded-lg border border-[var(--arc-border)] p-2.5 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">{s.name}</span>
                  <Badge tone={s.enabled ? 'green' : 'neutral'}>{s.defaultRiskLevel}</Badge>
                </div>
                <p className="text-[11px] text-[var(--arc-text-muted)] line-clamp-2">{s.description}</p>
              </div>
            ))}
          </div>
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold flex items-center gap-1.5">
              <Activity className="h-4 w-4 text-[#FF6D1F]" />
              Recent Agent Events & Tasks
            </h2>
            <Link href="/tasks" className="text-xs text-[#FF6D1F] hover:underline">
              Full Task History
            </Link>
          </div>
          <div className="space-y-2 max-h-80 overflow-y-auto">
            {events.length === 0 && tasks.length === 0 ? (
              <p className="text-xs text-[var(--arc-text-muted)]">
                Submit a command above to observe real-time planning, Guard checks, and execution events.
              </p>
            ) : (
              events.slice(0, 12).map((ev) => (
                <div key={ev.id} className="flex items-start gap-2 rounded-md border border-[var(--arc-border)] p-2 text-xs">
                  <Terminal className="h-3.5 w-3.5 mt-0.5 text-[#FF6D1F] shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold">{ev.event_type}</span>
                      <span className="text-[10px] text-[var(--arc-text-muted)]">
                        {new Date(ev.created_at).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--arc-text-muted)] truncate">{ev.message}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
