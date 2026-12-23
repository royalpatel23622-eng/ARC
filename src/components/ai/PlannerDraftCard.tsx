'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { Badge, Button } from '@/components/ui/Primitives';
import type { PlannerDraftRecord, SavedPlanManifest } from '@/lib/planner/spec';

interface PlannerDraftCardProps {
  draft: PlannerDraftRecord | null;
  savedPlans: SavedPlanManifest[];
  busy: boolean;
  onAction: (
    action: 'approve' | 'undo' | 'replan' | 'discard' | 'refresh_conflicts',
    planId: string,
    options?: { allowWithDefaults?: boolean }
  ) => Promise<void>;
}

function formatHours(minutes: number): string {
  const hrs = minutes / 60;
  return Number.isInteger(hrs) ? `${hrs}h` : `${hrs.toFixed(1)}h`;
}

export function PlannerDraftCard({
  draft,
  savedPlans,
  busy,
  onAction,
}: PlannerDraftCardProps) {
  const [expandedDay, setExpandedDay] = useState<string | null>(null);
  const [showAllDays, setShowAllDays] = useState(false);

  const visibleSaved = savedPlans.filter((p) => p.status !== 'undone').slice(0, 3);
  if (!draft && visibleSaved.length === 0) return null;

  const daysToRender = draft
    ? showAllDays
      ? draft.expanded.days
      : draft.expanded.days.slice(0, 7)
    : [];

  return (
    <div className="space-y-3 pt-2">
      {draft && (
        <div className="w-full rounded-2xl border border-[var(--arc-accent)]/45 bg-[var(--arc-surface)] p-4 sm:p-5 text-[var(--arc-text)] space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="arc-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--arc-accent-text)]">
                  Planner Mode Draft
                </span>
                <Badge
                  tone={
                    draft.status === 'ready'
                      ? 'green'
                      : draft.status === 'partially_failed'
                        ? 'red'
                        : 'amber'
                  }
                >
                  {draft.status === 'needs_clarification'
                    ? 'Needs clarification'
                    : draft.status === 'partially_failed'
                      ? 'Partial save â€” retry safe'
                      : 'Ready to approve'}
                </Badge>
              </div>
              <h3 className="text-base font-semibold break-words">{draft.expanded.title}</h3>
              <p className="text-xs text-[var(--arc-text-muted)] flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
                  {draft.expanded.date_range.start_date} â†’ {draft.expanded.date_range.end_date} (
                  {draft.expanded.total_days} days, {draft.expanded.timezone})
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
                  avg {formatHours(draft.expanded.stats.avg_daily_minutes)}/day (
                  {formatHours(draft.expanded.stats.min_daily_minutes)}â€“
                  {formatHours(draft.expanded.stats.max_daily_minutes)})
                </span>
              </p>
            </div>
          </div>

          {/* Summary KPI Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-2.5">
              <div className="text-[var(--arc-text-muted)] text-[10px] uppercase tracking-wider">Tasks</div>
              <div className="text-base font-semibold">{draft.expanded.stats.total_tasks}</div>
            </div>
            <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-2.5">
              <div className="text-[var(--arc-text-muted)] text-[10px] uppercase tracking-wider">Revisions</div>
              <div className="text-base font-semibold">{draft.expanded.stats.total_revisions}</div>
            </div>
            <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-2.5">
              <div className="text-[var(--arc-text-muted)] text-[10px] uppercase tracking-wider">Planned Mocks</div>
              <div className="text-base font-semibold">{draft.expanded.stats.planned_mocks}</div>
            </div>
            <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-2.5">
              <div className="text-[var(--arc-text-muted)] text-[10px] uppercase tracking-wider">Conflicts</div>
              <div
                className={`text-base font-semibold ${
                  draft.conflicts.length > 0 ? 'text-[#FBBF24]' : 'text-[#6EE7B7]'
                }`}
              >
                {draft.conflicts.length}
              </div>
            </div>
          </div>

          {/* Constraints / Unsupported items */}
          {(draft.expanded.daily_study_goal_minutes ||
            draft.expanded.constraints.no_new_chapters_from ||
            draft.expanded.skipped_chapters.length > 0) && (
            <div className="flex flex-wrap gap-2 text-[11px] text-[var(--arc-text-secondary)]">
              {draft.expanded.daily_study_goal_minutes && (
                <span className="rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2.5 py-0.5">
                  Daily goal: {draft.expanded.daily_study_goal_minutes} min
                </span>
              )}
              {draft.expanded.constraints.no_new_chapters_from && (
                <span className="rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2.5 py-0.5">
                  No new chapters from {draft.expanded.constraints.no_new_chapters_from}
                </span>
              )}
              {draft.expanded.skipped_chapters.length > 0 && (
                <span className="rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2.5 py-0.5">
                  Skipped chapters: {draft.expanded.skipped_chapters.length}
                </span>
              )}
            </div>
          )}

          {draft.expanded.unsupported_items.length > 0 && (
            <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 space-y-1 text-xs text-[var(--arc-text-secondary)]">
              <div className="font-semibold text-[var(--arc-text-secondary)]">Notes / Cannot be auto-stored</div>
              <ul className="list-disc pl-4 space-y-0.5">
                {draft.expanded.unsupported_items.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Open clarification questions */}
          {draft.open_questions.length > 0 && (
            <div className="rounded-xl border border-[#D99B26]/50 bg-[#D99B26]/10 p-3 space-y-1.5 text-xs text-[#FDE68A]">
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                Reply in chat to answer this checklist (draft is saved across reloads)
              </div>
              <ol className="list-decimal pl-4 space-y-1 text-[#FEF3C7]">
                {draft.open_questions.map((q) => (
                  <li key={q.id}>
                    {q.question}
                    {q.options.length > 0 && (
                      <span className="text-[#FCD34D]"> ({q.options.join(' / ')})</span>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          )}

          {/* Conflicts */}
          {draft.conflicts.length > 0 && (
            <div className="rounded-xl border border-[#D99B26]/45 bg-[#1F1A12] p-3 space-y-1.5 text-xs">
              <div className="font-semibold text-[#FCD34D] flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                {draft.conflicts.length} scheduling conflict(s) detected
              </div>
              <ul className="space-y-1 max-h-36 overflow-y-auto text-[var(--arc-text-secondary)]">
                {draft.conflicts.slice(0, 12).map((c, idx) => (
                  <li key={idx} className="leading-snug">
                    <span className="arc-mono text-[10px] text-[#FCD34D]">{c.date}</span>{' '}
                    {c.time_range ? `(${c.time_range}) ` : ''}
                    <strong>{c.kind.replace('_', ' ')}</strong>: &ldquo;{c.planned_title}&rdquo; vs
                    &ldquo;{c.existing_title}&rdquo;
                  </li>
                ))}
                {draft.conflicts.length > 12 && (
                  <li className="text-[var(--arc-text-muted)]">...and {draft.conflicts.length - 12} more</li>
                )}
              </ul>
            </div>
          )}

          {/* Blocking validation errors */}
          {draft.expanded.validation_errors.length > 0 && (
            <div className="rounded-xl border border-[#D14949]/50 bg-[#D14949]/15 p-3 space-y-1 text-xs text-[#FCA5A5]">
              <div className="font-semibold">Blocking schedule overlaps (must be fixed before approval)</div>
              <ul className="list-disc pl-4 space-y-0.5">
                {draft.expanded.validation_errors.slice(0, 8).map((err, idx) => (
                  <li key={idx}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Expandable day-by-day preview */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="arc-mono text-[10px] uppercase tracking-wider text-[var(--arc-text-muted)]">
                Day-by-Day Preview ({draft.expanded.days.length} days)
              </span>
              {draft.expanded.days.length > 7 && (
                <button
                  type="button"
                  onClick={() => setShowAllDays((v) => !v)}
                  className="text-[11px] font-medium text-[var(--arc-accent-text)] hover:underline cursor-pointer"
                >
                  {showAllDays ? 'Show first 7 days' : `Show all ${draft.expanded.days.length} days`}
                </button>
              )}
            </div>
            <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
              {daysToRender.map((day) => {
                const isOpen = expandedDay === day.date;
                return (
                  <div
                    key={day.date}
                    className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedDay(isOpen ? null : day.date)}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-[var(--arc-surface-muted)] cursor-pointer"
                    >
                      <span className="flex items-center gap-2 font-medium min-w-0">
                        {isOpen ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--arc-accent-text)]" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--arc-text-muted)]" />
                        )}
                        <span className="arc-mono">{day.date}</span>
                        <span className="text-[var(--arc-text-muted)]">{day.weekday}</span>
                      </span>
                      <span className="text-[11px] text-[var(--arc-text-secondary)] shrink-0">
                        {day.tasks.length} task{day.tasks.length === 1 ? '' : 's'}
                        {day.revisions.length > 0 ? ` Â· ${day.revisions.length} rev` : ''} Â·{' '}
                        {formatHours(day.total_minutes)}
                      </span>
                    </button>
                    {isOpen && (
                      <div className="border-t border-[var(--arc-border)] px-3 py-2.5 space-y-2 text-xs bg-[var(--arc-bg)]">
                        {day.tasks.length === 0 && day.revisions.length === 0 && (
                          <div className="text-[var(--arc-text-muted)]">Rest / no scheduled blocks.</div>
                        )}
                        {day.tasks.map((t) => (
                          <div key={t.key} className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span className="arc-mono text-[10px] text-[var(--arc-accent-text)] mr-2">
                                {t.start_time || '--:--'}â€“{t.end_time || '--:--'}
                              </span>
                              <span className="break-words">{t.title}</span>
                              {t.is_planned_mock && (
                                <span className="ml-1.5 rounded bg-[#FF6D1F]/20 px-1.5 py-0.5 text-[10px] text-[#FF8C4C]">
                                  planned mock
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] text-[var(--arc-text-muted)] shrink-0">
                              {t.estimated_minutes}m
                            </span>
                          </div>
                        ))}
                        {day.revisions.length > 0 && (
                          <div className="pt-1 border-t border-[var(--arc-border)] space-y-1">
                            <div className="text-[10px] uppercase tracking-wider text-[#6EE7B7]">
                              Spaced Revisions Due
                            </div>
                            {day.revisions.map((r) => (
                              <div key={r.key} className="text-[var(--arc-text-secondary)]">
                                â€¢ {r.title}
                              </div>
                            ))}
                          </div>
                        )}
                        {day.warnings.length > 0 && (
                          <div className="text-[11px] text-[#FCD34D]">
                            {day.warnings.join(' ')}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              size="sm"
              variant="primary"
              disabled={
                busy ||
                draft.expanded.validation_errors.length > 0 ||
                draft.open_questions.length > 0
              }
              onClick={() => void onAction('approve', draft.plan_id)}
            >
              <Check className="h-3.5 w-3.5" />
              {draft.status === 'partially_failed' ? 'Retry failed items' : 'Approve plan'}
            </Button>
            {draft.open_questions.length > 0 && draft.expanded.validation_errors.length === 0 && (
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void onAction('approve', draft.plan_id, { allowWithDefaults: true })
                }
                className="bg-[var(--arc-surface-elevated)] text-[var(--arc-text)] border-[var(--arc-border-strong)]"
              >
                Approve with defaults
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => void onAction('refresh_conflicts', draft.plan_id)}
              className="bg-[var(--arc-surface-elevated)] text-[var(--arc-text)] border-[var(--arc-border-strong)]"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Check conflicts
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => void onAction('discard', draft.plan_id)}
              className="bg-[var(--arc-surface-elevated)] text-[#FCA5A5] border-[var(--arc-border-strong)]"
            >
              <Trash2 className="h-3.5 w-3.5" /> Discard draft
            </Button>
          </div>
          <p className="text-[11px] text-[var(--arc-text-muted)]">
            Nothing is written to ARC before you click <strong>Approve plan</strong>. To request
            changes, reply directly in chat.
          </p>
        </div>
      )}

      {/* Saved plan management (Undo / Replan / Retry) */}
      {visibleSaved.length > 0 && (
        <div className="space-y-2">
          {visibleSaved.map((plan) => (
            <div
              key={plan.plan_id}
              className="rounded-2xl border border-[var(--arc-success)]/40 bg-[var(--arc-success-soft)] px-4 py-3 text-xs text-[var(--arc-text)] flex flex-wrap items-center justify-between gap-2"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="font-semibold break-words flex items-center gap-2">
                  <span>{plan.title}</span>
                  <Badge tone={plan.status === 'partial' ? 'red' : 'green'}>
                    {plan.status === 'partial' ? 'Partial' : 'Saved'}
                  </Badge>
                </div>
                <div className="text-[11px] text-[var(--arc-text-muted)]">
                  {plan.date_range.start_date} â†’ {plan.date_range.end_date} Â· verified{' '}
                  {plan.verified_readback.tasks_present} tasks,{' '}
                  {plan.verified_readback.revisions_present} revisions
                  {plan.failed_items.length > 0
                    ? ` Â· ${plan.failed_items.length} failed`
                    : ''}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {plan.status === 'partial' && (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy}
                    onClick={() => void onAction('approve', plan.plan_id)}
                  >
                    <RefreshCw className="h-3 w-3" /> Retry failed
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void onAction('replan', plan.plan_id)}
                  className="bg-[var(--arc-surface-elevated)] text-[var(--arc-text)] border-[var(--arc-border)]"
                >
                  <Calendar className="h-3 w-3" /> Replan unfinished work
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void onAction('undo', plan.plan_id)}
                  className="bg-[var(--arc-surface-elevated)] text-[#FCA5A5] border-[var(--arc-border)]"
                >
                  <RotateCcw className="h-3 w-3" /> Undo plan
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
