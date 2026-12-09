'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Heart,
  Plus,
  Quote as QuoteIcon,
  RefreshCw,
  Shuffle,
  Sparkles,
  Trash2,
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
import { QUOTE_CATEGORIES } from '@/lib/domain/presets';
import type { Quote, QuoteCategory } from '@/lib/types';

export default function QuotesPage() {
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);

  const [featuredIndex, setFeaturedIndex] = useState<number>(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Quote | null>(null);
  const [quoteText, setQuoteText] = useState('');
  const [author, setAuthor] = useState('');
  const [source, setSource] = useState('');
  const [category, setCategory] = useState<QuoteCategory>('Entrepreneurship');
  const [interpretation, setInterpretation] = useState('');
  const [saving, setSaving] = useState(false);

  const loadQuotes = useCallback(async () => {
    try {
      const res = await fetch('/api/quotes');
      const json = (await res.json().catch(() => ({}))) as {
        quotes?: Quote[];
        error?: string;
      };
      if (!res.ok) {
        setError(json.error || 'Failed to load quotes.');
        return;
      }
      setQuotes(json.quotes || []);
      setError('');
    } catch {
      setError('Network error loading Quote Library.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadQuotes(), 0);
    return () => window.clearTimeout(timer);
  }, [loadQuotes]);

  const dailyFeaturedQuote = useMemo(() => {
    if (quotes.length === 0) return null;
    const safeIdx = ((featuredIndex % quotes.length) + quotes.length) % quotes.length;
    return quotes[safeIdx];
  }, [quotes, featuredIndex]);

  const filtered = useMemo(() => {
    return quotes.filter((q) => {
      if (favoritesOnly && !q.is_favorite) return false;
      if (categoryFilter !== 'all' && q.category !== categoryFilter) return false;
      if (search.trim()) {
        const term = search.toLowerCase();
        if (
          !q.quote_text.toLowerCase().includes(term) &&
          !q.author.toLowerCase().includes(term) &&
          !q.source.toLowerCase().includes(term) &&
          !q.interpretation.toLowerCase().includes(term)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [quotes, favoritesOnly, categoryFilter, search]);

  const copyQuote = async (q: Quote) => {
    const text = `"${q.quote_text}" — ${q.author}${q.source ? ` (${q.source})` : ''}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(q.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === q.id ? null : cur)), 1600);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const toggleFavorite = async (q: Quote) => {
    const res = await fetch('/api/quotes', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: q.id, is_favorite: !q.is_favorite }),
    });
    if (res.ok) {
      setQuotes((prev) =>
        prev.map((item) =>
          item.id === q.id ? { ...item, is_favorite: !item.is_favorite } : item
        )
      );
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
    }
  };

  const pickRandomQuote = () => {
    if (quotes.length <= 1) return;
    let next = Math.floor(Math.random() * quotes.length);
    if (next === featuredIndex) {
      next = (featuredIndex + 1) % quotes.length;
    }
    setFeaturedIndex(next);
  };

  const openEditor = (q?: Quote) => {
    if (q) {
      setEditing(q);
      setQuoteText(q.quote_text);
      setAuthor(q.author);
      setSource(q.source);
      setCategory(q.category);
      setInterpretation(q.interpretation);
    } else {
      setEditing(null);
      setQuoteText('');
      setAuthor('');
      setSource('');
      setCategory('Entrepreneurship');
      setInterpretation('');
    }
    setModalOpen(true);
  };

  if (loading) return <LoadingCards count={4} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Quote Library</h1>
          <p className="text-xs text-[var(--arc-text-muted)]">
            Curated, verified wisdom across entrepreneurship, discipline, leadership, focus, and strategy.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={async () => {
              await fetch('/api/quotes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'load_verified_starter' }),
              });
              await loadQuotes();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" /> Sync Curated
          </Button>
          <Button onClick={() => openEditor()}>
            <Plus className="h-4 w-4" /> Add Quote
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Featured / Daily & Random Quote Spotlight Card */}
      {dailyFeaturedQuote && (
        <div className="arc-liquid-hero relative overflow-hidden rounded-3xl p-6 sm:p-8 text-[#FFF3E7] ring-1 ring-[#EECAC1]/30">
          <div className="relative z-10 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 rounded-full bg-[#FFF3E7]/15 backdrop-blur-md px-3 py-1 text-xs font-medium text-[#EECAC1]">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Featured Spotlight · {dailyFeaturedQuote.category}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void copyQuote(dailyFeaturedQuote)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#FFF3E7]/15 hover:bg-[#FFF3E7]/25 backdrop-blur-md px-3 text-xs font-medium transition-colors cursor-pointer"
                >
                  {copiedId === dailyFeaturedQuote.id ? (
                    <>
                      <Check className="h-3.5 w-3.5" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" /> Copy
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void toggleFavorite(dailyFeaturedQuote)}
                  aria-label="Favorite featured quote"
                  className="flex h-[38px] w-[38px] items-center justify-center rounded-full bg-[#FFF3E7]/15 hover:bg-[#FFF3E7]/25 backdrop-blur-md transition-colors cursor-pointer"
                >
                  <Heart
                    className={`h-4 w-4 ${
                      dailyFeaturedQuote.is_favorite ? 'fill-[#EECAC1] text-[#EECAC1]' : ''
                    }`}
                  />
                </button>
                <button
                  type="button"
                  onClick={pickRandomQuote}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#FFF3E7] text-[#3C4D3E] hover:bg-[#EECAC1] px-3.5 text-xs font-semibold shadow-xs transition-all active:scale-95 cursor-pointer"
                >
                  <Shuffle className="h-3.5 w-3.5" /> Next Quote
                </button>
              </div>
            </div>

            <blockquote
              key={dailyFeaturedQuote.id}
              className="arc-page-enter text-lg sm:text-2xl font-semibold leading-snug tracking-tight"
            >
              &ldquo;{dailyFeaturedQuote.quote_text}&rdquo;
            </blockquote>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-[#FFF3E7]/90">
              <span>
                — <strong>{dailyFeaturedQuote.author}</strong>
                {dailyFeaturedQuote.source ? ` · ${dailyFeaturedQuote.source}` : ''}
              </span>
              {dailyFeaturedQuote.interpretation && (
                <span className="text-xs text-[#EECAC1]/90 max-w-xl">
                  {dailyFeaturedQuote.interpretation}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Search & Filter Bar */}
      <Card className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search quote, speaker, or source..."
            className="sm:col-span-2"
          />
          <Button
            variant={favoritesOnly ? 'primary' : 'secondary'}
            onClick={() => setFavoritesOnly((v) => !v)}
          >
            <Heart className={`h-4 w-4 ${favoritesOnly ? 'fill-current' : ''}`} />
            {favoritesOnly
              ? `Favorites (${quotes.filter((q) => q.is_favorite).length})`
              : `All Quotes (${quotes.length})`}
          </Button>
        </div>

        {/* Category Filter Pills */}
        <div className="flex gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`min-h-[36px] shrink-0 rounded-full px-3.5 text-xs font-medium transition-all cursor-pointer ${
              categoryFilter === 'all'
                ? 'bg-[#3C4D3E] text-[#FFF3E7] dark:bg-[#527553] shadow-xs'
                : 'bg-[var(--arc-surface-muted)] text-[var(--arc-text-muted)] hover:text-[var(--arc-text)]'
            }`}
          >
            All Categories
          </button>
          {QUOTE_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`min-h-[36px] shrink-0 rounded-full px-3.5 text-xs font-medium transition-all cursor-pointer ${
                categoryFilter === cat
                  ? 'bg-[#3C4D3E] text-[#FFF3E7] dark:bg-[#527553] shadow-xs'
                  : 'bg-[var(--arc-surface-muted)] text-[var(--arc-text-muted)] hover:text-[var(--arc-text)]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </Card>

      {/* Quote Grid */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<QuoteIcon className="h-5 w-5" />}
          title="No matching quotes"
          description="Try clearing filters or add a new personal or verified quote."
          action={
            <Button size="sm" onClick={() => openEditor()}>
              Add Quote
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((q, idx) => (
            <StaggerItem key={q.id} index={idx}>
              <Card interactive className="h-full flex flex-col justify-between space-y-3">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone="blue">{q.category}</Badge>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void copyQuote(q)}
                        aria-label="Copy quote"
                        className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-muted)] cursor-pointer transition-colors"
                      >
                        {copiedId === q.id ? (
                          <Check className="h-4 w-4 text-emerald-500" />
                        ) : (
                          <Copy className="h-4 w-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleFavorite(q)}
                        aria-label="Toggle favorite"
                        className={`flex h-9 w-9 items-center justify-center rounded-xl cursor-pointer transition-colors ${
                          q.is_favorite
                            ? 'text-rose-500 bg-rose-500/10'
                            : 'text-slate-400 hover:bg-[var(--arc-surface-muted)]'
                        }`}
                      >
                        <Heart className={`h-4 w-4 ${q.is_favorite ? 'fill-current' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(`/api/quotes?id=${q.id}`, { method: 'DELETE' });
                          await loadQuotes();
                        }}
                        aria-label="Delete quote"
                        className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-500/10 cursor-pointer transition-colors"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <blockquote className="text-sm sm:text-base font-medium leading-relaxed text-[var(--arc-text)]">
                    &ldquo;{q.quote_text}&rdquo;
                  </blockquote>
                </div>

                <div className="space-y-2.5 pt-1">
                  <div className="text-xs font-medium text-[var(--arc-text-muted)]">
                    — {q.author}
                    {q.source ? ` · ${q.source}` : ''}
                  </div>

                  {q.interpretation && (
                    <p className="rounded-xl bg-[var(--arc-surface-muted)] p-2.5 text-xs text-[var(--arc-text-muted)] leading-relaxed">
                      {q.interpretation}
                    </p>
                  )}

                  <div className="flex justify-end">
                    <Button size="sm" variant="ghost" onClick={() => openEditor(q)}>
                      Edit Attribution
                    </Button>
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
        title={editing ? 'Edit Quote' : 'Add Quote'}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!quoteText.trim() || !author.trim()) return;
            setSaving(true);
            try {
              const res = await fetch('/api/quotes', {
                method: editing ? 'PATCH' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(
                  editing
                    ? {
                        id: editing.id,
                        quote_text: quoteText.trim(),
                        author: author.trim(),
                        source: source.trim(),
                        category,
                        interpretation: interpretation.trim(),
                      }
                    : {
                        quote_text: quoteText.trim(),
                        author: author.trim(),
                        source: source.trim(),
                        category,
                        interpretation: interpretation.trim(),
                      }
                ),
              });
              if (!res.ok) {
                const j = (await res.json().catch(() => ({}))) as { error?: string };
                setError(j.error || 'Could not save quote.');
                return;
              }
              setModalOpen(false);
              window.dispatchEvent(new CustomEvent('arc:data-updated'));
              await loadQuotes();
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-3"
        >
          <Textarea
            rows={3}
            value={quoteText}
            onChange={(e) => setQuoteText(e.target.value)}
            placeholder="Exact quotation..."
            required
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Input
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              placeholder="Person / Character *"
              required
            />
            <Input
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="Film / Show / Book / Source"
            />
          </div>
          <Select
            value={category}
            onChange={(e) => setCategory(e.target.value as QuoteCategory)}
          >
            {QUOTE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <Textarea
            rows={2}
            value={interpretation}
            onChange={(e) => setInterpretation(e.target.value)}
            placeholder="Personal interpretation..."
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save Quote
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
