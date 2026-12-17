'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ShieldCheck, XCircle } from 'lucide-react';
import { Badge, Button, Card, LoadingCards } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import type { AgentApprovalRecord } from '@/lib/types';

export default function ApprovalCenterPage() {
  const { showToast } = useToast();
  const [approvals, setApprovals] = useState<AgentApprovalRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyIds, setBusyIds] = useState<Record<string, 'dispatching' | 'running'>>({});
  const inFlightRef = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/approvals');
      if (res.ok) {
        const json = await res.json();
        setApprovals(json.approvals || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (
    approval: AgentApprovalRecord,
    decision: 'approve' | 'reject',
    mode: 'decide' | 'execute' | 'retry' = 'decide'
  ) => {
    if (inFlightRef.current.has(approval.id)) return;
    inFlightRef.current.add(approval.id);
    setBusyIds((prev) => ({
      ...prev,
      [approval.id]: decision === 'approve' ? 'dispatching' : 'running',
    }));
    const timer =
      decision === 'approve'
        ? setTimeout(() => {
            setBusyIds((prev) =>
              prev[approval.id] ? { ...prev, [approval.id]: 'running' } : prev
            );
          }, 250)
        : null;

    try {
      const res = await fetch('/api/approvals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          approvalId: approval.id,
          decision,
          mode,
          expectedPayloadHash: approval.payload_hash,
          channel: 'ui',
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        alreadyDispatched?: boolean;
        executionState?: string;
        canRetry?: boolean;
        outcome?: {
          status?: string;
          summary?: string;
          executionState?: string;
        };
      };

      if (json.alreadyDispatched && json.executionState === 'running') {
        void load();
        return;
      }

      const executionFailed =
        !res.ok ||
        json.ok === false ||
        json.outcome?.status === 'failed' ||
        json.executionState === 'failed' ||
        json.executionState === 'verification_failed';

      if (executionFailed) {
        showToast({
          title:
            json.outcome?.summary ||
            json.error ||
            (decision === 'approve' ? 'Approved — execution failed.' : 'Approval action failed.'),
          tone: 'red',
        });
        void load();
        return;
      }

      showToast({
        title:
          decision === 'approve'
            ? json.outcome?.summary || 'Approved, executed & verified.'
            : 'Action denied.',
        tone: 'green',
      });
      void load();
    } finally {
      if (timer) clearTimeout(timer);
      inFlightRef.current.delete(approval.id);
      setBusyIds((prev) => {
        const next = { ...prev };
        delete next[approval.id];
        return next;
      });
    }
  };

  if (loading) return <LoadingCards count={3} />;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-[#FF6D1F]" />
          ARC Guard Approval Center
        </h1>
        <p className="text-xs text-[var(--arc-text-muted)]">
          Cryptographically payload-bound confirmations for L2–L5 desktop controls, outgoing messages, emails, and deletions.
        </p>
      </div>

      {approvals.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--arc-text-muted)]">No approval records yet.</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {approvals.map((a) => (
            <Card key={a.id} className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold">{a.title}</p>
                  <p className="text-[11px] text-[var(--arc-text-muted)]">
                    Category: {a.category} · Action: {a.action_type} · Scope: {a.scope_summary}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone="amber">{a.risk_level}</Badge>
                  <Badge
                    tone={
                      a.status === 'executed' || a.status === 'approved'
                        ? 'green'
                        : a.status === 'pending'
                          ? 'amber'
                          : a.status === 'rejected'
                            ? 'red'
                            : 'neutral'
                    }
                  >
                    {a.status === 'rejected' ? 'denied' : a.status}
                  </Badge>
                </div>
              </div>
              <p className="text-xs rounded bg-black/15 p-2.5 font-mono break-all">{a.summary}</p>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--arc-text-muted)]">
                <span>Hash: {a.payload_hash.slice(0, 16)}… · Expires: {new Date(a.expires_at).toLocaleString()}</span>
                {a.status === 'pending' ? (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={Boolean(busyIds[a.id])}
                      onClick={() => void decide(a, 'approve', 'decide')}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                      {busyIds[a.id] === 'dispatching'
                        ? 'Approved — dispatching…'
                        : busyIds[a.id] === 'running'
                          ? 'Running…'
                          : 'Confirm & Execute'}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={Boolean(busyIds[a.id])}
                      onClick={() => void decide(a, 'reject', 'decide')}
                    >
                      <XCircle className="h-3.5 w-3.5 mr-1" /> Reject
                    </Button>
                  </div>
                ) : a.status === 'approved' && !a.executed_at ? (
                  <Button
                    size="sm"
                    disabled={Boolean(busyIds[a.id])}
                    onClick={() => void decide(a, 'approve', 'retry')}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                    {busyIds[a.id] ? 'Running…' : 'Execute Approved Action'}
                  </Button>
                ) : null}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
