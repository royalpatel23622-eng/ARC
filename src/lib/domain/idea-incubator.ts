import type {
  ContentItem,
  IdeaEvaluationWeights,
  IdeaStage,
  Project,
  StartupIdea,
  Task,
} from '@/lib/types';
import type { ProjectTemplateId } from '@/lib/domain/project-intelligence';

export const IDEA_PIPELINE_STAGES: Array<{ id: IdeaStage; label: string; core: boolean }> = [
  { id: 'captured', label: 'Captured', core: true },
  { id: 'research', label: 'Research', core: true },
  { id: 'validation', label: 'Validation', core: true },
  { id: 'evaluation', label: 'Evaluation', core: true },
  { id: 'ready_to_build', label: 'Ready to Build', core: true },
  { id: 'converted', label: 'Converted', core: true },
  { id: 'parked', label: 'Parked', core: false },
  { id: 'rejected', label: 'Rejected', core: false },
  { id: 'archived', label: 'Archived', core: false },
];

export const IDEA_STAGE_LABELS: Record<IdeaStage, string> = {
  captured: 'Captured',
  research: 'Research',
  validation: 'Validation',
  evaluation: 'Evaluation',
  ready_to_build: 'Ready to Build',
  converted: 'Converted to Project',
  parked: 'Parked',
  rejected: 'Rejected',
  archived: 'Archived',
};

export const DEFAULT_EVALUATION_WEIGHTS: IdeaEvaluationWeights = {
  problemSeverity: 14,
  marketDemand: 14,
  technicalFeasibility: 10,
  competitiveAdvantage: 10,
  monetizationPotential: 12,
  resourceRequirements: 7,
  founderExperience: 8,
  timeCommitment: 7,
  validationResults: 12,
  projectAlignment: 6,
};

export const EVALUATION_FACTOR_LABELS: Record<keyof IdeaEvaluationWeights, string> = {
  problemSeverity: 'Problem Severity',
  marketDemand: 'Market Demand Evidence',
  technicalFeasibility: 'Technical Feasibility',
  competitiveAdvantage: 'Competitive Advantage',
  monetizationPotential: 'Monetization Potential',
  resourceRequirements: 'Resource Efficiency',
  founderExperience: 'Founder Fit & Knowledge',
  timeCommitment: 'Time Commitment Fit',
  validationResults: 'Validation Results',
  projectAlignment: 'Alignment w/ Projects',
};

/**
 * Prevents accidental reversion of converted ideas while keeping workflow flexible.
 */
export function canTransitionIdeaStage(from: IdeaStage, to: IdeaStage): boolean {
  if (from === to) return true;
  if (from === 'converted' && to !== 'archived') return false;
  return true;
}

/**
 * Extracts structured initial fields from a raw text or voice capture while
 * strictly preserving the user's exact original wording.
 */
export function extractIdeaDraftFromText(rawText: string): {
  title: string;
  original_idea: string;
  summary: string;
  category: string;
} {
  const original = rawText.trim();
  const stripped = original
    .replace(/^(?:hey\s+)?arc[,:\s]+/i, '')
    .replace(/^(?:please\s+)?(?:save|capture|add|log|record|note)\s+(?:an?\s+)?(?:startup\s+)?idea\s+(?:about|for|that|on)?\s*/i, '')
    .trim();

  const body = stripped || original;
  let category = 'Startup';
  if (/\b(youtube|podcast|video|content|creator|media|newsletter)\b/i.test(body)) category = 'Content';
  else if (/\b(ai|agent|automation|llm|saas|platform|api|app|software|tool|cli)\b/i.test(body)) category = 'SaaS / Tech';
  else if (/\b(study|education|exam|learning|student|course)\b/i.test(body)) category = 'EdTech';
  else if (/\b(health|fitness|wellness|medical|clinic)\b/i.test(body)) category = 'Health';
  else if (/\b(finance|fintech|payment|budget|invest|money)\b/i.test(body)) category = 'FinTech';
  else if (/\b(marketplace|ecommerce|shop|store|delivery|local)\b/i.test(body)) category = 'Commerce';

  const firstSentence = body.split(/[.!?\n]/)[0]?.trim() || body;
  const words = firstSentence.split(/\s+/);
  const title =
    words.length > 9
      ? `${words.slice(0, 9).join(' ')}…`
      : firstSentence.charAt(0).toUpperCase() + firstSentence.slice(1);

  return {
    title: title.slice(0, 120) || 'Untitled Idea',
    original_idea: original,
    summary: body.slice(0, 500),
    category,
  };
}

export interface IdeaFactorEvaluation {
  key: keyof IdeaEvaluationWeights;
  label: string;
  weight: number;
  score: number | null; // 0..10, or null when insufficient data
  evidence: string;
  source: 'recorded' | 'override' | 'missing';
}

export interface IdeaEvaluationResult {
  overallScore: number; // 0..100 heuristic score
  evidenceQualityPercent: number; // % of factors backed by real recorded data
  confidenceLevel: 'low' | 'medium' | 'high';
  factors: IdeaFactorEvaluation[];
  missingFields: string[];
  recommendedNextStep: string;
  disclaimer: string;
}

export function evaluateIdea(
  idea: StartupIdea,
  activeProjects: Project[] = [],
  customWeights?: Partial<IdeaEvaluationWeights> | null
): IdeaEvaluationResult {
  const weights: IdeaEvaluationWeights = {
    ...DEFAULT_EVALUATION_WEIGHTS,
    ...(idea.evaluation_weights || {}),
    ...(customWeights || {}),
  };
  const overrides = idea.score_overrides || {};
  const missingFields: string[] = [];

  const textScore = (val: string, missingLabel: string, strongLen = 80): { score: number | null; evidence: string } => {
    const clean = (val || '').trim();
    if (!clean) {
      missingFields.push(missingLabel);
      return { score: null, evidence: 'Missing — add details to score accurately.' };
    }
    if (clean.length >= strongLen) return { score: 8, evidence: `Documented (${clean.length} chars).` };
    if (clean.length >= 25) return { score: 6, evidence: `Brief note recorded (${clean.length} chars).` };
    return { score: 4, evidence: 'Short draft — expand with evidence.' };
  };

  // Derive deterministic evidence scores
  const problem = textScore(idea.problem_statement, 'Problem statement', 70);
  const market = textScore(idea.market_research, 'Market research', 100);
  const tech = textScore(idea.technical_requirements, 'Technical requirements', 60);
  const advantage = textScore(idea.unique_value_prop || idea.competitor_analysis, 'UVP / Competitor analysis', 60);
  const monetization = textScore(idea.business_model, 'Business model', 60);

  let resourceScore: number | null = null;
  let resourceEvidence = 'Missing estimated cost/resources.';
  if (idea.estimated_cost !== null && idea.estimated_cost !== undefined) {
    if (idea.estimated_cost === 0) {
      resourceScore = 9;
      resourceEvidence = 'Zero-cost bootstrap estimate recorded.';
    } else if (idea.estimated_cost <= 5000) {
      resourceScore = 8;
      resourceEvidence = `Low initial cost estimate (${idea.estimated_cost}).`;
    } else if (idea.estimated_cost <= 25000) {
      resourceScore = 6;
      resourceEvidence = `Moderate cost estimate (${idea.estimated_cost}).`;
    } else {
      resourceScore = 3;
      resourceEvidence = `High upfront cost estimate (${idea.estimated_cost}).`;
    }
  } else if (idea.estimated_resources.trim()) {
    resourceScore = 6;
    resourceEvidence = 'Qualitative resource note recorded.';
  } else {
    missingFields.push('Estimated resources & cost');
  }

  let timeScore: number | null = null;
  let timeEvidence = 'Missing estimated hours to MVP.';
  if (idea.estimated_hours !== null && idea.estimated_hours !== undefined) {
    if (idea.estimated_hours <= 40) {
      timeScore = 9;
      timeEvidence = `Fast MVP (~${idea.estimated_hours}h estimated).`;
    } else if (idea.estimated_hours <= 120) {
      timeScore = 6;
      timeEvidence = `Moderate build (~${idea.estimated_hours}h estimated).`;
    } else {
      timeScore = 3;
      timeEvidence = `Large commitment (~${idea.estimated_hours}h estimated).`;
    }
  } else {
    missingFields.push('Estimated hours');
  }

  const experiments = idea.experiments || [];
  const validated = experiments.filter((e) => e.outcome === 'validated').length;
  const invalidated = experiments.filter((e) => e.outcome === 'invalidated').length;
  const feedbackPositive = (idea.feedback || []).filter((f) => f.sentiment === 'positive').length;
  let validationScore: number | null = null;
  let validationEvidence = 'No validation experiments or feedback recorded.';
  if (experiments.length > 0 || (idea.feedback || []).length > 0) {
    if (validated > 0) {
      validationScore = Math.min(10, 6 + validated * 2 + (feedbackPositive > 0 ? 1 : 0) - invalidated);
      validationEvidence = `${validated} validated, ${invalidated} invalidated experiment(s), ${feedbackPositive} positive feedback item(s).`;
    } else if (invalidated > 0) {
      validationScore = Math.max(1, 4 - invalidated);
      validationEvidence = `${invalidated} invalidated experiment(s) recorded.`;
    } else {
      validationScore = 4;
      validationEvidence = `${experiments.length} pending experiment(s), ${(idea.feedback || []).length} feedback note(s).`;
    }
  } else {
    missingFields.push('Validation experiments');
  }

  // Dynamic project alignment (checks token overlap with user's actual projects — zero hardcoded names!)
  let alignmentScore: number | null = null;
  let alignmentEvidence = 'No active projects to compare alignment.';
  const ideaTokens = new Set(
    `${idea.title} ${idea.category} ${idea.summary} ${idea.target_audience}`
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length >= 4)
  );
  if (activeProjects.length > 0) {
    let bestMatchName = '';
    let bestHits = 0;
    for (const proj of activeProjects) {
      const pText = `${proj.name} ${proj.category} ${proj.description}`.toLowerCase();
      let hits = 0;
      for (const tok of ideaTokens) {
        if (pText.includes(tok)) hits += 1;
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestMatchName = proj.name;
      }
    }
    if (bestHits >= 2) {
      alignmentScore = 9;
      alignmentEvidence = `Strong overlap with active project "${bestMatchName}" (${bestHits} shared keywords).`;
    } else if (bestHits === 1) {
      alignmentScore = 7;
      alignmentEvidence = `Partial synergy with "${bestMatchName}".`;
    } else {
      alignmentScore = 5;
      alignmentEvidence = 'Distinct from current active projects.';
    }
  }

  const founderExp = {
    score: idea.technical_requirements.trim() && idea.proposed_solution.trim() ? 7 : null,
    evidence:
      idea.technical_requirements.trim() && idea.proposed_solution.trim()
        ? 'Derived from documented solution & technical notes (override manually for precision).'
        : 'Add override score or technical requirements to assess founder fit.',
  };
  if (founderExp.score === null) missingFields.push('Founder fit / experience');

  const rawFactors: Array<{ key: keyof IdeaEvaluationWeights; base: { score: number | null; evidence: string } }> = [
    { key: 'problemSeverity', base: problem },
    { key: 'marketDemand', base: market },
    { key: 'technicalFeasibility', base: tech },
    { key: 'competitiveAdvantage', base: advantage },
    { key: 'monetizationPotential', base: monetization },
    { key: 'resourceRequirements', base: { score: resourceScore, evidence: resourceEvidence } },
    { key: 'founderExperience', base: founderExp },
    { key: 'timeCommitment', base: { score: timeScore, evidence: timeEvidence } },
    { key: 'validationResults', base: { score: validationScore, evidence: validationEvidence } },
    { key: 'projectAlignment', base: { score: alignmentScore, evidence: alignmentEvidence } },
  ];

  let weightedSum = 0;
  let weightCovered = 0;
  let totalWeight = 0;

  const factors: IdeaFactorEvaluation[] = rawFactors.map(({ key, base }) => {
    const w = Math.max(0, Number(weights[key] ?? 0));
    totalWeight += w;
    const override = overrides[key];
    const hasOverride = typeof override === 'number' && Number.isFinite(override);
    const score = hasOverride ? Math.min(10, Math.max(0, override)) : base.score;
    const source: IdeaFactorEvaluation['source'] = hasOverride
      ? 'override'
      : base.score !== null
        ? 'recorded'
        : 'missing';
    if (score !== null && w > 0) {
      weightedSum += (score / 10) * w;
      weightCovered += w;
    }
    return {
      key,
      label: EVALUATION_FACTOR_LABELS[key],
      weight: w,
      score,
      evidence: hasOverride ? `Manual override (${score}/10).` : base.evidence,
      source,
    };
  });

  const evidenceQualityPercent =
    totalWeight > 0 ? Math.round((weightCovered / totalWeight) * 100) : 0;
  const overallScore =
    weightCovered > 0 ? Math.round((weightedSum / weightCovered) * 100) : 0;
  const confidenceLevel: IdeaEvaluationResult['confidenceLevel'] =
    evidenceQualityPercent >= 75 ? 'high' : evidenceQualityPercent >= 45 ? 'medium' : 'low';

  const recommendedNextStep =
    !idea.problem_statement.trim()
      ? 'Clarify the problem statement and target audience before researching solutions.'
      : experiments.length === 0
        ? 'Design one low-cost validation experiment (e.g., 5 customer interviews).'
        : invalidated > validated
          ? 'Review invalidated assumptions and decide whether to pivot or park this idea.'
          : confidenceLevel === 'low'
            ? `Fill missing evidence (${missingFields.slice(0, 2).join(', ')}) to raise confidence.`
            : overallScore >= 70
              ? 'Strong recorded evidence — preview conversion when founder workload permits.'
              : 'Run one more focused validation test before committing build time.';

  return {
    overallScore,
    evidenceQualityPercent,
    confidenceLevel,
    factors,
    missingFields,
    recommendedNextStep,
    disclaimer:
      'Heuristic score computed strictly from your recorded evidence and configured weights — NOT a probability of business success.',
  };
}

export interface FounderWorkloadAssessment {
  level: 'light' | 'moderate' | 'overloaded';
  loadScore: number; // 0..100
  activeProjectsCount: number;
  blockedProjectsCount: number;
  overdueTasksCount: number;
  upcomingDeadlinesCount: number;
  dailyStudyGoalMinutes: number;
  upcomingContentCount: number;
  signals: string[];
  recommendation: 'ready' | 'validate_first' | 'park_for_now';
  summary: string;
}

export function assessFounderWorkload(params: {
  projects: Project[];
  tasks: Task[];
  contentItems: ContentItem[];
  dailyStudyGoalMinutes: number;
  todayStr: string;
}): FounderWorkloadAssessment {
  const activeProjects = params.projects.filter(
    (p) => p.status === 'active' || p.status === 'planning'
  );
  const blockedProjects = activeProjects.filter((p) => p.risks_blockers.trim().length > 0);
  const openTasks = params.tasks.filter((t) => t.status !== 'done');
  const overdueTasks = openTasks.filter((t) => Boolean(t.due_date && t.due_date < params.todayStr));

  const horizonDt = new Date(`${params.todayStr}T00:00:00.000Z`);
  horizonDt.setUTCDate(horizonDt.getUTCDate() + 7);
  const horizonStr = horizonDt.toISOString().slice(0, 10);
  const upcomingDeadlines = openTasks.filter(
    (t) => Boolean(t.due_date && t.due_date >= params.todayStr && t.due_date <= horizonStr)
  );
  const upcomingContent = params.contentItems.filter(
    (c) =>
      c.stage !== 'published' &&
      ((c.recording_date && c.recording_date >= params.todayStr && c.recording_date <= horizonStr) ||
        (c.publish_date && c.publish_date >= params.todayStr && c.publish_date <= horizonStr))
  );

  let load = 0;
  const signals: string[] = [];

  if (activeProjects.length > 0) {
    load += Math.min(30, activeProjects.length * 10);
    signals.push(`${activeProjects.length} active project(s)`);
  }
  if (blockedProjects.length > 0) {
    load += Math.min(15, blockedProjects.length * 8);
    signals.push(`${blockedProjects.length} project(s) with recorded blockers`);
  }
  if (overdueTasks.length > 0) {
    load += Math.min(25, overdueTasks.length * 6);
    signals.push(`${overdueTasks.length} overdue task(s)`);
  }
  if (upcomingDeadlines.length > 0) {
    load += Math.min(15, upcomingDeadlines.length * 2);
  }
  if (params.dailyStudyGoalMinutes >= 360) {
    load += 20;
    signals.push(`High daily study goal (${params.dailyStudyGoalMinutes}m/day)`);
  } else if (params.dailyStudyGoalMinutes >= 180) {
    load += 10;
    signals.push(`Study goal (${params.dailyStudyGoalMinutes}m/day)`);
  }
  if (upcomingContent.length > 0) {
    load += Math.min(10, upcomingContent.length * 5);
    signals.push(`${upcomingContent.length} upcoming Content Studio deadline(s)`);
  }

  const loadScore = Math.min(100, load);
  const level: FounderWorkloadAssessment['level'] =
    loadScore >= 65 ? 'overloaded' : loadScore >= 35 ? 'moderate' : 'light';
  const recommendation: FounderWorkloadAssessment['recommendation'] =
    level === 'overloaded'
      ? 'park_for_now'
      : level === 'moderate'
        ? 'validate_first'
        : 'ready';
  const summary =
    level === 'overloaded'
      ? 'Current workload is heavy. Consider parking or running only lightweight validation before starting a new build (you can still override).'
      : level === 'moderate'
        ? 'Moderate workload detected. Recommend validating assumptions before spinning up a full project.'
        : 'Capacity looks open for a focused new build or validation sprint.';

  return {
    level,
    loadScore,
    activeProjectsCount: activeProjects.length,
    blockedProjectsCount: blockedProjects.length,
    overdueTasksCount: overdueTasks.length,
    upcomingDeadlinesCount: upcomingDeadlines.length,
    dailyStudyGoalMinutes: params.dailyStudyGoalMinutes,
    upcomingContentCount: upcomingContent.length,
    signals,
    recommendation,
    summary,
  };
}

export function buildProjectConversionPreview(idea: StartupIdea): {
  name: string;
  category: string;
  suggestedTemplate: ProjectTemplateId;
  description: string;
  objectives: string;
  risks_blockers: string;
  decisions_log: string;
  suggestedMilestones: Array<{ title: string; due_date: string | null }>;
  suggestedTasks: Array<{ title: string; priority: Task['priority'] }>;
  documents: Array<{ name: string; url: string }>;
} {
  const catLower = `${idea.category} ${idea.title} ${idea.summary}`.toLowerCase();
  let suggestedTemplate: ProjectTemplateId = 'saas_startup';
  if (/content|youtube|podcast|video|media/.test(catLower)) suggestedTemplate = 'content_creation';
  else if (/research|paper|study/.test(catLower)) suggestedTemplate = 'research';
  else if (/personal|health|fitness/.test(catLower)) suggestedTemplate = 'personal';
  else if (/cli|library|api|tool|dev|software/.test(catLower)) suggestedTemplate = 'software_dev';

  const objectives = [
    idea.problem_statement ? `Problem: ${idea.problem_statement}` : '',
    idea.target_audience ? `Audience: ${idea.target_audience}` : '',
    idea.unique_value_prop ? `UVP: ${idea.unique_value_prop}` : '',
    idea.mvp_scope ? `MVP Scope: ${idea.mvp_scope}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const decisions = (idea.decision_history || [])
    .map((d) => `[${d.date}] ${d.decision}${d.rationale ? ` — ${d.rationale}` : ''}`)
    .join('\n');

  const mvpLines = (idea.mvp_scope || '')
    .split('\n')
    .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter(Boolean)
    .slice(0, 6);

  const suggestedMilestones = [
    { title: 'MVP Specification & Scope Lock', due_date: null },
    { title: 'Core Prototype Ready', due_date: null },
    { title: 'First User Validation Batch', due_date: null },
  ];

  const suggestedTasks: Array<{ title: string; priority: Task['priority'] }> =
    mvpLines.length > 0
      ? mvpLines.map((line, i) => ({
          title: line.slice(0, 140),
          priority: i === 0 ? 'high' : 'medium',
        }))
      : [
          { title: `Draft MVP spec for ${idea.title}`, priority: 'high' },
          { title: `Build core proof-of-concept for ${idea.title}`, priority: 'medium' },
        ];

  return {
    name: idea.title,
    category: idea.category || 'Venture',
    suggestedTemplate,
    description: idea.summary || idea.proposed_solution || (idea.original_idea || '').slice(0, 400),
    objectives,
    risks_blockers: idea.risks_assumptions || '',
    decisions_log: decisions || `[${new Date().toISOString().slice(0, 10)}] Converted from Idea Incubator.`,
    suggestedMilestones,
    suggestedTasks,
    documents: idea.linked_document_urls || [],
  };
}
