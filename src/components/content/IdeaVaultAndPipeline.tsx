'use client';

import React, { useMemo, useState } from 'react';
import Image from 'next/image';
import {
  ArrowRight,
  Calendar,
  Columns3,
  List,
  Plus,
  Search,
  Users,
} from 'lucide-react';
import type { EnrichedContentItem } from '@/components/content/ContentStudioOverview';
import { Badge, Button, HatchedBar, Input, Select, cn } from '@/components/ui/Primitives';
import {
  ALL_DB_STAGES,
  CREATOR_STAGES,
  computeChecklistProgress,
  formatStudioDateLabel,
  getCreatorStageIcon,
  mapDbStageToCreatorStage,
} from '@/lib/domain/content-studio';
import type { ContentStage } from '@/lib/types';

export function IdeaVaultTab({
  items,
  onOpenWorkspace,
  onConvertToEpisode,
  onCreateNew,
}: {
  items: EnrichedContentItem[];
  onOpenWorkspace: (id: string) => void;
  onConvertToEpisode: (id: string) => Promise<void>;
  onCreateNew: () => void;
}) {
  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState('all');

  const categories = useMemo(
    () => Array.from(new Set(items.map((i) => i.category).filter(Boolean))),
    [items]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (catFilter !== 'all' && item.category !== catFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.guest_name.toLowerCase().includes(q) ||
        item.series.toLowerCase().includes(q)
      );
    });
  }, [catFilter, items, query]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--arc-text-muted)]" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search ideas, topics, guests..."
              className="pl-8 min-h-[36px] text-xs rounded-full"
            />
          </div>
          <Select
            aria-label="Filter ideas by category"
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className="w-auto min-h-[36px] text-xs rounded-full py-0"
          >
            <option value="all">All formats ({items.length})</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </div>
        <Button size="sm" onClick={onCreateNew}>
          <Plus className="h-4 w-4" /> New Idea
        </Button>
      </div>

      {filtered.length === 0 ? (
        <div className="arc-bento-card p-10 text-center space-y-2.5">
          <Image
            src="/images/content-studio/icons/idea.webp"
            alt=""
            aria-hidden="true"
            width={64}
            height={64}
            unoptimized
            className="mx-auto h-16 w-16 object-contain"
          />
          <h3 className="font-editorial text-xl font-medium">No matching ideas</h3>
          <p className="text-xs text-[var(--arc-text-muted)]">
            Save rough Startup Diaries sparks, video concepts, or interview topics here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {filtered.map((item) => (
            <section
              key={item.id}
              className="arc-bento-card p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-2">
                <div className="flex items-start gap-3">
                  <Image
                    src={getCreatorStageIcon(item.stage)}
                    alt=""
                    aria-hidden="true"
                    width={40}
                    height={40}
                    unoptimized
                    className="h-10 w-10 object-contain shrink-0"
                  />
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold leading-snug line-clamp-2">
                      {item.title}
                    </h3>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <Badge tone="neutral">{item.category}</Badge>
                      <Badge tone={item.stage === 'idea' ? 'accent' : 'green'}>
                        {item.stage}
                      </Badge>
                    </div>
                  </div>
                </div>
                {item.description && (
                  <p className="text-xs text-[var(--arc-text-secondary)] line-clamp-2">
                    {item.description}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--arc-border)]/70 pt-2.5">
                {item.stage === 'idea' ? (
                  <button
                    type="button"
                    onClick={() => void onConvertToEpisode(item.id)}
                    className="text-xs font-semibold text-[var(--arc-accent-text)] hover:underline cursor-pointer"
                  >
                    Move to Script →
                  </button>
                ) : (
                  <span className="arc-mono text-[10.5px] text-[var(--arc-text-muted)]">
                    {formatStudioDateLabel(item.recording_date || item.publish_date)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onOpenWorkspace(item.id)}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-bg)] px-2.5 py-1 text-[11px] font-semibold hover:border-[var(--arc-accent)] cursor-pointer"
                >
                  Open <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

export function ContentPipelineTab({
  items,
  onOpenWorkspace,
  onChangeStage,
}: {
  items: EnrichedContentItem[];
  onOpenWorkspace: (id: string) => void;
  onChangeStage: (id: string, nextStage: ContentStage) => Promise<void>;
}) {
  const [layout, setLayout] = useState<'board' | 'list'>('board');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-[var(--arc-text-muted)]">
          Drag cards between stages (updates stage only) or use the dropdown on any card.
        </p>
        <div className="inline-flex rounded-full border border-[var(--arc-border)] p-0.5">
          <button
            type="button"
            onClick={() => setLayout('board')}
            aria-label="Board view"
            className={cn(
              'inline-flex h-7 w-8 items-center justify-center rounded-full cursor-pointer',
              layout === 'board'
                ? 'bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
                : 'text-[var(--arc-text-muted)]'
            )}
          >
            <Columns3 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setLayout('list')}
            aria-label="List view"
            className={cn(
              'inline-flex h-7 w-8 items-center justify-center rounded-full cursor-pointer',
              layout === 'list'
                ? 'bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
                : 'text-[var(--arc-text-muted)]'
            )}
          >
            <List className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {layout === 'board' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-3">
          {CREATOR_STAGES.map((col) => {
            const colItems = items.filter((i) => mapDbStageToCreatorStage(i.stage) === col.key);
            return (
              <div
                key={col.key}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOverStage(col.key);
                }}
                onDragLeave={() => setOverStage((prev) => (prev === col.key ? null : prev))}
                onDrop={(e) => {
                  e.preventDefault();
                  const dropped = e.dataTransfer.getData('text/plain') || draggingId;
                  setOverStage(null);
                  setDraggingId(null);
                  if (dropped) {
                    const item = items.find((i) => i.id === dropped);
                    if (item && mapDbStageToCreatorStage(item.stage) !== col.key) {
                      void onChangeStage(dropped, col.defaultDbStage);
                    }
                  }
                }}
                className={cn(
                  'rounded-2xl border p-2.5 space-y-2.5 min-h-[240px] transition-colors',
                  overStage === col.key
                    ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)]/50'
                    : 'border-[var(--arc-border)] bg-[var(--arc-bg)]/55'
                )}
              >
                <div className="flex items-center justify-between gap-1.5 px-1">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold truncate">
                    <Image src={col.iconPath} alt="" aria-hidden="true" width={24} height={24} unoptimized className="h-6 w-6 object-contain shrink-0" />
                    <span className="truncate">{col.label}</span>
                  </span>
                  <span className="arc-mono text-[10px] font-bold text-[var(--arc-text-muted)]">
                    {colItems.length}
                  </span>
                </div>

                {colItems.map((item) => {
                  const prog = computeChecklistProgress(item);
                  return (
                    <div
                      key={item.id}
                      draggable
                      onDragStart={(e) => {
                        setDraggingId(item.id);
                        e.dataTransfer.setData('text/plain', item.id);
                      }}
                      onDragEnd={() => {
                        setDraggingId(null);
                        setOverStage(null);
                      }}
                      onClick={() => onOpenWorkspace(item.id)}
                      className={cn(
                        'rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-2.5 space-y-2 cursor-pointer hover:border-[var(--arc-accent)]/60 transition-all',
                        draggingId === item.id && 'opacity-50'
                      )}
                    >
                      <div className="text-xs font-semibold leading-snug line-clamp-2">
                        {item.title}
                      </div>
                      <div className="flex flex-wrap items-center gap-1 text-[10px] text-[var(--arc-text-muted)]">
                        {(item.linkedContact?.name || item.guest_name) && (
                          <span className="inline-flex items-center gap-1 truncate">
                            <Users className="h-3 w-3" />
                            {item.linkedContact?.name || item.guest_name}
                          </span>
                        )}
                        {(item.recording_date || item.publish_date) && (
                          <span className="inline-flex items-center gap-1 arc-mono">
                            <Calendar className="h-3 w-3" />
                            {formatStudioDateLabel(item.recording_date || item.publish_date)}
                          </span>
                        )}
                      </div>
                      {prog.total > 0 && (
                        <HatchedBar percent={prog.percent} color={prog.percent === 100 ? 'green' : 'accent'} heightClass="h-1" />
                      )}
                      <div onClick={(e) => e.stopPropagation()}>
                        <Select
                          aria-label={`Change stage for ${item.title}`}
                          value={item.stage}
                          onChange={(e) =>
                            void onChangeStage(item.id, e.target.value as ContentStage)
                          }
                          className="h-6 min-h-[24px] rounded-full py-0 pl-2 pr-5 text-[10px]"
                        >
                          {ALL_DB_STAGES.map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.label}
                            </option>
                          ))}
                        </Select>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="arc-bento-card overflow-x-auto p-2">
          <div className="divide-y divide-[var(--arc-border)]/60">
            {items.map((item) => {
              const prog = computeChecklistProgress(item);
              return (
                <div
                  key={item.id}
                  onClick={() => onOpenWorkspace(item.id)}
                  className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-3 py-2.5 text-xs hover:bg-[var(--arc-bg)]/60 cursor-pointer rounded-lg"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <Image
                      src={getCreatorStageIcon(item.stage)}
                      alt=""
                      aria-hidden="true"
                      width={32}
                      height={32}
                      unoptimized
                      className="h-8 w-8 object-contain shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{item.title}</div>
                      <div className="text-[11px] text-[var(--arc-text-muted)] truncate">
                        {item.series} · {item.linkedContact?.name || item.guest_name || 'Solo / Unassigned'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <span className="arc-mono text-[10.5px] text-[var(--arc-text-muted)] hidden md:inline">
                      {prog.done}/{prog.total}
                    </span>
                    <span className="arc-mono text-[10.5px] text-[var(--arc-text-secondary)]">
                      {formatStudioDateLabel(item.recording_date || item.publish_date)}
                    </span>
                    <Select
                      aria-label={`Stage for ${item.title}`}
                      value={item.stage}
                      onChange={(e) =>
                        void onChangeStage(item.id, e.target.value as ContentStage)
                      }
                      className="h-7 min-h-[28px] w-auto rounded-full py-0 pl-2.5 pr-6 text-[11px]"
                    >
                      {ALL_DB_STAGES.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
