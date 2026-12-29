'use client';

import React, { useState } from 'react';
import {
  AlertCircle,
  Check,
  CloudOff,
  HelpCircle,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { usePwa } from '@/components/pwa/PwaProvider';
import { Badge, Button, Input, Modal, Select, Textarea } from '@/components/ui/Primitives';

type CaptureKind = 'command' | 'idea' | 'task' | 'note' | 'expense' | 'income' | 'contact' | 'quote';

interface CommandApiResult {
  outcome: 'auto_created' | 'needs_approval' | 'clarify' | 'duplicate' | 'approved' | 'undone';
  message?: string;
  undoId?: string | null;
  attribution?: {
    domain: string;
    sourceKind: string;
    sourceExcerpt: string;
    matchedEntityLabel?: string | null;
  } | null;
  interpretation?: {
    domain: 'Study' | 'Business' | 'Personal' | 'Finance';
    engineUsed: string;
    reason: string;
    clarificationQuestion: string | null;
    clarificationOptions: Array<{ label: string; resolvedCommand: string }>;
    proposedAction: {
      type: string;
      summary: string;
      payload: Record<string, unknown>;
    } | null;
    duplicateTask: { id: string; title: string; due_date: string | null } | null;
    aiWarning: string | null;
  };
}

export function QuickCaptureModal({
  open,
  onClose,
  onCaptured,
}: {
  open: boolean;
  onClose: () => void;
  onCaptured?: () => void;
}) {
  const { isOnline, queueOfflineCapture } = usePwa();
  const [kind, setKind] = useState<CaptureKind>('command');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('');
  const [author, setAuthor] = useState('');
  const [company, setCompany] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState('');
  const [commandResult, setCommandResult] = useState<CommandApiResult | null>(null);

  const resetForm = () => {
    setTitle('');
    setDetails('');
    setDueDate('');
    setAmount('');
    setCategory('');
    setAuthor('');
    setCompany('');
    setError('');
  };

  const runSmartCommand = async (textToRun: string) => {
    setError('');
    setSavedNotice('');
    setCommandResult(null);

    if (!isOnline) {
      queueOfflineCapture({
        kind: 'task',
        title: textToRun.trim(),
        details: 'Queued offline via Smart Command',
        priority: 'medium',
      });
      resetForm();
      setSavedNotice('Offline — queued as task and will sync automatically.');
      onCaptured?.();
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/ai/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'interpret',
          command: textToRun.trim(),
          autoExecute: true,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as CommandApiResult & { error?: string };
      if (!res.ok) {
        setError(json.error || 'Could not process command.');
        return;
      }
      setCommandResult(json);
      if (json.outcome === 'auto_created') {
        setTitle('');
        setSavedNotice(json.message || 'Task extracted & saved.');
        window.dispatchEvent(new CustomEvent('arc:data-updated'));
        onCaptured?.();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleApproveProposal = async () => {
    const proposal = commandResult?.interpretation?.proposedAction;
    if (!proposal) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch('/api/ai/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'approve',
          proposedAction: proposal,
          sourceExcerpt: title.trim() || proposal.summary,
          domain: commandResult.interpretation?.domain,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as CommandApiResult & { error?: string };
      if (!res.ok) {
        setError(json.error || 'Failed to apply approved action.');
        return;
      }
      setCommandResult({
        outcome: 'approved',
        message: json.message,
        undoId: json.undoId,
        attribution: json.attribution,
      });
      setTitle('');
      setSavedNotice(json.message || 'Approved & applied.');
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      onCaptured?.();
    } finally {
      setSubmitting(false);
    }
  };

  const handleUndo = async (undoId: string) => {
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch('/api/ai/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'undo', undoId }),
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!res.ok) {
        setError(json.error || 'Unable to undo action.');
        return;
      }
      setCommandResult(null);
      setSavedNotice(json.message || 'Undid action.');
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      onCaptured?.();
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSavedNotice('');

    if (!title.trim()) {
      setError('Please enter a command or title.');
      return;
    }

    if (kind === 'command') {
      await runSmartCommand(title);
      return;
    }

    const payload: Record<string, unknown> = {
      kind,
      title: title.trim(),
      details: details.trim(),
      ...(dueDate ? { due_date: dueDate } : {}),
      ...(kind === 'task' ? { priority } : {}),
      ...(kind === 'expense' || kind === 'income' ? { amount: Number(amount) } : {}),
      ...(category ? { category: category.trim() } : {}),
      ...(kind === 'quote' && author ? { author: author.trim() } : {}),
      ...(kind === 'contact' && company ? { company: company.trim() } : {}),
    };

    if (!isOnline) {
      queueOfflineCapture(payload);
      resetForm();
      setSavedNotice('Saved offline — will sync automatically when online.');
      onCaptured?.();
      setTimeout(() => {
        setSavedNotice('');
        onClose();
      }, 900);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/quick-capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'Failed to save capture.');
        return;
      }
      resetForm();
      setSavedNotice('Captured to ARC.');
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      onCaptured?.();
      setTimeout(() => {
        setSavedNotice('');
        onClose();
      }, 500);
    } catch {
      queueOfflineCapture(payload);
      resetForm();
      setSavedNotice('Network unreachable — queued offline.');
    } finally {
      setSubmitting(false);
    }
  };

  const kindOptions: Array<{ id: CaptureKind; label: string }> = [
    { id: 'command', label: 'Smart Command' },
    { id: 'idea', label: 'Idea' },
    { id: 'task', label: 'Task' },
    { id: 'note', label: 'Note' },
    { id: 'expense', label: 'Expense' },
    { id: 'income', label: 'Income' },
    { id: 'contact', label: 'Contact' },
    { id: 'quote', label: 'Quote' },
  ];

  return (
    <Modal open={open} onClose={onClose} title="Quick Capture & Smart Command">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {kindOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setKind(opt.id);
                setError('');
                setCommandResult(null);
              }}
              className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors cursor-pointer ${
                kind === opt.id
                  ? 'border-[var(--arc-accent)] bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] font-semibold'
                  : 'border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)]'
              }`}
            >
              {opt.id === 'command' && <Sparkles className="h-3.5 w-3.5" />}
              {opt.label}
            </button>
          ))}
        </div>

        {!isOnline && (
          <div className="flex items-center gap-2 rounded-xl border border-[var(--arc-warning)]/35 bg-[var(--arc-warning-soft)] px-3 py-2 text-xs text-[var(--arc-warning)]">
            <CloudOff className="h-4 w-4 shrink-0" />
            Offline mode active. Captures are queued locally and synced on reconnect.
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--arc-text-secondary)]">
            {kind === 'command'
              ? 'Natural language command'
              : kind === 'quote'
              ? 'Quote text'
              : kind === 'contact'
              ? 'Contact name'
              : kind === 'expense' || kind === 'income'
              ? 'Description'
              : 'Title'}
          </label>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              kind === 'command'
                ? 'e.g., Contact the LeadSense prospect on Monday'
                : kind === 'task'
                ? 'e.g., Solve 30 Rotational Motion PYQs'
                : kind === 'note'
                ? 'e.g., LeadSense pricing insight'
                : kind === 'expense'
                ? 'e.g., Cloud hosting or books'
                : kind === 'income'
                ? 'e.g., Consulting milestone'
                : kind === 'contact'
                ? 'e.g., Aarav Mehta'
                : 'Enter exact quotation...'
            }
            autoFocus
          />
          {kind === 'command' && (
            <p className="mt-1.5 text-[11px] text-[var(--arc-text-muted)]">
              Automatically extracts domain, deadlines, and source attribution. Ambiguous commands ask before saving.
            </p>
          )}
        </div>

        {/* Interactive Smart Command Outcome Cards */}
        {kind === 'command' && commandResult && (
          <div className="space-y-3 rounded-2xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)] p-3.5 text-xs">
            {(commandResult.outcome === 'auto_created' ||
              commandResult.outcome === 'approved') && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Badge tone="green" withStatusIcon>
                      {commandResult.attribution?.domain || 'Saved'}
                    </Badge>
                    <Badge tone="neutral">
                      Source: {commandResult.attribution?.sourceKind || 'command'}
                    </Badge>
                  </div>
                  {commandResult.undoId && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleUndo(commandResult.undoId!)}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--arc-accent)] cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" /> Undo
                    </button>
                  )}
                </div>
                <p className="font-medium text-[var(--arc-text)]">{commandResult.message}</p>
                {commandResult.attribution?.sourceExcerpt && (
                  <p className="arc-mono text-[10px] text-[var(--arc-text-muted)]">
                    Attribution: &ldquo;{commandResult.attribution.sourceExcerpt}&rdquo;
                  </p>
                )}
              </div>
            )}

            {commandResult.outcome === 'clarify' && commandResult.interpretation && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5 font-semibold text-[var(--arc-warning)]">
                  <HelpCircle className="h-4 w-4 shrink-0" />
                  Clarification needed
                </div>
                <p className="text-[var(--arc-text)] leading-relaxed">
                  {commandResult.interpretation.clarificationQuestion}
                </p>
                {commandResult.interpretation.clarificationOptions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {commandResult.interpretation.clarificationOptions.map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        disabled={submitting}
                        onClick={() => {
                          setTitle(opt.resolvedCommand);
                          void runSmartCommand(opt.resolvedCommand);
                        }}
                        className="rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-1 text-[11px] font-medium hover:border-[var(--arc-accent)] hover:text-[var(--arc-accent-text)] cursor-pointer"
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {commandResult.outcome === 'needs_approval' &&
              commandResult.interpretation?.proposedAction && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="arc-mono text-[10px] uppercase tracking-wider text-[var(--arc-accent-text)]">
                      Approval Required
                    </span>
                    <Badge tone="accent">{commandResult.interpretation.domain}</Badge>
                  </div>
                  <p className="font-semibold text-[var(--arc-text)]">
                    {commandResult.interpretation.proposedAction.summary}
                  </p>
                  <p className="text-[11px] text-[var(--arc-text-muted)]">
                    {commandResult.interpretation.reason}
                  </p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      loading={submitting}
                      onClick={() => void handleApproveProposal()}
                    >
                      <Check className="h-3.5 w-3.5" /> Confirm &amp; Save
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => setCommandResult(null)}
                    >
                      Dismiss
                    </Button>
                  </div>
                </div>
              )}

            {commandResult.outcome === 'duplicate' && commandResult.interpretation?.duplicateTask && (
              <div className="flex items-start gap-2 text-[var(--arc-warning)]">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Already tracked</p>
                  <p className="text-[11px] text-[var(--arc-text-secondary)]">
                    {commandResult.interpretation.reason}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        {(kind === 'expense' || kind === 'income') && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Amount
              </label>
              <Input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Category
              </label>
              <Input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="e.g., Software, Study, Travel"
              />
            </div>
          </div>
        )}

        {kind === 'task' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Priority
              </label>
              <Select
                value={priority}
                onChange={(e) => setPriority(e.target.value as typeof priority)}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Due Date
              </label>
              <Input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </div>
          </div>
        )}

        {kind === 'contact' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Company
              </label>
              <Input
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="Company or startup"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Follow-up Date
              </label>
              <Input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </div>
          </div>
        )}

        {kind === 'quote' && (
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Author / Character
            </label>
            <Input
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              placeholder="e.g., Harvey Specter, Tony Stark"
            />
          </div>
        )}

        {(kind === 'note' || kind === 'task' || kind === 'contact' || kind === 'quote') && (
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              {kind === 'quote' ? 'Personal interpretation' : 'Notes / Details'}
            </label>
            <Textarea
              rows={3}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="Optional context..."
            />
          </div>
        )}

        {error && (
          <p className="rounded-xl border border-[var(--arc-danger)]/35 bg-[var(--arc-danger-soft)] px-3 py-2 text-xs text-[var(--arc-danger)]">
            {error}
          </p>
        )}

        {savedNotice && (
          <p className="flex items-center gap-1.5 rounded-xl border border-[var(--arc-success)]/35 bg-[var(--arc-success-soft)] px-3 py-2 text-xs text-[var(--arc-success)]">
            <Check className="h-4 w-4" />
            {savedNotice}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            {kind === 'command' && commandResult ? 'Done' : 'Cancel'}
          </Button>
          <Button type="submit" loading={submitting}>
            {kind === 'command' ? 'Run Command' : 'Save to ARC'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
