'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Bot,
  Check,
  MessageSquarePlus,
  Send,
  Settings,
  Shield,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Input,
  LoadingCards,
} from '@/components/ui/Primitives';
import type { AiContextCategory, AiConversation, AiMessage } from '@/lib/types';

interface AiChatState {
  configured: boolean;
  provider: string;
  model: string;
  allowedCategories: AiContextCategory[];
  conversations: AiConversation[];
  activeConversationId: string | null;
  messages: AiMessage[];
}

const SUGGESTED_PROMPTS = [
  'What are my top priorities today?',
  'Which JEE chapters need revision?',
  'Analyse my last five mock tests.',
  'Build a weekly study plan using my available schedule.',
  'Which founders need a follow-up?',
  'What is delaying my project?',
  'Find my previous decision about LeadSense.',
];

export default function ArcAssistantPage() {
  const [state, setState] = useState<AiChatState | null>(null);
  const [loading, setLoading] = useState(true);
  const [prompt, setPrompt] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [actionNotice, setActionNotice] = useState('');

  const loadChat = useCallback(async (convId?: string | null) => {
    try {
      const qs = convId ? `?conversationId=${encodeURIComponent(convId)}` : '';
      const res = await fetch(`/api/ai/chat${qs}`);
      if (res.ok) {
        const json = (await res.json()) as AiChatState;
        setState(json);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadChat();
  }, [loadChat]);

  const sendMessage = async (textToSend?: string, forceNewChat = false) => {
    const content = (textToSend ?? prompt).trim();
    if (!content) return;
    setError('');
    setActionNotice('');
    setSending(true);
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversationId: forceNewChat ? null : state?.activeConversationId,
          message: content,
          newChat: forceNewChat,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        conversationId?: string;
      };
      if (!res.ok) {
        setError(json.error || 'Unable to contact ARC AI.');
        return;
      }
      if (!textToSend) setPrompt('');
      await loadChat(json.conversationId || state?.activeConversationId);
    } finally {
      setSending(false);
    }
  };

  const handleActionDecision = async (
    messageId: string,
    decision: 'confirm' | 'reject'
  ) => {
    setError('');
    const res = await fetch('/api/ai/actions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId, decision }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      error?: string;
      result?: string;
    };
    if (!res.ok) {
      setError(json.error || 'Failed to process action.');
      return;
    }
    setActionNotice(json.result || 'Done.');
    window.dispatchEvent(new CustomEvent('arc:data-updated'));
    await loadChat(state?.activeConversationId);
  };

  if (loading || !state) return <LoadingCards count={3} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
            <Bot className="h-5 w-5 text-[#527553] dark:text-[#EECAC1]" /> ARC Assistant
          </h1>
          <p className="text-xs text-[var(--arc-text-muted)]">
            Context-grounded personal assistant · {state.provider} ({state.model})
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/settings">
            <Button size="sm" variant="secondary">
              <Shield className="h-4 w-4" /> AI Privacy ({state.allowedCategories.length} categories)
            </Button>
          </Link>
          <Button
            size="sm"
            onClick={() => {
              setState((prev) =>
                prev ? { ...prev, activeConversationId: null, messages: [] } : prev
              );
            }}
          >
            <MessageSquarePlus className="h-4 w-4" /> New Chat
          </Button>
        </div>
      </div>

      {/* Configuration Setup State when GROQ_API_KEY is absent */}
      {!state.configured && (
        <Card className="border-amber-300/70 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
            <AlertCircle className="h-4 w-4 shrink-0" />
            AI Provider Setup Required (No Simulated Responses)
          </div>
          <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
            ARC never fabricates or simulates AI responses. To enable server-side ARC AI
            reasoning, add <code className="font-mono font-semibold">GROQ_API_KEY</code>{' '}
            (and optionally <code className="font-mono">ARC_AI_BASE_URL</code> /{' '}
            <code className="font-mono">ARC_AI_MODEL</code>) to{' '}
            <code className="font-mono">.env.local</code> or your Vercel environment variables
            and restart the server.
          </p>
          <Link href="/settings" className="inline-flex items-center gap-1 text-xs font-medium text-[#527553] dark:text-[#EECAC1]">
            <Settings className="h-3.5 w-3.5" /> Configure AI & Privacy Preferences
          </Link>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        {/* Conversation History */}
        <Card className="lg:col-span-1 space-y-2.5 max-h-[60dvh] overflow-y-auto">
          <div className="text-xs font-semibold uppercase tracking-wide text-[var(--arc-text-muted)]">
            Conversations
          </div>
          {state.conversations.length === 0 ? (
            <p className="text-xs text-[var(--arc-text-muted)]">No previous chats yet.</p>
          ) : (
            <div className="space-y-1.5">
              {state.conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => void loadChat(c.id)}
                  className={`w-full text-left rounded-xl px-3 py-2 text-xs font-medium truncate cursor-pointer ${
                    state.activeConversationId === c.id
                      ? 'bg-[var(--arc-accent-soft)] text-[#527553] dark:text-[#EECAC1]'
                      : 'hover:bg-[var(--arc-surface-muted)]'
                  }`}
                >
                  {c.title}
                </button>
              ))}
            </div>
          )}
        </Card>

        {/* Chat Thread */}
        <Card className="lg:col-span-3 flex flex-col min-h-[55dvh] max-h-[72dvh] p-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {state.messages.length === 0 ? (
              <div className="space-y-4 py-4">
                <div className="text-center space-y-1">
                  <div className="text-sm font-semibold">Ask ARC anything about your data</div>
                  <p className="text-xs text-[var(--arc-text-muted)]">
                    Answers are grounded strictly in your saved records and allowed privacy categories.
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  {SUGGESTED_PROMPTS.map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      disabled={!state.configured || sending}
                      onClick={() => void sendMessage(sp, true)}
                      className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-muted)]/60 px-3 py-2 text-xs hover:border-[#527553] disabled:opacity-50 cursor-pointer"
                    >
                      {sp}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              state.messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${
                    m.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  <div
                    className={`max-w-[90%] sm:max-w-[80%] rounded-2xl px-4 py-3 text-xs sm:text-sm whitespace-pre-wrap leading-relaxed transition-all ${
                      m.role === 'user'
                        ? 'bg-gradient-to-br from-[#3C4D3E] to-[#527553] text-[#FFF3E7] shadow-sm shadow-[#3C4D3E]/20'
                        : 'bg-[var(--arc-surface-muted)] border border-[var(--arc-border)] text-[var(--arc-text)] backdrop-blur-md'
                    }`}
                  >
                    {m.content}
                  </div>

                  {m.sources && m.sources.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {m.sources.slice(0, 4).map((s) => (
                        <Badge key={`${m.id}-${s.id}`} tone="neutral">
                          {s.type}: {s.title}
                        </Badge>
                      ))}
                    </div>
                  )}

                  {m.pending_action && (
                    <div className="mt-2 w-full max-w-md rounded-2xl border border-[#527553]/30 bg-[#527553]/10 dark:bg-[#527553]/15 p-3 space-y-2">
                      <div className="text-xs font-semibold text-[#3C4D3E] dark:text-[#FFF3E7]">
                        Proposed Action: {m.pending_action.summary}
                      </div>
                      {m.action_status === 'pending' ? (
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            onClick={() => void handleActionDecision(m.id, 'confirm')}
                          >
                            <Check className="h-3.5 w-3.5" /> Confirm & Apply
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void handleActionDecision(m.id, 'reject')}
                          >
                            <X className="h-3.5 w-3.5" /> Cancel
                          </Button>
                        </div>
                      ) : (
                        <Badge
                          tone={m.action_status === 'confirmed' ? 'green' : 'neutral'}
                        >
                          {m.action_status === 'confirmed'
                            ? 'Confirmed & executed'
                            : 'Cancelled'}
                        </Badge>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {error && (
            <div className="mx-4 mb-2 rounded-xl bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}
          {actionNotice && (
            <div className="mx-4 mb-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
              {actionNotice}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage();
            }}
            className="border-t border-[var(--arc-border)] p-3 flex gap-2"
          >
            <Input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                state.configured
                  ? 'Ask ARC about priorities, study plan, LeadSense, or mock tests...'
                  : 'Configure GROQ_API_KEY in .env.local to enable chat'
              }
              disabled={!state.configured || sending}
            />
            <Button
              type="submit"
              disabled={!state.configured || !prompt.trim()}
              loading={sending}
            >
              <Send className="h-4 w-4" />
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
