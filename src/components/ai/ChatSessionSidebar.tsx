'use client';

import React, { useMemo } from 'react';
import { MessageSquare, Plus, X } from 'lucide-react';
import { cn } from '@/components/ui/Primitives';
import type { AiConversation } from '@/lib/types';

interface ChatSessionSidebarProps {
  conversations: AiConversation[];
  activeConversationId: string | null;
  desktopOpen: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectConversation: (conversationId: string) => void;
  onNewSession: () => void;
}

function groupConversationsByRecency(items: AiConversation[]): Array<{ label: string; items: AiConversation[] }> {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 86_400_000;

  const groups: Record<string, AiConversation[]> = {
    Today: [],
    Yesterday: [],
    'Last 7 Days': [],
    Earlier: [],
  };

  for (const conv of items) {
    const ts = Date.parse(conv.updated_at || conv.created_at) || 0;
    if (ts >= startOfToday) groups.Today.push(conv);
    else if (ts >= startOfToday - dayMs) groups.Yesterday.push(conv);
    else if (ts >= startOfToday - dayMs * 7) groups['Last 7 Days'].push(conv);
    else groups.Earlier.push(conv);
  }

  return Object.entries(groups)
    .filter(([, list]) => list.length > 0)
    .map(([label, list]) => ({ label, items: list }));
}

function SidebarContent({
  conversations,
  activeConversationId,
  onSelectConversation,
  onNewSession,
  onCloseMobile,
  showCloseButton,
}: {
  conversations: AiConversation[];
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onNewSession: () => void;
  onCloseMobile: () => void;
  showCloseButton?: boolean;
}) {
  const groups = useMemo(() => groupConversationsByRecency(conversations), [conversations]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--arc-border)] px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-[var(--arc-text)] truncate">History Chat</h2>
          <p className="arc-mono text-[10px] text-[var(--arc-text-muted)]">
            {conversations.length} session{conversations.length === 1 ? '' : 's'}
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              onNewSession();
              onCloseMobile();
            }}
            className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--arc-text)] hover:border-[var(--arc-accent)] transition-colors cursor-pointer"
          >
            <Plus className="h-3 w-3 text-[var(--arc-accent-text)]" />
            New
          </button>
          {showCloseButton && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close session history"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-elevated)] hover:text-[var(--arc-text)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-4">
        {groups.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--arc-border)] bg-[var(--arc-surface-elevated)]/60 p-4 text-center space-y-1.5">
            <MessageSquare className="mx-auto h-5 w-5 text-[var(--arc-text-muted)]" />
            <p className="text-xs font-medium text-[var(--arc-text-secondary)]">
              No conversations yet
            </p>
            <p className="text-[11px] text-[var(--arc-text-muted)]">
              Your sessions appear here automatically.
            </p>
          </div>
        ) : (
          groups.map((group) => (
            <div key={group.label} className="space-y-1.5">
              <div className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
                {group.label}
              </div>
              {group.items.map((c) => {
                const active = c.id === activeConversationId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      onSelectConversation(c.id);
                      onCloseMobile();
                    }}
                    className={cn(
                      'arc-session-item w-full flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-xs font-medium transition-colors cursor-pointer',
                      active
                        ? 'border-[var(--arc-accent)]/45 bg-[var(--arc-accent-soft)] text-[var(--arc-text)]'
                        : 'border-[var(--arc-border)] bg-[var(--arc-surface-elevated)]/75 text-[var(--arc-text-secondary)] hover:border-[var(--arc-border-strong)] hover:text-[var(--arc-text)]'
                    )}
                  >
                    <span
                      className={cn(
                        'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border',
                        active
                          ? 'border-[var(--arc-accent)]/40 bg-[var(--arc-surface)] text-[var(--arc-accent-text)]'
                          : 'border-[var(--arc-border)] bg-[var(--arc-surface)] text-[var(--arc-text-muted)]'
                      )}
                    >
                      <MessageSquare className="h-3 w-3" />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{c.title}</span>
                  </button>
                );
              })}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function ChatSessionSidebar({
  conversations,
  activeConversationId,
  desktopOpen,
  mobileOpen,
  onCloseMobile,
  onSelectConversation,
  onNewSession,
}: ChatSessionSidebarProps) {
  return (
    <>
      {/* Desktop collapsible right sidebar (matching dark dashboard reference structure) */}
      {desktopOpen && (
        <aside
          data-arc-sidebar
          aria-label="Session history"
          className="hidden lg:flex w-72 shrink-0 min-h-0 flex-col rounded-[24px] border border-[var(--arc-border)] bg-[var(--arc-surface)]/90 backdrop-blur-md shadow-[var(--arc-shadow)] overflow-hidden"
        >
          <SidebarContent
            conversations={conversations}
            activeConversationId={activeConversationId}
            onSelectConversation={onSelectConversation}
            onNewSession={onNewSession}
            onCloseMobile={onCloseMobile}
          />
        </aside>
      )}

      {/* Mobile / tablet slide-over drawer */}
      {mobileOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Session history"
          onClick={(e) => {
            if (e.target === e.currentTarget) onCloseMobile();
          }}
        >
          <aside className="flex h-full w-[min(19rem,84vw)] flex-col border-l border-[var(--arc-border-strong)] bg-[var(--arc-surface)] shadow-2xl">
            <SidebarContent
              conversations={conversations}
              activeConversationId={activeConversationId}
              onSelectConversation={onSelectConversation}
              onNewSession={onNewSession}
              onCloseMobile={onCloseMobile}
              showCloseButton
            />
          </aside>
        </div>
      )}
    </>
  );
}
