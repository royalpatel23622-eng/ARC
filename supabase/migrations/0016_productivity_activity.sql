-- Phase 5: Intelligent Productivity & Activity Tracking
-- Strictly additive migration with owner-only RLS policies.
-- Activity tracking is DISABLED BY DEFAULT (tracking_enabled = false, local_only = true).
-- Raw desktop activity stays on the user's local device unless explicitly authorized.

create table if not exists public.activity_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid references public.projects (id) on delete set null,
  app_name text not null default '',
  sanitized_label text not null default '',
  repo_path_hint text,
  category text not null default 'other'
    check (category in ('coding', 'study', 'meeting', 'content', 'focus', 'browsing', 'communication', 'break', 'idle', 'other')),
  source text not null default 'manual'
    check (source in ('local_agent', 'focus_session', 'study_session', 'task_completion', 'calendar_event', 'github_event', 'manual')),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  duration_seconds integer not null default 0 check (duration_seconds >= 0),
  confidence text not null default 'none'
    check (confidence in ('high', 'medium', 'low', 'none')),
  match_reason text not null default '',
  manual_override boolean not null default false,
  is_idle boolean not null default false,
  is_calendar_scheduled boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_activity_events_user_started
  on public.activity_events (user_id, started_at desc);

create index if not exists idx_activity_events_user_project_started
  on public.activity_events (user_id, project_id, started_at desc);

create index if not exists idx_activity_events_user_source
  on public.activity_events (user_id, source, started_at desc);

alter table public.activity_events enable row level security;

drop policy if exists activity_events_owner_all on public.activity_events;
create policy activity_events_owner_all
  on public.activity_events
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update, delete on table public.activity_events to authenticated;

create table if not exists public.activity_tracking_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  tracking_enabled boolean not null default false,
  paused boolean not null default false,
  local_only boolean not null default true,
  sync_aggregates_only boolean not null default true,
  idle_threshold_seconds integer not null default 300 check (idle_threshold_seconds >= 60 and idle_threshold_seconds <= 3600),
  poll_interval_seconds integer not null default 15 check (poll_interval_seconds >= 5 and poll_interval_seconds <= 300),
  retention_days integer not null default 30 check (retention_days >= 1 and retention_days <= 365),
  excluded_apps jsonb not null default '["1password","bitwarden","keepass","keychain","lastpass","signal","telegram","whatsapp","banking"]'::jsonb,
  allowed_project_dirs jsonb not null default '[]'::jsonb,
  category_permissions jsonb not null default '{"coding":true,"study":true,"meeting":true,"content":true,"browsing":false,"communication":false,"other":false}'::jsonb,
  project_rules jsonb not null default '[]'::jsonb,
  focus_mode_shortcut text not null default 'Ctrl+Alt+F',
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.activity_tracking_settings enable row level security;

drop policy if exists activity_tracking_settings_owner_all on public.activity_tracking_settings;
create policy activity_tracking_settings_owner_all
  on public.activity_tracking_settings
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update, delete on table public.activity_tracking_settings to authenticated;
