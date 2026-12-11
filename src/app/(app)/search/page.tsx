'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Search as SearchIcon } from 'lucide-react';
import { Badge, Card, EmptyState, Input } from '@/components/ui/Primitives';

interface SearchResultItem {
  id: string;
  module: string;
  title: string;
  subtitle: string;
  href: string;
}

export default function SearchPage() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      return;
    }
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}`);
        if (res.ok) {
          const json = (await res.json()) as { results: SearchResultItem[] };
          setResults(json.results || []);
        }
      } finally {
        setLoading(false);
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight">Universal Search</h1>
        <p className="text-xs text-[var(--arc-text-muted)]">
          Search across tasks, projects, goals, vault notes, contacts, episodes, chapters, mistakes, and quotes.
        </p>
      </div>

      <Input
        value={query}
        onChange={(e) => {
          const next = e.target.value;
          setQuery(next);
          if (!next.trim()) setResults([]);
        }}
        placeholder="Type keywords (e.g., LeadSense, Optics, Aarav, Harvey)..."
        autoFocus
      />

      {!query.trim() ? (
        <EmptyState
          icon={<SearchIcon className="h-5 w-5" />}
          title="Search your entire ARC command system"
          description="Press Ctrl+K / Cmd+K anywhere on desktop to jump here instantly."
        />
      ) : loading ? (
        <p className="text-xs text-[var(--arc-text-muted)]">Searching...</p>
      ) : results.length === 0 ? (
        <EmptyState
          icon={<SearchIcon className="h-5 w-5" />}
          title="No matching records"
          description={`Nothing matched "${query}".`}
        />
      ) : (
        <div className="space-y-2.5">
          {results.map((r) => (
            <Link key={`${r.module}-${r.id}`} href={r.href} className="block">
              <Card className="hover:border-[var(--arc-accent)]/50 transition-colors">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{r.title}</div>
                    <div className="mt-0.5 text-xs text-[var(--arc-text-muted)] truncate">
                      {r.subtitle}
                    </div>
                  </div>
                  <Badge tone="accent">{r.module}</Badge>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
