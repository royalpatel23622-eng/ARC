-- ============================================================================
-- ARC — Complete Personal Command System
-- Migration 0001: Core Relational Schema, Indexes, Triggers & Row Level Security
-- ============================================================================

create extension if not exists "pgcrypto";

-- Helper trigger function for updated_at timestamps
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 1. PROFILES
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  display_name text not null default 'Commander',
  avatar_url text,
  tagline text not null default 'Your Personal Command System.',
  timezone text not null default 'Asia/Kolkata',
  currency text not null default 'INR',
  theme text not null default 'system' check (theme in ('light', 'dark', 'system')),
  default_focus_minutes integer not null default 25 check (default_focus_minutes between 5 and 180),
  daily_study_goal_minutes integer not null default 360 check (daily_study_goal_minutes between 30 and 960),
  notifications_enabled boolean not null default true,
  dashboard_widgets jsonb not null default '[
    {"id":"priorities","label":"Top 3 Priorities","visible":true,"order":0},
    {"id":"study","label":"Study Target & Actual","visible":true,"order":1},
    {"id":"tasks","label":"Today Tasks","visible":true,"order":2},
    {"id":"deadlines","label":"Upcoming Deadlines","visible":true,"order":3},
    {"id":"projects","label":"Current Projects","visible":true,"order":4},
    {"id":"network","label":"Follow-ups & Network","visible":true,"order":5},
    {"id":"notes","label":"Recent Notes","visible":true,"order":6},
    {"id":"quote","label":"Daily Quote","visible":true,"order":7}
  ]'::jsonb,
  ai_provider text not null default 'groq',
  ai_model text not null default 'llama-3.3-70b-versatile',
  ai_allowed_categories text[] not null default array['tasks','projects','study','notes','quotes'],
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- ----------------------------------------------------------------------------
-- 2. GOALS, PROJECTS & MILESTONES
-- ----------------------------------------------------------------------------
create table if not exists public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  description text not null default '',
  category text not null default 'personal',
  target_date date,
  status text not null default 'active' check (status in ('active', 'completed', 'paused', 'archived')),
  progress_override integer check (progress_override is null or (progress_override between 0 and 100)),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  description text not null default '',
  category text not null default 'Venture',
  status text not null default 'active' check (status in ('planning', 'active', 'on_hold', 'completed', 'archived')),
  deadline date,
  color text not null default '#2563EB',
  risks_blockers text not null default '',
  decisions_log text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.milestones (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  goal_id uuid references public.goals(id) on delete set null,
  project_id uuid references public.projects(id) on delete cascade,
  title text not null,
  description text not null default '',
  due_date date,
  completed boolean not null default false,
  completed_at timestamptz,
  sort_order integer not null default 0,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.project_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null,
  file_path text not null default '',
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null default 0,
  url text not null default '',
  created_at timestamptz not null default timezone('utc', now())
);

-- ----------------------------------------------------------------------------
-- 3. STUDY CENTER (EXAMS, SUBJECTS, CHAPTERS, TOPICS)
-- ----------------------------------------------------------------------------
create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  preset_type text not null default 'custom',
  exam_date date,
  target_score numeric(8,2),
  max_score numeric(8,2),
  notes text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  exam_id uuid references public.exams(id) on delete set null,
  name text not null,
  code text not null default '',
  color text not null default '#2563EB',
  target_hours numeric(8,2) not null default 100,
  sort_order integer not null default 0,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.chapters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete cascade,
  name text not null,
  status text not null default 'not_started' check (status in ('not_started', 'in_progress', 'completed', 'needs_revision')),
  confidence integer not null default 2 check (confidence between 1 and 5),
  last_studied_at timestamptz,
  notes text not null default '',
  sort_order integer not null default 0,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.topics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  chapter_id uuid not null references public.chapters(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete cascade,
  name text not null,
  status text not null default 'not_started' check (status in ('not_started', 'in_progress', 'completed', 'needs_revision')),
  confidence integer not null default 2 check (confidence between 1 and 5),
  last_studied_at timestamptz,
  notes text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- ----------------------------------------------------------------------------
-- 4. TASKS & SUBTASKS
-- ----------------------------------------------------------------------------
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  description text not null default '',
  status text not null default 'todo' check (status in ('todo', 'in_progress', 'done')),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  due_date date,
  start_date date,
  is_top_three boolean not null default false,
  project_id uuid references public.projects(id) on delete set null,
  goal_id uuid references public.goals(id) on delete set null,
  subject_id uuid references public.subjects(id) on delete set null,
  chapter_id uuid references public.chapters(id) on delete set null,
  topic_id uuid references public.topics(id) on delete set null,
  recurrence text not null default 'none' check (recurrence in ('none', 'daily', 'weekly', 'monthly')),
  reminder_at timestamptz,
  estimated_minutes integer,
  actual_minutes integer,
  completed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.task_subtasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  title text not null,
  completed boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default timezone('utc', now())
);

-- ----------------------------------------------------------------------------
-- 5. STUDY SESSIONS, REVISIONS, PRACTICE, MISTAKES, MOCK TESTS, FLASHCARDS
-- ----------------------------------------------------------------------------
create table if not exists public.study_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null,
  chapter_id uuid references public.chapters(id) on delete set null,
  topic_id uuid references public.topics(id) on delete set null,
  task_id uuid references public.tasks(id) on delete set null,
  mode text not null default 'focus' check (mode in ('focus', 'pomodoro')),
  planned_minutes integer not null default 25 check (planned_minutes > 0),
  actual_minutes integer not null default 0 check (actual_minutes >= 0),
  status text not null default 'active' check (status in ('active', 'paused', 'completed', 'abandoned')),
  started_at timestamptz not null default timezone('utc', now()),
  ended_at timestamptz,
  notes text not null default '',
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.revisions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null,
  chapter_id uuid references public.chapters(id) on delete set null,
  topic_id uuid references public.topics(id) on delete set null,
  title text not null,
  interval_days integer not null default 1 check (interval_days >= 1),
  custom_intervals integer[] not null default array[1,3,7,14,30],
  due_date date not null,
  status text not null default 'pending' check (status in ('pending', 'completed', 'postponed')),
  confidence_before integer not null default 2 check (confidence_before between 1 and 5),
  confidence_after integer check (confidence_after is null or (confidence_after between 1 and 5)),
  revision_count integer not null default 0,
  last_revised_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.practice_questions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null,
  chapter_id uuid references public.chapters(id) on delete set null,
  topic_id uuid references public.topics(id) on delete set null,
  source text not null default '',
  question_text text not null,
  difficulty text not null default 'medium' check (difficulty in ('easy', 'medium', 'hard')),
  result text not null default 'unattempted' check (result in ('correct', 'incorrect', 'unattempted')),
  time_spent_seconds integer,
  attempted_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.mistakes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  question_id uuid references public.practice_questions(id) on delete set null,
  subject_id uuid references public.subjects(id) on delete set null,
  chapter_id uuid references public.chapters(id) on delete set null,
  topic_id uuid references public.topics(id) on delete set null,
  source text not null default '',
  question_summary text not null,
  reason text not null check (reason in ('conceptual_gap', 'calculation_error', 'misread_question', 'silly_mistake', 'time_management')),
  user_explanation text not null default '',
  correct_concept text not null default '',
  retested boolean not null default false,
  retest_passed boolean,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.mock_tests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  exam_id uuid references public.exams(id) on delete set null,
  name text not null,
  test_date date not null,
  max_marks numeric(8,2) not null check (max_marks > 0),
  total_marks numeric(8,2) not null,
  total_questions integer,
  attempted_questions integer,
  correct_answers integer,
  incorrect_answers integer,
  duration_minutes integer,
  time_used_minutes integer,
  notes text not null default '',
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.mock_test_results (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mock_test_id uuid not null references public.mock_tests(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null,
  subject_name text not null,
  marks_obtained numeric(8,2) not null,
  max_marks numeric(8,2) not null check (max_marks > 0),
  attempted integer,
  correct integer,
  incorrect integer,
  weak_topics text[] not null default '{}',
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.flashcards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null,
  chapter_id uuid references public.chapters(id) on delete set null,
  topic_id uuid references public.topics(id) on delete set null,
  front text not null,
  back text not null,
  formula text not null default '',
  confidence integer not null default 2 check (confidence between 1 and 5),
  last_reviewed_at timestamptz,
  next_review_date date,
  created_at timestamptz not null default timezone('utc', now())
);

-- ----------------------------------------------------------------------------
-- 6. NETWORK CRM, CONTENT STUDIO & VAULT NOTES
-- ----------------------------------------------------------------------------
create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  photo_url text not null default '',
  email text not null default '',
  phone text not null default '',
  company text not null default '',
  designation text not null default '',
  industry text not null default '',
  location text not null default '',
  linkedin_url text not null default '',
  website_url text not null default '',
  how_we_met text not null default '',
  category text not null default 'Founder',
  personal_notes text not null default '',
  tags text[] not null default '{}',
  last_interaction_at timestamptz,
  next_follow_up_date date,
  project_id uuid references public.projects(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.interactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  type text not null default 'meeting' check (type in ('meeting', 'call', 'message', 'email', 'event', 'startup_visit', 'other')),
  interaction_date timestamptz not null default timezone('utc', now()),
  summary text not null,
  follow_up_date date,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.content_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  series text not null default 'Startup Diaries',
  category text not null default 'Founder Interview',
  stage text not null default 'idea' check (stage in ('idea', 'research', 'outreach', 'confirmed', 'scheduled', 'recorded', 'editing', 'ready', 'published')),
  description text not null default '',
  research_notes text not null default '',
  interview_questions text[] not null default '{}',
  guest_contact_id uuid references public.contacts(id) on delete set null,
  guest_name text not null default '',
  guest_company text not null default '',
  guest_links text[] not null default '{}',
  recording_date date,
  shoot_checklist jsonb not null default '[]'::jsonb,
  editing_status text not null default 'not_started',
  thumbnail_status text not null default 'not_started',
  publish_date date,
  youtube_url text not null default '',
  shorts_notes text not null default '',
  views_count integer,
  likes_count integer,
  comments_count integer,
  project_id uuid references public.projects(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  content text not null default '',
  record_type text not null default 'general' check (record_type in ('general', 'business_idea', 'technical', 'book', 'founder_lesson', 'decision', 'mistake', 'observation', 'bookmark', 'study_note', 'formula')),
  folder text not null default 'General',
  tags text[] not null default '{}',
  is_pinned boolean not null default false,
  url text not null default '',
  project_id uuid references public.projects(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  goal_id uuid references public.goals(id) on delete set null,
  subject_id uuid references public.subjects(id) on delete set null,
  chapter_id uuid references public.chapters(id) on delete set null,
  topic_id uuid references public.topics(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- ----------------------------------------------------------------------------
-- 7. PERSONAL DEVELOPMENT (HABITS, JOURNAL, REVIEWS)
-- ----------------------------------------------------------------------------
create table if not exists public.habits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  description text not null default '',
  frequency text not null default 'daily' check (frequency in ('daily', 'weekdays', 'weekly', 'custom')),
  target_per_week integer not null default 7 check (target_per_week between 1 and 7),
  category text not null default 'Routine',
  is_active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.habit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  habit_id uuid not null references public.habits(id) on delete cascade,
  log_date date not null,
  completed boolean not null default true,
  notes text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  unique (habit_id, log_date)
);

create table if not exists public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_type text not null default 'daily' check (entry_type in ('daily', 'weekly_review', 'monthly_review')),
  entry_date date not null,
  title text not null default '',
  content text not null default '',
  mood text not null default '',
  energy integer check (energy is null or (energy between 1 and 5)),
  planned_summary text not null default '',
  completed_summary text not null default '',
  missed_summary text not null default '',
  learned_summary text not null default '',
  biggest_achievement text not null default '',
  biggest_obstacle text not null default '',
  next_week_priorities text[] not null default '{}',
  skills_practiced text[] not null default '{}',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- ----------------------------------------------------------------------------
-- 8. PERSONAL & PROJECT FINANCE
-- ----------------------------------------------------------------------------
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('income', 'expense', 'savings')),
  amount numeric(14,2) not null check (amount >= 0),
  currency text not null default 'INR',
  category text not null default 'General',
  description text not null default '',
  transaction_date date not null,
  project_id uuid references public.projects(id) on delete set null,
  is_business boolean not null default false,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.finance_budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  month text not null, -- YYYY-MM
  category text not null default 'Overall',
  limit_amount numeric(14,2) not null check (limit_amount >= 0),
  currency text not null default 'INR',
  created_at timestamptz not null default timezone('utc', now()),
  unique (user_id, month, category)
);

create table if not exists public.savings_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  target_amount numeric(14,2) not null check (target_amount > 0),
  current_amount numeric(14,2) not null default 0 check (current_amount >= 0),
  currency text not null default 'INR',
  target_date date,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- ----------------------------------------------------------------------------
-- 9. QUOTES, ARC AI & NOTIFICATIONS
-- ----------------------------------------------------------------------------
create table if not exists public.quotes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  quote_text text not null,
  author text not null,
  source text not null default '',
  category text not null default 'Ambition' check (category in ('Ambition', 'Strategy', 'Negotiation', 'Leadership', 'Discipline', 'Execution', 'Resilience', 'Creativity')),
  interpretation text not null default '',
  tags text[] not null default '{}',
  is_favorite boolean not null default false,
  is_verified boolean not null default true,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New ARC Conversation',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system')),
  content text not null,
  pending_action jsonb,
  action_status text check (action_status is null or action_status in ('pending', 'confirmed', 'rejected')),
  sources jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.ai_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null default 'general',
  content text not null,
  source_type text not null default '',
  source_id uuid,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  body text not null default '',
  category text not null default 'reminder',
  link_url text not null default '/',
  is_read boolean not null default false,
  due_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);

-- ----------------------------------------------------------------------------
-- INDEXES
-- ----------------------------------------------------------------------------
create index if not exists idx_tasks_user_due on public.tasks(user_id, due_date, status);
create index if not exists idx_tasks_user_project on public.tasks(user_id, project_id);
create index if not exists idx_projects_user on public.projects(user_id, status);
create index if not exists idx_goals_user on public.goals(user_id, status);
create index if not exists idx_chapters_subject on public.chapters(user_id, subject_id);
create index if not exists idx_topics_chapter on public.topics(user_id, chapter_id);
create index if not exists idx_sessions_user_started on public.study_sessions(user_id, started_at desc);
create index if not exists idx_revisions_user_due on public.revisions(user_id, due_date, status);
create index if not exists idx_mistakes_user_reason on public.mistakes(user_id, reason);
create index if not exists idx_mock_tests_user_date on public.mock_tests(user_id, test_date desc);
create index if not exists idx_notes_user_updated on public.notes(user_id, updated_at desc);
create index if not exists idx_contacts_user_followup on public.contacts(user_id, next_follow_up_date);
create index if not exists idx_interactions_contact on public.interactions(user_id, contact_id, interaction_date desc);
create index if not exists idx_content_user_stage on public.content_items(user_id, stage);
create index if not exists idx_transactions_user_date on public.transactions(user_id, transaction_date desc);
create index if not exists idx_ai_messages_conv on public.ai_messages(conversation_id, created_at);

-- ----------------------------------------------------------------------------
-- UPDATED_AT TRIGGERS
-- ----------------------------------------------------------------------------
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'profiles','goals','projects','chapters','topics','tasks',
    'revisions','mistakes','contacts','content_items','notes',
    'journal_entries','savings_goals','ai_conversations'
  ]
  loop
    execute format('drop trigger if exists set_%s_updated_at on public.%s;', tbl, tbl);
    execute format('create trigger set_%s_updated_at before update on public.%s for each row execute function public.set_updated_at();', tbl, tbl);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- ROW LEVEL SECURITY (STRICT SINGLE-USER OWNERSHIP)
-- ----------------------------------------------------------------------------
alter table public.profiles enable row level security;
drop policy if exists "profiles_own_all" on public.profiles;
create policy "profiles_own_all" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'goals','projects','milestones','project_documents','exams','subjects',
    'chapters','topics','tasks','task_subtasks','study_sessions','revisions',
    'practice_questions','mistakes','mock_tests','mock_test_results','flashcards',
    'contacts','interactions','content_items','notes','habits','habit_logs',
    'journal_entries','transactions','finance_budgets','savings_goals','quotes',
    'ai_conversations','ai_messages','ai_memories','notifications'
  ]
  loop
    execute format('alter table public.%s enable row level security;', tbl);
    execute format('drop policy if exists "%s_own_all" on public.%s;', tbl, tbl);
    execute format('create policy "%s_own_all" on public.%s for all using (auth.uid() = user_id) with check (auth.uid() = user_id);', tbl, tbl);
  end loop;
end $$;

-- Storage bucket for project documents and avatars (private)
insert into storage.buckets (id, name, public)
values ('arc-private', 'arc-private', false)
on conflict (id) do nothing;

drop policy if exists "arc_private_storage_own" on storage.objects;
create policy "arc_private_storage_own" on storage.objects
  for all
  using (bucket_id = 'arc-private' and auth.uid()::text = (storage.foldername(name))[1])
  with check (bucket_id = 'arc-private' and auth.uid()::text = (storage.foldername(name))[1]);
