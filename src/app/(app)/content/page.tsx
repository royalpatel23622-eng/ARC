'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Circle, ExternalLink, Film, Plus, Trash2 } from 'lucide-react';
import { StaggerItem } from '@/components/motion/MotionPrimitives';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  LoadingCards,
  Modal,
  Select,
  Textarea,
} from '@/components/ui/Primitives';
import type { Contact, ContentItem, ContentStage } from '@/lib/types';

const STAGES: ContentStage[] = [
  'idea',
  'research',
  'outreach',
  'confirmed',
  'scheduled',
  'recorded',
  'editing',
  'ready',
  'published',
];

interface EnrichedContentItem extends ContentItem {
  linkedContact: Contact | null;
}

export default function ContentStudioPage() {
  const [items, setItems] = useState<EnrichedContentItem[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<'pipeline' | 'calendar'>('pipeline');
  const [stageFilter, setStageFilter] = useState<string>('all');

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [series, setSeries] = useState('Startup Diaries');
  const [category, setCategory] = useState('Founder Interview');
  const [guestContactId, setGuestContactId] = useState('');
  const [guestName, setGuestName] = useState('');
  const [guestCompany, setGuestCompany] = useState('');
  const [recordingDate, setRecordingDate] = useState('');
  const [description, setDescription] = useState('');

  const loadData = useCallback(async () => {
    try {
      const res = await fetch('/api/content');
      if (res.ok) {
        const json = (await res.json()) as {
          items: EnrichedContentItem[];
          contacts: Contact[];
        };
        setItems(json.items || []);
        setContacts(json.contacts || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filtered = useMemo(
    () =>
      items.filter((i) => (stageFilter === 'all' ? true : i.stage === stageFilter)),
    [items, stageFilter]
  );

  const calendarItems = useMemo(
    () =>
      items
        .filter((i) => i.recording_date || i.publish_date)
        .sort((a, b) =>
          (a.recording_date || a.publish_date || '').localeCompare(
            b.recording_date || b.publish_date || ''
          )
        ),
    [items]
  );

  const selected = items.find((i) => i.id === selectedId) || null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    await fetch('/api/content', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: title.trim(),
        series: series.trim() || 'Startup Diaries',
        category: category.trim() || 'Founder Interview',
        guest_contact_id: guestContactId || null,
        guest_name: guestName.trim(),
        guest_company: guestCompany.trim(),
        recording_date: recordingDate || null,
        description: description.trim(),
      }),
    });
    setTitle('');
    setGuestContactId('');
    setGuestName('');
    setGuestCompany('');
    setRecordingDate('');
    setDescription('');
    setCreateOpen(false);
    await loadData();
  };

  const patchItem = async (id: string, body: Record<string, unknown>) => {
    await fetch(`/api/content/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    await loadData();
  };

  if (loading) return <LoadingCards count={3} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Content Studio</h1>
          <p className="text-xs text-[var(--arc-text-muted)]">
            Startup Diaries production pipeline from guest outreach to published episode & shorts.
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" /> New Episode / Idea
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2">
          <Button
            size="sm"
            variant={view === 'pipeline' ? 'primary' : 'secondary'}
            onClick={() => setView('pipeline')}
          >
            Pipeline
          </Button>
          <Button
            size="sm"
            variant={view === 'calendar' ? 'primary' : 'secondary'}
            onClick={() => setView('calendar')}
          >
            <Calendar className="h-4 w-4" /> Content Calendar
          </Button>
        </div>
        <Select
          value={stageFilter}
          onChange={(e) => setStageFilter(e.target.value)}
          className="w-full sm:w-48"
        >
          <option value="all">All Stages ({items.length})</option>
          {STAGES.map((st) => (
            <option key={st} value={st}>
              {st.toUpperCase()}
            </option>
          ))}
        </Select>
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon={<Film className="h-5 w-5" />}
          title="No episodes or content ideas yet"
          description="Create your first Startup Diaries episode, link a guest from Network CRM, and track shoot checklists."
          action={
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              Create First Episode
            </Button>
          }
        />
      ) : view === 'calendar' ? (
        <Card className="space-y-3">
          <h2 className="text-sm font-semibold">Scheduled Recording & Publishing Dates</h2>
          {calendarItems.length === 0 ? (
            <p className="text-xs text-[var(--arc-text-muted)]">
              No recording or publish dates assigned yet.
            </p>
          ) : (
            <div className="space-y-2">
              {calendarItems.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--arc-border)] p-3 text-xs"
                >
                  <div>
                    <div className="font-semibold">{item.title}</div>
                    <div className="text-[var(--arc-text-muted)]">
                      Guest: {item.linkedContact?.name || item.guest_name || 'TBD'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {item.recording_date && (
                      <Badge tone="amber">Shoot {item.recording_date}</Badge>
                    )}
                    {item.publish_date && (
                      <Badge tone="green">Publish {item.publish_date}</Badge>
                    )}
                    <Badge tone="blue">{item.stage}</Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((item, idx) => (
            <StaggerItem key={item.id} index={idx}>
              <Card interactive className="space-y-3 h-full">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs text-[var(--arc-text-muted)]">
                    {item.series} · {item.category}
                  </div>
                  <h3 className="text-base font-semibold truncate">{item.title}</h3>
                </div>
                <Badge tone={item.stage === 'published' ? 'green' : 'blue'}>
                  {item.stage}
                </Badge>
              </div>

              <div className="text-xs text-[var(--arc-text-muted)]">
                Guest:{' '}
                <span className="font-medium text-[var(--arc-text)]">
                  {item.linkedContact?.name || item.guest_name || 'Unassigned'}
                </span>
                {(item.linkedContact?.company || item.guest_company) &&
                  ` · ${item.linkedContact?.company || item.guest_company}`}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--arc-border)]">
                <Select
                  value={item.stage}
                  onChange={(e) => void patchItem(item.id, { stage: e.target.value })}
                  className="min-h-[38px] w-auto py-1 text-xs"
                >
                  {STAGES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </Select>
                <Button size="sm" variant="secondary" onClick={() => setSelectedId(item.id)}>
                  Production Workspace
                </Button>
              </div>
              </Card>
            </StaggerItem>
          ))}
        </div>
      )}

      {/* Create Episode Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Episode / Content Idea"
      >
        <form onSubmit={handleCreate} className="space-y-3">
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Episode Title *"
            required
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Input
              value={series}
              onChange={(e) => setSeries(e.target.value)}
              placeholder="Series (Startup Diaries)"
            />
            <Input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Category"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-[var(--arc-text-muted)]">
              Link Guest from Network CRM (prevents duplication)
            </label>
            <Select
              value={guestContactId}
              onChange={(e) => setGuestContactId(e.target.value)}
            >
              <option value="">None / Enter manually below</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.company ? `(${c.company})` : ''}
                </option>
              ))}
            </Select>
          </div>
          {!guestContactId && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Input
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder="Guest Name"
              />
              <Input
                value={guestCompany}
                onChange={(e) => setGuestCompany(e.target.value)}
                placeholder="Guest Company"
              />
            </div>
          )}
          <div>
            <label className="mb-1 block text-[11px] text-[var(--arc-text-muted)]">
              Recording Date
            </label>
            <Input
              type="date"
              value={recordingDate}
              onChange={(e) => setRecordingDate(e.target.value)}
            />
          </div>
          <Textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Episode angle & hook..."
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Create Episode</Button>
          </div>
        </form>
      </Modal>

      {/* Episode Production Workspace Modal */}
      <Modal
        open={Boolean(selected)}
        onClose={() => setSelectedId(null)}
        title={selected?.title || 'Episode Workspace'}
      >
        {selected && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-[11px] text-[var(--arc-text-muted)]">
                  Recording Date
                </label>
                <Input
                  type="date"
                  defaultValue={selected.recording_date || ''}
                  onChange={(e) =>
                    void patchItem(selected.id, { recording_date: e.target.value || null })
                  }
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[var(--arc-text-muted)]">
                  Publish Date
                </label>
                <Input
                  type="date"
                  defaultValue={selected.publish_date || ''}
                  onChange={(e) =>
                    void patchItem(selected.id, { publish_date: e.target.value || null })
                  }
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">Shoot Checklist</label>
              <div className="space-y-1.5">
                {selected.shoot_checklist.map((chk) => (
                  <button
                    key={chk.id}
                    type="button"
                    onClick={() => {
                      const next = selected.shoot_checklist.map((c) =>
                        c.id === chk.id ? { ...c, done: !c.done } : c
                      );
                      void patchItem(selected.id, { shoot_checklist: next });
                    }}
                    className="flex w-full items-center gap-2 rounded-xl border border-[var(--arc-border)] p-2.5 text-left text-xs cursor-pointer"
                  >
                    {chk.done ? (
                      <CheckCircle2 className="h-4 w-4 text-[var(--arc-success)] shrink-0" />
                    ) : (
                      <Circle className="h-4 w-4 text-[var(--arc-text-muted)] shrink-0" />
                    )}
                    <span className={chk.done ? 'line-through opacity-60' : ''}>
                      {chk.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">
                Research Notes & Interview Questions
              </label>
              <Textarea
                rows={4}
                defaultValue={selected.research_notes}
                onBlur={(e) =>
                  void patchItem(selected.id, { research_notes: e.target.value })
                }
                placeholder="Background research, questions, and talking points..."
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-[11px] text-[var(--arc-text-muted)]">
                  Editing Status
                </label>
                <Input
                  defaultValue={selected.editing_status}
                  onBlur={(e) =>
                    void patchItem(selected.id, { editing_status: e.target.value })
                  }
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[var(--arc-text-muted)]">
                  Thumbnail Status
                </label>
                <Input
                  defaultValue={selected.thumbnail_status}
                  onBlur={(e) =>
                    void patchItem(selected.id, { thumbnail_status: e.target.value })
                  }
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-[var(--arc-text-muted)]">
                YouTube URL & Shorts Notes
              </label>
              <div className="flex gap-2">
                <Input
                  defaultValue={selected.youtube_url}
                  onBlur={(e) =>
                    void patchItem(selected.id, { youtube_url: e.target.value })
                  }
                  placeholder="https://youtube.com/watch?v=..."
                />
                {selected.youtube_url && (
                  <a
                    href={selected.youtube_url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--arc-border)]"
                  >
                    <ExternalLink className="h-4 w-4" />
                  </a>
                )}
              </div>
              <Textarea
                rows={2}
                className="mt-2"
                defaultValue={selected.shorts_notes}
                onBlur={(e) =>
                  void patchItem(selected.id, { shorts_notes: e.target.value })
                }
                placeholder="Shorts & repurposed clips timestamps..."
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <Input
                type="number"
                defaultValue={selected.views_count ?? ''}
                onBlur={(e) =>
                  void patchItem(selected.id, {
                    views_count: e.target.value ? Number(e.target.value) : null,
                  })
                }
                placeholder="Views"
              />
              <Input
                type="number"
                defaultValue={selected.likes_count ?? ''}
                onBlur={(e) =>
                  void patchItem(selected.id, {
                    likes_count: e.target.value ? Number(e.target.value) : null,
                  })
                }
                placeholder="Likes"
              />
              <Input
                type="number"
                defaultValue={selected.comments_count ?? ''}
                onBlur={(e) =>
                  void patchItem(selected.id, {
                    comments_count: e.target.value ? Number(e.target.value) : null,
                  })
                }
                placeholder="Comments"
              />
            </div>

            <div className="flex justify-between pt-2 border-t border-[var(--arc-border)]">
              <Button
                size="sm"
                variant="danger"
                onClick={async () => {
                  await fetch(`/api/content/${selected.id}`, { method: 'DELETE' });
                  setSelectedId(null);
                  await loadData();
                }}
              >
                <Trash2 className="h-4 w-4" /> Delete
              </Button>
              <Button size="sm" onClick={() => setSelectedId(null)}>
                Done
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
