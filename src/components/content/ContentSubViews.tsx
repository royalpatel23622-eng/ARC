'use client';

import React, { useMemo } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ExternalLink, Users } from 'lucide-react';
import {
  FloatingScheduleCalendar,
  type FloatingCalendarItem,
} from '@/components/calendar/FloatingScheduleCalendar';
import { useGoogleCalendarData } from '@/components/calendar/useGoogleCalendarData';
import type { EnrichedContentItem } from '@/components/content/ContentStudioOverview';
import { Badge } from '@/components/ui/Primitives';
import { formatStudioDateLabel } from '@/lib/domain/content-studio';
import type { Contact } from '@/lib/types';

export function ContentCalendarTab({
  items,
  onSelectEpisode,
  onReschedule,
  onQuickAdd,
}: {
  items: EnrichedContentItem[];
  onSelectEpisode: (id: string) => void;
  onReschedule: (id: string, kind: 'recording' | 'publish', newDate: string) => Promise<void>;
  onQuickAdd: (date: string) => void;
}) {
  const gcal = useGoogleCalendarData();

  const calendarItems = useMemo<FloatingCalendarItem[]>(() => {
    const out: FloatingCalendarItem[] = [];
    for (const item of items) {
      if (item.recording_date) {
        out.push({
          id: `rec:${item.id}`,
          kind: 'session',
          title: `Record: ${item.title}`,
          date: item.recording_date,
          hour: 15,
          timeLabel: 'Recording milestone',
          tone: 'apricot',
        });
      }
      if (item.publish_date) {
        out.push({
          id: `pub:${item.id}`,
          kind: 'task',
          title: `Publish: ${item.title}`,
          date: item.publish_date,
          hour: 18,
          timeLabel: 'Publish target',
          tone: item.stage === 'published' ? 'mint' : 'sky',
          completed: item.stage === 'published',
        });
      }
    }
    return [...gcal.googleFloatingItems, ...out];
  }, [gcal.googleFloatingItems, items]);

  return (
    <div className="scroll-mt-24">
      <FloatingScheduleCalendar
        items={calendarItems}
        title="Content Production Calendar"
        defaultView="month"
        syncState={gcal.syncState}
        loading={gcal.calLoading}
        onSelectItem={(ev) => {
          if (ev.id.startsWith('rec:')) onSelectEpisode(ev.id.slice(4));
          else if (ev.id.startsWith('pub:')) onSelectEpisode(ev.id.slice(4));
        }}
        onReschedule={async (ev, newDate) => {
          if (ev.id.startsWith('rec:')) {
            await onReschedule(ev.id.slice(4), 'recording', newDate);
          } else if (ev.id.startsWith('pub:')) {
            await onReschedule(ev.id.slice(4), 'publish', newDate);
          }
        }}
        onQuickAdd={onQuickAdd}
      />
    </div>
  );
}

export function PeopleTab({
  items,
  contacts,
  onSelectEpisode,
}: {
  items: EnrichedContentItem[];
  contacts: Contact[];
  onSelectEpisode: (id: string) => void;
}) {
  const guestsWithEpisodes = useMemo(() => {
    const map = new Map<string, { name: string; company: string; episodes: EnrichedContentItem[] }>();
    for (const item of items) {
      const name = item.linkedContact?.name || item.guest_name.trim();
      if (!name) continue;
      const key = item.guest_contact_id || name.toLowerCase();
      const entry = map.get(key) || {
        name,
        company: item.linkedContact?.company || item.guest_company || '',
        episodes: [],
      };
      entry.episodes.push(item);
      map.set(key, entry);
    }
    return Array.from(map.values());
  }, [items]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-[var(--arc-text-muted)]">
          Guests &amp; collaborators linked from your Network CRM ({contacts.length} CRM contacts available).
        </p>
        <Link href="/network" className="text-xs font-semibold text-[var(--arc-accent-text)] hover:underline">
          Open Network CRM →
        </Link>
      </div>

      {guestsWithEpisodes.length === 0 ? (
        <div className="arc-bento-card p-10 text-center space-y-2.5">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]">
            <Users className="h-6 w-6" />
          </div>
          <h3 className="font-editorial text-xl font-medium">No guests assigned yet</h3>
          <p className="text-xs text-[var(--arc-text-muted)]">
            Open any episode workspace to link a founder, guest, or collaborator from Network CRM.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {guestsWithEpisodes.map((g, idx) => (
            <section key={idx} className="arc-bento-card p-4 space-y-2.5">
              <div>
                <h3 className="text-sm font-bold truncate">{g.name}</h3>
                {g.company && <p className="text-[11px] text-[var(--arc-text-muted)] truncate">{g.company}</p>}
              </div>
              <div className="space-y-1">
                {g.episodes.map((ep) => (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() => onSelectEpisode(ep.id)}
                    className="w-full flex items-center justify-between gap-2 rounded-lg bg-[var(--arc-bg)]/65 px-2.5 py-1.5 text-xs hover:bg-[var(--arc-accent-soft)] cursor-pointer text-left"
                  >
                    <span className="truncate font-medium">{ep.title}</span>
                    <Badge tone="neutral">{ep.stage}</Badge>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

export function PublishedTab({
  items,
  onSelectEpisode,
}: {
  items: EnrichedContentItem[];
  onSelectEpisode: (id: string) => void;
}) {
  const published = items.filter((i) => i.stage === 'published');

  if (published.length === 0) {
    return (
      <div className="arc-bento-card p-10 text-center space-y-2.5">
        <Image
          src="/images/content-studio/icons/published.webp"
          alt=""
          aria-hidden="true"
          width={64}
          height={64}
          unoptimized
          className="mx-auto h-16 w-16 object-contain"
        />
        <h3 className="font-editorial text-xl font-medium">No published episodes yet</h3>
        <p className="text-xs text-[var(--arc-text-muted)]">
          Move an episode to Published after release to archive it here with optional manual metrics.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      {published.map((item) => (
        <section key={item.id} className="arc-bento-card p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-sm font-bold leading-snug">{item.title}</h3>
              <p className="text-[11px] text-[var(--arc-text-muted)]">
                {item.series} · {formatStudioDateLabel(item.publish_date)}
              </p>
            </div>
            <Badge tone="green">Published</Badge>
          </div>
          {(item.views_count !== null || item.likes_count !== null || item.comments_count !== null) ? (
            <div className="grid grid-cols-3 gap-2 text-center rounded-xl bg-[var(--arc-bg)]/65 p-2 text-xs arc-mono">
              <div>
                <div className="font-bold">{item.views_count ?? '—'}</div>
                <div className="text-[9.5px] text-[var(--arc-text-muted)]">Views</div>
              </div>
              <div>
                <div className="font-bold">{item.likes_count ?? '—'}</div>
                <div className="text-[9.5px] text-[var(--arc-text-muted)]">Likes</div>
              </div>
              <div>
                <div className="font-bold">{item.comments_count ?? '—'}</div>
                <div className="text-[9.5px] text-[var(--arc-text-muted)]">Comments</div>
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-[var(--arc-text-muted)]">No stats entered yet.</p>
          )}
          <div className="flex items-center justify-between gap-2 border-t border-[var(--arc-border)]/70 pt-2">
            <button
              type="button"
              onClick={() => onSelectEpisode(item.id)}
              className="text-xs font-semibold text-[var(--arc-accent-text)] hover:underline cursor-pointer"
            >
              Open workspace
            </button>
            {item.youtube_url && (
              <a
                href={item.youtube_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--arc-text-secondary)] hover:text-[var(--arc-accent-text)]"
              >
                Watch <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
