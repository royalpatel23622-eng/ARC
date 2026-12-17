'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Brain, Pin, Plus, Search, Trash2 } from 'lucide-react';
import { Badge, Button, Card, Input, LoadingCards, Select, Textarea } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import type { ArcMemoryCategory, ArcMemoryRecord, ArcMemoryRetentionPolicy } from '@/lib/types';

export default function MemoryManagerPage() {
  const { showToast } = useToast();
  const [memories, setMemories] = useState<ArcMemoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [category, setCategory] = useState<ArcMemoryCategory>('knowledge');
  const [retentionPolicy, setRetentionPolicy] = useState<ArcMemoryRetentionPolicy>('permanent');

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (categoryFilter) params.set('category', categoryFilter);
      const res = await fetch(`/api/memory?${params.toString()}`);
      if (res.ok) {
        const json = await res.json();
        setMemories(json.memories || []);
      }
    } finally {
      setLoading(false);
    }
  }, [query, categoryFilter]);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (categoryFilter) params.set('category', categoryFilter);
    fetch(`/api/memory?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (active && json) setMemories(json.memories || []);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [query, categoryFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    const res = await fetch('/api/memory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, content, category, retentionPolicy }),
    });
    const json = await res.json();
    if (!res.ok) {
      showToast({ title: json.error || 'Failed to save memory', tone: 'red' });
      return;
    }
    setTitle('');
    setContent('');
    showToast({ title: 'Memory stored.', tone: 'green' });
    void load();
  };

  const togglePin = async (m: ArcMemoryRecord) => {
    await fetch('/api/memory', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: m.id, pinned: !m.pinned }),
    });
    void load();
  };

  const remove = async (id: string) => {
    await fetch(`/api/memory?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    showToast({ title: 'Memory deleted.', tone: 'green' });
    void load();
  };

  if (loading) return <LoadingCards count={3} />;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
          <Brain className="h-5 w-5 text-[#FF6D1F]" />
          ARC Long-Term Memory Manager
        </h1>
        <p className="text-xs text-[var(--arc-text-muted)]">
          Manage structured profile, preference, project, episodic, and knowledge memories. Credentials and raw screen frames are automatically blocked.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="space-y-3">
          <h2 className="text-sm font-semibold">Add Memory</h2>
          <form onSubmit={handleCreate} className="space-y-2.5">
            <Select value={category} onChange={(e) => setCategory(e.target.value as ArcMemoryCategory)}>
              <option value="profile">Profile Memory</option>
              <option value="preferences">Preferences Memory</option>
              <option value="project">Project Memory</option>
              <option value="episodic">Episodic Memory</option>
              <option value="knowledge">Knowledge Memory</option>
            </Select>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Memory title" />
            <Textarea value={content} onChange={(e) => setContent(e.target.value)} rows={4} placeholder="Structured fact or preference..." />
            <Select value={retentionPolicy} onChange={(e) => setRetentionPolicy(e.target.value as ArcMemoryRetentionPolicy)}>
              <option value="permanent">Retention: Permanent</option>
              <option value="90d">Retention: 90 Days</option>
              <option value="30d">Retention: 30 Days</option>
              <option value="session">Retention: Session (24h)</option>
            </Select>
            <Button type="submit" className="w-full">
              <Plus className="h-4 w-4 mr-1" /> Save Memory
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-2 space-y-3">
          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-[var(--arc-text-muted)]" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search long-term memory..."
                className="pl-8"
              />
            </div>
            <Select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="w-44">
              <option value="">All Categories</option>
              <option value="profile">Profile</option>
              <option value="preferences">Preferences</option>
              <option value="project">Project</option>
              <option value="episodic">Episodic</option>
              <option value="knowledge">Knowledge</option>
            </Select>
          </div>

          <div className="space-y-2.5 max-h-[540px] overflow-y-auto">
            {memories.length === 0 ? (
              <p className="text-xs text-[var(--arc-text-muted)]">No matching memories found.</p>
            ) : (
              memories.map((m) => (
                <div key={m.id} className="rounded-lg border border-[var(--arc-border)] p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{m.title}</span>
                    <div className="flex items-center gap-1.5">
                      <Badge tone="neutral">{m.category}</Badge>
                      <Badge tone="amber">{m.retention_policy}</Badge>
                      <button
                        type="button"
                        onClick={() => void togglePin(m)}
                        className={`p-1 rounded ${m.pinned ? 'text-[#FF6D1F]' : 'text-[var(--arc-text-muted)]'}`}
                        title="Pin memory"
                      >
                        <Pin className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void remove(m.id)}
                        className="p-1 rounded text-red-500"
                        title="Delete memory"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-[var(--arc-text-muted)] whitespace-pre-wrap">{m.content}</p>
                  <p className="text-[10px] text-[var(--arc-text-muted)]">
                    Provenance: {m.provenance_type} · Confidence: {Math.round(m.confidence * 100)}%
                  </p>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
