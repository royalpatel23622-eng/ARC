-- Phase 6: Proactive AI Chief of Staff
-- Strictly additive migration with owner-only RLS policies.

create table if not exists public.intelligence_insights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  fingerprint text not null,
  event_type text not null,
  project_id uuid references public.projects (id) on delete set null,
  affected_area text not null default 'General',
  title text not null,
  what_happened text not null,
  why_it_matters text not null,
  evidence jsonb not null default '[]'::jsonb,
  recommended_action text not null,
  action_payload jsonb not null default '{}'::jsonb,
  urgency text not null default 'medium'
    check (urgency in ('critical', 'high', 'medium', 'low')),
  confidence text not null default 'high'
    check (confidence in ('high', 'medium', 'low')),
  source_freshness text not null default 'live',
  status text not null default 'open'
    check (status in ('open', 'accepted', 'snoozed', 'dismissed', 'resolved')),
  snoozed_until timestamptz,
  cooldown_until timestamptz,
  expires_at timestamptz,
  linked_task_id uuid references public.tasks (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, fingerprint)
);

create index if not exists idx_intelligence_insights_user_status
  on public.intelligence_insights (user_id, status, urgency, updated_at desc);

alter table public.intelligence_insights enable row level security;

drop policy if exists intelligence_insights_owner_all on public.intelligence_insights;
create policy intelligence_insights_owner_all
  on public.intelligence_insights
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update, delete on table public.intelligence_insights to authenticated;

create table if not exists public.workflow_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  rule_id uuid references public.automation_rules (id) on delete set null,
  rule_name text not null default '',
  trigger_type text not null,
  idempotency_key text not null,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'completed', 'failed', 'cancelled', 'awaiting_approval', 'skipped')),
  attempts integer not null default 0,
  max_retries integer not null default 2,
  summary text not null default '',
  error_message text,
  output jsonb not null default '{}'::jsonb,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);

create index if not exists idx_workflow_runs_user_created
  on public.workflow_runs (user_id, created_at desc);

alter table public.workflow_runs enable row level security;

drop policy if exists workflow_runs_owner_all on public.workflow_runs;
create policy workflow_runs_owner_all
  on public.workflow_runs
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update, delete on table public.workflow_runs to authenticated;

create table if not exists public.chief_of_staff_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  disabled_insight_types jsonb not null default '[]'::jsonb,
  allow_reversible_internal_actions boolean not null default false,
  daily_briefing_shortcut text not null default 'Ctrl+Alt+B',
  intelligence_inbox_shortcut text not null default 'Ctrl+Alt+J',
  context_token_budget integer not null default 3000 check (context_token_budget >= 500 and context_token_budget <= 16000),
  custom_routines jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.chief_of_staff_settings enable row level security;

drop policy if exists chief_of_staff_settings_owner_all on public.chief_of_staff_settings;
create policy chief_of_staff_settings_owner_all
  on public.chief_of_staff_settings
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update, delete on table public.chief_of_staff_settings to authenticated;
