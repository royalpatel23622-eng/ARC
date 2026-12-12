export type ThemePreference = 'light' | 'dark' | 'system';

export type DashboardWidgetId =
  | 'priorities'
  | 'study'
  | 'study_todos'
  | 'tasks'
  | 'deadlines'
  | 'projects'
  | 'network'
  | 'notes'
  | 'quote';

export interface DashboardWidgetConfig {
  id: DashboardWidgetId;
  label: string;
  visible: boolean;
  order: number;
}

export type AiContextCategory =
  | 'tasks'
  | 'projects'
  | 'goals'
  | 'study'
  | 'notes'
  | 'contacts'
  | 'content'
  | 'journal'
  | 'finance'
  | 'quotes';

export interface Profile {
  id: string;
  email: string;
  display_name: string;
  avatar_url: string | null;
  tagline: string;
  timezone: string;
  currency: string;
  theme: ThemePreference;
  default_focus_minutes: number;
  daily_study_goal_minutes: number;
  notifications_enabled: boolean;
  dashboard_widgets: DashboardWidgetConfig[];
  ai_provider: string;
  ai_model: string;
  ai_allowed_categories: AiContextCategory[];
  created_at: string;
  updated_at: string;
}

export type GoalStatus = 'active' | 'completed' | 'paused' | 'archived';

export interface Goal {
  id: string;
  user_id: string;
  title: string;
  description: string;
  category: string;
  target_date: string | null;
  status: GoalStatus;
  progress_override: number | null;
  created_at: string;
  updated_at: string;
}

export type ProjectStatus = 'planning' | 'active' | 'on_hold' | 'completed' | 'archived';

export interface Project {
  id: string;
  user_id: string;
  name: string;
  description: string;
  category: string;
  status: ProjectStatus;
  deadline: string | null;
  color: string;
  risks_blockers: string;
  decisions_log: string;
  created_at: string;
  updated_at: string;
}

export interface Milestone {
  id: string;
  user_id: string;
  goal_id: string | null;
  project_id: string | null;
  title: string;
  description: string;
  due_date: string | null;
  completed: boolean;
  completed_at: string | null;
  sort_order: number;
  created_at: string;
}

export interface ProjectDocument {
  id: string;
  user_id: string;
  project_id: string;
  name: string;
  file_path: string;
  mime_type: string;
  size_bytes: number;
  url: string;
  created_at: string;
}

export type TaskStatus = 'todo' | 'in_progress' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type TaskRecurrence = 'none' | 'daily' | 'weekly' | 'monthly';

export interface TaskSubtask {
  id: string;
  user_id: string;
  task_id: string;
  title: string;
  completed: boolean;
  sort_order: number;
  created_at: string;
}

export interface Task {
  id: string;
  user_id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  due_date: string | null;
  start_date: string | null;
  is_top_three: boolean;
  project_id: string | null;
  goal_id: string | null;
  subject_id: string | null;
  chapter_id: string | null;
  topic_id: string | null;
  recurrence: TaskRecurrence;
  reminder_at: string | null;
  estimated_minutes: number | null;
  actual_minutes: number | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  subtasks?: TaskSubtask[];
}

export interface Exam {
  id: string;
  user_id: string;
  name: string;
  preset_type: string;
  exam_date: string | null;
  target_score: number | null;
  max_score: number | null;
  notes: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export type SyllabusStatus = 'not_started' | 'in_progress' | 'completed' | 'needs_revision';

export interface Subject {
  id: string;
  user_id: string;
  exam_id: string | null;
  name: string;
  code: string;
  color: string;
  target_hours: number;
  sort_order: number;
  created_at: string;
}

export interface Chapter {
  id: string;
  user_id: string;
  subject_id: string;
  name: string;
  status: SyllabusStatus;
  confidence: number;
  last_studied_at: string | null;
  notes: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface Topic {
  id: string;
  user_id: string;
  chapter_id: string;
  subject_id: string;
  name: string;
  status: SyllabusStatus;
  confidence: number;
  last_studied_at: string | null;
  notes: string;
  created_at: string;
  updated_at: string;
}

export type StudySessionMode = 'focus' | 'pomodoro';
export type StudySessionStatus = 'active' | 'paused' | 'completed' | 'abandoned';

export interface StudySession {
  id: string;
  user_id: string;
  subject_id: string | null;
  chapter_id: string | null;
  topic_id: string | null;
  task_id: string | null;
  mode: StudySessionMode;
  planned_minutes: number;
  actual_minutes: number;
  status: StudySessionStatus;
  started_at: string;
  ended_at: string | null;
  notes: string;
  created_at: string;
}

export type RevisionStatus = 'pending' | 'completed' | 'postponed';

export interface Revision {
  id: string;
  user_id: string;
  subject_id: string | null;
  chapter_id: string | null;
  topic_id: string | null;
  title: string;
  interval_days: number;
  custom_intervals: number[];
  due_date: string;
  status: RevisionStatus;
  confidence_before: number;
  confidence_after: number | null;
  revision_count: number;
  last_revised_at: string | null;
  created_at: string;
  updated_at: string;
}

export type QuestionDifficulty = 'easy' | 'medium' | 'hard';
export type QuestionResult = 'correct' | 'incorrect' | 'unattempted';

export interface PracticeQuestion {
  id: string;
  user_id: string;
  subject_id: string | null;
  chapter_id: string | null;
  topic_id: string | null;
  source: string;
  question_text: string;
  difficulty: QuestionDifficulty;
  result: QuestionResult;
  time_spent_seconds: number | null;
  attempted_at: string;
  created_at: string;
}

export type MistakeReason =
  | 'conceptual_gap'
  | 'calculation_error'
  | 'misread_question'
  | 'silly_mistake'
  | 'time_management';

export interface Mistake {
  id: string;
  user_id: string;
  question_id: string | null;
  subject_id: string | null;
  chapter_id: string | null;
  topic_id: string | null;
  source: string;
  question_summary: string;
  reason: MistakeReason;
  user_explanation: string;
  correct_concept: string;
  retested: boolean;
  retest_passed: boolean | null;
  created_at: string;
  updated_at: string;
}

export interface MockTest {
  id: string;
  user_id: string;
  exam_id: string | null;
  name: string;
  test_date: string;
  max_marks: number;
  total_marks: number;
  total_questions: number | null;
  attempted_questions: number | null;
  correct_answers: number | null;
  incorrect_answers: number | null;
  duration_minutes: number | null;
  time_used_minutes: number | null;
  notes: string;
  created_at: string;
}

export interface MockTestResult {
  id: string;
  user_id: string;
  mock_test_id: string;
  subject_id: string | null;
  subject_name: string;
  marks_obtained: number;
  max_marks: number;
  attempted: number | null;
  correct: number | null;
  incorrect: number | null;
  weak_topics: string[];
  created_at: string;
}

export interface Flashcard {
  id: string;
  user_id: string;
  subject_id: string | null;
  chapter_id: string | null;
  topic_id: string | null;
  front: string;
  back: string;
  formula: string;
  confidence: number;
  last_reviewed_at: string | null;
  next_review_date: string | null;
  created_at: string;
}

export type NoteRecordType =
  | 'general'
  | 'business_idea'
  | 'technical'
  | 'book'
  | 'founder_lesson'
  | 'decision'
  | 'mistake'
  | 'observation'
  | 'bookmark'
  | 'study_note'
  | 'formula';

export interface Note {
  id: string;
  user_id: string;
  title: string;
  content: string;
  record_type: NoteRecordType;
  folder: string;
  tags: string[];
  is_pinned: boolean;
  url: string;
  project_id: string | null;
  contact_id: string | null;
  goal_id: string | null;
  subject_id: string | null;
  chapter_id: string | null;
  topic_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface Contact {
  id: string;
  user_id: string;
  name: string;
  photo_url: string;
  email: string;
  phone: string;
  company: string;
  designation: string;
  industry: string;
  location: string;
  linkedin_url: string;
  website_url: string;
  how_we_met: string;
  category: string;
  personal_notes: string;
  tags: string[];
  last_interaction_at: string | null;
  next_follow_up_date: string | null;
  project_id: string | null;
  created_at: string;
  updated_at: string;
}

export type InteractionType =
  | 'meeting'
  | 'call'
  | 'message'
  | 'email'
  | 'event'
  | 'startup_visit'
  | 'other';

export interface Interaction {
  id: string;
  user_id: string;
  contact_id: string;
  type: InteractionType;
  interaction_date: string;
  summary: string;
  follow_up_date: string | null;
  created_at: string;
}

export type ContentStage =
  | 'idea'
  | 'research'
  | 'outreach'
  | 'confirmed'
  | 'scheduled'
  | 'recorded'
  | 'editing'
  | 'ready'
  | 'published';

export interface ShootChecklistItem {
  id: string;
  label: string;
  done: boolean;
}

export interface ContentItem {
  id: string;
  user_id: string;
  title: string;
  series: string;
  category: string;
  stage: ContentStage;
  description: string;
  research_notes: string;
  interview_questions: string[];
  guest_contact_id: string | null;
  guest_name: string;
  guest_company: string;
  guest_links: string[];
  recording_date: string | null;
  shoot_checklist: ShootChecklistItem[];
  editing_status: string;
  thumbnail_status: string;
  publish_date: string | null;
  youtube_url: string;
  shorts_notes: string;
  views_count: number | null;
  likes_count: number | null;
  comments_count: number | null;
  project_id: string | null;
  created_at: string;
  updated_at: string;
}

export type HabitFrequency = 'daily' | 'weekdays' | 'weekly' | 'custom';

export interface Habit {
  id: string;
  user_id: string;
  name: string;
  description: string;
  frequency: HabitFrequency;
  target_per_week: number;
  category: string;
  is_active: boolean;
  created_at: string;
}

export interface HabitLog {
  id: string;
  user_id: string;
  habit_id: string;
  log_date: string;
  completed: boolean;
  notes: string;
  created_at: string;
}

export type JournalEntryType = 'daily' | 'weekly_review' | 'monthly_review';

export interface JournalEntry {
  id: string;
  user_id: string;
  entry_type: JournalEntryType;
  entry_date: string;
  title: string;
  content: string;
  mood: string;
  energy: number | null;
  planned_summary: string;
  completed_summary: string;
  missed_summary: string;
  learned_summary: string;
  biggest_achievement: string;
  biggest_obstacle: string;
  next_week_priorities: string[];
  skills_practiced: string[];
  created_at: string;
  updated_at: string;
}

export type TransactionType = 'income' | 'expense' | 'savings';

export interface Transaction {
  id: string;
  user_id: string;
  type: TransactionType;
  amount: number;
  currency: string;
  category: string;
  description: string;
  transaction_date: string;
  project_id: string | null;
  is_business: boolean;
  created_at: string;
}

export interface FinanceBudget {
  id: string;
  user_id: string;
  month: string; // YYYY-MM
  category: string;
  limit_amount: number;
  currency: string;
  created_at: string;
}

export interface SavingsGoal {
  id: string;
  user_id: string;
  name: string;
  target_amount: number;
  current_amount: number;
  currency: string;
  target_date: string | null;
  created_at: string;
  updated_at: string;
}

export type QuoteCategory =
  | 'Entrepreneurship'
  | 'Discipline'
  | 'Leadership'
  | 'Ambition'
  | 'Focus'
  | 'Personal Growth'
  | 'Strategy'
  | 'Philosophy'
  | 'Negotiation'
  | 'Execution'
  | 'Resilience'
  | 'Creativity';

export interface Quote {
  id: string;
  user_id: string;
  quote_text: string;
  author: string;
  source: string;
  category: QuoteCategory;
  interpretation: string;
  tags: string[];
  is_favorite: boolean;
  is_verified: boolean;
  created_at: string;
}

export interface AiConversation {
  id: string;
  user_id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export type AiPendingActionType =
  | 'create_task'
  | 'update_task_deadline'
  | 'delete_tasks'
  | 'set_daily_priorities'
  | 'create_note'
  | 'create_revision'
  | 'create_study_plan_tasks'
  | 'create_google_calendar_event'
  | 'update_google_calendar_event'
  | 'delete_google_calendar_event';

export interface AiPendingAction {
  type: AiPendingActionType;
  summary: string;
  payload: Record<string, unknown>;
}

export interface AiSourceReference {
  type: string;
  id: string;
  title: string;
}

export interface AiMessage {
  id: string;
  user_id: string;
  conversation_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  pending_action: AiPendingAction | null;
  action_status: 'pending' | 'confirmed' | 'rejected' | null;
  sources: AiSourceReference[];
  created_at: string;
}

export interface AiMemory {
  id: string;
  user_id: string;
  category: string;
  content: string;
  source_type: string;
  source_id: string | null;
  created_at: string;
}

export interface NotificationItem {
  id: string;
  user_id: string;
  title: string;
  body: string;
  category: string;
  link_url: string;
  is_read: boolean;
  due_at: string | null;
  created_at: string;
}

export type IntegrationConnectionStatus =
  | 'disconnected'
  | 'connected'
  | 'expired'
  | 'revoked'
  | 'error';

export type IntegrationTokenStatus = 'none' | 'valid' | 'expired' | 'revoked' | 'error';

export interface IntegrationConnection {
  id: string;
  user_id: string;
  provider: 'google';
  google_sub: string;
  account_email: string;
  status: IntegrationConnectionStatus;
  granted_scopes: string[];
  gmail_enabled: boolean;
  calendar_enabled: boolean;
  token_status: IntegrationTokenStatus;
  last_error_code: string | null;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface GoogleCalendarRecord {
  id: string;
  user_id: string;
  connection_id: string;
  google_calendar_id: string;
  summary: string;
  description: string;
  time_zone: string;
  access_role: string;
  background_color: string;
  is_primary: boolean;
  selected: boolean;
  sync_token: string | null;
  last_synced_at: string | null;
  sync_status: 'idle' | 'syncing' | 'synced' | 'error';
  sync_started_at: string | null;
  last_error_code: string | null;
  created_at: string;
  updated_at: string;
}

export interface GoogleCalendarAttendee {
  email: string;
  displayName?: string;
  responseStatus?: string;
  organizer?: boolean;
  self?: boolean;
}

export interface GoogleCalendarEvent {
  id: string;
  user_id: string;
  calendar_record_id: string;
  google_calendar_id: string;
  google_event_id: string;
  recurring_event_id: string | null;
  original_start_at: string | null;
  original_start_date: string | null;
  ical_uid: string;
  etag: string;
  status: 'confirmed' | 'tentative' | 'cancelled';
  summary: string;
  description: string;
  location: string;
  html_link: string;
  is_all_day: boolean;
  start_at: string | null;
  end_at: string | null;
  start_date: string;
  end_date: string;
  event_time_zone: string;
  recurrence: string[];
  attendees: GoogleCalendarAttendee[];
  organizer_email: string;
  organizer_display_name: string;
  source_attribution: 'google_calendar' | 'arc_ui' | 'arc_command' | 'arc_chat';
  arc_request_id: string | null;
  google_updated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface GoogleCalendarAuditLog {
  id: string;
  user_id: string;
  action:
    | 'sync_full'
    | 'sync_incremental'
    | 'sync_resync'
    | 'create_event'
    | 'update_event'
    | 'delete_event';
  google_calendar_id: string;
  google_event_id: string;
  arc_request_id: string | null;
  status: 'success' | 'failed' | 'conflict' | 'skipped';
  error_code: string | null;
  event_count: number;
  created_at: string;
}

export interface PushSubscriptionRecord {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  device_label: string;
  user_agent: string;
  is_active: boolean;
  failure_count: number;
  last_error_code: string | null;
  last_sent_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface NotificationCategoryPreferences {
  briefings: boolean;
  calendar: boolean;
  study: boolean;
  tasks: boolean;
  business: boolean;
  gmail: boolean;
}

export interface NotificationPreference {
  id: string;
  user_id: string;
  push_enabled: boolean;
  morning_briefing_enabled: boolean;
  morning_time: string;
  nightly_review_enabled: boolean;
  nightly_time: string;
  timezone: string;
  quiet_hours_enabled: boolean;
  quiet_hours_start: string;
  quiet_hours_end: string;
  categories: NotificationCategoryPreferences;
  created_at: string;
  updated_at: string;
}

export type BriefingReportType = 'morning' | 'nightly';

export interface BriefingReport {
  id: string;
  user_id: string;
  report_type: BriefingReportType;
  report_date: string;
  timezone: string;
  title: string;
  summary_text: string;
  recommended_first_priority: string;
  sections: {
    calendarSummary: {
      headline: string;
      events: Array<{
        summary: string;
        timeLabel: string;
        calendarName: string;
        location?: string;
        isAllDay?: boolean;
      }>;
      conflicts: string[];
      freeSlots: string[];
    };
    prioritiesAndTasks: {
      topThree: Array<{ id: string; title: string; priority: string; dueDate: string | null }>;
      pendingDueToday: Array<{ id: string; title: string; dueDate: string | null; priority: string }>;
      overdue: Array<{ id: string; title: string; dueDate: string | null; priority: string }>;
      completedToday?: Array<{ id: string; title: string }>;
      totalOpenCount: number;
    };
    studySummary: {
      targetMinutes: number;
      completedTodayMinutes: number;
      sessionsRecordedCount: number;
      sessionHighlights: Array<{ title: string; durationMinutes: number; status: string }>;
      dueRevisions: Array<{ id: string; title: string; dueDate: string; overdue: boolean }>;
      studyTodosPending: Array<{ id: string; title: string; dueDate: string | null }>;
      lowConfidenceChapters: Array<{ name: string; confidence: number }>;
      activeExams: Array<{ name: string; examDate: string | null }>;
    };
    businessSummary: {
      businessTasks: Array<{ id: string; title: string; status: string; dueDate: string | null }>;
      activeProjects: Array<{ name: string; progressPercent: number; status: string }>;
      dueFollowUps: Array<{ name: string; company: string; nextFollowUpDate: string | null }>;
      interactionsRecordedToday?: number;
    };
    gmailHighlights: {
      connected: boolean;
      statusNote: string;
      messages: Array<{ id: string; subject: string; from: string; date: string; snippet: string }>;
    };
    tomorrowPreview?: {
      date: string;
      events: Array<{ summary: string; timeLabel: string; calendarName: string }>;
      tasksDue: Array<{ id: string; title: string; priority: string }>;
      revisionsDue: Array<{ id: string; title: string }>;
    };
    attentionAreas: string[];
  };
  speech_text: string;
  source_metadata: Record<string, unknown>;
  generated_by: 'scheduled' | 'manual' | 'catchup';
  created_at: string;
  updated_at: string;
}

export type NotificationDeliveryStatus =
  | 'pending'
  | 'sent'
  | 'partial_failure'
  | 'failed'
  | 'skipped_quiet_hours'
  | 'skipped_stale'
  | 'skipped_disabled'
  | 'skipped_no_devices';

export interface NotificationDelivery {
  id: string;
  user_id: string;
  report_id: string | null;
  delivery_key: string;
  channel: 'web_push' | 'in_app';
  notification_type: 'morning_briefing' | 'nightly_review' | 'test' | 'reminder';
  title: string;
  body: string;
  target_url: string;
  status: NotificationDeliveryStatus;
  attempt_count: number;
  devices_attempted: number;
  devices_succeeded: number;
  last_error_code: string | null;
  scheduled_for: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
}
