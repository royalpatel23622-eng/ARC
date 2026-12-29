'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  FlaskConical,
  MessageSquarePlus,
  Plus,
  Rocket,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import { FormattedChatMessage } from '@/components/ai/FormattedChatMessage';
import { Badge, Button, Card, Input, LoadingCards, Modal, Select, Textarea, cn } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import {
  IDEA_PIPELINE_STAGES,
  IDEA_STAGE_LABELS,
  type FounderWorkloadAssessment,
  type IdeaEvaluationResult,
} from '@/lib/domain/idea-incubator';
import { PROJECT_WORKSPACE_TEMPLATES, type ProjectTemplateId } from '@/lib/domain/project-intelligence';
import type { IdeaExperimentType, IdeaStage, Project, StartupIdea, Task } from '@/lib/types';

type IdeaTab = 'overview' | 'research' | 'validation' | 'evaluation' | 'decisions' | 'analyst';

interface IdeaDetailPayload {
  idea: StartupIdea;
  evaluation: IdeaEvaluationResult;
  workload: FounderWorkloadAssessment;
  linkedTasks: Task[];
  convertedProject: Project | null;
  todayStr: string;
}

const ANALYST_PROMPTS = [
  'Analyze this startup idea.',
  'What assumptions should I validate?',
  'Prepare customer interview questions.',
  'Suggest a low-cost MVP.',
  'Why should I postpone this idea?',
  'Compare my three best ideas.',
];

export function IdeaWorkspaceClient({ ideaId }: { ideaId: string }) {
  const router = useRouter();
  const { showToast } = useToast();
  const [data, setData] = useState<IdeaDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<IdeaTab>('overview');
  const [convertOpen, setConvertOpen] = useState(false);
  const [convertTemplate, setConvertTemplate] = useState<ProjectTemplateId>('saas_startup');
  const [converting, setConverting] = useState(false);

  const loadIdea = useCallback(async () => {
    try {
      const res = await fetch(`/api/ideas/${encodeURIComponent(ideaId)}`, { cache: 'no-store' });
      if (!res.ok) {
        setData(null);
        return;
      }
      const json = (await res.json()) as IdeaDetailPayload;
      setData(json);
    } finally {
      setLoading(false);
    }
  }, [ideaId]);

  useEffect(() => {
    const t = window.setTimeout(() => void loadIdea(), 0);
    return () => window.clearTimeout(t);
  }, [loadIdea]);

  const patchIdea = async (patch: Record<string, unknown>, msg = 'Idea saved') => {
    const res = await fetch(`/api/ideas/${encodeURIComponent(ideaId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const j = (await res.json().catch(() => null)) as { error?: string } | null;
      showToast({ title: j?.error || 'Could not save', tone: 'red' });
      return false;
    }
    showToast({ title: msg, tone: 'green', durationMs: 1800 });
    window.dispatchEvent(new CustomEvent('arc:data-updated'));
    await loadIdea();
    return true;
  };

  const handleDelete = async () => {
    const res = await fetch(`/api/ideas/${encodeURIComponent(ideaId)}`, { method: 'DELETE' });
    if (res.ok) {
      showToast({ title: 'Idea deleted', tone: 'neutral' });
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      router.push('/ideas');
    }
  };

  const handleConvert = async (overrideWorkload: boolean) => {
    setConverting(true);
    try {
      const res = await fetch(`/api/ideas/${encodeURIComponent(ideaId)}/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          template: convertTemplate,
          createMilestones: true,
          createTasks: true,
          overrideWorkload,
        }),
      });
      const j = (await res.json().catch(() => null)) as { project?: Project; duplicate?: boolean; error?: string } | null;
      if (!res.ok || !j?.project) {
        showToast({ title: j?.error || 'Conversion failed', tone: 'red' });
        return;
      }
      showToast({
        title: j.duplicate ? 'Already converted' : 'Converted to Project Workspace!',
        tone: 'green',
      });
      setConvertOpen(false);
      router.push(`/projects/${encodeURIComponent(j.project.id)}`);
    } finally {
      setConverting(false);
    }
  };

  if (loading) return <LoadingCards count={4} />;
  if (!data) {
    return (
      <Card className="p-8 text-center space-y-3">
        <p className="text-sm font-semibold">Idea not found.</p>
        <Link href="/ideas"><Button size="sm" variant="secondary">Back to Ideas</Button></Link>
      </Card>
    );
  }

  const { idea, evaluation, workload } = data;

  return (
    <div className="space-y-4">
      <Card className="p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link href="/ideas" className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--arc-text-muted)] hover:text-[var(--arc-text)]">
            <ArrowLeft className="h-3.5 w-3.5" /> Idea Incubator
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={idea.stage}
              onChange={(e) => void patchIdea({ stage: e.target.value as IdeaStage }, 'Stage updated')}
              className="min-h-[32px] text-xs py-1 w-44"
              disabled={idea.stage === 'converted'}
            >
              {IDEA_PIPELINE_STAGES.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </Select>
            {data.convertedProject ? (
              <Link href={`/projects/${encodeURIComponent(data.convertedProject.id)}`}>
                <Button size="sm" variant="secondary"><CheckCircle2 className="h-3.5 w-3.5 text-[var(--arc-success)]" /> Open Project</Button>
              </Link>
            ) : (
              <Button size="sm" onClick={() => setConvertOpen(true)}>
                <Rocket className="h-3.5 w-3.5" /> Convert to Project
              </Button>
            )}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
          <div className="min-w-0">
            <h1 className="font-editorial text-2xl sm:text-3xl font-medium truncate">{idea.title}</h1>
            <div className="mt-1 flex flex-wrap gap-1.5">
              <Badge tone="neutral">{idea.category}</Badge>
              <Badge tone="accent">{IDEA_STAGE_LABELS[idea.stage]}</Badge>
              <Badge tone={evaluation.confidenceLevel === 'high' ? 'green' : evaluation.confidenceLevel === 'medium' ? 'amber' : 'neutral'}>
                Confidence: {evaluation.confidenceLevel}
              </Badge>
            </div>
          </div>
          <div className="text-right shrink-0">
            <div className="arc-mono text-2xl font-bold text-[var(--arc-accent-text)]">{evaluation.overallScore}/100</div>
            <div className="arc-mono text-[10px] text-[var(--arc-text-muted)]">Heuristic score ({evaluation.evidenceQualityPercent}% evidence)</div>
          </div>
        </div>
      </Card>

      {/* Tabs */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {(
          [
            { id: 'overview', label: 'Overview' },
            { id: 'research', label: 'Research & Market' },
            { id: 'validation', label: `Validation (${(idea.experiments || []).length})` },
            { id: 'evaluation', label: 'Evaluation' },
            { id: 'decisions', label: 'Decisions & Links' },
            { id: 'analyst', label: 'AI Analyst' },
          ] as Array<{ id: IdeaTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              'shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-medium cursor-pointer transition-colors',
              tab === t.id
                ? 'border-[var(--arc-accent)] bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] font-semibold'
                : 'border-[var(--arc-border)] bg-[var(--arc-surface)] text-[var(--arc-text-secondary)]'
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && <OverviewEditor idea={idea} workload={workload} onSave={patchIdea} />}
      {tab === 'research' && <ResearchEditor idea={idea} onSave={patchIdea} />}
      {tab === 'validation' && <ValidationEditor idea={idea} onSave={patchIdea} onReload={loadIdea} />}
      {tab === 'evaluation' && <EvaluationPanel idea={idea} evaluation={evaluation} onSave={patchIdea} />}
      {tab === 'decisions' && <DecisionsPanel idea={idea} linkedTasks={data.linkedTasks} onSave={patchIdea} onDelete={handleDelete} />}
      {tab === 'analyst' && <IdeaAnalystPanel ideaId={idea.id} />}

      {/* Conversion Preview Modal */}
      <Modal open={convertOpen} onClose={() => setConvertOpen(false)} title="Convert Idea to Project Workspace">
        <div className="space-y-4 text-xs">
          {workload.level === 'overloaded' && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                <strong>Workload advisory:</strong> {workload.summary} You can still proceed manually below.
              </span>
            </div>
          )}
          <div className="space-y-1.5">
            <div className="font-bold">Project Template</div>
            <Select value={convertTemplate} onChange={(e) => setConvertTemplate(e.target.value as ProjectTemplateId)}>
              {Object.values(PROJECT_WORKSPACE_TEMPLATES).map((tpl) => (
                <option key={tpl.id} value={tpl.id}>{tpl.label}</option>
              ))}
            </Select>
          </div>
          <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 p-3 space-y-1 text-[var(--arc-text-secondary)]">
            <div className="font-semibold text-[var(--arc-text)]">What will be created (idempotent):</div>
            <div>• Project: <strong>{idea.title}</strong> with objectives, risks, and decision log preserved</div>
            <div>• 3 MVP starter milestones</div>
            <div>• MVP tasks from your scope (or default spec tasks)</div>
            <div>• Linked documents transferred; original idea remains linked with history intact</div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button size="sm" variant="secondary" onClick={() => setConvertOpen(false)}>Cancel</Button>
            <Button size="sm" disabled={converting} onClick={() => void handleConvert(workload.level === 'overloaded')}>
              {converting ? 'Converting…' : workload.level === 'overloaded' ? 'Convert Anyway' : 'Approve & Convert'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function OverviewEditor({ idea, workload, onSave }: { idea: StartupIdea; workload: FounderWorkloadAssessment; onSave: (p: Record<string, unknown>) => Promise<boolean> }) {
  const [title, setTitle] = useState(idea.title);
  const [category, setCategory] = useState(idea.category);
  const [summary, setSummary] = useState(idea.summary);
  const [problem, setProblem] = useState(idea.problem_statement);
  const [solution, setSolution] = useState(idea.proposed_solution);
  const [audience, setAudience] = useState(idea.target_audience);
  const [uvp, setUvp] = useState(idea.unique_value_prop);
  const [mvp, setMvp] = useState(idea.mvp_scope);

  return (
    <Card className="space-y-3">
      <div className="rounded-xl bg-[var(--arc-bg)]/60 px-3 py-2 text-xs text-[var(--arc-text-muted)]">
        <span className="font-bold text-[var(--arc-text)]">Original capture ({idea.capture_source}):</span> {idea.original_idea}
      </div>
      {workload.level !== 'light' && (
        <div className="text-xs text-amber-700 dark:text-amber-300">
          Workload check: <strong>{workload.level}</strong> ({workload.signals.join(' · ')})
        </div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Idea title" />
        <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Category" />
      </div>
      <Textarea value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Short summary" rows={2} />
      <Textarea value={problem} onChange={(e) => setProblem(e.target.value)} placeholder="Problem statement — who hurts and how badly?" rows={2} />
      <Textarea value={solution} onChange={(e) => setSolution(e.target.value)} placeholder="Proposed solution" rows={2} />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Textarea value={audience} onChange={(e) => setAudience(e.target.value)} placeholder="Target audience" rows={2} />
        <Textarea value={uvp} onChange={(e) => setUvp(e.target.value)} placeholder="Unique value proposition" rows={2} />
      </div>
      <Textarea value={mvp} onChange={(e) => setMvp(e.target.value)} placeholder="MVP scope (one feature per line — auto-converts to project tasks)" rows={3} />
      <Button size="sm" onClick={() => void onSave({ title, category, summary, problem_statement: problem, proposed_solution: solution, target_audience: audience, unique_value_prop: uvp, mvp_scope: mvp })}>
        Save Overview
      </Button>
    </Card>
  );
}

function ResearchEditor({ idea, onSave }: { idea: StartupIdea; onSave: (p: Record<string, unknown>) => Promise<boolean> }) {
  const [market, setMarket] = useState(idea.market_research);
  const [competitors, setCompetitors] = useState(idea.competitor_analysis);
  const [biz, setBiz] = useState(idea.business_model);
  const [tech, setTech] = useState(idea.technical_requirements);
  const [resources, setResources] = useState(idea.estimated_resources);
  const [cost, setCost] = useState(idea.estimated_cost !== null ? String(idea.estimated_cost) : '');
  const [hours, setHours] = useState(idea.estimated_hours !== null ? String(idea.estimated_hours) : '');
  const [risks, setRisks] = useState(idea.risks_assumptions);

  return (
    <Card className="space-y-3">
      <Textarea value={market} onChange={(e) => setMarket(e.target.value)} placeholder="Market research & demand evidence (cite real sources)" rows={3} />
      <Textarea value={competitors} onChange={(e) => setCompetitors(e.target.value)} placeholder="Competitor analysis & gaps" rows={3} />
      <Textarea value={biz} onChange={(e) => setBiz(e.target.value)} placeholder="Business model & monetization hypotheses" rows={2} />
      <Textarea value={tech} onChange={(e) => setTech(e.target.value)} placeholder="Technical requirements & stack" rows={2} />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Input value={resources} onChange={(e) => setResources(e.target.value)} placeholder="Resources needed" />
        <Input type="number" min="0" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="Estimated cost" />
        <Input type="number" min="0" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="Estimated hours to MVP" />
      </div>
      <Textarea value={risks} onChange={(e) => setRisks(e.target.value)} placeholder="Key risks & assumptions to test" rows={3} />
      <Button
        size="sm"
        onClick={() =>
          void onSave({
            market_research: market,
            competitor_analysis: competitors,
            business_model: biz,
            technical_requirements: tech,
            estimated_resources: resources,
            estimated_cost: cost.trim() ? Number(cost) : null,
            estimated_hours: hours.trim() ? Number(hours) : null,
            risks_assumptions: risks,
          })
        }
      >
        Save Research
      </Button>
    </Card>
  );
}

function ValidationEditor({ idea, onSave, onReload }: { idea: StartupIdea; onSave: (p: Record<string, unknown>, msg?: string) => Promise<boolean>; onReload: () => Promise<void> }) {
  const { showToast } = useToast();
  const [expType, setExpType] = useState<IdeaExperimentType>('interview');
  const [expTitle, setExpTitle] = useState('');
  const [expHyp, setExpHyp] = useState('');
  const [expCriteria, setExpCriteria] = useState('');
  const [expDeadline, setExpDeadline] = useState('');
  const [fbSource, setFbSource] = useState('');
  const [fbQuote, setFbQuote] = useState('');
  const [fbSentiment, setFbSentiment] = useState<'positive' | 'neutral' | 'negative'>('neutral');

  const createLinkedTask = async (expId: string, title: string, deadline: string | null) => {
    const res = await fetch(`/api/ideas/${encodeURIComponent(idea.id)}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: `Validate: ${title}`, due_date: deadline, experiment_id: expId }),
    });
    if (res.ok) {
      showToast({ title: 'Validation task added to Tasks', tone: 'green' });
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      await onReload();
    }
  };

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <div className="text-sm font-bold inline-flex items-center gap-1.5">
          <FlaskConical className="h-4 w-4 text-[var(--arc-accent-text)]" /> New Validation Experiment
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <Select value={expType} onChange={(e) => setExpType(e.target.value as IdeaExperimentType)}>
            <option value="interview">Customer Interview</option>
            <option value="survey">Survey</option>
            <option value="landing_page">Landing Page Test</option>
            <option value="prototype">Prototype Test</option>
            <option value="demand_test">Demand Validation</option>
            <option value="pricing">Pricing Experiment</option>
            <option value="competitor_comparison">Competitor Comparison</option>
          </Select>
          <Input value={expTitle} onChange={(e) => setExpTitle(e.target.value)} placeholder="Experiment title" className="sm:col-span-2" />
        </div>
        <Input value={expHyp} onChange={(e) => setExpHyp(e.target.value)} placeholder="Hypothesis to test" />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <Input value={expCriteria} onChange={(e) => setExpCriteria(e.target.value)} placeholder="Success criteria" />
          <Input type="date" value={expDeadline} onChange={(e) => setExpDeadline(e.target.value)} />
        </div>
        <Button
          size="sm"
          onClick={async () => {
            if (!expTitle.trim()) return;
            const ok = await onSave({ add_experiment: { type: expType, title: expTitle.trim(), hypothesis: expHyp, success_criteria: expCriteria, deadline: expDeadline || null } }, 'Experiment added');
            if (ok) { setExpTitle(''); setExpHyp(''); setExpCriteria(''); setExpDeadline(''); }
          }}
        >
          <Plus className="h-4 w-4" /> Add Experiment
        </Button>
      </Card>

      {(idea.experiments || []).length > 0 && (
        <Card className="space-y-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">Experiments</h3>
          {idea.experiments.map((exp) => (
            <div key={exp.id} className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 p-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold">{exp.title} <span className="text-[var(--arc-text-muted)] font-normal">({exp.type.replace(/_/g, ' ')})</span></div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Select
                    value={exp.outcome}
                    onChange={(e) => void onSave({ update_experiment: { id: exp.id, outcome: e.target.value } }, 'Outcome updated')}
                    className="min-h-[28px] text-[11px] py-0.5 w-32"
                  >
                    <option value="pending">Pending</option>
                    <option value="validated">Validated</option>
                    <option value="invalidated">Invalidated</option>
                    <option value="inconclusive">Inconclusive</option>
                  </Select>
                  {!exp.linked_task_id && (
                    <Button size="sm" variant="secondary" onClick={() => void createLinkedTask(exp.id, exp.title, exp.deadline)}>
                      + Task
                    </Button>
                  )}
                </div>
              </div>
              {exp.hypothesis && <div className="text-[var(--arc-text-secondary)]">Hypothesis: {exp.hypothesis}</div>}
              {exp.deadline && <div className="arc-mono text-[10.5px] text-[var(--arc-text-muted)]">Deadline: {exp.deadline}</div>}
            </div>
          ))}
        </Card>
      )}

      <Card className="space-y-2.5">
        <div className="text-sm font-bold inline-flex items-center gap-1.5">
          <MessageSquarePlus className="h-4 w-4 text-[var(--arc-accent-text)]" /> Customer Feedback ({(idea.feedback || []).length})
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <Input value={fbSource} onChange={(e) => setFbSource(e.target.value)} placeholder="Who / source" className="sm:col-span-3" />
          <Input value={fbQuote} onChange={(e) => setFbQuote(e.target.value)} placeholder="What they said" className="sm:col-span-6" />
          <Select value={fbSentiment} onChange={(e) => setFbSentiment(e.target.value as 'positive' | 'neutral' | 'negative')} className="sm:col-span-2">
            <option value="positive">Positive</option>
            <option value="neutral">Neutral</option>
            <option value="negative">Negative</option>
          </Select>
          <Button
            size="sm"
            className="sm:col-span-1"
            onClick={async () => {
              if (!fbSource.trim() || !fbQuote.trim()) return;
              const ok = await onSave({ add_feedback: { source: fbSource.trim(), quote: fbQuote.trim(), sentiment: fbSentiment } }, 'Feedback saved');
              if (ok) { setFbSource(''); setFbQuote(''); }
            }}
          >
            Add
          </Button>
        </div>
        {(idea.feedback || []).map((f) => (
          <div key={f.id} className="rounded-lg bg-[var(--arc-bg)]/60 px-3 py-2 text-xs flex justify-between gap-2">
            <span><strong>{f.source}:</strong> &ldquo;{f.quote}&rdquo;</span>
            <Badge tone={f.sentiment === 'positive' ? 'green' : f.sentiment === 'negative' ? 'red' : 'neutral'}>{f.sentiment}</Badge>
          </div>
        ))}
      </Card>
    </div>
  );
}

function EvaluationPanel({ idea, evaluation, onSave }: { idea: StartupIdea; evaluation: IdeaEvaluationResult; onSave: (p: Record<string, unknown>, msg?: string) => Promise<boolean> }) {
  const radarData = evaluation.factors.map((f) => ({
    factor: f.label.split(' ')[0],
    score: f.score !== null ? f.score * 10 : 0,
  }));

  return (
    <div className="space-y-4">
      <Card className="space-y-2 border-[var(--arc-accent)]/35">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-bold">Overall Heuristic Evaluation: {evaluation.overallScore}/100</div>
          <Badge tone={evaluation.confidenceLevel === 'high' ? 'green' : evaluation.confidenceLevel === 'medium' ? 'amber' : 'neutral'}>
            {evaluation.evidenceQualityPercent}% evidence · {evaluation.confidenceLevel} confidence
          </Badge>
        </div>
        <p className="text-xs text-[var(--arc-accent-text)] font-medium">Next step: {evaluation.recommendedNextStep}</p>
        <p className="text-[11px] text-[var(--arc-text-muted)]">{evaluation.disclaimer}</p>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-5">
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={radarData}>
                <PolarGrid />
                <PolarAngleAxis dataKey="factor" tick={{ fontSize: 10 }} />
                <PolarRadiusAxis domain={[0, 100]} tick={{ fontSize: 9 }} />
                <Tooltip />
                <Radar name="Score" dataKey="score" stroke="#FF6D1F" fill="#FF6D1F" fillOpacity={0.28} />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="lg:col-span-7 space-y-2">
          {evaluation.factors.map((f) => (
            <div key={f.key} className="rounded-lg bg-[var(--arc-bg)]/60 px-3 py-2 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{f.label} <span className="text-[var(--arc-text-muted)] font-normal">(wt {f.weight})</span></span>
                <div className="flex items-center gap-2">
                  <span className="arc-mono font-bold text-[var(--arc-accent-text)]">
                    {f.score !== null ? `${f.score}/10` : '—'}
                  </span>
                  <select
                    aria-label={`Override ${f.label}`}
                    value={idea.score_overrides?.[f.key] ?? ''}
                    onChange={(e) => {
                      const val = e.target.value === '' ? null : Number(e.target.value);
                      void onSave({ score_overrides: { ...(idea.score_overrides || {}), [f.key]: val } }, 'Score override updated');
                    }}
                    className="rounded border border-[var(--arc-border)] bg-[var(--arc-surface)] px-1.5 py-0.5 text-[10px]"
                  >
                    <option value="">Auto</option>
                    {[0, 2, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                      <option key={n} value={n}>{n}/10</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="text-[11px] text-[var(--arc-text-muted)]">{f.evidence}</div>
            </div>
          ))}
        </Card>
      </div>
    </div>
  );
}

function DecisionsPanel({ idea, linkedTasks, onSave, onDelete }: { idea: StartupIdea; linkedTasks: Task[]; onSave: (p: Record<string, unknown>, msg?: string) => Promise<boolean>; onDelete: () => Promise<void> }) {
  const [decision, setDecision] = useState('');
  const [rationale, setRationale] = useState('');
  const [docName, setDocName] = useState('');
  const [docUrl, setDocUrl] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);

  return (
    <div className="space-y-4">
      <Card className="space-y-2.5">
        <h3 className="text-sm font-bold">Record Decision</h3>
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <Input value={decision} onChange={(e) => setDecision(e.target.value)} placeholder="Decision (e.g., Pivot to B2B niche)" className="sm:col-span-5" />
          <Input value={rationale} onChange={(e) => setRationale(e.target.value)} placeholder="Rationale" className="sm:col-span-5" />
          <Button
            size="sm"
            className="sm:col-span-2"
            onClick={async () => {
              if (!decision.trim()) return;
              const ok = await onSave({ add_decision: { decision: decision.trim(), rationale } }, 'Decision logged');
              if (ok) { setDecision(''); setRationale(''); }
            }}
          >
            Log
          </Button>
        </div>
        {(idea.decision_history || []).map((d) => (
          <div key={d.id} className="rounded-lg bg-[var(--arc-bg)]/60 px-3 py-2 text-xs">
            <span className="arc-mono text-[10.5px] text-[var(--arc-text-muted)] mr-2">{d.date}</span>
            <strong>{d.decision}</strong>
            {d.rationale && <span className="text-[var(--arc-text-secondary)]"> — {d.rationale}</span>}
          </div>
        ))}
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <Card className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">Linked Validation Tasks ({linkedTasks.length})</h3>
          {linkedTasks.length === 0 ? (
            <p className="text-xs text-[var(--arc-text-muted)]">No tasks linked yet.</p>
          ) : (
            linkedTasks.map((t) => (
              <div key={t.id} className="flex justify-between text-xs rounded-lg bg-[var(--arc-bg)]/60 px-2.5 py-1.5">
                <span className="truncate">{t.title}</span>
                <Badge tone={t.status === 'done' ? 'green' : 'neutral'}>{t.status}</Badge>
              </div>
            ))
          )}
        </Card>
        <Card className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">Documents &amp; Links</h3>
          {(idea.linked_document_urls || []).map((doc, idx) => (
            <a key={idx} href={doc.url} target="_blank" rel="noreferrer" className="flex items-center justify-between text-xs rounded-lg bg-[var(--arc-bg)]/60 px-2.5 py-1.5 text-[var(--arc-accent-text)] hover:underline">
              <span className="truncate">{doc.name}</span>
              <ExternalLink className="h-3 w-3 shrink-0" />
            </a>
          ))}
          <div className="flex gap-1.5 pt-1">
            <Input value={docName} onChange={(e) => setDocName(e.target.value)} placeholder="Title" className="min-h-[32px] text-xs" />
            <Input value={docUrl} onChange={(e) => setDocUrl(e.target.value)} placeholder="https://..." className="min-h-[32px] text-xs" />
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                if (!docName.trim() || !docUrl.trim()) return;
                const ok = await onSave({ add_document: { name: docName.trim(), url: docUrl.trim() } }, 'Document attached');
                if (ok) { setDocName(''); setDocUrl(''); }
              }}
            >
              Add
            </Button>
          </div>
        </Card>
      </div>

      <div className="flex justify-end">
        {confirmDel ? (
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => setConfirmDel(false)}>Cancel</Button>
            <Button size="sm" variant="danger" onClick={() => void onDelete()}>Confirm Delete</Button>
          </div>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setConfirmDel(true)}>
            <Trash2 className="h-3.5 w-3.5 text-[var(--arc-danger)]" /> Delete Idea
          </Button>
        )}
      </div>
    </div>
  );
}

function IdeaAnalystPanel({ ideaId }: { ideaId: string }) {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<Array<{ q: string; answer: string; mode: string; disclaimer: string }>>([]);

  const ask = async (q: string) => {
    const clean = q.trim();
    if (!clean || busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/ideas/${encodeURIComponent(ideaId)}/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: clean }),
      });
      const j = (await res.json().catch(() => null)) as { answer?: string; mode?: string; disclaimer?: string; error?: string } | null;
      if (!res.ok || !j?.answer) throw new Error(j?.error || 'Analyst failed.');
      setItems((prev) => [{ q: clean, answer: j.answer!, mode: j.mode || 'deterministic_grounded', disclaimer: j.disclaimer || '' }, ...prev]);
      setQuestion('');
    } catch (err) {
      setItems((prev) => [{ q: clean, answer: err instanceof Error ? err.message : 'Error', mode: 'error', disclaimer: '' }, ...prev]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <div className="inline-flex items-center gap-1.5 text-sm font-bold">
          <Sparkles className="h-4 w-4 text-[var(--arc-accent-text)]" /> AI Idea Analyst
        </div>
        <div className="flex flex-wrap gap-1.5">
          {ANALYST_PROMPTS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => void ask(p)}
              className="rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)]/70 px-3 py-1 text-[11px] hover:border-[var(--arc-accent)] cursor-pointer"
            >
              {p}
            </button>
          ))}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); void ask(question); }} className="flex gap-2">
          <Input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask about assumptions, MVP, interviews, or timing..." className="flex-1" />
          <Button type="submit" size="sm" disabled={busy || !question.trim()}>
            <Send className="h-3.5 w-3.5" /> {busy ? 'Analyzing…' : 'Ask'}
          </Button>
        </form>
      </Card>

      {items.map((item, idx) => (
        <Card key={idx} className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold">{item.q}</span>
            <Badge tone={item.mode === 'ai_unverified_hypothesis' ? 'amber' : item.mode === 'error' ? 'red' : 'neutral'}>
              {item.mode === 'ai_unverified_hypothesis' ? 'AI Hypothesis (Unverified)' : item.mode === 'error' ? 'Error' : 'Deterministic'}
            </Badge>
          </div>
          <div className="text-xs leading-relaxed">
            <FormattedChatMessage content={item.answer} />
          </div>
          {item.disclaimer && <p className="text-[10.5px] text-[var(--arc-text-muted)]">{item.disclaimer}</p>}
        </Card>
      ))}
    </div>
  );
}
