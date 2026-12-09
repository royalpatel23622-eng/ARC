'use client';

import React from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Loader2, X } from 'lucide-react';

export function cn(...inputs: Array<string | undefined | null | false>) {
  return twMerge(clsx(inputs));
}

export function Card({
  children,
  className,
  interactive = false,
}: {
  children: React.ReactNode;
  className?: string;
  interactive?: boolean;
}) {
  return (
    <section
      className={cn(
        'arc-card p-4 sm:p-5',
        interactive && 'arc-card-interactive',
        className
      )}
    >
      {children}
    </section>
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
      'bg-gradient-to-r from-[#3C4D3E] to-[#527553] text-[#FFF3E7] hover:from-[#2F3D31] hover:to-[#446345] shadow-sm shadow-[#3C4D3E]/25 hover:shadow-md hover:shadow-[#527553]/30',
    secondary:
      'bg-[var(--arc-surface)] text-[var(--arc-text)] hover:bg-[var(--arc-surface-muted)] border border-[var(--arc-border)] backdrop-blur-md shadow-[inset_0_1px_0_var(--arc-specular)]',
    ghost:
      'text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-muted)] hover:text-[var(--arc-text)]',
    danger:
      'bg-gradient-to-r from-rose-700 to-rose-600 text-white hover:from-rose-800 hover:to-rose-700 shadow-sm shadow-rose-700/20',
  };

  const sizes = {
    sm: 'min-h-[38px] px-3 py-1.5 text-xs rounded-full',
    md: 'min-h-[44px] px-4 py-2 text-sm rounded-2xl',
    lg: 'min-h-[48px] px-5 py-2.5 text-base rounded-2xl',
  };

  return (
    <button
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-2 font-medium transition-all duration-200 hover:-translate-y-[1px] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#527553] disabled:opacity-50 disabled:pointer-events-none cursor-pointer',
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
  className,
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'blue' | 'green' | 'amber' | 'red';
  className?: string;
}) {
  const tones = {
    neutral:
      'bg-[#EECAC1]/30 text-[#3C4D3E] dark:bg-[#EECAC1]/12 dark:text-[#FFF3E7] border border-[#EECAC1]/60 dark:border-[#EECAC1]/25',
    blue: 'bg-[#527553]/15 text-[#3C4D3E] dark:bg-[#527553]/30 dark:text-[#FFF3E7] border border-[#527553]/30',
    green:
      'bg-emerald-500/12 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200 border border-emerald-500/25',
    amber:
      'bg-[#EECAC1]/45 text-[#5A342B] dark:bg-[#EECAC1]/20 dark:text-[#EECAC1] border border-[#EECAC1]/70 dark:border-[#EECAC1]/30',
    red: 'bg-rose-500/12 text-rose-700 dark:bg-rose-500/20 dark:text-rose-200 border border-rose-500/25',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium backdrop-blur-xs',
        tones[tone],
        className
      )}
    >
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
        'w-full min-h-[44px] rounded-2xl border border-[var(--arc-border)] bg-white/75 dark:bg-[#19221B]/80 backdrop-blur-md px-3.5 py-2 text-sm text-[var(--arc-text)] placeholder:text-[var(--arc-text-muted)]/70 transition-colors focus:border-[#527553] focus:outline-none focus:ring-2 focus:ring-[#527553]/25',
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
        'w-full min-h-[44px] rounded-2xl border border-[var(--arc-border)] bg-white/75 dark:bg-[#19221B]/80 backdrop-blur-md px-3 py-2 text-sm text-[var(--arc-text)] transition-colors focus:border-[#527553] focus:outline-none focus:ring-2 focus:ring-[#527553]/25',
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
        'w-full rounded-2xl border border-[var(--arc-border)] bg-white/75 dark:bg-[#19221B]/80 backdrop-blur-md px-3.5 py-2.5 text-sm text-[var(--arc-text)] placeholder:text-[var(--arc-text-muted)]/70 transition-colors focus:border-[#527553] focus:outline-none focus:ring-2 focus:ring-[#527553]/25',
        className
      )}
      {...props}
    />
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
    <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-[var(--arc-border)] bg-[var(--arc-surface-muted)]/50 px-4 py-8 text-center backdrop-blur-xs">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#527553]/15 text-[#3C4D3E] dark:text-[#EECAC1] border border-[#527553]/25">
        {icon}
      </div>
      <h3 className="text-sm font-semibold text-[var(--arc-text)]">{title}</h3>
      <p className="mt-1 max-w-sm text-xs text-[var(--arc-text-muted)]">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LoadingCards({ count = 3 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="arc-card h-36 animate-pulse p-4"
        >
          <div className="h-4 w-1/3 rounded-lg bg-[#EECAC1]/40 dark:bg-[#3C4D3E]/50" />
          <div className="mt-3 h-3 w-3/4 rounded-lg bg-[#EECAC1]/25 dark:bg-[#3C4D3E]/35" />
          <div className="mt-2 h-3 w-1/2 rounded-lg bg-[#EECAC1]/25 dark:bg-[#3C4D3E]/35" />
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
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#121813]/60 backdrop-blur-md p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="arc-modal-enter w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-[var(--arc-border)] bg-[#FFF8F1]/95 dark:bg-[#19221B]/95 backdrop-blur-2xl p-5 sm:p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[var(--arc-text)]">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-muted)] cursor-pointer transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
