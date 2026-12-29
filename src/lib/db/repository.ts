import type {
  ActivityEventRecord,
  ActivityTrackingSettingsRecord,
  ChiefOfStaffSettingsRecord,
  IntelligenceInsightRecord,
  WorkflowRunRecord,
  AgentApprovalRecord,
  AgentDeviceRecord,
  AgentEventRecord,
  AgentPreferenceRecord,
  AgentTaskRecord,
  AiConversation,
  AiMemory,
  AiMessage,
  ArcMemoryRecord,
  ArcSkillRegistryRecord,
  AutomationRuleRecord,
  BriefingReport,
  Chapter,
  Contact,
  ContactAliasRecord,
  ContentItem,
  DashboardWidgetConfig,
  Exam,
  FinanceBudget,
  Flashcard,
  Goal,
  GoogleCalendarAuditLog,
  GoogleCalendarEvent,
  GoogleCalendarRecord,
  Habit,
  HabitLog,
  IntegrationConnection,
  Interaction,
  JournalEntry,
  MessagingAccountRecord,
  MessagingHistoryRecord,
  Milestone,
  Mistake,
  MockTest,
  MockTestResult,
  Note,
  NotificationDelivery,
  NotificationItem,
  NotificationPreference,
  PracticeQuestion,
  Profile,
  Project,
  ProjectDocument,
  Quote,
  Revision,
  SavingsGoal,
  StartupIdea,
  StudySession,
  Subject,
  Task,
  TaskSubtask,
  Topic,
  Transaction,
} from '@/lib/types';

export type TableMap = {
  profiles: Profile;
  goals: Goal;
  milestones: Milestone;
  projects: Project;
  project_documents: ProjectDocument;
  tasks: Task;
  task_subtasks: TaskSubtask;
  exams: Exam;
  subjects: Subject;
  chapters: Chapter;
  topics: Topic;
  study_sessions: StudySession;
  revisions: Revision;
  practice_questions: PracticeQuestion;
  mistakes: Mistake;
  mock_tests: MockTest;
  mock_test_results: MockTestResult;
  notes: Note;
  flashcards: Flashcard;
  contacts: Contact;
  interactions: Interaction;
  content_items: ContentItem;
  habits: Habit;
  habit_logs: HabitLog;
  journal_entries: JournalEntry;
  transactions: Transaction;
  finance_budgets: FinanceBudget;
  savings_goals: SavingsGoal;
  quotes: Quote;
  ai_conversations: AiConversation;
  ai_messages: AiMessage;
  ai_memories: AiMemory;
  notifications: NotificationItem;
  integration_connections: IntegrationConnection;
  google_calendars: GoogleCalendarRecord;
  google_calendar_events: GoogleCalendarEvent;
  google_calendar_audit_logs: GoogleCalendarAuditLog;
  notification_preferences: NotificationPreference;
  briefing_reports: BriefingReport;
  notification_deliveries: NotificationDelivery;
  agent_tasks: AgentTaskRecord;
  agent_events: AgentEventRecord;
  agent_approvals: AgentApprovalRecord;
  agent_devices: AgentDeviceRecord;
  agent_preferences: AgentPreferenceRecord;
  arc_memories: ArcMemoryRecord;
  arc_skill_registry: ArcSkillRegistryRecord;
  messaging_accounts: MessagingAccountRecord;
  contact_aliases: ContactAliasRecord;
  messaging_history: MessagingHistoryRecord;
  startup_ideas: StartupIdea;
  automation_rules: AutomationRuleRecord;
  activity_events: ActivityEventRecord;
  activity_tracking_settings: ActivityTrackingSettingsRecord;
  intelligence_insights: IntelligenceInsightRecord;
  workflow_runs: WorkflowRunRecord;
  chief_of_staff_settings: ChiefOfStaffSettingsRecord;
};

export type UserTableName = Exclude<keyof TableMap, 'profiles'>;

export const DEFAULT_DASHBOARD_WIDGETS: DashboardWidgetConfig[] = [
  { id: 'priorities', label: 'Top 3 Priorities', visible: true, order: 0 },
  { id: 'study', label: 'Study Target & Actual', visible: true, order: 1 },
  { id: 'study_todos', label: 'Study To-Do', visible: true, order: 2 },
  { id: 'tasks', label: 'Today Tasks', visible: true, order: 3 },
  { id: 'deadlines', label: 'Upcoming Deadlines', visible: true, order: 4 },
  { id: 'projects', label: 'Current Projects', visible: true, order: 5 },
  { id: 'network', label: 'Follow-ups & Network', visible: true, order: 6 },
  { id: 'notes', label: 'Recent Notes', visible: true, order: 7 },
  { id: 'quote', label: 'Daily Quote', visible: true, order: 8 },
];

export interface ListOptions {
  orderBy?: string;
  ascending?: boolean;
  eq?: Record<string, string | number | boolean | null>;
  limit?: number;
  offset?: number;
}

export interface ArcExportSnapshot {
  version: number;
  exported_at: string;
  profile: Profile;
  tables: {
    [K in UserTableName]: TableMap[K][];
  };
}

export interface ArcRepository {
  getOrCreateProfile(userId: string, email: string, client?: unknown): Promise<Profile>;
  updateProfile(userId: string, patch: Partial<Profile>): Promise<Profile>;
  list<K extends UserTableName>(
    table: K,
    userId: string,
    options?: ListOptions
  ): Promise<TableMap[K][]>;
  count?<K extends UserTableName>(
    table: K,
    userId: string,
    eq?: ListOptions['eq']
  ): Promise<number>;
  getById<K extends UserTableName>(
    table: K,
    userId: string,
    id: string
  ): Promise<TableMap[K] | null>;
  insert<K extends UserTableName>(
    table: K,
    userId: string,
    record: Partial<TableMap[K]>
  ): Promise<TableMap[K]>;
  insertMany<K extends UserTableName>(
    table: K,
    userId: string,
    records: Partial<TableMap[K]>[]
  ): Promise<TableMap[K][]>;
  update<K extends UserTableName>(
    table: K,
    userId: string,
    id: string,
    patch: Partial<TableMap[K]>
  ): Promise<TableMap[K] | null>;
  updateWhere?<K extends UserTableName>(
    table: K,
    userId: string,
    id: string,
    expectedEq: Partial<Record<string, unknown>>,
    patch: Partial<TableMap[K]>
  ): Promise<TableMap[K] | null>;
  remove<K extends UserTableName>(
    table: K,
    userId: string,
    id: string
  ): Promise<boolean>;
  exportAll(userId: string, email: string): Promise<ArcExportSnapshot>;
}
