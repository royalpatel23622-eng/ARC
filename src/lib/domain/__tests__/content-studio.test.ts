import { describe, expect, it } from 'vitest';
import {
  computeChecklistProgress,
  computeCreatorStageCounts,
  getNextProductionDeadline,
  mapDbStageToCreatorStage,
} from '@/lib/domain/content-studio';
import type { ContentItem } from '@/lib/types';

function makeEpisode(overrides: Partial<ContentItem>): ContentItem {
  return {
    id: overrides.id || 'c1',
    user_id: 'u1',
    title: overrides.title || 'Episode 1',
    series: 'Startup Diaries',
    category: 'Founder Interview',
    stage: overrides.stage || 'idea',
    description: '',
    research_notes: '',
    interview_questions: [],
    guest_contact_id: null,
    guest_name: '',
    guest_company: '',
    guest_links: [],
    recording_date: overrides.recording_date ?? null,
    shoot_checklist: overrides.shoot_checklist || [],
    editing_status: 'not_started',
    thumbnail_status: 'not_started',
    publish_date: overrides.publish_date ?? null,
    youtube_url: '',
    shorts_notes: '',
    views_count: null,
    likes_count: null,
    comments_count: null,
    project_id: null,
    created_at: '',
    updated_at: '',
  };
}

describe('content-studio domain helpers', () => {
  it('maps all 9 legacy DB stages cleanly into the 6 creator film-strip stages', () => {
    expect(mapDbStageToCreatorStage('idea')).toBe('idea');
    expect(mapDbStageToCreatorStage('research')).toBe('script');
    expect(mapDbStageToCreatorStage('outreach')).toBe('script');
    expect(mapDbStageToCreatorStage('confirmed')).toBe('script');
    expect(mapDbStageToCreatorStage('scheduled')).toBe('recording');
    expect(mapDbStageToCreatorStage('recorded')).toBe('recording');
    expect(mapDbStageToCreatorStage('editing')).toBe('editing');
    expect(mapDbStageToCreatorStage('ready')).toBe('scheduled');
    expect(mapDbStageToCreatorStage('published')).toBe('published');
  });

  it('computes real stage counts and finds nearest genuine upcoming deadline', () => {
    const items = [
      makeEpisode({ id: '1', stage: 'idea' }),
      makeEpisode({ id: '2', stage: 'outreach', recording_date: '2027-01-12' }),
      makeEpisode({ id: '3', stage: 'editing', publish_date: '2027-01-05' }),
      makeEpisode({ id: '4', stage: 'published', publish_date: '2026-12-28' }),
    ];

    const counts = computeCreatorStageCounts(items);
    expect(counts.idea).toBe(1);
    expect(counts.script).toBe(1);
    expect(counts.editing).toBe(1);
    expect(counts.published).toBe(1);

    const next = getNextProductionDeadline(items, '2026-12-27');
    expect(next?.item.id).toBe('3');
    expect(next?.kind).toBe('publish');
    expect(next?.date).toBe('2027-01-05');

    expect(getNextProductionDeadline([makeEpisode({ id: '5', stage: 'idea' })], '2026-12-27')).toBeNull();
  });

  it('computes accurate checklist progress', () => {
    const progress = computeChecklistProgress({
      shoot_checklist: [
        { id: '1', label: 'Mic', done: true },
        { id: '2', label: 'Cam', done: false },
      ],
    });
    expect(progress).toEqual({ done: 1, total: 2, percent: 50 });
  });
});
