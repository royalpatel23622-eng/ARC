'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Film,
  Lightbulb,
  Play,
  Plus,
  Users,
} from 'lucide-react';
import {
  ContentStudioOverview,
  type EnrichedContentItem,
} from '@/components/content/ContentStudioOverview';
import {
  ContentCalendarTab,
  PeopleTab,
  PublishedTab,
} from '@/components/content/ContentSubViews';
import {
  EpisodeWorkspaceModal,
  type WorkspaceTabKey,
} from '@/components/content/EpisodeWorkspaceModal';
import {
  ContentPipelineTab,
  IdeaVaultTab,
} from '@/components/content/IdeaVaultAndPipeline';
import {
  Button,
  Input,
  LoadingCards,
  Modal,
  Select,
  Textarea,
  cn,
} from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import {
  computeCreatorStageCounts,
  mapDbStageToCreatorStage,
  type CreatorStageKey,
} from '@/lib/domain/content-studio';
import type { Contact, ContentStage } from '@/lib/types';

type StudioTab = 'overview' | 'ideas' | 'pipeline' | 'calendar' | 'people' | 'published';

export default function ContentStudioPage() {
  const { showToast } = useToast();
  const [tab, setTab] = useState<StudioTab>('overview');
  const [items, setItems] = useState<EnrichedContentItem[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [todayStr, setTodayStr] = useState('2026-01-01');
  const [loading, setLoading] = useState(true);

  const [pipelineFilter, setPipelineFilter] = useState<CreatorStageKey | 'all'>('all');
  const [recentAnimKey, setRecentAnimKey] = useState<CreatorStageKey | null>(null);

  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [workspaceInitialTab, setWorkspaceInitialTab] = useState<WorkspaceTabKey>('overview');

  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSeries, setNewSeries] = useState('Startup Diaries');
  const [newCategory, setNewCategory] = useState('Founder Interview');
  const [newGuestContactId, setNewGuestContactId] = useState('');
  const [newGuestName, setNewGuestName] = useState('');
  const [newRecordingDate, setNewRecordingDate] = useState('');
  const [newDesc, setNewDesc] = useState('');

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
      setTodayStr(new Date().toISOString().slice(0, 10));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadData(), 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const pulseStageIcon = (key: CreatorStageKey) => {
    setRecentAnimKey(key);
    window.setTimeout(() => setRecentAnimKey((prev) => (prev === key ? null : prev)), 950);
  };

  const stageCounts = useMemo(() => computeCreatorStageCounts(items), [items]);
  const selectedItem = items.find((i) => i.id === workspaceId) || null;

  const quickCaptureIdea = async (title: string) => {
    const res = await fetch('/api/content', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        series: 'Startup Diaries',
        category: 'Video Idea',
        stage: 'idea',
      }),
    });
    if (res.ok) {
      pulseStageIcon('idea');
      showToast({ title: 'Idea captured to Vault', description: title, tone: 'green', durationMs: 2000 });
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      await loadData();
    } else {
      showToast({ title: 'Could not save idea', tone: 'red' });
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const res = await fetch('/api/content', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: newTitle.trim(),
        series: newSeries.trim() || 'Startup Diaries',
        category: newCategory.trim() || 'Founder Interview',
        guest_contact_id: newGuestContactId || null,
        guest_name: newGuestName.trim(),
        recording_date: newRecordingDate || null,
        description: newDesc.trim(),
      }),
    });
    if (res.ok) {
      setNewTitle('');
      setNewGuestContactId('');
      setNewGuestName('');
      setNewRecordingDate('');
      setNewDesc('');
      setCreateOpen(false);
      pulseStageIcon('idea');
      showToast({ title: 'Episode added to Studio', tone: 'green', durationMs: 2000 });
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      await loadData();
    }
  };

  const patchItem = async (id: string, body: Record<string, unknown>) => {
    const res = await fetch(`/api/content/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      if (typeof body.stage === 'string') {
        pulseStageIcon(mapDbStageToCreatorStage(body.stage as ContentStage));
      }
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      await loadData();
    }
  };

  const deleteItem = async (id: string) => {
    const res = await fetch(`/api/content/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setWorkspaceId(null);
      showToast({ title: 'Episode deleted', tone: 'neutral', durationMs: 2000 });
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      await loadData();
    }
  };

  const createLinkedTask = async (title: string, dueDate: string | null) => {
    const res = await fetch('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        due_date: dueDate,
        priority: 'medium',
        description: 'Created from Content Studio episode workspace.',
      }),
    });
    if (res.ok) {
      showToast({ title: 'Production task added to Tasks', description: title, tone: 'green', durationMs: 2200 });
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
    } else {
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      showToast({ title: json.error || 'Could not create task', tone: 'amber' });
    }
  };

  if (loading) return <LoadingCards count={4} />;

  const navTabs: Array<{ id: StudioTab; label: string; icon?: React.ReactNode }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'ideas', label: 'Idea Vault', icon: <Lightbulb className="h-3.5 w-3.5" /> },
    { id: 'pipeline', label: 'Pipeline', icon: <Film className="h-3.5 w-3.5" /> },
    { id: 'calendar', label: 'Content Calendar', icon: <Calendar className="h-3.5 w-3.5" /> },
    { id: 'people', label: 'People', icon: <Users className="h-3.5 w-3.5" /> },
    { id: 'published', label: 'Published', icon: <Play className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="space-y-4 pb-8">
      {/* ==================== EDITORIAL STUDIO HEADER ==================== */}
      <header className="arc-content-header flex flex-col xl:flex-row xl:flex-wrap xl:items-center xl:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-editorial text-3xl sm:text-[34px] font-semibold tracking-tight leading-none">
              Content Studio
            </h1>
            <span className="arc-mono rounded-full border border-[var(--arc-accent)]/30 bg-[var(--arc-accent-soft)] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--arc-accent-text)]">
              Startup Diaries
            </span>
          </div>
          <p className="mt-1 font-editorial italic text-xs sm:text-[13px] text-[var(--arc-text-muted)]">
            From the first spark to the final cut.
          </p>
        </div>

        {/* Inline Tab Switcher */}
        <nav aria-label="Content Studio sections" className="flex flex-wrap items-center gap-1 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)]/80 p-1">
          {navTabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={cn(
                  'arc-spring-btn inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors',
                  active
                    ? 'bg-[var(--arc-accent)] text-[#222222] shadow-xs'
                    : 'text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)]'
                )}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="arc-spring-btn self-start xl:self-center inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--arc-accent)] px-5 text-xs font-bold text-[#222222] shadow-[0_10px_22px_-10px_rgba(255,109,31,0.82)] cursor-pointer shrink-0"
        >
          <Plus className="h-4 w-4 stroke-[2.5]" /> New Episode / Idea
        </button>
      </header>

      {/* ==================== ACTIVE TAB CONTENT ==================== */}
      {tab === 'overview' && (
        <ContentStudioOverview
          items={items}
          todayStr={todayStr}
          stageCounts={stageCounts}
          activeStageFilter={pipelineFilter}
          recentAnimKey={recentAnimKey}
          onQuickCaptureIdea={quickCaptureIdea}
          onSelectStageFilter={(st) => {
            setPipelineFilter(st);
            setTab('pipeline');
          }}
          onOpenWorkspace={(id, initialTab) => {
            setWorkspaceInitialTab((initialTab as WorkspaceTabKey) || 'overview');
            setWorkspaceId(id);
          }}
          onChangeStage={(id, nextStage) => patchItem(id, { stage: nextStage })}
          onSwitchTab={setTab}
          onScheduleClick={() => setCreateOpen(true)}
        />
      )}

      {tab === 'ideas' && (
        <IdeaVaultTab
          items={items}
          onOpenWorkspace={(id) => {
            setWorkspaceInitialTab('overview');
            setWorkspaceId(id);
          }}
          onConvertToEpisode={(id) => patchItem(id, { stage: 'research' })}
          onCreateNew={() => setCreateOpen(true)}
        />
      )}

      {tab === 'pipeline' && (
        <ContentPipelineTab
          items={
            pipelineFilter === 'all'
              ? items
              : items.filter((i) => mapDbStageToCreatorStage(i.stage) === pipelineFilter)
          }
          onOpenWorkspace={(id) => {
            setWorkspaceInitialTab('overview');
            setWorkspaceId(id);
          }}
          onChangeStage={(id, nextStage) => patchItem(id, { stage: nextStage })}
        />
      )}

      {tab === 'calendar' && (
        <ContentCalendarTab
          items={items}
          onSelectEpisode={(id) => {
            setWorkspaceInitialTab('recording');
            setWorkspaceId(id);
          }}
          onReschedule={(id, kind, newDate) =>
            patchItem(id, kind === 'recording' ? { recording_date: newDate } : { publish_date: newDate })
          }
          onQuickAdd={(date) => {
            setNewRecordingDate(date);
            setCreateOpen(true);
          }}
        />
      )}

      {tab === 'people' && (
        <PeopleTab
          items={items}
          contacts={contacts}
          onSelectEpisode={(id) => {
            setWorkspaceInitialTab('overview');
            setWorkspaceId(id);
          }}
        />
      )}

      {tab === 'published' && (
        <PublishedTab
          items={items}
          onSelectEpisode={(id) => {
            setWorkspaceInitialTab('publishing');
            setWorkspaceId(id);
          }}
        />
      )}

      {/* ==================== EPISODE PRODUCTION WORKSPACE ==================== */}
      {selectedItem && (
        <EpisodeWorkspaceModal
          key={`${selectedItem.id}-${workspaceInitialTab}`}
          item={selectedItem}
          contacts={contacts}
          initialTab={workspaceInitialTab}
          onClose={() => setWorkspaceId(null)}
          onPatch={patchItem}
          onDelete={deleteItem}
          onCreateLinkedTask={createLinkedTask}
        />
      )}

      {/* ==================== NEW EPISODE / IDEA MODAL ==================== */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="New Episode / Idea">
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-3">
          <Input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Episode title or idea" required />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Input value={newSeries} onChange={(e) => setNewSeries(e.target.value)} placeholder="Series (Startup Diaries)" />
            <Input value={newCategory} onChange={(e) => setNewCategory(e.target.value)} placeholder="Format (Founder Interview...)" />
            <Select
              value={newGuestContactId}
              onChange={(e) => {
                setNewGuestContactId(e.target.value);
                const c = contacts.find((ct) => ct.id === e.target.value);
                if (c) setNewGuestName(c.name);
              }}
            >
              <option value="">Solo / No CRM contact</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
            <Input type="date" value={newRecordingDate} onChange={(e) => setNewRecordingDate(e.target.value)} aria-label="Planned recording date" />
          </div>
          <Input value={newGuestName} onChange={(e) => setNewGuestName(e.target.value)} placeholder="Guest / collaborator name (optional)" />
          <Textarea value={newDesc} onChange={(e) => setNewDesc(e.target.value)} rows={3} placeholder="Rough concept or notes..." />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit">Add to Studio</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
