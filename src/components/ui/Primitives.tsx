'use client';

import React from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  X,
} from 'lucide-react';

export function cn(...inputs: Array<string | undefined | null | false>) {
  return twMerge(clsx(inputs));
}

export function Card({
  children,
  className,
  interactive = false,
  accent = false,
  ...props
}: React.HTMLAttributes<HTMLElement> & {
  children: React.ReactNode;
  className?: string;
  interactive?: boolean;
  accent?: boolean;
}) {
  return (
    <section
      {...props}
      className={cn(
        accent ? 'arc-hero-accent p-4 sm:p-5' : 'arc-card p-4 sm:p-5',
        interactive && !accent && 'arc-card-interactive',
        className
      )}
    >
      {children}
    </section>
  );
}

export function CornerActionLink({
  href,
  label,
  onAccent = false,
}: {
  href: string;
  label: string;
  onAccent?: boolean;
}) {
  return (
    <Link
      href={href}
      aria-label={label}
      className={cn(
        'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors',
        onAccent
          ? 'border-[#222222]/25 bg-[#222222]/12 text-[#222222] hover:bg-[#222222]/22'
          : 'border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-[var(--arc-text-secondary)] hover:border-[var(--arc-border-strong)] hover:text-[var(--arc-text)]'
      )}
    >
      <ArrowUpRight className="h-4 w-4" />
    </Link>
  );
}

export function HatchedBar({
  percent,
  color = 'accent',
  heightClass = 'h-2.5',
}: {
  percent: number;
  color?: 'accent' | 'green' | 'amber' | 'red' | 'ink';
  heightClass?: string;
}) {
  const clamped = Math.min(100, Math.max(0, percent));
  const fillMap = {
    accent: 'bg-[var(--arc-accent)]',
    green: 'bg-[var(--arc-success)]',
    amber: 'bg-[var(--arc-warning)]',
    red: 'bg-[var(--arc-danger)]',
    ink: 'bg-[var(--arc-text)]',
  };
  return (
    <div className={cn('arc-hatched-track w-full overflow-hidden', heightClass)}>
      <div
        className={cn('h-full rounded-[2px] transition-all duration-300 ease-out', fillMap[color])}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  className,
  loading,
  disabled,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}) {
  const variants = {
    primary:
      'bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] hover:bg-[var(--arc-accent-hover)] border border-[var(--arc-accent)] font-semibold',
    secondary:
      'bg-[var(--arc-surface-elevated)] text-[var(--arc-text)] hover:border-[var(--arc-border-strong)] border border-[var(--arc-border)]',
    ghost:
      'text-[var(--arc-text-secondary)] hover:bg-[var(--arc-surface-elevated)] hover:text-[var(--arc-text)] border border-transparent',
    danger:
      'bg-[var(--arc-danger)] text-[#FAF3E1] hover:opacity-90 border border-[var(--arc-danger)]',
  };

  const sizes = {
    sm: 'min-h-[38px] px-3.5 py-1.5 text-xs rounded-full',
    md: 'min-h-[44px] px-4.5 py-2 text-sm rounded-full',
    lg: 'min-h-[48px] px-6 py-2.5 text-base rounded-full',
  };

  return (
    <button
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-2 font-medium transition-colors duration-100 active:brightness-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--arc-accent)] disabled:opacity-50 disabled:pointer-events-none cursor-pointer',
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Badge({
  children,
  tone = 'neutral',
  withStatusIcon = false,
  className,
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'accent' | 'blue' | 'green' | 'amber' | 'red';
  withStatusIcon?: boolean;
  className?: string;
}) {
  const normalized = tone === 'blue' ? 'accent' : tone;
  const tones = {
    neutral:
      'bg-[var(--arc-surface-elevated)] text-[var(--arc-text-secondary)] border border-[var(--arc-border)]',
    accent:
      'bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)] border border-[var(--arc-accent)]/35',
    green:
      'bg-[var(--arc-success-soft)] text-[var(--arc-success)] border border-[var(--arc-success)]/35',
    amber:
      'bg-[var(--arc-warning-soft)] text-[var(--arc-warning)] border border-[var(--arc-warning)]/35',
    red: 'bg-[var(--arc-danger-soft)] text-[var(--arc-danger)] border border-[var(--arc-danger)]/35',
  };

  const StatusIcon =
    normalized === 'green'
      ? CheckCircle2
      : normalized === 'amber'
      ? AlertTriangle
      : normalized === 'red'
      ? AlertCircle
      : null;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium tabular-nums',
        tones[normalized],
        className
      )}
    >
      {withStatusIcon && StatusIcon && <StatusIcon className="h-3 w-3 shrink-0" />}
      {children}
    </span>
  );
}

export function Input({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'w-full min-h-[44px] rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3.5 py-2 text-sm text-[var(--arc-text)] placeholder:text-[var(--arc-text-muted)] transition-colors focus:border-[var(--arc-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--arc-accent)]/40',
        className
      )}
      {...props}
    />
  );
}

export function Select({
  className,
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'w-full min-h-[44px] rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-2 text-sm text-[var(--arc-text)] transition-colors focus:border-[var(--arc-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--arc-accent)]/40',
        className
      )}
      {...props}
    >
      {children}
    </select>
  );
}

export function Textarea({
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'w-full rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3.5 py-2.5 text-sm text-[var(--arc-text)] placeholder:text-[var(--arc-text-muted)] transition-colors focus:border-[var(--arc-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--arc-accent)]/40',
        className
      )}
      {...props}
    />
  );
}

export function EditorialTable({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('w-full overflow-x-auto rounded-2xl border border-[var(--arc-border)]', className)}>
      <table className="arc-table">{children}</table>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--arc-border)] bg-[var(--arc-surface-elevated)]/60 px-4 py-8 text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)] border border-[var(--arc-accent)]/30">
        {icon}
      </div>
      <h3 className="font-editorial text-base font-medium text-[var(--arc-text)]">{title}</h3>
      <p className="mt-1 max-w-sm text-xs text-[var(--arc-text-secondary)] leading-relaxed">
        {description}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/**
 * Compact floating command capsule inspired by minimal floating control bars.
 */
export function FloatingCommandBar({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-2.5 py-1.5 shadow-lg',
        className
      )}
    >
      {children}
    </div>
  );
}

/**
 * Tactile monospace copy chip with crisp copy confirmation state.
 */
export function CopyChip({
  value,
  label,
  className,
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = React.useState(false);

  const handleCopy = async () => {
    await navigator.clipboard?.writeText(value).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className={cn(
        'inline-flex min-h-[34px] items-center gap-2 rounded-md border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2.5 py-1 text-xs font-mono text-[var(--arc-text-secondary)] transition-colors duration-100 hover:border-[var(--arc-border-strong)] hover:text-[var(--arc-text)] active:scale-[0.985] cursor-pointer',
        className
      )}
      aria-label={`Copy ${label || value}`}
    >
      <span className="truncate max-w-[200px]">{label || value}</span>
      {copied ? (
        <Check className="h-3.5 w-3.5 shrink-0 text-[var(--arc-success)]" />
      ) : (
        <Copy className="h-3.5 w-3.5 shrink-0 text-[var(--arc-text-muted)]" />
      )}
    </button>
  );
}

/**
 * Hairline connection status slot for future linked integrations & workflows.
 */
export function ConnectorSlot({
  name,
  detail,
  connected,
}: {
  name: string;
  detail: string;
  connected: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-2.5">
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          aria-hidden="true"
          className={cn(
            'h-2 w-2 shrink-0 rounded-full',
            connected ? 'bg-[var(--arc-success)]' : 'bg-[var(--arc-text-muted)]'
          )}
        />
        <div className="min-w-0">
          <div className="text-xs font-medium text-[var(--arc-text)] truncate">{name}</div>
          <div className="text-[11px] text-[var(--arc-text-muted)] truncate">{detail}</div>
        </div>
      </div>
      <span
        className={cn(
          'arc-mono text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded border',
          connected
            ? 'border-[var(--arc-success)]/35 bg-[var(--arc-success-soft)] text-[var(--arc-success)]'
            : 'border-[var(--arc-border)] text-[var(--arc-text-muted)]'
        )}
      >
        {connected ? 'Synced' : 'Standby'}
      </span>
    </div>
  );
}

export function LoadingCards({ count = 3 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="arc-card h-36 animate-pulse p-4">
          <div className="h-4 w-1/3 rounded bg-[var(--arc-surface-elevated)]" />
          <div className="mt-3 h-3 w-3/4 rounded bg-[var(--arc-surface-elevated)]" />
          <div className="mt-2 h-3 w-1/2 rounded bg-[var(--arc-surface-elevated)]" />
        </div>
      ))}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="arc-modal-enter w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-[24px] sm:rounded-[24px] border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] p-5 sm:p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between gap-2 border-b border-[var(--arc-border)] pb-3">
          <h2 className="font-editorial text-lg font-semibold text-[var(--arc-text)]">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--arc-text-secondary)] hover:bg-[var(--arc-surface-elevated)] cursor-pointer transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}
