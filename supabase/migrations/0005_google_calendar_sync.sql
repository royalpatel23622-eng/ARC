-- ============================================================================
-- ARC Phase 3.2 — Google Calendar Two-Way Sync Metadata, Events & Audit Logs
-- ============================================================================
-- Security guarantees:
-- 1. Preserves all existing tables, triggers, grants, and RLS policies (0001-0004).
-- 2. Stores user-owned Google Calendar metadata, normalized events, sync cursors,
--    and privacy-safe metadata-only audit records under strict RLS (`auth.uid() = user_id`).
-- 3. Composite foreign keys enforce same-user ownership across
--    integration_connections -> google_calendars -> google_calendar_events.
-- 4. Revokes ALL privileges from `anon`, `authenticated`, and `public` before
--    granting only SELECT, INSERT, UPDATE, DELETE to `authenticated`.
-- ============================================================================

create table if not exists public.google_calendars (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid not null,
  google_calendar_id text not null,
  summary text not null default '',
  description text not null default '',
  time_zone text not null default 'Asia/Kolkata',
  access_role text not null default 'owner',
  background_color text not null default '',
  is_primary boolean not null default false,
  selected boolean not null default true,
  sync_token text,
  last_synced_at timestamptz,
  sync_status text not null default 'idle' check (
    sync_status in ('idle', 'syncing', 'synced', 'error')
  ),
  sync_started_at timestamptz,
  last_error_code text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint google_calendars_conn_owner_fkey
    foreign key (connection_id, user_id)
    references public.integration_connections(id, user_id)
    on delete cascade,
  constraint google_calendars_user_cal_unique unique (user_id, google_calendar_id),
  constraint google_calendars_id_user_unique unique (id, user_id)
);

create table if not exists public.google_calendar_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  calendar_record_id uuid not null,
  google_calendar_id text not null,
  google_event_id text not null,
  recurring_event_id text,
  original_start_at timestamptz,
  original_start_date text,
  ical_uid text not null default '',
  etag text not null default '',
  status text not null default 'confirmed' check (
    status in ('confirmed', 'tentative', 'cancelled')
  ),
  summary text not null default '(No title)',
  description text not null default '',
  location text not null default '',
  html_link text not null default '',
  is_all_day boolean not null default false,
  start_at timestamptz,
  end_at timestamptz,
  start_date text not null,
  end_date text not null,
  event_time_zone text not null default 'Asia/Kolkata',
  recurrence text[] not null default '{}',
  attendees jsonb not null default '[]'::jsonb,
  organizer_email text not null default '',
  organizer_display_name text not null default '',
  source_attribution text not null default 'google_calendar' check (
    source_attribution in ('google_calendar', 'arc_ui', 'arc_command', 'arc_chat')
  ),
  arc_request_id text,
  google_updated_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint google_calendar_events_cal_owner_fkey
    foreign key (calendar_record_id, user_id)
    references public.google_calendars(id, user_id)
    on delete cascade,
  constraint google_calendar_events_unique
    unique (user_id, google_calendar_id, google_event_id),
  constraint google_calendar_events_req_unique
    unique (user_id, arc_request_id)
);

create table if not exists public.google_calendar_audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (
    action in (
      'sync_full',
      'sync_incremental',
      'sync_resync',
      'create_event',
      'update_event',
      'delete_event'
    )
  ),
  google_calendar_id text not null default '',
  google_event_id text not null default '',
  arc_request_id text,
  status text not null check (status in ('success', 'failed', 'conflict', 'skipped')),
  error_code text,
  event_count integer not null default 0 check (event_count >= 0),
  created_at timestamptz not null default timezone('utc', now())
);

-- Indexes
create index if not exists idx_google_calendars_user_selected
  on public.google_calendars(user_id, selected);
create index if not exists idx_google_calendar_events_user_dates
  on public.google_calendar_events(user_id, start_date, end_date);
create index if not exists idx_google_calendar_events_user_cal_event
  on public.google_calendar_events(user_id, google_calendar_id, google_event_id);
create index if not exists idx_google_calendar_events_user_recurring
  on public.google_calendar_events(user_id, recurring_event_id);
create index if not exists idx_google_calendar_audit_user_created
  on public.google_calendar_audit_logs(user_id, created_at desc);

-- Updated_at triggers (reuses public.set_updated_at from 0001_initial_schema.sql)
drop trigger if exists set_google_calendars_updated_at on public.google_calendars;
create trigger set_google_calendars_updated_at
  before update on public.google_calendars
  for each row execute function public.set_updated_at();

drop trigger if exists set_google_calendar_events_updated_at on public.google_calendar_events;
create trigger set_google_calendar_events_updated_at
  before update on public.google_calendar_events
  for each row execute function public.set_updated_at();

-- RLS + Explicit Least-Privilege Grants
alter table public.google_calendars enable row level security;
drop policy if exists "google_calendars_own_all" on public.google_calendars;
create policy "google_calendars_own_all"
  on public.google_calendars
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

revoke all on table public.google_calendars from anon, authenticated, public;
grant select, insert, update, delete on table public.google_calendars to authenticated;

alter table public.google_calendar_events enable row level security;
drop policy if exists "google_calendar_events_own_all" on public.google_calendar_events;
create policy "google_calendar_events_own_all"
  on public.google_calendar_events
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

revoke all on table public.google_calendar_events from anon, authenticated, public;
grant select, insert, update, delete on table public.google_calendar_events to authenticated;

alter table public.google_calendar_audit_logs enable row level security;
drop policy if exists "google_calendar_audit_logs_own_all" on public.google_calendar_audit_logs;
create policy "google_calendar_audit_logs_own_all"
  on public.google_calendar_audit_logs
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

revoke all on table public.google_calendar_audit_logs from anon, authenticated, public;
grant select, insert, update, delete on table public.google_calendar_audit_logs to authenticated;
