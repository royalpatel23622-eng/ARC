-- ARC 2.0 Phase 3: Server-only encrypted project integration connections & events.
-- Safe, additive, and backward-compatible. Never modifies existing tables or RLS policies.

begin;

create table if not exists public.project_integration_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  provider text not null check (provider in ('github_repo', 'vercel', 'render', 'supabase', 'leadsense')),
  label text not null,
  target text not null,
  refresh_interval_minutes integer not null default 30,
  encrypted_token jsonb,
  encrypted_webhook_secret jsonb,
  etag text,
  last_synced_at timestamptz,
  last_status text not null default 'unconfigured',
  last_error text,
  rate_limit_remaining integer,
  rate_limit_reset_at timestamptz,
  cached_snapshot jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.project_integration_connections enable row level security;

drop policy if exists "project_integration_connections_deny_client" on public.project_integration_connections;
create policy "project_integration_connections_deny_client"
  on public.project_integration_connections
  as restrictive
  for all
  to authenticated, anon
  using (false)
  with check (false);

revoke all on table public.project_integration_connections from anon, authenticated, public;
grant select, insert, update, delete on table public.project_integration_connections to service_role;

create table if not exists public.project_integration_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  dedupe_key text not null,
  kind text not null,
  title text not null,
  detail text not null default '',
  source_url text,
  suggested_task_title text,
  dismissed boolean not null default false,
  linked_task_id uuid references public.tasks(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (user_id, project_id, dedupe_key)
);

alter table public.project_integration_events enable row level security;

drop policy if exists "project_integration_events_own_all" on public.project_integration_events;
create policy "project_integration_events_own_all"
  on public.project_integration_events
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

revoke all on table public.project_integration_events from anon, public;
grant select, insert, update, delete on table public.project_integration_events to authenticated, service_role;

commit;
