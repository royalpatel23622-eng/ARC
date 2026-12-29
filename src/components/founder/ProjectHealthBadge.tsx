'use client';

import React from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  PauseCircle,
  ShieldCheck,
} from 'lucide-react';
import { cn } from '@/components/ui/Primitives';
import type { ProjectHealthStatus } from '@/lib/domain/project-intelligence';

const STATUS_CONFIG: Record<
  ProjectHealthStatus,
  {
    label: string;
    className: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  needs_attention: {
    label: 'Needs attention',
    className:
      'border-red-500/35 bg-red-500/10 text-red-700 dark:text-red-300',
    icon: AlertOctagon,
  },
  at_risk: {
    label: 'At risk',
    className:
      'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300',
    icon: AlertTriangle,
  },
  no_alerts: {
    label: 'No alerts',
    className:
      'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
    icon: ShieldCheck,
  },
  insufficient_data: {
    label: 'Insufficient data',
    className:
      'border-[var(--arc-border-strong)]/60 bg-[var(--arc-surface-muted)] text-[var(--arc-text-secondary)]',
    icon: HelpCircle,
  },
  on_hold: {
    label: 'On hold',
    className:
      'border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-[var(--arc-text-muted)]',
    icon: PauseCircle,
  },
  completed: {
    label: 'Completed',
    className:
      'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
    icon: CheckCircle2,
  },
};

export function ProjectHealthBadge({
  status,
  compact = false,
  title,
}: {
  status: ProjectHealthStatus;
  compact?: boolean;
  title?: string;
}) {
  const cfg = STATUS_CONFIG[status] || STATUS_CONFIG.insufficient_data;
  const Icon = cfg.icon;
  return (
    <span
      title={title || cfg.label}
      className={cn(
        'inline-flex items-center gap-1 rounded-full border font-semibold whitespace-nowrap',
        compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]',
        cfg.className
      )}
    >
      <Icon className={compact ? 'h-3 w-3 shrink-0' : 'h-3.5 w-3.5 shrink-0'} />
      <span>{cfg.label}</span>
    </span>
  );
}
