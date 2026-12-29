'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Columns3,
  Lightbulb,
  List,
  Plus,
  Radar as RadarIcon,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  Legend,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import { Badge, Button, Card, EmptyState, Input, LoadingCards, Select, cn } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import {
  IDEA_PIPELINE_STAGES,
  IDEA_STAGE_LABELS,
  type FounderWorkloadAssessment,
  type IdeaEvaluationResult,
} from '@/lib/domain/idea-incubator';
import type { IdeaStage, StartupIdea } from '@/lib/types';

export interface EnrichedIdea extends StartupIdea {
  evaluation: IdeaEvaluationResult;
}

interface IdeasListPayload {
  ideas: EnrichedIdea[];
  total: number;
  totalAll: number;
  stageCounts: Record<string, number>;
  categories: string[];
  workload: FounderWorkloadAssessment;
  upcomingValidations: Array<{
    ideaId: string;
    ideaTitle: string;
    experimentId: string;
    title: string;
    deadline: string;
    overdue: boolean;
  }>;
  todayStr: string;
}

const COMPARE_COLORS = ['#FF6D1F', '#2563EB', '#16A34A', '#9333EA'];

function stageTone(stage: IdeaStage): 'accent' | 'green' | 'amber' | 'red' | 'neutral' {
  if (stage === 'converted' || stage === 'ready_to_build') return 'green';
  if (stage === 'validation' || stage === 'evaluation') return 'accent';
  if (stage === 'parked') return 'amber';
  if (stage === 'rejected') return 'red';
  return 'neutral';
}

export function IdeaIncubatorClient() {
  const { showToast } = useToast();
  const [data, setData] = useState<IdeasListPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<'list' | 'pipeline' | 'compare'>('list');
  const [stageFilter, setStageFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [sortBy, setSortBy] = useState('updated');
  const [search, setSearch] = useState('');
  const [captureText, setCaptureText] = useState('');
  const [capturing, setCapturing] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);

  const loadIdeas = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (stageFilter !== 'all') qs.set('stage', stageFilter);
      if (categoryFilter !== 'all') qs.set('category', categoryFilter);
      if (search.trim()) qs.set('q', search.trim());
      qs.set('sort', sortBy);
      const res = await fetch(`/api/ideas?${qs.toString()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as IdeasListPayload;
      setData(json);
    } catch {
      showToast({ title: 'Could not load ideas', tone: 'red' });
    } finally {
      setLoading(false);
    }
  }, [categoryFilter, search, showToast, sortBy, stageFilter]);

  useEffect(() => {
    const t = window.setTimeout(() => void loadIdeas(), 0);
    const onUpdated = () => void loadIdeas();
    window.addEventListener('arc:data-updated', onUpdated);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('arc:data-updated', onUpdated);
    };
  }, [loadIdeas]);

  const handleQuickCapture = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = captureText.trim();
    if (!clean || capturing) return;
    setCapturing(true);
    try {
      const res = await fetch('/api/ideas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw_text: clean, capture_source: 'incubator_bar' }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        showToast({ title: j?.error || 'Could not save idea', tone: 'red' });
        return;
      }
      setCaptureText('');
      showToast({ title: 'Idea captured to Incubator', tone: 'green' });
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      await loadIdeas();
    } finally {
      setCapturing(false);
    }
  };

  const toggleCompare = (id: string) => {
    setCompareIds((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : prev.length >= 4
          ? prev
          : [...prev, id]
    );
  };

  const radarData = useMemo(() => {
    if (!data) return [];
    const chosen =
      compareIds.length > 0
        ? data.ideas.filter((i) => compareIds.includes(i.id))
        : data.ideas.slice(0, 3);
    if (chosen.length === 0) return [];
    const factorKeys: Array<{ label: string; get: (idea: EnrichedIdea) => number }> = [
      { label: 'Score', get: (i) => i.evaluation.overallScore },
      { label: 'Evidence', get: (i) => i.evaluation.evidenceQualityPercent },
      { label: 'Feasibility', get: (i) => (i.evaluation.factors.find((f) => f.key === 'technicalFeasibility')?.score ?? 0) * 10 },
      { label: 'Validation', get: (i) => (i.evaluation.factors.find((f) => f.key === 'validationResults')?.score ?? 0) * 10 },
      { label: 'Monetization', get: (i) => (i.evaluation.factors.find((f) => f.key === 'monetizationPotential')?.score ?? 0) * 10 },
      { label: 'Alignment', get: (i) => (i.evaluation.factors.find((f) => f.key === 'projectAlignment')?.score ?? 0) * 10 },
    ];
    return factorKeys.map((fk) => {
      const row: Record<string, string | number> = { metric: fk.label };
      chosen.forEach((idea) => {
        row[idea.id] = fk.get(idea);
      });
      return row;
    });
  }, [compareIds, data]);

  if (loading || !data) return <LoadingCards count={5} />;

  const comparedIdeas =
    compareIds.length > 0
      ? data.ideas.filter((i) => compareIds.includes(i.id))
      : data.ideas.slice(0, 3);

  return (
    <div className="space-y-5">
      {/* Header + Quick Capture */}
      <Card accent className="p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="space-y-1">
            <div className="arc-mono inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#222222]/85">
              <Lightbulb className="h-3.5 w-3.5" />
              ARC 2.0 · Idea Incubator
            </div>
            <h1 className="font-editorial text-3xl sm:text-4xl font-medium tracking-tight text-[#222222]">
              Validate before you build.
            </h1>
            <p className="text-xs sm:text-sm text-[#222222]/80">
              Capture raw ideas, test assumptions with real evidence, compare opportunities, and convert winners into Project Workspaces.
            </p>
          </div>
          <div className="rounded-2xl bg-[#222222]/90 px-4 py-3 text-[#FAF3E1] space-y-1 shrink-0 max-w-xs">
            <div className="arc-mono text-[10px] uppercase tracking-wider text-[#FF9C66]">
              Founder Workload: {data.workload.level} ({data.workload.loadScore}/100)
            </div>
            <div className="text-xs leading-snug">{data.workload.summary}</div>
          </div>
        </div>

        <form onSubmit={(e) => void handleQuickCapture(e)} className="flex flex-col sm:flex-row gap-2">
          <Input
            value={captureText}
            onChange={(e) => setCaptureText(e.target.value)}
            placeholder='Try: "ARC, save an idea about a platform connecting startup founders with early customers"'
            className="flex-1 bg-[#FAF3E1] text-[#222222] border-[#222222]/20"
          />
          <Button
            type="submit"
            disabled={capturing || !captureText.trim()}
            className="bg-[#222222] text-[#FAF3E1] hover:bg-[#141414]"
          >
            <Plus className="h-4 w-4" /> {capturing ? 'Saving…' : 'Capture Idea'}
          </Button>
        </form>
      </Card>

      {/* Summary KPI strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <KpiPill label="All ideas" value={data.totalAll} />
        <KpiPill label="Captured" value={data.stageCounts.captured || 0} />
        <KpiPill label="Research" value={data.stageCounts.research || 0} />
        <KpiPill label="Validation" value={data.stageCounts.validation || 0} />
        <KpiPill label="Ready" value={data.stageCounts.ready_to_build || 0} />
        <KpiPill label="Converted" value={data.stageCounts.converted || 0} />
      </div>

      {/* Upcoming validation deadlines */}
      {data.upcomingValidations.length > 0 && (
        <Card className="p-3.5 space-y-2">
          <div className="text-xs font-bold inline-flex items-center gap-1.5 text-[var(--arc-accent-text)]">
            <AlertTriangle className="h-3.5 w-3.5" /> Upcoming Validation Deadlines
          </div>
          <div className="flex flex-wrap gap-2">
            {data.upcomingValidations.map((v) => (
              <Link
                key={v.experimentId}
                href={`/ideas/${encodeURIComponent(v.ideaId)}`}
                className="inline-flex items-center gap-2 rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)]/70 px-3 py-1 text-xs hover:border-[var(--arc-accent)]"
              >
                <span className="font-semibold truncate max-w-[180px]">{v.title}</span>
                <Badge tone={v.overdue ? 'red' : 'amber'}>{v.deadline}</Badge>
              </Link>
            ))}
          </div>
        </Card>
      )}

      {/* Toolbar: Search, Filter, Sort, View Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="h-3.5 w-3.5 text-[var(--arc-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ideas..."
              className="pl-8 min-h-[36px] text-xs"
            />
          </div>
          <Select value={stageFilter} onChange={(e) => setStageFilter(e.target.value)} className="min-h-[36px] text-xs w-36">
            <option value="all">All stages</option>
            {IDEA_PIPELINE_STAGES.map((s) => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </Select>
          <Select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="min-h-[36px] text-xs w-36">
            <option value="all">All categories</option>
            {data.categories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </Select>
          <Select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="min-h-[36px] text-xs w-36">
            <option value="updated">Recently updated</option>
            <option value="score">Highest heuristic score</option>
            <option value="confidence">Best evidence</option>
            <option value="newest">Newest</option>
          </Select>
        </div>

        <div className="inline-flex rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] p-0.5">
          {(
            [
              { id: 'list', label: 'List', icon: List },
              { id: 'pipeline', label: 'Pipeline', icon: Columns3 },
              { id: 'compare', label: 'Compare', icon: RadarIcon },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setView(tab.id)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors',
                  view === tab.id
                    ? 'bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] font-semibold'
                    : 'text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)]'
                )}
              >
                <Icon className="h-3.5 w-3.5" /> {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Empty state */}
      {data.ideas.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Lightbulb className="h-6 w-6" />}
            title="No startup ideas match"
            description="Capture an idea above or adjust filters. Incomplete raw notes are totally fine — flesh them out gradually."
          />
        </Card>
      ) : view === 'list' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {data.ideas.map((idea) => (
            <Card key={idea.id} interactive className="p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <Link
                    href={`/ideas/${encodeURIComponent(idea.id)}`}
                    className="text-sm font-bold text-[var(--arc-text)] hover:text-[var(--arc-accent-text)] hover:underline block truncate"
                  >
                    {idea.title}
                  </Link>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge tone={stageTone(idea.stage)}>{IDEA_STAGE_LABELS[idea.stage]}</Badge>
                    <Badge tone="neutral">{idea.category}</Badge>
                    <Badge tone={idea.evaluation.confidenceLevel === 'high' ? 'green' : idea.evaluation.confidenceLevel === 'medium' ? 'amber' : 'neutral'}>
                      {idea.evaluation.confidenceLevel} conf.
                    </Badge>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="arc-mono text-lg font-bold text-[var(--arc-accent-text)]">
                    {idea.evaluation.overallScore}
                  </div>
                  <div className="arc-mono text-[9.5px] text-[var(--arc-text-muted)]">heuristic</div>
                </div>
              </div>
              <p className="text-xs text-[var(--arc-text-secondary)] line-clamp-2">
                {idea.summary || idea.original_idea}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] border-t border-[var(--arc-border)]/70">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[var(--arc-text-muted)]">
                  <input
                    type="checkbox"
                    checked={compareIds.includes(idea.id)}
                    onChange={() => toggleCompare(idea.id)}
                  />
                  <span>Compare</span>
                </label>
                <Link
                  href={`/ideas/${encodeURIComponent(idea.id)}`}
                  className="inline-flex items-center gap-1 font-semibold text-[var(--arc-accent-text)] hover:underline"
                >
                  Open workspace <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
            </Card>
          ))}
        </div>
      ) : view === 'pipeline' ? (
        <div className="flex gap-3 overflow-x-auto pb-2">
          {IDEA_PIPELINE_STAGES.filter((s) => s.core || (data.stageCounts[s.id] || 0) > 0).map((col) => {
            const colIdeas = data.ideas.filter((i) => i.stage === col.id);
            return (
              <div
                key={col.id}
                className="w-64 shrink-0 rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
                  <span>{col.label}</span>
                  <span className="arc-mono text-[10px]">{colIdeas.length}</span>
                </div>
                {colIdeas.map((idea) => (
                  <Link
                    key={idea.id}
                    href={`/ideas/${encodeURIComponent(idea.id)}`}
                    className="block rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-2.5 space-y-1.5 hover:border-[var(--arc-accent)]"
                  >
                    <div className="text-xs font-semibold line-clamp-2">{idea.title}</div>
                    <div className="flex items-center justify-between text-[10.5px] arc-mono text-[var(--arc-text-muted)]">
                      <span>{idea.category}</span>
                      <span className="font-bold text-[var(--arc-accent-text)]">{idea.evaluation.overallScore}</span>
                    </div>
                  </Link>
                ))}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-4">
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 text-sm font-bold">
                <Sparkles className="h-4 w-4 text-[var(--arc-accent-text)]" />
                Idea Comparison Radar ({comparedIdeas.length})
              </div>
              <span className="text-[11px] text-[var(--arc-text-muted)]">
                Heuristic comparison — NOT a probability of success. Select up to 4 ideas in List view.
              </span>
            </div>
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <RadarChart data={radarData}>
                  <PolarGrid />
                  <PolarAngleAxis dataKey="metric" tick={{ fontSize: 11 }} />
                  <PolarRadiusAxis domain={[0, 100]} tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Legend />
                  {comparedIdeas.map((idea, idx) => (
                    <Radar
                      key={idea.id}
                      name={idea.title.slice(0, 22)}
                      dataKey={idea.id}
                      stroke={COMPARE_COLORS[idx % COMPARE_COLORS.length]}
                      fill={COMPARE_COLORS[idx % COMPARE_COLORS.length]}
                      fillOpacity={0.18}
                    />
                  ))}
                </RadarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-[var(--arc-border)] text-[var(--arc-text-muted)] arc-mono text-[10px] uppercase">
                  <th className="py-2 pr-3">Idea</th>
                  <th className="py-2 pr-3">Stage</th>
                  <th className="py-2 pr-3">Score</th>
                  <th className="py-2 pr-3">Evidence</th>
                  <th className="py-2 pr-3">Hours</th>
                  <th className="py-2 pr-3">Cost</th>
                  <th className="py-2">Next Step</th>
                </tr>
              </thead>
              <tbody>
                {comparedIdeas.map((i) => (
                  <tr key={i.id} className="border-b border-[var(--arc-border)]/50">
                    <td className="py-2.5 pr-3 font-semibold">
                      <Link href={`/ideas/${encodeURIComponent(i.id)}`} className="hover:underline">
                        {i.title}
                      </Link>
                    </td>
                    <td className="py-2.5 pr-3">{IDEA_STAGE_LABELS[i.stage]}</td>
                    <td className="py-2.5 pr-3 arc-mono font-bold text-[var(--arc-accent-text)]">{i.evaluation.overallScore}</td>
                    <td className="py-2.5 pr-3 arc-mono">{i.evaluation.evidenceQualityPercent}%</td>
                    <td className="py-2.5 pr-3 arc-mono">{i.estimated_hours ?? '—'}</td>
                    <td className="py-2.5 pr-3 arc-mono">{i.estimated_cost ?? '—'}</td>
                    <td className="py-2.5 text-[var(--arc-text-secondary)] max-w-xs">{i.evaluation.recommendedNextStep}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}
    </div>
  );
}

function KpiPill({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface)] px-3 py-2.5">
      <div className="arc-mono text-[9.5px] uppercase tracking-wider text-[var(--arc-text-muted)]">{label}</div>
      <div className="arc-mono text-lg font-bold text-[var(--arc-text)]">{value}</div>
    </div>
  );
}
