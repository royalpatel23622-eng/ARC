'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, Library, Pin, Plus, Trash2 } from 'lucide-react';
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
import type { Contact, Goal, Note, NoteRecordType, Project, Subject } from '@/lib/types';

const RECORD_TYPES: Array<{ id: NoteRecordType; label: string }> = [
  { id: 'general', label: 'General Note' },
  { id: 'business_idea', label: 'Business Idea' },
  { id: 'technical', label: 'Technical Note' },
  { id: 'book', label: 'Book / Reading Note' },
  { id: 'founder_lesson', label: 'Founder Lesson' },
  { id: 'decision', label: 'Decision' },
  { id: 'mistake', label: 'Mistake' },
  { id: 'observation', label: 'Observation' },
  { id: 'bookmark', label: 'Link / Bookmark' },
  { id: 'study_note', label: 'Study Note' },
  { id: 'formula', label: 'Formula' },
];

export default function VaultPage() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [pinnedOnly, setPinnedOnly] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<Note | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [recordType, setRecordType] = useState<NoteRecordType>('general');
  const [folder, setFolder] = useState('General');
  const [tagsStr, setTagsStr] = useState('');
  const [url, setUrl] = useState('');
  const [projectId, setProjectId] = useState('');
  const [contactId, setContactId] = useState('');
  const [goalId, setGoalId] = useState('');
  const [subjectId, setSubjectId] = useState('');

  const loadData = useCallback(async () => {
    try {
      const [nRes, pRes, cRes, gRes, sRes] = await Promise.all([
        fetch('/api/notes'),
        fetch('/api/projects'),
        fetch('/api/contacts'),
        fetch('/api/goals'),
        fetch('/api/study'),
      ]);
      if (nRes.ok) setNotes(((await nRes.json()) as { notes: Note[] }).notes || []);
      if (pRes.ok) setProjects(((await pRes.json()) as { projects: Project[] }).projects || []);
      if (cRes.ok) setContacts(((await cRes.json()) as { contacts: Contact[] }).contacts || []);
      if (gRes.ok) setGoals(((await gRes.json()) as { goals: Goal[] }).goals || []);
      if (sRes.ok) setSubjects(((await sRes.json()) as { subjects: Subject[] }).subjects || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filtered = useMemo(() => {
    return notes
      .filter((n) => {
        if (pinnedOnly && !n.is_pinned) return false;
        if (typeFilter !== 'all' && n.record_type !== typeFilter) return false;
        if (search.trim()) {
          const q = search.toLowerCase();
          if (
            !n.title.toLowerCase().includes(q) &&
            !n.content.toLowerCase().includes(q) &&
            !n.folder.toLowerCase().includes(q) &&
            !n.tags.some((t) => t.toLowerCase().includes(q))
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned));
  }, [notes, pinnedOnly, typeFilter, search]);

  const openEditor = (note?: Note) => {
    if (note) {
      setEditingNote(note);
      setTitle(note.title);
      setContent(note.content);
      setRecordType(note.record_type);
      setFolder(note.folder);
      setTagsStr(note.tags.join(', '));
      setUrl(note.url);
      setProjectId(note.project_id || '');
      setContactId(note.contact_id || '');
      setGoalId(note.goal_id || '');
      setSubjectId(note.subject_id || '');
    } else {
      setEditingNote(null);
      setTitle('');
      setContent('');
      setRecordType('general');
      setFolder('General');
      setTagsStr('');
      setUrl('');
      setProjectId('');
      setContactId('');
      setGoalId('');
      setSubjectId('');
    }
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const payload = {
      title: title.trim(),
      content,
      record_type: recordType,
      folder: folder.trim() || 'General',
      tags: tagsStr
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      url: url.trim(),
      project_id: projectId || null,
      contact_id: contactId || null,
      goal_id: goalId || null,
      subject_id: subjectId || null,
    };

    if (editingNote) {
      await fetch(`/api/notes/${editingNote.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } else {
      await fetch('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    }
    setModalOpen(false);
    window.dispatchEvent(new CustomEvent('arc:data-updated'));
    await loadData();
  };

  if (loading) return <LoadingCards count={4} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Knowledge Vault</h1>
          <p className="text-xs text-[var(--arc-text-muted)]">
            Searchable Markdown library for ideas, founder lessons, decisions, bookmarks, and study notes.
          </p>
        </div>
        <Button onClick={() => openEditor()}>
          <Plus className="h-4 w-4" /> New Note
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search titles, content, tags, folders..."
        />
        <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
          <option value="all">All record types</option>
          {RECORD_TYPES.map((rt) => (
            <option key={rt.id} value={rt.id}>
              {rt.label}
            </option>
          ))}
        </Select>
        <Button
          variant={pinnedOnly ? 'primary' : 'secondary'}
          onClick={() => setPinnedOnly((v) => !v)}
        >
          <Pin className="h-4 w-4" /> {pinnedOnly ? 'Pinned Only' : 'Show Pinned'}
        </Button>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Library className="h-5 w-5" />}
          title="Vault is empty"
          description="Save decisions, founder lessons, technical notes, or reading highlights linked to projects and topics."
          action={
            <Button size="sm" onClick={() => openEditor()}>
              Create First Note
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((n, idx) => (
            <StaggerItem key={n.id} index={idx} className="min-w-0">
              <Card
                interactive
                className={`space-y-3 h-full min-w-0 overflow-hidden ${
                  n.is_pinned ? 'border-[var(--arc-accent)]/60' : ''
                }`}
              >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold truncate">{n.title}</h3>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <Badge tone="accent">{n.record_type.replace(/_/g, ' ')}</Badge>
                    <Badge tone="neutral">{n.folder}</Badge>
                    {n.tags.map((tag) => (
                      <Badge key={tag} tone="neutral">
                        #{tag}
                      </Badge>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await fetch(`/api/notes/${n.id}`, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ is_pinned: !n.is_pinned }),
                    });
                    await loadData();
                  }}
                  aria-label="Toggle pin"
                  className={`flex h-9 w-9 items-center justify-center rounded-md cursor-pointer ${
                    n.is_pinned ? 'text-[var(--arc-accent-text)] bg-[var(--arc-accent-soft)] border border-[var(--arc-accent)]/35' : 'text-[var(--arc-text-muted)]'
                  }`}
                >
                  <Pin className="h-4 w-4" />
                </button>
              </div>

              {n.content && (
                <p className="text-xs text-[var(--arc-text-muted)] whitespace-pre-wrap line-clamp-4">
                  {n.content}
                </p>
              )}

              {n.url && (
                <a
                  href={n.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex max-w-full min-w-0 items-center gap-1 text-xs text-[var(--arc-accent-text)] hover:underline"
                  title={n.url}
                >
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{n.url}</span>
                </a>
              )}

              <div className="flex items-center justify-between pt-2 border-t border-[var(--arc-border)] text-[11px] text-[var(--arc-text-muted)]">
                <span>Updated {n.updated_at.slice(0, 10)}</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => openEditor(n)}>
                    Edit
                  </Button>
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch(`/api/notes/${n.id}`, { method: 'DELETE' });
                      await loadData();
                    }}
                    aria-label="Delete note"
                    className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
              </Card>
            </StaggerItem>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingNote ? 'Edit Vault Note' : 'New Vault Note'}
      >
        <form onSubmit={handleSave} className="space-y-3">
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title *"
            required
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Select
              value={recordType}
              onChange={(e) => setRecordType(e.target.value as NoteRecordType)}
            >
              {RECORD_TYPES.map((rt) => (
                <option key={rt.id} value={rt.id}>
                  {rt.label}
                </option>
              ))}
            </Select>
            <Input
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              placeholder="Folder (e.g., Strategy, Physics)"
            />
          </div>
          <Textarea
            rows={6}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Write in Markdown or plain text..."
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Input
              value={tagsStr}
              onChange={(e) => setTagsStr(e.target.value)}
              placeholder="Tags (comma separated)"
            />
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="Reference URL (optional)"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">Link Project</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            <Select value={contactId} onChange={(e) => setContactId(e.target.value)}>
              <option value="">Link Contact</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Select value={goalId} onChange={(e) => setGoalId(e.target.value)}>
              <option value="">Link Goal</option>
              {goals.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.title}
                </option>
              ))}
            </Select>
            <Select value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
              <option value="">Link Subject</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save Note</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
