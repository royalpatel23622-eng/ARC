import type { ContentItem, ContentStage } from '@/lib/types';

export type CreatorStageKey =
  | 'idea'
  | 'script'
  | 'recording'
  | 'editing'
  | 'scheduled'
  | 'published';

export interface CreatorStageDef {
  key: CreatorStageKey;
  label: string;
  iconPath: string;
  defaultDbStage: ContentStage;
  dbStages: ContentStage[];
}

export const ALL_DB_STAGES: Array<{ id: ContentStage; label: string }> = [
  { id: 'idea', label: 'Idea' },
  { id: 'research', label: 'Research' },
  { id: 'outreach', label: 'Outreach' },
  { id: 'confirmed', label: 'Confirmed' },
  { id: 'scheduled', label: 'Scheduled' },
  { id: 'recorded', label: 'Recorded' },
  { id: 'editing', label: 'Editing' },
  { id: 'ready', label: 'Ready' },
  { id: 'published', label: 'Published' },
];

/**
 * Preserves ALL 9 existing DB stages while presenting a crisp 6-stage film-strip workflow.
 */
export const CREATOR_STAGES: CreatorStageDef[] = [
  {
    key: 'idea',
    label: 'Idea',
    iconPath: '/images/content-studio/icons/idea.webp',
    defaultDbStage: 'idea',
    dbStages: ['idea'],
  },
  {
    key: 'script',
    label: 'Script',
    iconPath: '/images/content-studio/icons/script.webp',
    defaultDbStage: 'research',
    dbStages: ['research', 'outreach', 'confirmed'],
  },
  {
    key: 'recording',
    label: 'Recording',
    iconPath: '/images/content-studio/icons/recording.webp',
    defaultDbStage: 'recorded',
    dbStages: ['scheduled', 'recorded'],
  },
  {
    key: 'editing',
    label: 'Editing',
    iconPath: '/images/content-studio/icons/editing.webp',
    defaultDbStage: 'editing',
    dbStages: ['editing'],
  },
  {
    key: 'scheduled',
    label: 'Scheduled',
    iconPath: '/images/content-studio/icons/scheduled.webp',
    defaultDbStage: 'ready',
    dbStages: ['ready'],
  },
  {
    key: 'published',
    label: 'Published',
    iconPath: '/images/content-studio/icons/published.webp',
    defaultDbStage: 'published',
    dbStages: ['published'],
  },
];

export function mapDbStageToCreatorStage(stage: ContentStage): CreatorStageKey {
  for (const def of CREATOR_STAGES) {
    if (def.dbStages.includes(stage)) return def.key;
  }
  return 'idea';
}

export function getCreatorStageIcon(stage: ContentStage): string {
  const key = mapDbStageToCreatorStage(stage);
  return CREATOR_STAGES.find((d) => d.key === key)?.iconPath || '/images/content-studio/icons/idea.webp';
}

export function computeChecklistProgress(item: Pick<ContentItem, 'shoot_checklist'>): {
  done: number;
  total: number;
  percent: number;
} {
  const list = item.shoot_checklist || [];
  const total = list.length;
  const done = list.filter((c) => c.done).length;
  return {
    done,
    total,
    percent: total > 0 ? Math.round((done / total) * 100) : 0,
  };
}

export function computeCreatorStageCounts(items: ContentItem[]): Record<CreatorStageKey, number> {
  const counts: Record<CreatorStageKey, number> = {
    idea: 0,
    script: 0,
    recording: 0,
    editing: 0,
    scheduled: 0,
    published: 0,
  };
  for (const item of items) {
    const key = mapDbStageToCreatorStage(item.stage);
    counts[key] += 1;
  }
  return counts;
}

export function getNextProductionDeadline(
  items: ContentItem[],
  todayStr: string
): { item: ContentItem; kind: 'recording' | 'publish'; date: string } | null {
  const candidates: Array<{ item: ContentItem; kind: 'recording' | 'publish'; date: string }> = [];
  for (const item of items) {
    if (item.stage === 'published') continue;
    if (item.recording_date && item.recording_date >= todayStr) {
      candidates.push({ item, kind: 'recording', date: item.recording_date });
    }
    if (item.publish_date && item.publish_date >= todayStr) {
      candidates.push({ item, kind: 'publish', date: item.publish_date });
    }
  }
  candidates.sort((a, b) => a.date.localeCompare(b.date));
  return candidates[0] || null;
}

export function formatStudioDateLabel(dateStr: string | null): string {
  if (!dateStr) return 'Date not set';
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
    }).format(new Date(y, m - 1, d, 12, 0, 0));
  } catch {
    return dateStr;
  }
}
