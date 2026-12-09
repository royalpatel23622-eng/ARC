'use client';

import React, { useState } from 'react';
import { Check, CloudOff } from 'lucide-react';
import { usePwa } from '@/components/pwa/PwaProvider';
import { Button, Input, Modal, Select, Textarea } from '@/components/ui/Primitives';

type CaptureKind = 'task' | 'note' | 'expense' | 'income' | 'contact' | 'quote';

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
  const [kind, setKind] = useState<CaptureKind>('task');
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSavedNotice('');

    if (!title.trim()) {
      setError('Please enter a title or text.');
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
    { id: 'task', label: 'Task' },
    { id: 'note', label: 'Note' },
    { id: 'expense', label: 'Expense' },
    { id: 'income', label: 'Income' },
    { id: 'contact', label: 'Contact' },
    { id: 'quote', label: 'Quote' },
  ];

  return (
    <Modal open={open} onClose={onClose} title="Quick Capture">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          {kindOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setKind(opt.id);
                setError('');
              }}
              className={`min-h-[40px] rounded-full border px-3 text-xs font-medium transition-colors cursor-pointer ${
                kind === opt.id
                  ? 'border-[#3C4D3E] bg-gradient-to-r from-[#3C4D3E] to-[#527553] text-[#FFF3E7]'
                  : 'border-[var(--arc-border)] text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-muted)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {!isOnline && (
          <div className="flex items-center gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            <CloudOff className="h-4 w-4 shrink-0" />
            Offline mode active. Captures are queued locally and synced on reconnect.
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
            {kind === 'quote'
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
              kind === 'task'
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
        </div>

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
          <p className="rounded-xl bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </p>
        )}

        {savedNotice && (
          <p className="flex items-center gap-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            <Check className="h-4 w-4" />
            {savedNotice}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={submitting}>
            Save to ARC
          </Button>
        </div>
      </form>
    </Modal>
  );
}
