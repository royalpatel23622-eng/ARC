'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { MessageSquare, Plus, Send, UserCheck, XCircle } from 'lucide-react';
import { Badge, Button, Card, Input, LoadingCards, Select, Textarea } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import type { ContactAliasRecord, MessagingHistoryRecord, MessagingPlatform } from '@/lib/types';

interface AccountStatusView {
  record: { platform: MessagingPlatform; mode: string; status: string; account_label: string };
  officialConfigured: boolean;
  desktopFallbackAvailable: boolean;
  limitations: string[];
}

interface PendingPreview {
  approvalId: string;
  headerLabel: string;
  platformLabel: string;
  recipientLabel: string;
  handleLabel: string;
  exactBody: string;
  policyNote: string;
}

export default function MessagingHubPage() {
  const { showToast } = useToast();
  const [accounts, setAccounts] = useState<AccountStatusView[]>([]);
  const [aliases, setAliases] = useState<ContactAliasRecord[]>([]);
  const [history, setHistory] = useState<MessagingHistoryRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [platform, setPlatform] = useState<MessagingPlatform>('whatsapp');
  const [recipientQuery, setRecipientQuery] = useState('');
  const [content, setContent] = useState('');
  const [preview, setPreview] = useState<PendingPreview | null>(null);
  const [editingBody, setEditingBody] = useState('');
  const [isEditing, setIsEditing] = useState(false);

  const [aliasName, setAliasName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [waPhone, setWaPhone] = useState('');
  const [igHandle, setIgHandle] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/messaging');
      if (res.ok) {
        const json = await res.json();
        setAccounts(json.accounts || []);
        setAliases(json.aliases || []);
        setHistory(json.history || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/messaging')
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!active || !json) return;
        setAccounts(json.accounts || []);
        setAliases(json.aliases || []);
        setHistory(json.history || []);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handlePrepare = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/messaging', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'prepare', platform, recipientQuery, content }),
    });
    const json = await res.json();
    if (!res.ok) {
      showToast({ title: json.error || 'Could not compose preview.', tone: 'red' });
      return;
    }
    if (json.stage === 'awaiting_approval' && json.preview && json.approval) {
      setPreview({
        approvalId: json.approval.id,
        headerLabel: json.preview.headerLabel,
        platformLabel: json.preview.platformLabel,
        recipientLabel: json.preview.recipientLabel,
        handleLabel: json.preview.handleLabel,
        exactBody: json.preview.exactBody,
        policyNote: json.preview.policyNote,
      });
      setEditingBody(json.preview.exactBody);
      setIsEditing(false);
      void load();
    } else {
      showToast({ title: json.message || 'Recipient clarification required.', tone: 'neutral' });
    }
  };

  const handleConfirmSend = async () => {
    if (!preview) return;
    const res = await fetch('/api/messaging', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'confirm', approvalId: preview.approvalId, channel: 'ui' }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      showToast({ title: json.summary || json.error || 'Send failed.', tone: 'red' });
    } else {
      showToast({ title: json.summary || 'Message sent.', tone: 'green' });
    }
    setPreview(null);
    setContent('');
    void load();
  };

  const handleSaveEdit = async () => {
    if (!preview) return;
    const res = await fetch('/api/messaging', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'edit', approvalId: preview.approvalId, newContent: editingBody }),
    });
    const json = await res.json();
    if (res.ok && json.preview && json.approval) {
      setPreview({
        approvalId: json.approval.id,
        headerLabel: json.preview.headerLabel,
        platformLabel: json.preview.platformLabel,
        recipientLabel: json.preview.recipientLabel,
        handleLabel: json.preview.handleLabel,
        exactBody: json.preview.exactBody,
        policyNote: json.preview.policyNote,
      });
      setIsEditing(false);
      showToast({ title: 'Updated draft; please confirm updated version.', tone: 'neutral' });
    }
  };

  const handleCancelPreview = async () => {
    if (!preview) return;
    await fetch('/api/messaging', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'cancel', approvalId: preview.approvalId }),
    });
    setPreview(null);
    void load();
  };

  const handleAddAlias = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aliasName.trim() || !displayName.trim()) return;
    const res = await fetch('/api/messaging', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'upsert_alias',
        alias_name: aliasName,
        display_name: displayName,
        whatsapp_phone: waPhone,
        instagram_handle: igHandle,
      }),
    });
    if (res.ok) {
      setAliasName('');
      setDisplayName('');
      setWaPhone('');
      setIgHandle('');
      showToast({ title: 'Authorized contact mapping saved.', tone: 'green' });
      void load();
    }
  };

  if (loading) return <LoadingCards count={3} />;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
          <MessageSquare className="h-5 w-5 text-[#FF6D1F]" />
          ARC Communication · WhatsApp & Instagram
        </h1>
        <p className="text-xs text-[var(--arc-text-muted)]">
          Authorized recipient resolution, exact message previews, L4 confirmation gate, and Meta official API / Freefall desktop status.
        </p>
      </div>

      {/* Connection Status Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {accounts.map((acc) => (
          <Card key={acc.record.platform} className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold capitalize">{acc.record.platform}</span>
              <Badge tone={acc.record.status === 'connected' ? 'green' : 'amber'}>
                {acc.record.status} ({acc.record.mode})
              </Badge>
            </div>
            <p className="text-[11px] text-[var(--arc-text-muted)]">{acc.limitations[0]}</p>
          </Card>
        ))}
      </div>

      {/* Message Composer + Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="space-y-3">
          <h2 className="text-sm font-semibold">Compose & Resolve Recipient</h2>
          <form onSubmit={handlePrepare} className="space-y-2.5">
            <Select value={platform} onChange={(e) => setPlatform(e.target.value as MessagingPlatform)}>
              <option value="whatsapp">WhatsApp</option>
              <option value="instagram">Instagram</option>
            </Select>
            <Input
              value={recipientQuery}
              onChange={(e) => setRecipientQuery(e.target.value)}
              placeholder="Recipient name, alias, or @handle (e.g. Rahul, Mom)"
            />
            <Textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={3}
              placeholder="Exact message body..."
            />
            <Button type="submit">Preview Message (No Auto-Send)</Button>
          </form>

          {preview ? (
            <div className="mt-3 rounded-xl border-2 border-[#FF6D1F] bg-[#141416] p-4 text-[#FAF3E1] space-y-3">
              <p className="text-xs font-bold tracking-wider text-[#FF6D1F]">{preview.headerLabel}</p>
              <div className="text-xs space-y-1">
                <p><strong>Platform:</strong> {preview.platformLabel}</p>
                <p><strong>Recipient:</strong> {preview.recipientLabel}</p>
                <p><strong>{preview.handleLabel}</strong></p>
              </div>
              {isEditing ? (
                <div className="space-y-2">
                  <Textarea value={editingBody} onChange={(e) => setEditingBody(e.target.value)} rows={3} />
                  <Button size="sm" onClick={() => void handleSaveEdit()}>Save Edited Preview</Button>
                </div>
              ) : (
                <blockquote className="rounded bg-black/40 p-2.5 text-sm border-l-2 border-[#FF6D1F]">
                  “{preview.exactBody}”
                </blockquote>
              )}
              <p className="text-[11px] text-[#A39E93]">{preview.policyNote}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => setIsEditing((v) => !v)}>
                  Edit Message
                </Button>
                <Button size="sm" onClick={() => void handleConfirmSend()}>
                  <Send className="h-3.5 w-3.5 mr-1" /> Send Message
                </Button>
                <Button size="sm" variant="danger" onClick={() => void handleCancelPreview()}>
                  <XCircle className="h-3.5 w-3.5 mr-1" /> Cancel
                </Button>
              </div>
            </div>
          ) : null}
        </Card>

        {/* Contact Aliases */}
        <Card className="space-y-3">
          <h2 className="text-sm font-semibold flex items-center gap-1.5">
            <UserCheck className="h-4 w-4 text-[#FF6D1F]" />
            Authorized Contact Aliases ({aliases.length})
          </h2>
          <form onSubmit={handleAddAlias} className="grid grid-cols-2 gap-2">
            <Input value={aliasName} onChange={(e) => setAliasName(e.target.value)} placeholder="Alias (e.g. Mom)" />
            <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Full Name" />
            <Input value={waPhone} onChange={(e) => setWaPhone(e.target.value)} placeholder="WhatsApp +91..." />
            <Input value={igHandle} onChange={(e) => setIgHandle(e.target.value)} placeholder="Instagram @handle" />
            <Button type="submit" size="sm" className="col-span-2">
              <Plus className="h-3.5 w-3.5 mr-1" /> Add Authorized Recipient Mapping
            </Button>
          </form>
          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {aliases.map((a) => (
              <div key={a.id} className="flex items-center justify-between text-xs border border-[var(--arc-border)] rounded px-2.5 py-1.5">
                <span><strong>{a.alias_name}</strong> → {a.display_name}</span>
                <span className="text-[11px] text-[var(--arc-text-muted)]">
                  {a.whatsapp_phone || `@${a.instagram_handle}`}
                </span>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* History */}
      <Card className="space-y-2.5">
        <h2 className="text-sm font-semibold">Outgoing Message History</h2>
        {history.length === 0 ? (
          <p className="text-xs text-[var(--arc-text-muted)]">No messages prepared or sent yet.</p>
        ) : (
          <div className="space-y-2">
            {history.map((h) => (
              <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 text-xs border border-[var(--arc-border)] rounded p-2.5">
                <div>
                  <span className="font-semibold capitalize">{h.platform}</span> · {h.recipient_name} ({h.recipient_handle})
                  <p className="text-[11px] text-[var(--arc-text-muted)]">“{h.content_preview}”</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={h.status === 'sent' || h.status === 'delivered' ? 'green' : h.status === 'failed' ? 'red' : 'amber'}>
                    {h.status}
                  </Badge>
                  <span className="text-[10px] text-[var(--arc-text-muted)]">{h.delivery_mode}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
