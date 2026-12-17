import { z } from 'zod';

export const COMMAND_DOMAINS = ['Study', 'Business', 'Personal', 'Finance'] as const;
export type CommandDomain = (typeof COMMAND_DOMAINS)[number];

/**
 * Strictly validates a YYYY-MM-DD calendar date without silent JS date rollover
 * (e.g., rejects 2026-02-30, 2026-04-31, 2026-13-01).
 */
export function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d, 0, 0, 0, 0);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export const calendarDateSchema = z
  .string()
  .refine(isValidCalendarDate, { message: 'Invalid calendar date (expected real YYYY-MM-DD).' });

export const createTaskPayloadSchema = z.object({
  title: z.string().trim().min(1).max(240),
  description: z.string().max(4000).optional().default(''),
  domain: z.enum(COMMAND_DOMAINS).optional().default('Personal'),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional().default('medium'),
  due_date: calendarDateSchema.nullable().optional().default(null),
  reminder_at: z.string().datetime({ offset: true }).nullable().optional().default(null),
  is_top_three: z.boolean().optional().default(false),
  project_id: z.string().nullable().optional().default(null),
  goal_id: z.string().nullable().optional().default(null),
  subject_id: z.string().nullable().optional().default(null),
  estimated_minutes: z.number().int().positive().max(1440).nullable().optional().default(null),
  recurrence: z.enum(['none', 'daily', 'weekly', 'monthly']).optional().default('none'),
  subtasks: z.array(z.string().trim().min(1).max(200)).max(12).optional().default([]),
  source_kind: z.string().max(80).optional(),
  source_excerpt: z.string().max(500).optional(),
});

export const createStudyPlanTasksPayloadSchema = z.object({
  tasks: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(240),
        description: z.string().max(2000).optional().default('Scheduled via ARC study plan'),
        due_date: calendarDateSchema.nullable().optional().default(null),
        subject_id: z.string().nullable().optional().default(null),
        estimated_minutes: z.number().int().positive().max(600).optional().default(60),
      })
    )
    .min(1)
    .max(14),
  source_excerpt: z.string().max(500).optional(),
});

export const updateTaskDeadlinePayloadSchema = z.object({
  task_id: z.string().trim().min(1),
  due_date: calendarDateSchema,
  reason: z.string().max(300).optional(),
});

export const setDailyPrioritiesPayloadSchema = z.object({
  task_ids: z.array(z.string().trim().min(1)).min(1).max(3),
  rationale: z.string().max(500).optional(),
});

export const deleteTasksPayloadSchema = z.object({
  task_ids: z.array(z.string().trim().min(1)).min(1).max(50),
  mode: z.enum(['single', 'bulk_completed', 'bulk_filtered']).optional().default('single'),
  reason: z.string().max(300).optional(),
});

export const createNotePayloadSchema = z.object({
  title: z.string().trim().min(1).max(240),
  content: z.string().max(8000).optional().default(''),
  folder: z.string().max(80).optional().default('ARC Assistant'),
  tags: z.array(z.string().max(50)).max(12).optional().default([]),
  project_id: z.string().nullable().optional().default(null),
  subject_id: z.string().nullable().optional().default(null),
  source_excerpt: z.string().max(500).optional(),
});

export const createRevisionPayloadSchema = z.object({
  title: z.string().trim().min(1).max(240),
  due_date: calendarDateSchema,
  subject_id: z.string().nullable().optional().default(null),
  source_excerpt: z.string().max(500).optional(),
});

export const createGoogleCalendarEventPayloadSchema = z.object({
  calendar_id: z.string().trim().min(1).optional().default('primary'),
  summary: z.string().trim().min(1).max(240),
  description: z.string().max(4000).optional().default(''),
  location: z.string().max(500).optional().default(''),
  is_all_day: z.boolean().optional().default(false),
  start_date: calendarDateSchema,
  end_date: calendarDateSchema.optional(),
  start_time: z
    .string()
    .regex(/^([01]\d|2[0-3]):([0-5]\d)$/)
    .optional(),
  end_time: z
    .string()
    .regex(/^([01]\d|2[0-3]):([0-5]\d)$/)
    .optional(),
  duration_minutes: z.number().int().min(5).max(1440).optional().default(60),
  time_zone: z.string().trim().min(1).max(80).optional().default('Asia/Kolkata'),
  attendees: z.array(z.string().trim().email()).max(30).optional(),
  request_id: z.string().trim().min(8).max(120),
});

export const updateGoogleCalendarEventPayloadSchema = z.object({
  event_record_id: z.string().trim().min(1),
  expected_etag: z.string().optional(),
  summary: z.string().trim().min(1).max(240).optional(),
  description: z.string().max(4000).optional(),
  location: z.string().max(500).optional(),
  is_all_day: z.boolean().optional(),
  start_date: calendarDateSchema.optional(),
  end_date: calendarDateSchema.optional(),
  start_time: z
    .string()
    .regex(/^([01]\d|2[0-3]):([0-5]\d)$/)
    .optional(),
  end_time: z
    .string()
    .regex(/^([01]\d|2[0-3]):([0-5]\d)$/)
    .optional(),
  duration_minutes: z.number().int().min(5).max(1440).optional(),
  attendees: z.array(z.string().trim().email()).max(30).optional(),
  time_zone: z.string().trim().min(1).max(80).optional(),
});

export const deleteGoogleCalendarEventPayloadSchema = z.object({
  event_record_id: z.string().trim().min(1),
  summary: z.string().trim().min(1).max(240),
  start_date: calendarDateSchema.optional(),
});

export const executeComputerCommandPayloadSchema = z.object({
  command: z.string().trim().min(1).max(1000),
});

export const structuredPendingActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('create_task'),
    summary: z.string().trim().min(1).max(280),
    payload: createTaskPayloadSchema,
  }),
  z.object({
    type: z.literal('create_study_plan_tasks'),
    summary: z.string().trim().min(1).max(280),
    payload: createStudyPlanTasksPayloadSchema,
  }),
  z.object({
    type: z.literal('update_task_deadline'),
    summary: z.string().trim().min(1).max(280),
    payload: updateTaskDeadlinePayloadSchema,
  }),
  z.object({
    type: z.literal('set_daily_priorities'),
    summary: z.string().trim().min(1).max(280),
    payload: setDailyPrioritiesPayloadSchema,
  }),
  z.object({
    type: z.literal('delete_tasks'),
    summary: z.string().trim().min(1).max(280),
    payload: deleteTasksPayloadSchema,
  }),
  z.object({
    type: z.literal('create_note'),
    summary: z.string().trim().min(1).max(280),
    payload: createNotePayloadSchema,
  }),
  z.object({
    type: z.literal('create_revision'),
    summary: z.string().trim().min(1).max(280),
    payload: createRevisionPayloadSchema,
  }),
  z.object({
    type: z.literal('create_google_calendar_event'),
    summary: z.string().trim().min(1).max(280),
    payload: createGoogleCalendarEventPayloadSchema,
  }),
  z.object({
    type: z.literal('update_google_calendar_event'),
    summary: z.string().trim().min(1).max(280),
    payload: updateGoogleCalendarEventPayloadSchema,
  }),
  z.object({
    type: z.literal('delete_google_calendar_event'),
    summary: z.string().trim().min(1).max(280),
    payload: deleteGoogleCalendarEventPayloadSchema,
  }),
  z.object({
    type: z.literal('execute_computer_command'),
    summary: z.string().trim().min(1).max(280),
    payload: executeComputerCommandPayloadSchema,
  }),
]);

export type ValidatedPendingAction = z.infer<typeof structuredPendingActionSchema>;

/**
 * Schema constraining optional LLM structured command interpretation before any deterministic gate executes.
 */
export const llmCommandExtractionSchema = z.object({
  intent: z.enum(['task', 'deadline_update', 'prioritize', 'note', 'revision', 'ambiguous']),
  title: z.string().trim().max(240).optional().default(''),
  domain: z.enum(COMMAND_DOMAINS).optional().default('Personal'),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional().default('medium'),
  due_date: calendarDateSchema.nullable().optional().default(null),
  time_24: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullable()
    .optional()
    .default(null),
  estimated_minutes: z.number().int().positive().max(600).nullable().optional().default(null),
  subtasks: z.array(z.string().trim().min(1).max(200)).max(6).optional().default([]),
  ambiguous_reason: z.string().max(300).nullable().optional().default(null),
  clarification_question: z.string().max(300).nullable().optional().default(null),
});

export interface TaskSourceAttribution {
  taskId: string;
  domain: CommandDomain;
  sourceKind: 'command' | 'ai_chat' | 'quick_capture' | 'priority_recommendation';
  sourceExcerpt: string;
  confidence: 'high' | 'medium' | 'low';
  matchedEntityLabel?: string | null;
  undoSnapshot?: {
    operation: 'created' | 'updated' | 'deleted';
    table: 'tasks' | 'notes' | 'revisions';
    createdIds: string[];
    previousState?: Array<{
      id: string;
      due_date?: string | null;
      is_top_three?: boolean;
      priority?: string;
    }>;
    deletedTasks?: Array<{
      id: string;
      title: string;
      description: string;
      status: 'todo' | 'in_progress' | 'done';
      priority: 'low' | 'medium' | 'high' | 'urgent';
      due_date: string | null;
      start_date: string | null;
      is_top_three: boolean;
      project_id: string | null;
      goal_id: string | null;
      subject_id: string | null;
      chapter_id: string | null;
      topic_id: string | null;
      recurrence: 'none' | 'daily' | 'weekly' | 'monthly';
      reminder_at: string | null;
      estimated_minutes: number | null;
      actual_minutes: number | null;
      completed_at: string | null;
    }>;
    deletedSubtasks?: Array<{
      oldTaskId: string;
      title: string;
      completed: boolean;
      sort_order: number;
    }>;
  };
  recordedAt: string;
}

export interface PriorityRecommendation {
  taskId: string;
  title: string;
  domain: CommandDomain;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  dueDate: string | null;
  score: number;
  reasons: string[];
}
