-- ============================================================================
-- ARC Phase 3.3 — Web Push Subscriptions, Preferences, Briefings & Deliveries
-- ============================================================================
-- Prerequisites: 0001_initial_schema.sql, 0003_authenticated_grants.sql
-- Security guarantees:
-- 1. Strict server-only vault isolation on `public.push_subscriptions`: RLS enabled
--    with a restrictive deny-all policy for `authenticated` and `anon`, zero table
--    grants for `anon`/`authenticated`/`public`, and explicit `service_role` grant.
--    Raw endpoint URLs, `p256dh`, and `auth` keys cannot be accessed from browser
--    Supabase clients via PostgREST.
-- 2. Least-privilege RLS & grants on `notification_deliveries` (`SELECT` only for
--    `authenticated`; writes strictly via `service_role`), `notification_preferences`
--    (`SELECT`, `INSERT`, `UPDATE` only for `authenticated`), and `briefing_reports`
--    (`SELECT`, `INSERT`, `UPDATE` only for `authenticated`).
-- 3. Composite ownership integrity (`notification_deliveries_report_owner_fkey`)
--    prevents a delivery row from referencing another user's briefing report.
-- 4. Composite uniqueness (`briefing_reports_user_type_date_unique` and
--    `notification_deliveries_user_key_channel_unique`) prevents duplicate daily
--    reports and duplicate scheduled push notifications even under retries.
-- ============================================================================

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  device_label text not null default 'Browser Device',
  user_agent text not null default '',
  is_active boolean not null default true,
  failure_count integer not null default 0 check (failure_count >= 0),
  last_error_code text,
  last_sent_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint push_subscriptions_user_endpoint_unique unique (user_id, endpoint)
);

create table if not exists public.notification_preferences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade unique,
  push_enabled boolean not null default false,
  morning_briefing_enabled boolean not null default true,
  morning_time text not null default '07:00' check (morning_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  nightly_review_enabled boolean not null default true,
  nightly_time text not null default '21:00' check (nightly_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  timezone text not null default 'Asia/Kolkata',
  quiet_hours_enabled boolean not null default true,
  quiet_hours_start text not null default '22:30' check (quiet_hours_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  quiet_hours_end text not null default '06:30' check (quiet_hours_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  categories jsonb not null default '{"briefings":true,"calendar":true,"study":true,"tasks":true,"business":true,"gmail":true}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.briefing_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  report_type text not null check (report_type in ('morning', 'nightly')),
  report_date text not null check (report_date ~ '^\d{4}-\d{2}-\d{2}$'),
  timezone text not null default 'Asia/Kolkata',
  title text not null,
  summary_text text not null,
  recommended_first_priority text not null default '',
  sections jsonb not null default '{}'::jsonb,
  speech_text text not null default '',
  source_metadata jsonb not null default '{}'::jsonb,
  generated_by text not null default 'manual' check (generated_by in ('scheduled', 'manual', 'catchup')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint briefing_reports_user_type_date_unique unique (user_id, report_type, report_date),
  constraint briefing_reports_id_user_unique unique (id, user_id)
);

create table if not exists public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  report_id uuid,
  delivery_key text not null,
  channel text not null default 'web_push' check (channel in ('web_push', 'in_app')),
  notification_type text not null check (notification_type in ('morning_briefing', 'nightly_review', 'test', 'reminder')),
  title text not null,
  body text not null default '',
  target_url text not null default '/briefings',
  status text not null check (
    status in (
      'pending',
      'sent',
      'partial_failure',
      'failed',
      'skipped_quiet_hours',
      'skipped_stale',
      'skipped_disabled',
      'skipped_no_devices'
    )
  ),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  devices_attempted integer not null default 0 check (devices_attempted >= 0),
  devices_succeeded integer not null default 0 check (devices_succeeded >= 0),
  last_error_code text,
  scheduled_for timestamptz,
  delivered_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint notification_deliveries_report_owner_fkey
    foreign key (report_id, user_id)
    references public.briefing_reports(id, user_id)
    on delete set null,
  constraint notification_deliveries_user_key_channel_unique unique (user_id, delivery_key, channel)
);

-- Indexes
create index if not exists idx_push_subscriptions_user_active
  on public.push_subscriptions(user_id, is_active);
create index if not exists idx_briefing_reports_user_date
  on public.briefing_reports(user_id, report_date desc, report_type);
create index if not exists idx_notification_deliveries_user_created
  on public.notification_deliveries(user_id, created_at desc);

-- Updated_at triggers (reuses public.set_updated_at from 0001_initial_schema.sql)
drop trigger if exists set_push_subscriptions_updated_at on public.push_subscriptions;
create trigger set_push_subscriptions_updated_at
  before update on public.push_subscriptions
  for each row execute function public.set_updated_at();

drop trigger if exists set_notification_preferences_updated_at on public.notification_preferences;
create trigger set_notification_preferences_updated_at
  before update on public.notification_preferences
  for each row execute function public.set_updated_at();

drop trigger if exists set_briefing_reports_updated_at on public.briefing_reports;
create trigger set_briefing_reports_updated_at
  before update on public.briefing_reports
  for each row execute function public.set_updated_at();

drop trigger if exists set_notification_deliveries_updated_at on public.notification_deliveries;
create trigger set_notification_deliveries_updated_at
  before update on public.notification_deliveries
  for each row execute function public.set_updated_at();

-- RLS + Explicit Least-Privilege Grants
-- 1. push_subscriptions: strictly server-only via service_role (zero client PostgREST access)
alter table public.push_subscriptions enable row level security;
drop policy if exists "push_subscriptions_own_all" on public.push_subscriptions;
drop policy if exists "push_subscriptions_deny_client" on public.push_subscriptions;
create policy "push_subscriptions_deny_client"
  on public.push_subscriptions
  as restrictive
  for all
  to authenticated, anon
  using (false)
  with check (false);
revoke all on table public.push_subscriptions from anon, authenticated, public;
grant all privileges on table public.push_subscriptions to service_role;

-- 2. notification_preferences: owner SELECT/INSERT/UPDATE only (no client DELETE)
alter table public.notification_preferences enable row level security;
drop policy if exists "notification_preferences_own_all" on public.notification_preferences;
drop policy if exists "notification_preferences_own_select" on public.notification_preferences;
drop policy if exists "notification_preferences_own_insert" on public.notification_preferences;
drop policy if exists "notification_preferences_own_update" on public.notification_preferences;
create policy "notification_preferences_own_select"
  on public.notification_preferences
  for select
  to authenticated
  using (auth.uid() = user_id);
create policy "notification_preferences_own_insert"
  on public.notification_preferences
  for insert
  to authenticated
  with check (auth.uid() = user_id);
create policy "notification_preferences_own_update"
  on public.notification_preferences
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
revoke all on table public.notification_preferences from anon, authenticated, public;
grant select, insert, update on table public.notification_preferences to authenticated;
grant all privileges on table public.notification_preferences to service_role;

-- 3. briefing_reports: owner SELECT/INSERT/UPDATE only (no client DELETE)
alter table public.briefing_reports enable row level security;
drop policy if exists "briefing_reports_own_all" on public.briefing_reports;
drop policy if exists "briefing_reports_own_select" on public.briefing_reports;
drop policy if exists "briefing_reports_own_insert" on public.briefing_reports;
drop policy if exists "briefing_reports_own_update" on public.briefing_reports;
create policy "briefing_reports_own_select"
  on public.briefing_reports
  for select
  to authenticated
  using (auth.uid() = user_id);
create policy "briefing_reports_own_insert"
  on public.briefing_reports
  for insert
  to authenticated
  with check (auth.uid() = user_id);
create policy "briefing_reports_own_update"
  on public.briefing_reports
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
revoke all on table public.briefing_reports from anon, authenticated, public;
grant select, insert, update on table public.briefing_reports to authenticated;
grant all privileges on table public.briefing_reports to service_role;

-- 4. notification_deliveries: owner SELECT only; server inserts/updates via service_role
alter table public.notification_deliveries enable row level security;
drop policy if exists "notification_deliveries_own_all" on public.notification_deliveries;
drop policy if exists "notification_deliveries_own_select" on public.notification_deliveries;
create policy "notification_deliveries_own_select"
  on public.notification_deliveries
  for select
  to authenticated
  using (auth.uid() = user_id);
revoke all on table public.notification_deliveries from anon, authenticated, public;
grant select on table public.notification_deliveries to authenticated;
grant all privileges on table public.notification_deliveries to service_role;
