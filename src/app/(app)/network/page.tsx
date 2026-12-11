'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ExternalLink,
  Mail,
  MessageSquarePlus,
  Phone,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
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
import { getTodayDateStr } from '@/lib/domain/calculations';
import type { Contact, Interaction, InteractionType, Project } from '@/lib/types';

interface EnrichedContact extends Contact {
  interactions: Interaction[];
  linkedEpisodes: Array<{ id: string; title: string; stage: string }>;
}

export default function NetworkCrmPage() {
  const [contacts, setContacts] = useState<EnrichedContact[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [onlyFollowUps, setOnlyFollowUps] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);

  // Create contact form
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [company, setCompany] = useState('');
  const [designation, setDesignation] = useState('');
  const [industry, setIndustry] = useState('');
  const [location, setLocation] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [howWeMet, setHowWeMet] = useState('');
  const [category, setCategory] = useState('Founder');
  const [notes, setNotes] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [projectId, setProjectId] = useState('');

  // Log interaction form
  const [intType, setIntType] = useState<InteractionType>('meeting');
  const [intSummary, setIntSummary] = useState('');
  const [intFollowUp, setIntFollowUp] = useState('');

  const [todayStr, setTodayStr] = useState('');

  useEffect(() => {
    queueMicrotask(() => setTodayStr(getTodayDateStr()));
  }, []);

  const loadData = useCallback(async () => {
    try {
      const [cRes, pRes] = await Promise.all([fetch('/api/contacts'), fetch('/api/projects')]);
      if (cRes.ok) {
        const cJson = (await cRes.json()) as { contacts: EnrichedContact[] };
        setContacts(cJson.contacts || []);
      }
      if (pRes.ok) {
        const pJson = (await pRes.json()) as { projects: Project[] };
        setProjects(pJson.projects || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const categories = useMemo(
    () => Array.from(new Set(contacts.map((c) => c.category).filter(Boolean))),
    [contacts]
  );

  const filtered = useMemo(() => {
    return contacts.filter((c) => {
      if (catFilter !== 'all' && c.category !== catFilter) return false;
      if (onlyFollowUps && (!c.next_follow_up_date || c.next_follow_up_date > todayStr))
        return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        if (
          !c.name.toLowerCase().includes(q) &&
          !c.company.toLowerCase().includes(q) &&
          !c.industry.toLowerCase().includes(q) &&
          !c.location.toLowerCase().includes(q) &&
          !c.personal_notes.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [contacts, catFilter, onlyFollowUps, search, todayStr]);

  const selectedContact = contacts.find((c) => c.id === selectedContactId) || null;

  const handleCreateContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await fetch('/api/contacts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim(),
        company: company.trim(),
        designation: designation.trim(),
        industry: industry.trim(),
        location: location.trim(),
        linkedin_url: linkedinUrl.trim(),
        website_url: websiteUrl.trim(),
        how_we_met: howWeMet.trim(),
        category: category.trim() || 'Founder',
        personal_notes: notes.trim(),
        next_follow_up_date: followUpDate || null,
        project_id: projectId || null,
      }),
    });
    setName('');
    setEmail('');
    setPhone('');
    setCompany('');
    setDesignation('');
    setIndustry('');
    setLocation('');
    setLinkedinUrl('');
    setWebsiteUrl('');
    setHowWeMet('');
    setNotes('');
    setFollowUpDate('');
    setProjectId('');
    setCreateOpen(false);
    window.dispatchEvent(new CustomEvent('arc:data-updated'));
    await loadData();
  };

  const handleAddInteraction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedContact || !intSummary.trim()) return;
    await fetch('/api/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contact_id: selectedContact.id,
        type: intType,
        summary: intSummary.trim(),
        follow_up_date: intFollowUp || null,
      }),
    });
    setIntSummary('');
    setIntFollowUp('');
    window.dispatchEvent(new CustomEvent('arc:data-updated'));
    await loadData();
  };

  if (loading) return <LoadingCards count={3} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Network CRM</h1>
          <p className="text-xs text-[var(--arc-text-muted)]">
            Private relationship manager for founders, mentors, investors, and guests.
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" /> Add Contact
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, company, industry, city..."
        />
        <Select value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
          <option value="all">All categories</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </Select>
        <Button
          variant={onlyFollowUps ? 'primary' : 'secondary'}
          onClick={() => setOnlyFollowUps((v) => !v)}
        >
          <Calendar className="h-4 w-4" />
          {onlyFollowUps ? 'Showing Due Follow-ups' : 'Filter Due Follow-ups'}
        </Button>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Users className="h-5 w-5" />}
          title="No contacts found"
          description="Add founders, operators, or Startup Diaries guests and log every conversation."
          action={
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              Add First Contact
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((c, idx) => {
            const isDue = c.next_follow_up_date && c.next_follow_up_date <= todayStr;
            const initials = c.name
              .split(/\s+/)
              .slice(0, 2)
              .map((w) => w[0]?.toUpperCase() || '')
              .join('');
            return (
              <StaggerItem key={c.id} index={idx}>
                <Card interactive className="space-y-3 h-full">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[var(--arc-surface-elevated)] border border-[var(--arc-border)] text-xs font-bold text-[var(--arc-accent-text)]">
                        {initials || 'C'}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-base font-semibold truncate">{c.name}</h3>
                        <p className="text-xs text-[var(--arc-text-muted)] truncate">
                          {c.designation ? `${c.designation} · ` : ''}
                          {c.company || c.category}
                        </p>
                      </div>
                    </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Badge tone="neutral">{c.category}</Badge>
                    {c.next_follow_up_date && (
                      <Badge tone={isDue ? 'amber' : 'accent'}>
                        Follow-up {c.next_follow_up_date}
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-3 text-xs text-[var(--arc-text-muted)]">
                  {c.industry && <span>{c.industry}</span>}
                  {c.location && <span>· {c.location}</span>}
                  {c.linkedEpisodes.length > 0 && (
                    <Badge tone="blue">
                      {c.linkedEpisodes.length} Content Episode(s)
                    </Badge>
                  )}
                </div>

                {c.personal_notes && (
                  <p className="text-xs text-[var(--arc-text-muted)] line-clamp-2">
                    {c.personal_notes}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--arc-border)]">
                  <span className="text-[11px] text-[var(--arc-text-muted)]">
                    {c.interactions.length} interaction(s)
                    {c.last_interaction_at
                      ? ` · Last ${c.last_interaction_at.slice(0, 10)}`
                      : ''}
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setSelectedContactId(c.id)}
                  >
                    <MessageSquarePlus className="h-4 w-4" /> Profile & Log
                  </Button>
                </div>
                </Card>
              </StaggerItem>
            );
          })}
        </div>
      )}

      {/* Add Contact Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Add Contact"
      >
        <form onSubmit={handleCreateContact} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Full Name *"
              required
            />
            <Input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Category (Founder, Mentor...)"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Input
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="Company"
            />
            <Input
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
              placeholder="Designation / Role"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email"
            />
            <Input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Phone"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Input
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              placeholder="Industry"
            />
            <Input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Location / City"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Input
              value={linkedinUrl}
              onChange={(e) => setLinkedinUrl(e.target.value)}
              placeholder="LinkedIn URL"
            />
            <Input
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              placeholder="Website URL"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-[11px] text-[var(--arc-text-muted)]">
                Next Follow-up Date
              </label>
              <Input
                type="date"
                value={followUpDate}
                onChange={(e) => setFollowUpDate(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--arc-text-muted)]">
                Linked Project
              </label>
              <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">None</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <Input
            value={howWeMet}
            onChange={(e) => setHowWeMet(e.target.value)}
            placeholder="How we met"
          />
          <Textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Personal notes & context..."
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save Contact</Button>
          </div>
        </form>
      </Modal>

      {/* Contact Detail & Interaction Log Modal */}
      <Modal
        open={Boolean(selectedContact)}
        onClose={() => setSelectedContactId(null)}
        title={selectedContact?.name || 'Contact'}
      >
        {selectedContact && (
          <div className="space-y-4">
            <div className="space-y-1 text-xs text-[var(--arc-text-muted)]">
              <div className="font-medium text-[var(--arc-text)]">
                {selectedContact.designation} {selectedContact.company ? `@ ${selectedContact.company}` : ''}
              </div>
              {selectedContact.how_we_met && <div>Met via: {selectedContact.how_we_met}</div>}
              <div className="flex flex-wrap gap-3 pt-1">
                {selectedContact.email && (
                  <a href={`mailto:${selectedContact.email}`} className="inline-flex items-center gap-1 text-[var(--arc-accent-text)] hover:underline">
                    <Mail className="h-3.5 w-3.5" /> {selectedContact.email}
                  </a>
                )}
                {selectedContact.phone && (
                  <span className="inline-flex items-center gap-1">
                    <Phone className="h-3.5 w-3.5" /> {selectedContact.phone}
                  </span>
                )}
                {selectedContact.linkedin_url && (
                  <a href={selectedContact.linkedin_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[var(--arc-accent-text)] hover:underline">
                    <ExternalLink className="h-3.5 w-3.5" /> LinkedIn
                  </a>
                )}
              </div>
            </div>

            {selectedContact.linkedEpisodes.length > 0 && (
              <div className="rounded-xl bg-[var(--arc-surface-muted)] p-3 text-xs">
                <div className="font-semibold mb-1">Linked Startup Diaries Episodes</div>
                {selectedContact.linkedEpisodes.map((ep) => (
                  <div key={ep.id}>
                    • {ep.title} ({ep.stage})
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={handleAddInteraction} className="space-y-2.5 border-t border-[var(--arc-border)] pt-3">
              <div className="text-xs font-semibold">Log Interaction</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Select
                  value={intType}
                  onChange={(e) => setIntType(e.target.value as InteractionType)}
                >
                  <option value="meeting">Meeting</option>
                  <option value="call">Call</option>
                  <option value="message">Message</option>
                  <option value="email">Email</option>
                  <option value="event">Event</option>
                  <option value="startup_visit">Startup Visit</option>
                  <option value="other">Other</option>
                </Select>
                <Input
                  type="date"
                  value={intFollowUp}
                  onChange={(e) => setIntFollowUp(e.target.value)}
                  aria-label="Next follow-up date"
                />
              </div>
              <Textarea
                rows={2}
                value={intSummary}
                onChange={(e) => setIntSummary(e.target.value)}
                placeholder="Key takeaways from this conversation..."
                required
              />
              <Button type="submit" size="sm">
                Save Interaction
              </Button>
            </form>

            <div className="space-y-2 border-t border-[var(--arc-border)] pt-3">
              <div className="text-xs font-semibold">Interaction History</div>
              {selectedContact.interactions.length === 0 ? (
                <p className="text-xs text-[var(--arc-text-muted)]">No interactions logged yet.</p>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {selectedContact.interactions.map((int) => (
                    <div
                      key={int.id}
                      className="rounded-xl bg-[var(--arc-surface-muted)]/60 p-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between font-medium">
                        <span className="capitalize">{int.type.replace('_', ' ')}</span>
                        <span className="text-[var(--arc-text-muted)]">
                          {int.interaction_date.slice(0, 10)}
                        </span>
                      </div>
                      <p className="mt-1 text-[var(--arc-text-muted)]">{int.summary}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-between pt-2 border-t border-[var(--arc-border)]">
              <Button
                size="sm"
                variant="danger"
                onClick={async () => {
                  await fetch(`/api/contacts/${selectedContact.id}`, { method: 'DELETE' });
                  setSelectedContactId(null);
                  await loadData();
                }}
              >
                <Trash2 className="h-4 w-4" /> Delete Contact
              </Button>
              <Button size="sm" onClick={() => setSelectedContactId(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
