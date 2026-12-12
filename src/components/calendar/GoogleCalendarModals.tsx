'use client';

import React, { useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  Check,
  Clock,
  ExternalLink,
  MapPin,
  Pencil,
  Repeat,
  ShieldAlert,
  Trash2,
  Users,
} from 'lucide-react';
import { Badge, Button, Input, Modal, Select, Textarea } from '@/components/ui/Primitives';
import type { GoogleCalendarAttendee, GoogleCalendarRecord } from '@/lib/types';

export interface GoogleCalendarUiEvent {
  occurrenceId: string;
  eventRecordId: string;
  googleCalendarId: string;
  googleEventId: string;
  summary: string;
  description: string;
  location: string;
  htmlLink: string;
  status: 'confirmed' | 'tentative' | 'cancelled';
  isAllDay: boolean;
  isRecurring: boolean;
  startAt: string | null;
  endAt: string | null;
  startDate: string;
  endDate: string;
  startHour: number;
  startMinute: number;
  timeLabel: string;
  endTimeLabel: string | null;
  eventTimeZone: string;
  etag: string;
  attendees: GoogleCalendarAttendee[];
  organizerEmail: string;
  organizerDisplayName: string;
  sourceAttribution: string;
  calendarName?: string;
}

export type GoogleCalendarDraftInput = {
  mode: 'create' | 'edit';
  eventRecordId?: string;
  expectedEtag?: string;
  calendarId: string;
  summary: string;
  description: string;
  location: string;
  isAllDay: boolean;
  startDate: string;
  endDate: string;
  startTime: string;
  durationMinutes: number;
  timeZone: string;
  attendeesText?: string;
  requestId: string;
  originalSummary?: string;
  originalStartDate?: string;
  originalTimeLabel?: string;
};

interface GoogleCalendarModalsProps {
  selectedEvent: GoogleCalendarUiEvent | null;
  onCloseDetail: () => void;
  draft: (GoogleCalendarDraftInput & { initialPreview?: boolean }) | null;
  onUpdateDraft: (next: (GoogleCalendarDraftInput & { initialPreview?: boolean }) | null) => void;
  deleteTarget: GoogleCalendarUiEvent | null;
  onRequestDelete: (ev: GoogleCalendarUiEvent) => void;
  onCloseDelete: () => void;
  calendars: GoogleCalendarRecord[];
  writeGranted: boolean;
  timeZone: string;
  onSuccess: () => Promise<void> | void;
  onError: (msg: string) => void;
}

function makeDraftRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `arc-ui-${crypto.randomUUID()}`;
  }
  return `arc-ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function buildEditDraftFromEvent(
  ev: GoogleCalendarUiEvent,
  fallbackTz: string,
  overrideStartDate?: string
): GoogleCalendarDraftInput {
  const startTime = `${String(ev.startHour).padStart(2, '0')}:${String(ev.startMinute).padStart(2, '0')}`;
  let durationMinutes = 60;
  if (ev.startAt && ev.endAt) {
    const diff = Math.round((Date.parse(ev.endAt) - Date.parse(ev.startAt)) / 60_000);
    if (diff >= 5 && diff <= 1440) durationMinutes = diff;
  }
  return {
    mode: 'edit',
    eventRecordId: ev.eventRecordId,
    expectedEtag: ev.etag || undefined,
    calendarId: ev.googleCalendarId || 'primary',
    summary: ev.summary,
    description: ev.description || '',
    location: ev.location || '',
    isAllDay: ev.isAllDay,
    startDate: overrideStartDate || ev.startDate,
    endDate: overrideStartDate || ev.endDate,
    startTime,
    durationMinutes,
    timeZone: ev.eventTimeZone || fallbackTz || 'Asia/Kolkata',
    attendeesText: (ev.attendees || [])
      .map((a) => a.email)
      .filter(Boolean)
      .join(', '),
    requestId: makeDraftRequestId(),
    originalSummary: ev.summary,
    originalStartDate: ev.startDate,
    originalTimeLabel: ev.timeLabel,
  };
}

function parseAttendeeEmailsText(raw?: string): string[] | undefined {
  if (!raw || !raw.trim()) return undefined;
  const list = raw
    .split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
  return list.length > 0 ? Array.from(new Set(list)).slice(0, 30) : undefined;
}

export function GoogleCalendarModals({
  selectedEvent,
  onCloseDetail,
  draft,
  onUpdateDraft,
  deleteTarget,
  onRequestDelete,
  onCloseDelete,
  calendars,
  writeGranted,
  timeZone,
  onSuccess,
  onError,
}: GoogleCalendarModalsProps) {
  const [previewStep, setPreviewStep] = useState(false);
  const effectivePreview = Boolean(draft && (previewStep || draft.initialPreview));
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const selectedCalName = useMemo(() => {
    if (!draft) return 'Primary Calendar';
    const m = calendars.find((c) => c.google_calendar_id === draft.calendarId);
    return m?.summary || draft.calendarId;
  }, [calendars, draft]);

  const handleConfirmSave = async () => {
    if (!draft || submitting) return;
    setSubmitting(true);
    try {
      if (draft.mode === 'create') {
        const res = await fetch('/api/integrations/google/calendar/events', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            approved: true,
            calendarId: draft.calendarId,
            summary: draft.summary.trim(),
            description: draft.description,
            location: draft.location,
            isAllDay: draft.isAllDay,
            startDate: draft.startDate,
            endDate: draft.isAllDay ? draft.endDate || draft.startDate : undefined,
            startTime: draft.isAllDay ? undefined : draft.startTime,
            durationMinutes: draft.isAllDay ? undefined : draft.durationMinutes,
            timeZone: draft.timeZone || timeZone,
            attendees: parseAttendeeEmailsText(draft.attendeesText),
            requestId: draft.requestId,
            sourceAttribution: 'arc_ui',
          }),
        });
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          onError(json.error || 'Could not create Google Calendar event.');
          return;
        }
      } else if (draft.eventRecordId) {
        const res = await fetch(
          `/api/integrations/google/calendar/events/${encodeURIComponent(draft.eventRecordId)}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              approved: true,
              summary: draft.summary.trim(),
              description: draft.description,
              location: draft.location,
              isAllDay: draft.isAllDay,
              startDate: draft.startDate,
              endDate: draft.isAllDay ? draft.endDate || draft.startDate : undefined,
              startTime: draft.isAllDay ? undefined : draft.startTime,
              durationMinutes: draft.isAllDay ? undefined : draft.durationMinutes,
              timeZone: draft.timeZone || timeZone,
              ...(draft.attendeesText !== undefined
                ? { attendees: parseAttendeeEmailsText(draft.attendeesText) || [] }
                : {}),
              expectedEtag: draft.expectedEtag,
            }),
          }
        );
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          onError(json.error || 'Could not update Google Calendar event.');
          return;
        }
      }
      setPreviewStep(false);
      onUpdateDraft(null);
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      await onSuccess();
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(
        `/api/integrations/google/calendar/events/${encodeURIComponent(deleteTarget.eventRecordId)}`,
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ approved: true }),
        }
      );
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onError(json.error || 'Failed to delete Google Calendar event.');
        return;
      }
      onCloseDelete();
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      await onSuccess();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      {/* 1. Event Detail Modal */}
      <Modal
        open={Boolean(selectedEvent)}
        onClose={onCloseDetail}
        title={selectedEvent?.summary || 'Google Calendar Event'}
      >
        {selectedEvent && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="blue">Google Calendar</Badge>
              <Badge tone={selectedEvent.status === 'tentative' ? 'amber' : 'green'}>
                {selectedEvent.status}
              </Badge>
              {selectedEvent.isRecurring && (
                <Badge tone="neutral">
                  <Repeat className="mr-1 inline h-3 w-3" /> Recurring
                </Badge>
              )}
              {selectedEvent.calendarName && (
                <Badge tone="neutral">{selectedEvent.calendarName}</Badge>
              )}
            </div>

            <div className="space-y-2 rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 text-xs">
              <div className="flex items-center gap-2 text-[var(--arc-text)]">
                <CalendarIcon className="h-3.5 w-3.5 text-[var(--arc-accent-text)] shrink-0" />
                <span>
                  {selectedEvent.startDate}
                  {selectedEvent.endDate > selectedEvent.startDate
                    ? ` – ${selectedEvent.endDate}`
                    : ''}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[var(--arc-text-secondary)]">
                <Clock className="h-3.5 w-3.5 text-[var(--arc-accent-text)] shrink-0" />
                <span>
                  {selectedEvent.timeLabel} · {selectedEvent.eventTimeZone}
                </span>
              </div>
              {selectedEvent.location && (
                <div className="flex items-center gap-2 text-[var(--arc-text-secondary)]">
                  <MapPin className="h-3.5 w-3.5 text-[var(--arc-accent-text)] shrink-0" />
                  <span className="break-words">{selectedEvent.location}</span>
                </div>
              )}
            </div>

            {selectedEvent.description && (
              <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface)] p-3 text-xs leading-relaxed text-[var(--arc-text-secondary)] whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                {selectedEvent.description}
              </div>
            )}

            {selectedEvent.attendees.length > 0 && (
              <div className="space-y-1.5">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-[var(--arc-text)]">
                  <Users className="h-3.5 w-3.5" /> Attendees ({selectedEvent.attendees.length})
                </p>
                <div className="max-h-32 overflow-y-auto space-y-1 rounded-xl border border-[var(--arc-border)] p-2">
                  {selectedEvent.attendees.map((att, idx) => (
                    <div
                      key={`${att.email}-${idx}`}
                      className="flex items-center justify-between gap-2 text-[11px]"
                    >
                      <span className="truncate text-[var(--arc-text)]">
                        {att.displayName || att.email}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--arc-text-muted)] shrink-0">
                        {att.responseStatus || 'invited'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--arc-border)] pt-3">
              {selectedEvent.htmlLink ? (
                <a
                  href={selectedEvent.htmlLink}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--arc-accent-text)] hover:underline"
                >
                  Open in Google Calendar <ExternalLink className="h-3 w-3" />
                </a>
              ) : (
                <span className="text-[11px] text-[var(--arc-text-muted)]">
                  Source: {selectedEvent.sourceAttribution}
                </span>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!writeGranted}
                  onClick={() => {
                    onUpdateDraft(buildEditDraftFromEvent(selectedEvent, timeZone));
                    setPreviewStep(false);
                    onCloseDetail();
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" /> Edit
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={!writeGranted}
                  onClick={() => {
                    const target = selectedEvent;
                    onCloseDetail();
                    onRequestDelete(target);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </Button>
              </div>
            </div>

            {!writeGranted && (
              <p className="text-[11px] text-[var(--arc-warning)]">
                Calendar write permission (`calendar.events`) is required before editing or deleting
                events on Google Calendar.
              </p>
            )}
          </div>
        )}
      </Modal>

      {/* 2. Create / Edit Modal with Mandatory Approval Preview */}
      <Modal
        open={Boolean(draft)}
        onClose={() => {
          setPreviewStep(false);
          onUpdateDraft(null);
        }}
        title={
          draft?.mode === 'edit'
            ? effectivePreview
              ? 'Approve Google Calendar Update'
              : 'Edit Google Calendar Event'
            : effectivePreview
              ? 'Approve New Google Calendar Event'
              : 'Schedule Google Calendar Event'
        }
      >
        {draft && !effectivePreview && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.summary.trim() || !draft.startDate) return;
              setPreviewStep(true);
            }}
            className="space-y-3"
          >
            <div>
              <label className="text-xs font-medium block mb-1">Event Title</label>
              <Input
                value={draft.summary}
                onChange={(e) => onUpdateDraft({ ...draft, summary: e.target.value })}
                placeholder="e.g., LeadSense Demo Call"
                required
              />
            </div>

            {draft.mode === 'create' && calendars.length > 0 && (
              <div>
                <label className="text-xs font-medium block mb-1">Calendar</label>
                <Select
                  value={draft.calendarId}
                  onChange={(e) => onUpdateDraft({ ...draft, calendarId: e.target.value })}
                >
                  {calendars.map((c) => (
                    <option key={c.id} value={c.google_calendar_id}>
                      {c.summary} {c.is_primary ? '(Primary)' : ''}
                    </option>
                  ))}
                </Select>
              </div>
            )}

            <div className="flex items-center gap-2">
              <input
                id="arc-gcal-allday"
                type="checkbox"
                checked={draft.isAllDay}
                onChange={(e) => onUpdateDraft({ ...draft, isAllDay: e.target.checked })}
                className="h-4 w-4 accent-[var(--arc-accent)]"
              />
              <label htmlFor="arc-gcal-allday" className="text-xs font-medium cursor-pointer">
                All-day event
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium block mb-1">Start Date</label>
                <Input
                  type="date"
                  value={draft.startDate}
                  onChange={(e) => onUpdateDraft({ ...draft, startDate: e.target.value })}
                  required
                />
              </div>
              {draft.isAllDay ? (
                <div>
                  <label className="text-xs font-medium block mb-1">End Date</label>
                  <Input
                    type="date"
                    value={draft.endDate || draft.startDate}
                    onChange={(e) => onUpdateDraft({ ...draft, endDate: e.target.value })}
                    required
                  />
                </div>
              ) : (
                <div>
                  <label className="text-xs font-medium block mb-1">
                    Start Time ({draft.timeZone})
                  </label>
                  <Input
                    type="time"
                    value={draft.startTime}
                    onChange={(e) => onUpdateDraft({ ...draft, startTime: e.target.value })}
                    required
                  />
                </div>
              )}
            </div>

            {!draft.isAllDay && (
              <div>
                <label className="text-xs font-medium block mb-1">Duration (minutes)</label>
                <Select
                  value={String(draft.durationMinutes)}
                  onChange={(e) =>
                    onUpdateDraft({ ...draft, durationMinutes: Number(e.target.value) || 60 })
                  }
                >
                  <option value="30">30 minutes</option>
                  <option value="45">45 minutes</option>
                  <option value="60">1 hour</option>
                  <option value="90">1.5 hours</option>
                  <option value="120">2 hours</option>
                  <option value="180">3 hours</option>
                </Select>
              </div>
            )}

            <div>
              <label className="text-xs font-medium block mb-1">Location (optional)</label>
              <Input
                value={draft.location}
                onChange={(e) => onUpdateDraft({ ...draft, location: e.target.value })}
                placeholder="Google Meet / Office / Studio"
              />
            </div>

            <div>
              <label className="text-xs font-medium block mb-1">
                Attendees (comma-separated emails, optional)
              </label>
              <Input
                value={draft.attendeesText || ''}
                onChange={(e) => onUpdateDraft({ ...draft, attendeesText: e.target.value })}
                placeholder="vivek@example.com, team@leadsense.in"
              />
            </div>

            <div>
              <label className="text-xs font-medium block mb-1">Description (optional)</label>
              <Textarea
                rows={2}
                value={draft.description}
                onChange={(e) => onUpdateDraft({ ...draft, description: e.target.value })}
                placeholder="Agenda or notes..."
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => onUpdateDraft(null)}>
                Cancel
              </Button>
              <Button type="submit">Review &amp; Preview</Button>
            </div>
          </form>
        )}

        {draft && effectivePreview && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--arc-accent)]/40 bg-[var(--arc-surface-elevated)] p-3.5 space-y-2 text-xs">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--arc-accent-text)]">
                {draft.mode === 'edit'
                  ? 'External Google Calendar Update Preview'
                  : 'External Google Calendar Event Preview'}
              </p>
              <p className="text-sm font-semibold text-[var(--arc-text)]">{draft.summary}</p>
              <p className="text-[var(--arc-text-secondary)]">
                Calendar: <span className="font-medium">{selectedCalName}</span>
              </p>
              {draft.mode === 'edit' && draft.originalStartDate && (
                <p className="text-[var(--arc-text-muted)]">
                  Previous: {draft.originalSummary} · {draft.originalStartDate} (
                  {draft.originalTimeLabel})
                </p>
              )}
              <p className="text-[var(--arc-text)]">
                {draft.mode === 'edit' ? 'Proposed: ' : 'When: '}
                {draft.startDate}
                {draft.isAllDay
                  ? ` (All day${draft.endDate > draft.startDate ? ` through ${draft.endDate}` : ''})`
                  : ` at ${draft.startTime} (${draft.durationMinutes} mins, ${draft.timeZone})`}
              </p>
              {draft.location && <p className="text-[var(--arc-text-secondary)]">Location: {draft.location}</p>}
              {parseAttendeeEmailsText(draft.attendeesText) && (
                <p className="text-[var(--arc-text-secondary)]">
                  Attendees: {parseAttendeeEmailsText(draft.attendeesText)!.join(', ')}
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setPreviewStep(false);
                  if (draft.initialPreview) {
                    onUpdateDraft({ ...draft, initialPreview: false });
                  }
                }}
              >
                Back to Edit
              </Button>
              <Button type="button" loading={submitting} onClick={() => void handleConfirmSave()}>
                <Check className="h-3.5 w-3.5" /> Confirm &amp; Write to Google
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* 3. Delete Approval Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={onCloseDelete}
        title="Approve Google Calendar Deletion"
      >
        {deleteTarget && (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--arc-danger)]/40 bg-[var(--arc-danger-soft)] p-3 text-xs text-[var(--arc-danger)]">
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">This removes the event from your Google Calendar.</p>
                <p className="mt-1">
                  Event: <strong>{deleteTarget.summary}</strong> ({deleteTarget.startDate} ·{' '}
                  {deleteTarget.timeLabel})
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={onCloseDelete}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={deleting}
                onClick={() => void handleConfirmDelete()}
              >
                <Trash2 className="h-3.5 w-3.5" /> Confirm Delete
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
