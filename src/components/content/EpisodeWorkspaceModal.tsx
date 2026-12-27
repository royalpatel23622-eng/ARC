'use client';

import React, { useState } from 'react';
import {
  CheckCircle2,
  Circle,
  ExternalLink,
  ListPlus,
  Plus,
  Trash2,
} from 'lucide-react';
import type { EnrichedContentItem } from '@/components/content/ContentStudioOverview';
import { Button, Input, Modal, Select, Textarea, cn } from '@/components/ui/Primitives';
import { ALL_DB_STAGES } from '@/lib/domain/content-studio';
import type { Contact, ContentStage } from '@/lib/types';

export type WorkspaceTabKey =
  | 'overview'
  | 'research'
  | 'script'
  | 'recording'
  | 'editing'
  | 'publishing'
  | 'assets'
  | 'shorts';

const TABS: Array<{ id: WorkspaceTabKey; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'research', label: 'Research' },
  { id: 'script', label: 'Script & storyboard' },
  { id: 'recording', label: 'Recording' },
  { id: 'editing', label: 'Editing' },
  { id: 'publishing', label: 'Publishing' },
  { id: 'assets', label: 'Assets' },
  { id: 'shorts', label: 'Shorts' },
];

export function EpisodeWorkspaceModal({
  item,
  contacts,
  initialTab = 'overview',
  onClose,
  onPatch,
  onDelete,
  onCreateLinkedTask,
}: {
  item: EnrichedContentItem;
  contacts: Contact[];
  initialTab?: WorkspaceTabKey;
  onClose: () => void;
  onPatch: (id: string, body: Record<string, unknown>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onCreateLinkedTask: (title: string, dueDate: string | null) => Promise<void>;
}) {
  const [activeTab, setActiveTab] = useState<WorkspaceTabKey>(initialTab);
  const [title, setTitle] = useState(item.title);
  const [series, setSeries] = useState(item.series);
  const [category, setCategory] = useState(item.category);
  const [description, setDescription] = useState(item.description);
  const [researchNotes, setResearchNotes] = useState(item.research_notes);
  const [questionsText, setQuestionsText] = useState((item.interview_questions || []).join('\n'));
  const [guestContactId, setGuestContactId] = useState(item.guest_contact_id || '');
  const [guestName, setGuestName] = useState(item.guest_name);
  const [guestCompany, setGuestCompany] = useState(item.guest_company);
  const [recordingDate, setRecordingDate] = useState(item.recording_date || '');
  const [publishDate, setPublishDate] = useState(item.publish_date || '');
  const [editingStatus, setEditingStatus] = useState(item.editing_status || 'not_started');
  const [thumbnailStatus, setThumbnailStatus] = useState(item.thumbnail_status || 'not_started');
  const [youtubeUrl, setYoutubeUrl] = useState(item.youtube_url || '');
  const [shortsNotes, setShortsNotes] = useState(item.shorts_notes || '');
  const [guestLinksText, setGuestLinksText] = useState((item.guest_links || []).join('\n'));
  const [viewsCount, setViewsCount] = useState(item.views_count !== null ? String(item.views_count) : '');
  const [likesCount, setLikesCount] = useState(item.likes_count !== null ? String(item.likes_count) : '');
  const [commentsCount, setCommentsCount] = useState(item.comments_count !== null ? String(item.comments_count) : '');
  const [newCheckLabel, setNewCheckLabel] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);

  const saveFields = async (extra?: Record<string, unknown>) => {
    setSaving(true);
    try {
      await onPatch(item.id, {
        title: title.trim() || item.title,
        series: series.trim() || 'Startup Diaries',
        category: category.trim() || 'Founder Interview',
        description,
        research_notes: researchNotes,
        interview_questions: questionsText
          .split('\n')
          .map((q) => q.trim())
          .filter(Boolean),
        guest_contact_id: guestContactId || null,
        guest_name: guestName.trim(),
        guest_company: guestCompany.trim(),
        recording_date: recordingDate || null,
        publish_date: publishDate || null,
        editing_status: editingStatus,
        thumbnail_status: thumbnailStatus,
        youtube_url: youtubeUrl.trim(),
        shorts_notes: shortsNotes,
        guest_links: guestLinksText
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean),
        views_count: viewsCount.trim() === '' ? null : Math.max(0, Math.floor(Number(viewsCount))),
        likes_count: likesCount.trim() === '' ? null : Math.max(0, Math.floor(Number(likesCount))),
        comments_count: commentsCount.trim() === '' ? null : Math.max(0, Math.floor(Number(commentsCount))),
        ...extra,
      });
    } finally {
      setSaving(false);
    }
  };

  const toggleChecklist = async (checkId: string) => {
    const next = (item.shoot_checklist || []).map((c) =>
      c.id === checkId ? { ...c, done: !c.done } : c
    );
    await onPatch(item.id, { shoot_checklist: next });
  };

  const addChecklistItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCheckLabel.trim()) return;
    const next = [
      ...(item.shoot_checklist || []),
      { id: `chk-${Date.now()}`, label: newCheckLabel.trim(), done: false },
    ];
    setNewCheckLabel('');
    await onPatch(item.id, { shoot_checklist: next });
  };

  return (
    <Modal open onClose={onClose} title={item.title}>
      <div className="space-y-4">
        {/* Stage Header Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--arc-border)] pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Episode stage"
              value={item.stage}
              onChange={(e) => void onPatch(item.id, { stage: e.target.value as ContentStage })}
              className="h-8 min-h-[32px] w-auto rounded-full py-0 pl-3 pr-7 text-xs font-semibold"
            >
              {ALL_DB_STAGES.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </Select>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                void onCreateLinkedTask(
                  `[${series || 'Content'}] ${title}`,
                  recordingDate || publishDate || null
                )
              }
            >
              <ListPlus className="h-3.5 w-3.5" /> Create task
            </Button>
          </div>
          <Button size="sm" loading={saving} onClick={() => void saveFields()}>
            Save changes
          </Button>
        </div>

        {/* 8 Production Workspace Tabs */}
        <div className="flex gap-1 overflow-x-auto pb-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={cn(
                'shrink-0 rounded-full px-3 py-1.5 text-[11px] font-semibold cursor-pointer transition-colors',
                activeTab === t.id
                  ? 'bg-[var(--arc-accent)] text-[#222222]'
                  : 'border border-[var(--arc-border)] bg-[var(--arc-bg)] text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)]'
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Tab Bodies */}
        {activeTab === 'overview' && (
          <div className="space-y-3">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Episode title" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Input value={series} onChange={(e) => setSeries(e.target.value)} placeholder="Series (e.g., Startup Diaries)" />
              <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Format (Founder Interview, Solo Video...)" />
              <Input type="date" value={recordingDate} onChange={(e) => setRecordingDate(e.target.value)} aria-label="Recording date" />
              <Input type="date" value={publishDate} onChange={(e) => setPublishDate(e.target.value)} aria-label="Publish date" />
              <Select
                value={guestContactId}
                onChange={(e) => {
                  const id = e.target.value;
                  setGuestContactId(id);
                  const c = contacts.find((ct) => ct.id === id);
                  if (c) {
                    setGuestName(c.name);
                    setGuestCompany(c.company || '');
                  }
                }}
              >
                <option value="">Solo / No linked CRM contact</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}{c.company ? ` (${c.company})` : ''}</option>
                ))}
              </Select>
              <Input value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="Guest / collaborator name (optional)" />
            </div>
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="Episode concept, objectives, target audience..." />
          </div>
        )}

        {activeTab === 'research' && (
          <div className="space-y-2.5">
            <p className="text-xs text-[var(--arc-text-muted)]">
              Background notes, founder journey highlights, facts, and references.
            </p>
            <Textarea
              value={researchNotes}
              onChange={(e) => setResearchNotes(e.target.value)}
              rows={7}
              placeholder="Add research notes, background reading, and source context..."
            />
          </div>
        )}

        {activeTab === 'script' && (
          <div className="space-y-2.5">
            <p className="text-xs text-[var(--arc-text-muted)]">
              Hook, interview questions, script sections, or shot list (one per line).
            </p>
            <Textarea
              value={questionsText}
              onChange={(e) => setQuestionsText(e.target.value)}
              rows={7}
              placeholder={'00:00 Hook — ... \nQuestion 1: ...\nShot 1: Desk wide angle...'}
            />
          </div>
        )}

        {activeTab === 'recording' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-[var(--arc-text-muted)]">Recording Date</label>
                <Input type="date" value={recordingDate} onChange={(e) => setRecordingDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-[var(--arc-text-muted)]">Guest / Company</label>
                <Input value={guestCompany} onChange={(e) => setGuestCompany(e.target.value)} placeholder="Company or location" />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-bold">Equipment &amp; Shoot Checklist</div>
              {(item.shoot_checklist || []).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => void toggleChecklist(c.id)}
                  className="w-full flex items-center gap-2 rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 px-3 py-2 text-xs text-left cursor-pointer hover:border-[var(--arc-accent)]"
                >
                  {c.done ? (
                    <CheckCircle2 className="h-4 w-4 text-[var(--arc-success)] shrink-0" />
                  ) : (
                    <Circle className="h-4 w-4 text-[var(--arc-text-muted)] shrink-0" />
                  )}
                  <span className={c.done ? 'line-through text-[var(--arc-text-muted)]' : ''}>{c.label}</span>
                </button>
              ))}
              <form onSubmit={(e) => void addChecklistItem(e)} className="flex gap-1.5 pt-1">
                <Input
                  value={newCheckLabel}
                  onChange={(e) => setNewCheckLabel(e.target.value)}
                  placeholder="Add checklist item..."
                  className="min-h-[34px] text-xs py-1"
                />
                <Button type="submit" size="sm" variant="secondary">
                  <Plus className="h-3.5 w-3.5" /> Add
                </Button>
              </form>
            </div>
          </div>
        )}

        {activeTab === 'editing' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-[var(--arc-text-muted)]">Edit Stage</label>
              <Select value={editingStatus} onChange={(e) => setEditingStatus(e.target.value)}>
                <option value="not_started">Not Started</option>
                <option value="rough_cut">Rough Cut</option>
                <option value="sound_captions">Sound &amp; Captions</option>
                <option value="review">Final Review</option>
                <option value="complete">Exported / Complete</option>
              </Select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-[var(--arc-text-muted)]">Thumbnail Status</label>
              <Select value={thumbnailStatus} onChange={(e) => setThumbnailStatus(e.target.value)}>
                <option value="not_started">Not Started</option>
                <option value="concept">Concept / Sketch</option>
                <option value="designed">Designed</option>
                <option value="approved">Approved</option>
              </Select>
            </div>
          </div>
        )}

        {activeTab === 'publishing' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-[var(--arc-text-muted)]">Planned Publish Date</label>
                <Input type="date" value={publishDate} onChange={(e) => setPublishDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-[var(--arc-text-muted)]">YouTube / Platform URL</label>
                <Input value={youtubeUrl} onChange={(e) => setYoutubeUrl(e.target.value)} placeholder="https://youtube.com/watch?v=..." />
              </div>
            </div>
            {youtubeUrl && (
              <a
                href={youtubeUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--arc-accent-text)] hover:underline"
              >
                <ExternalLink className="h-3.5 w-3.5" /> Open published link
              </a>
            )}
            <div className="border-t border-[var(--arc-border)] pt-3 space-y-2">
              <div className="text-xs font-semibold text-[var(--arc-text-secondary)]">
                Manual Platform Stats (optional — leave blank if unpublished)
              </div>
              <div className="grid grid-cols-3 gap-2">
                <Input type="number" min={0} value={viewsCount} onChange={(e) => setViewsCount(e.target.value)} placeholder="Views" />
                <Input type="number" min={0} value={likesCount} onChange={(e) => setLikesCount(e.target.value)} placeholder="Likes" />
                <Input type="number" min={0} value={commentsCount} onChange={(e) => setCommentsCount(e.target.value)} placeholder="Comments" />
              </div>
            </div>
          </div>
        )}

        {activeTab === 'assets' && (
          <div className="space-y-2.5">
            <p className="text-xs text-[var(--arc-text-muted)]">
              Reference links, Drive assets, thumbnail files, or guest profiles (one URL per line).
            </p>
            <Textarea
              value={guestLinksText}
              onChange={(e) => setGuestLinksText(e.target.value)}
              rows={6}
              placeholder="https://..."
            />
          </div>
        )}

        {activeTab === 'shorts' && (
          <div className="space-y-2.5">
            <p className="text-xs text-[var(--arc-text-muted)]">
              Potential clip timestamps, Shorts hooks, LinkedIn takeaways, and caption drafts linked to this episode.
            </p>
            <Textarea
              value={shortsNotes}
              onChange={(e) => setShortsNotes(e.target.value)}
              rows={6}
              placeholder="Clip 1 (04:12–04:58): Hook about first customer..."
            />
          </div>
        )}

        {/* Delete Footer */}
        <div className="flex items-center justify-between border-t border-[var(--arc-border)] pt-3">
          {confirmDelete ? (
            <div className="flex items-center gap-2">
              <Button size="sm" variant="danger" onClick={() => void onDelete(item.id)}>
                Confirm delete
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setConfirmDelete(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1.5 text-xs text-[var(--arc-text-muted)] hover:text-[var(--arc-danger)] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete episode
            </button>
          )}
          <Button size="sm" variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
}
