import { z } from 'zod';
import { isValidCalendarDate } from '@/lib/ai/schemas';

export const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const hhmmSchema = z
  .string()
  .trim()
  .regex(HHMM_REGEX, 'Expected 24-hour time HH:MM.');

export const planCalendarDateSchema = z
  .string()
  .trim()
  .refine(isValidCalendarDate, { message: 'Expected a real YYYY-MM-DD calendar date.' });

export const plannerBlockKindSchema = z.enum([
  'study',
  'practice',
  'revision',
  'mock',
  'analysis',
  'buffer',
  'break',
]);

export const plannerChapterStatusSchema = z.enum([
  'not_started',
  'in_progress',
  'completed',
  'needs_revision',
  'skipped',
  'unknown',
]);

export const plannerTemplateBlockSchema = z.object({
  start_time: hhmmSchema,
  end_time: hhmmSchema,
  title: z.string().trim().min(1).max(200),
  kind: plannerBlockKindSchema.default('study'),
  subject: z.string().trim().max(100).nullable().optional().default(null),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional().default('high'),
  notes: z.string().max(600).optional().default(''),
});

export type PlannerTemplateBlock = z.infer<typeof plannerTemplateBlockSchema>;

export const plannerTemplateSchema = z.object({
  id: z.string().trim().min(1).max(60),
  label: z.string().trim().max(120).optional().default(''),
  applies_to: z
    .enum(['default', 'weekday', 'weekend', 'mock_day', 'revision_day', 'custom'])
    .default('default'),
  blocks: z.array(plannerTemplateBlockSchema).max(24),
});

export type PlannerTemplate = z.infer<typeof plannerTemplateSchema>;

export const plannerAssignmentSchema = z.object({
  date: planCalendarDateSchema,
  subject: z.string().trim().min(1).max(100),
  chapter: z.string().trim().min(1).max(180),
  kind: z
    .enum(['new_chapter', 'practice', 'revision', 'backlog'])
    .optional()
    .default('new_chapter'),
  slot_hint: z.string().trim().max(120).nullable().optional().default(null),
  notes: z.string().max(600).optional().default(''),
});

export type PlannerAssignment = z.infer<typeof plannerAssignmentSchema>;

export const plannerMockSchema = z.object({
  date: planCalendarDateSchema,
  name: z.string().trim().min(1).max(180),
  start_time: hhmmSchema.nullable().optional().default('09:00'),
  end_time: hhmmSchema.nullable().optional().default('12:00'),
  analysis_start_time: hhmmSchema.nullable().optional().default(null),
  analysis_end_time: hhmmSchema.nullable().optional().default(null),
  max_marks: z.number().positive().max(2000).nullable().optional().default(null),
  duration_minutes: z.number().int().positive().max(600).nullable().optional().default(null),
  syllabus: z.string().max(400).optional().default(''),
});

export type PlannerMock = z.infer<typeof plannerMockSchema>;

export const plannerQuestionSchema = z.object({
  id: z.string().trim().min(1).max(60),
  question: z.string().trim().min(1).max(400),
  field: z.string().trim().max(120).optional().default('general'),
  options: z.array(z.string().trim().min(1).max(120)).max(8).optional().default([]),
  reason: z.string().max(300).optional().default(''),
});

export type PlannerQuestion = z.infer<typeof plannerQuestionSchema>;

export const plannerSpecSchema = z
  .object({
    title: z.string().trim().min(1).max(180),
    summary: z.string().max(800).optional().default(''),
    exam: z
      .object({
        name: z.string().trim().min(1).max(160),
        preset_type: z.string().trim().max(60).optional().default('custom'),
        exam_date: planCalendarDateSchema.nullable().optional().default(null),
        target_score: z.number().nonnegative().max(10000).nullable().optional().default(null),
        max_score: z.number().positive().max(10000).nullable().optional().default(null),
        notes: z.string().max(800).optional().default(''),
      })
      .nullable()
      .optional()
      .default(null),
    date_range: z.object({
      start_date: planCalendarDateSchema,
      end_date: planCalendarDateSchema,
    }),
    timezone: z.string().trim().min(1).max(80).default('Asia/Kolkata'),
    daily_study_goal_minutes: z.number().int().min(30).max(960).nullable().optional().default(null),
    constraints: z
      .object({
        no_new_chapters_from: planCalendarDateSchema.nullable().optional().default(null),
        max_daily_minutes: z.number().int().min(30).max(960).nullable().optional().default(null),
        buffer_minutes_between_blocks: z.number().int().min(0).max(120).optional().default(0),
        avoid_dates: z.array(planCalendarDateSchema).max(60).optional().default([]),
        notes: z.array(z.string().max(300)).max(20).optional().default([]),
      })
      .optional()
      .default({
        no_new_chapters_from: null,
        max_daily_minutes: null,
        buffer_minutes_between_blocks: 0,
        avoid_dates: [],
        notes: [],
      }),
    briefings: z
      .object({
        morning_time: hhmmSchema.nullable().optional().default(null),
        nightly_time: hhmmSchema.nullable().optional().default(null),
      })
      .nullable()
      .optional()
      .default(null),
    subjects: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(100),
          code: z.string().trim().max(16).optional().default(''),
          color: z.string().trim().max(24).optional().default('#FF6D1F'),
          target_hours: z.number().positive().max(2000).optional().default(100),
        })
      )
      .max(20)
      .optional()
      .default([]),
    chapters: z
      .array(
        z.object({
          subject: z.string().trim().min(1).max(100),
          name: z.string().trim().min(1).max(180),
          status: plannerChapterStatusSchema.default('not_started'),
          confidence: z.number().int().min(1).max(5).nullable().optional().default(null),
          notes: z.string().max(500).optional().default(''),
        })
      )
      .max(200)
      .optional()
      .default([]),
    templates: z.array(plannerTemplateSchema).min(1).max(12),
    date_overrides: z
      .array(
        z.object({
          date: planCalendarDateSchema,
          template_id: z.string().trim().max(60).nullable().optional().default(null),
          blocks: z.array(plannerTemplateBlockSchema).max(24).optional(),
          notes: z.string().max(400).optional().default(''),
        })
      )
      .max(120)
      .optional()
      .default([]),
    assignments: z.array(plannerAssignmentSchema).max(400).optional().default([]),
    mocks: z.array(plannerMockSchema).max(40).optional().default([]),
    revision_rule: z
      .object({
        intervals_days: z
          .array(z.number().int().min(1).max(90))
          .min(1)
          .max(6)
          .optional()
          .default([1, 3, 7]),
        include_new_chapters: z.boolean().optional().default(true),
        include_mocks: z.boolean().optional().default(false),
        include_mistakes_on_log_only: z.boolean().optional().default(true),
        title_prefix: z.string().trim().max(40).optional().default('Revise'),
      })
      .optional()
      .default({
        intervals_days: [1, 3, 7],
        include_new_chapters: true,
        include_mocks: false,
        include_mistakes_on_log_only: true,
        title_prefix: 'Revise',
      }),
    open_questions: z.array(plannerQuestionSchema).max(20).optional().default([]),
    unsupported_items: z.array(z.string().max(300)).max(20).optional().default([]),
  })
  .superRefine((spec, ctx) => {
    if (spec.date_range.end_date < spec.date_range.start_date) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['date_range', 'end_date'],
        message: 'end_date must be on or after start_date.',
      });
    }
    const startMs = Date.parse(`${spec.date_range.start_date}T00:00:00Z`);
    const endMs = Date.parse(`${spec.date_range.end_date}T00:00:00Z`);
    const spanDays = Math.round((endMs - startMs) / 86_400_000) + 1;
    if (spanDays > 120) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['date_range', 'end_date'],
        message: 'Planner supports at most 120 days in a single plan.',
      });
    }
  });

export type PlannerSpec = z.infer<typeof plannerSpecSchema>;

export interface PlannedTaskItem {
  key: string;
  due_date: string;
  start_time: string | null;
  end_time: string | null;
  estimated_minutes: number;
  title: string;
  description: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  kind: z.infer<typeof plannerBlockKindSchema>;
  subject_name: string | null;
  chapter_name: string | null;
  is_planned_mock: boolean;
  is_new_chapter: boolean;
}

export interface PlannedRevisionItem {
  key: string;
  due_date: string;
  interval_days: number;
  custom_intervals: number[];
  title: string;
  subject_name: string | null;
  chapter_name: string | null;
  source_date: string;
}

export interface PlannedChapterUpdate {
  key: string;
  subject_name: string;
  chapter_name: string;
  status: 'not_started' | 'in_progress' | 'completed' | 'needs_revision' | 'skipped';
  confidence: number | null;
  notes: string;
}

export interface PlannerConflict {
  kind: 'existing_task' | 'existing_revision' | 'google_calendar' | 'block_overlap';
  date: string;
  time_range: string | null;
  planned_title: string;
  existing_title: string;
  existing_id?: string;
}

export interface PlannerDaySummary {
  date: string;
  weekday: string;
  template_id: string;
  total_minutes: number;
  tasks: PlannedTaskItem[];
  revisions: PlannedRevisionItem[];
  warnings: string[];
}

export interface ExpandedPlan {
  plan_id: string;
  title: string;
  timezone: string;
  date_range: { start_date: string; end_date: string };
  total_days: number;
  daily_study_goal_minutes: number | null;
  exam: PlannerSpec['exam'];
  briefings: PlannerSpec['briefings'];
  constraints: PlannerSpec['constraints'];
  subjects: PlannerSpec['subjects'];
  chapter_updates: PlannedChapterUpdate[];
  skipped_chapters: Array<{ subject: string; name: string }>;
  tasks: PlannedTaskItem[];
  revisions: PlannedRevisionItem[];
  days: PlannerDaySummary[];
  stats: {
    total_tasks: number;
    planned_mocks: number;
    total_revisions: number;
    total_chapter_updates: number;
    total_minutes: number;
    avg_daily_minutes: number;
    min_daily_minutes: number;
    max_daily_minutes: number;
  };
  warnings: string[];
  validation_errors: string[];
  unsupported_items: string[];
}

export interface PlannerDraftRecord {
  plan_id: string;
  conversation_id: string | null;
  status: 'needs_clarification' | 'ready' | 'approved' | 'partially_failed' | 'undone' | 'discarded';
  source_instruction: string;
  revision_count: number;
  spec: PlannerSpec;
  expanded: ExpandedPlan;
  conflicts: PlannerConflict[];
  open_questions: PlannerQuestion[];
  created_at: string;
  updated_at: string;
}

export interface SavedPlanItemRef {
  table: 'tasks' | 'revisions';
  id: string;
  plan_item_key: string;
  title: string;
  due_date: string | null;
  created_at_snapshot: string;
  updated_at_snapshot: string | null;
  status_snapshot: string;
}

export interface SavedPlanManifest {
  plan_id: string;
  title: string;
  status: 'saved' | 'partial' | 'undone';
  date_range: { start_date: string; end_date: string };
  timezone: string;
  no_new_chapters_from: string | null;
  created_items: SavedPlanItemRef[];
  skipped_keys: string[];
  failed_items: Array<{
    table: 'tasks' | 'revisions';
    plan_item_key: string;
    title: string;
    due_date: string | null;
    error: string;
  }>;
  profile_goal_previous?: number | null;
  exam_created_id?: string | null;
  created_subject_ids?: string[];
  created_chapter_ids?: string[];
  updated_chapter_previous?: Array<{
    id: string;
    status: string;
    notes: string;
    confidence: number;
  }>;
  counts: {
    tasks_created: number;
    tasks_skipped: number;
    tasks_failed: number;
    revisions_created: number;
    revisions_skipped: number;
    revisions_failed: number;
    chapters_created: number;
    chapters_updated: number;
    subjects_created: number;
    exam_action: 'created' | 'reused' | 'updated' | 'none';
    profile_goal_updated: boolean;
  };
  verified_readback: {
    tasks_present: number;
    revisions_present: number;
  };
  saved_at: string;
  undone_at: string | null;
  spec: PlannerSpec;
}
