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
  workspace_template?: string | null;
  enabled_sections?: string[] | null;
  objectives?: string;
  repo_url?: string;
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
  start_time?: string | null;
  end_time?: string | null;
  plan_id?: string | null;
  plan_item_key?: string | null;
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

export type SyllabusStatus =
  | 'not_started'
  | 'in_progress'
  | 'completed'
  | 'needs_revision'
  | 'skipped';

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
  plan_id?: string | null;
  plan_item_key?: string | null;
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
  | 'delete_google_calendar_event'
  | 'execute_computer_command';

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
  action_status: 'pending' | 'confirming' | 'confirmed' | 'rejected' | null;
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
      messages: Array<{
        id: string;
        subject: string;
        from: string;
        date: string;
        snippet: string;
        isUnread?: boolean;
        category?: 'deadline' | 'academic' | 'finance' | 'actionable' | 'fyi';
      }>;
    };
    tomorrowPreview?: {
      date: string;
      events: Array<{ summary: string; timeLabel: string; calendarName: string }>;
      tasksDue: Array<{ id: string; title: string; priority: string }>;
      revisionsDue: Array<{ id: string; title: string }>;
    };
    contentStudioSummary?: {
      upcomingRecordings: Array<{ id: string; title: string; date: string; overdue: boolean; guestName?: string }>;
      upcomingPublishes: Array<{ id: string; title: string; date: string; overdue: boolean }>;
      pendingScriptsCount: number;
      nextAction: string | null;
    };
    productivitySummary?: {
      activeMinutesToday: number;
      focusedMinutesToday: number;
      idleMinutesToday: number;
      contextSwitchesToday: number;
      topProjectName: string | null;
      topProjectMinutes: number;
      trackingEnabled: boolean;
      dataOrigin: 'measured_and_logged' | 'logged_sessions_only';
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

// ============================================================================
// ARC Personal AI OS Types (Workstreams 2-10 + Wake/Presence + Messaging)
// ============================================================================

export type ArcOsTaskStatus =
  | 'created'
  | 'planning'
  | 'awaiting_approval'
  | 'approved'
  | 'executing'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export type ArcRiskLevel = 'L0' | 'L1' | 'L2' | 'L3' | 'L4' | 'L5';

export interface AgentTaskRecord {
  id: string;
  user_id: string;
  title: string;
  raw_command: string;
  status: ArcOsTaskStatus;
  risk_level: ArcRiskLevel;
  domain: string;
  skill_id: string | null;
  selected_provider: string | null;
  selected_model: string | null;
  plan_steps: Array<{
    id: string;
    title: string;
    toolName?: string;
    riskLevel: ArcRiskLevel;
    status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
    note?: string;
  }>;
  execution_context: Record<string, unknown>;
  verification_result: Record<string, unknown> | null;
  error_message: string | null;
  idempotency_key: string | null;
  started_at: string | null;
  completed_at: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentEventRecord {
  id: string;
  user_id: string;
  task_id: string;
  event_type: string;
  from_status: string | null;
  to_status: string | null;
  message: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export type AgentApprovalCategory =
  | 'tool_execution'
  | 'desktop_action'
  | 'messaging_send'
  | 'email_send'
  | 'file_write'
  | 'deletion'
  | 'automation';

export type AgentApprovalStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'expired'
  | 'executed'
  | 'cancelled';

export interface AgentApprovalRecord {
  id: string;
  user_id: string;
  task_id: string | null;
  category: AgentApprovalCategory;
  risk_level: ArcRiskLevel;
  title: string;
  summary: string;
  action_type: string;
  payload: Record<string, unknown>;
  payload_hash: string;
  scope_summary: string;
  status: AgentApprovalStatus;
  expires_at: string;
  decided_at: string | null;
  executed_at: string | null;
  decision_channel: 'ui' | 'voice' | 'orb' | 'api';
  created_at: string;
  updated_at: string;
}

export type DeviceFreshnessState =
  | 'online'
  | 'stale'
  | 'offline'
  | 'paused'
  | 'sync_pending'
  | 'disconnected'
  | 'revoked';

export interface AgentDeviceRecord {
  id: string;
  user_id: string;
  device_name: string;
  platform: string;
  agent_version: string;
  loopback_port: number;
  pairing_fingerprint: string;
  status: 'online' | 'offline' | 'degraded' | 'paused' | 'stale' | 'revoked' | 'disconnected';
  freefall_available: boolean;
  wake_engine: 'openwakeword' | 'porcupine' | 'hotkey' | 'disabled';
  last_seen_at: string | null;
  capabilities: Record<string, unknown>;
  credential_prefix?: string;
  heartbeat_consent?: boolean;
  cloud_sync_enabled?: boolean;
  capture_state?: string;
  last_cloud_sync_at?: string | null;
  pending_sync_count?: number;
  sync_requested_at?: string | null;
  revoked_at?: string | null;
  emergency_stop_active?: boolean;
  created_at: string;
  updated_at: string;
}

export interface CloudAgentDeviceDto extends AgentDeviceRecord {
  freshness_state: DeviceFreshnessState;
  last_seen_age_seconds: number | null;
  is_live: boolean;
}

export interface AgentPreferenceRecord {
  id: string;
  user_id: string;
  default_provider: string;
  model_routing: Record<string, string>;
  privacy_mode: 'hybrid' | 'local_only' | 'cloud_preferred';
  emergency_stop: boolean;
  allowed_directories: string[];
  max_actions_per_task: number;
  task_timeout_seconds: number;
  wake_enabled: boolean;
  wake_phrases: string[];
  wake_engine: 'openwakeword' | 'porcupine' | 'hotkey' | 'disabled';
  wake_sensitivity: number;
  wake_hotkey: string;
  microphone_device_id: string;
  voice_language: string;
  standby_timeout_seconds: number;
  launch_on_startup: boolean;
  orb_preferences: {
    position: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left' | 'custom';
    monitorIndex: number;
    alwaysOnTop: boolean;
    scale: number;
    x?: number;
    y?: number;
  };
  leadsense_base_url: string;
  created_at: string;
  updated_at: string;
}

export type ArcMemoryCategory =
  | 'profile'
  | 'preferences'
  | 'project'
  | 'episodic'
  | 'knowledge';

export type ArcMemoryRetentionPolicy = 'permanent' | '90d' | '30d' | 'session';

export interface ArcMemoryRecord {
  id: string;
  user_id: string;
  category: ArcMemoryCategory;
  title: string;
  content: string;
  tags: string[];
  provenance_type: 'manual' | 'conversation' | 'task' | 'integration' | 'system';
  provenance_id: string | null;
  confidence: number;
  retention_policy: ArcMemoryRetentionPolicy;
  expires_at: string | null;
  pinned: boolean;
  last_accessed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ArcSkillRegistryRecord {
  id: string;
  user_id: string;
  skill_id: string;
  enabled: boolean;
  config: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export type MessagingPlatform = 'whatsapp' | 'instagram';

export interface MessagingAccountRecord {
  id: string;
  user_id: string;
  platform: MessagingPlatform;
  mode: 'official_cloud_api' | 'official_graph_api' | 'desktop_controlled' | 'unconfigured';
  account_label: string;
  external_account_id: string;
  status: 'connected' | 'disconnected' | 'pending_verification' | 'error';
  capabilities: Record<string, unknown>;
  last_verified_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface ContactAliasRecord {
  id: string;
  user_id: string;
  contact_id: string | null;
  alias_name: string;
  display_name: string;
  whatsapp_phone: string;
  instagram_handle: string;
  instagram_user_id: string;
  verified: boolean;
  notes: string;
  created_at: string;
  updated_at: string;
}

export type MessagingDeliveryStatus =
  | 'drafted'
  | 'awaiting_approval'
  | 'sending'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'cancelled'
  | 'unknown';

export interface MessagingHistoryRecord {
  id: string;
  user_id: string;
  approval_id: string | null;
  platform: MessagingPlatform;
  recipient_name: string;
  recipient_handle: string;
  content_preview: string;
  status: MessagingDeliveryStatus;
  delivery_mode: string;
  idempotency_key: string;
  external_message_id: string | null;
  error_message: string | null;
  metadata: Record<string, unknown>;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}

export type IdeaStage =
  | 'captured'
  | 'research'
  | 'validation'
  | 'evaluation'
  | 'ready_to_build'
  | 'converted'
  | 'parked'
  | 'rejected'
  | 'archived';

export type IdeaExperimentType =
  | 'interview'
  | 'survey'
  | 'landing_page'
  | 'prototype'
  | 'demand_test'
  | 'pricing'
  | 'competitor_comparison';

export interface IdeaExperiment {
  id: string;
  type: IdeaExperimentType;
  title: string;
  hypothesis: string;
  success_criteria: string;
  deadline: string | null;
  findings: string;
  outcome: 'pending' | 'validated' | 'invalidated' | 'inconclusive';
  linked_task_id: string | null;
  created_at: string;
}

export interface IdeaFeedbackItem {
  id: string;
  source: string;
  quote: string;
  sentiment: 'positive' | 'neutral' | 'negative';
  created_at: string;
}

export interface IdeaDecisionEntry {
  id: string;
  date: string;
  decision: string;
  rationale: string;
}

export interface IdeaEvaluationWeights {
  problemSeverity: number;
  marketDemand: number;
  technicalFeasibility: number;
  competitiveAdvantage: number;
  monetizationPotential: number;
  resourceRequirements: number;
  founderExperience: number;
  timeCommitment: number;
  validationResults: number;
  projectAlignment: number;
}

export interface StartupIdea {
  id: string;
  user_id: string;
  title: string;
  original_idea: string;
  summary: string;
  category: string;
  stage: IdeaStage;
  problem_statement: string;
  proposed_solution: string;
  target_audience: string;
  market_research: string;
  competitor_analysis: string;
  unique_value_prop: string;
  business_model: string;
  technical_requirements: string;
  estimated_resources: string;
  estimated_cost: number | null;
  estimated_hours: number | null;
  risks_assumptions: string;
  mvp_scope: string;
  experiments: IdeaExperiment[];
  feedback: IdeaFeedbackItem[];
  decision_history: IdeaDecisionEntry[];
  evaluation_weights: Partial<IdeaEvaluationWeights> | null;
  score_overrides: Partial<Record<keyof IdeaEvaluationWeights, number | null>> | null;
  linked_task_ids: string[];
  linked_document_urls: Array<{ name: string; url: string }>;
  converted_project_id: string | null;
  priority_override: 'high' | 'medium' | 'low' | null;
  capture_source: string;
  created_at: string;
  updated_at: string;
}

export interface AutomationRuleRecord {
  id: string;
  user_id: string;
  name: string;
  trigger_type: 'schedule' | 'conditional';
  cron_expression: string;
  condition_summary: string;
  command_template: string;
  execution_scope: Record<string, unknown>;
  require_approval: boolean;
  enabled: boolean;
  max_retries: number;
  expires_at: string | null;
  last_run_at: string | null;
  last_status: string | null;
  created_at: string;
  updated_at: string;
}

export type ActivityCategory =
  | 'coding'
  | 'study'
  | 'meeting'
  | 'content'
  | 'focus'
  | 'browsing'
  | 'communication'
  | 'break'
  | 'idle'
  | 'other';

export type ActivitySource =
  | 'local_agent'
  | 'focus_session'
  | 'study_session'
  | 'task_completion'
  | 'calendar_event'
  | 'github_event'
  | 'manual';

export type ActivityConfidence = 'high' | 'medium' | 'low' | 'none';

export interface ProjectMatchRule {
  id: string;
  project_id: string;
  label?: string;
  app_names: string[];
  path_keywords: string[];
  window_keywords: string[];
  category?: ActivityCategory;
  enabled: boolean;
}

export interface ActivityCategoryPermissions {
  coding: boolean;
  study: boolean;
  meeting: boolean;
  content: boolean;
  browsing: boolean;
  communication: boolean;
  other: boolean;
}

export interface ActivityEventRecord {
  id: string;
  user_id: string;
  project_id: string | null;
  app_name: string;
  sanitized_label: string;
  repo_path_hint: string | null;
  category: ActivityCategory;
  source: ActivitySource;
  started_at: string;
  ended_at: string;
  duration_seconds: number;
  confidence: ActivityConfidence;
  match_reason: string;
  manual_override: boolean;
  is_idle: boolean;
  is_calendar_scheduled: boolean;
  device_id?: string | null;
  sync_idempotency_key?: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface ActivityTrackingSettingsRecord {
  id: string;
  user_id: string;
  tracking_enabled: boolean;
  paused: boolean;
  local_only: boolean;
  sync_aggregates_only: boolean;
  idle_threshold_seconds: number;
  poll_interval_seconds: number;
  retention_days: number;
  excluded_apps: string[];
  allowed_project_dirs: string[];
  category_permissions: ActivityCategoryPermissions;
  project_rules: ProjectMatchRule[];
  focus_mode_shortcut: string;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
}

export type ProactiveEventType =
  | 'failed_deployment'
  | 'failed_ci'
  | 'new_github_issue'
  | 'new_release'
  | 'overdue_task'
  | 'upcoming_milestone'
  | 'project_inactivity'
  | 'upcoming_meeting'
  | 'content_recording_deadline'
  | 'upcoming_publication'
  | 'overdue_followup'
  | 'new_idea'
  | 'idea_validation_deadline'
  | 'study_target_deviation'
  | 'excessive_workload'
  | 'focus_session_complete'
  | 'daily_review'
  | 'weekly_review';

export type InsightUrgency = 'critical' | 'high' | 'medium' | 'low';
export type InsightStatus = 'open' | 'accepted' | 'snoozed' | 'dismissed' | 'resolved';

export interface IntelligenceInsightRecord {
  id: string;
  user_id: string;
  fingerprint: string;
  event_type: ProactiveEventType;
  project_id: string | null;
  affected_area: string;
  title: string;
  what_happened: string;
  why_it_matters: string;
  evidence: string[];
  recommended_action: string;
  action_payload: Record<string, unknown>;
  urgency: InsightUrgency;
  confidence: 'high' | 'medium' | 'low';
  source_freshness: string;
  status: InsightStatus;
  snoozed_until: string | null;
  cooldown_until: string | null;
  expires_at: string | null;
  linked_task_id: string | null;
  created_at: string;
  updated_at: string;
}

export type WorkflowRunStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'awaiting_approval'
  | 'skipped';

export interface WorkflowRunRecord {
  id: string;
  user_id: string;
  rule_id: string | null;
  rule_name: string;
  trigger_type: string;
  idempotency_key: string;
  status: WorkflowRunStatus;
  attempts: number;
  max_retries: number;
  summary: string;
  error_message: string | null;
  output: Record<string, unknown>;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CustomRoutineDef {
  id: string;
  name: string;
  description: string;
  kind: 'project' | 'study' | 'content' | 'custom';
  project_id: string | null;
  href: string;
  focus_minutes: number;
  steps: string[];
}

export interface ChiefOfStaffSettingsRecord {
  id: string;
  user_id: string;
  disabled_insight_types: ProactiveEventType[];
  allow_reversible_internal_actions: boolean;
  daily_briefing_shortcut: string;
  intelligence_inbox_shortcut: string;
  context_token_budget: number;
  custom_routines: CustomRoutineDef[];
  created_at: string;
  updated_at: string;
}
