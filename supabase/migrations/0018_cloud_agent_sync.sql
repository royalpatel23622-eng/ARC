-- Migration 0018: Secure Cloud-Compatible Windows Local Agent Integration
-- Strictly additive migration. Preserves all existing agent_devices and activity_events records.
-- Device credentials are stored in a SERVER-ONLY table (no anon/authenticated grants),
-- matching the security model in migration 0010_server_only_integration_connections.sql.

-- 1. Extend public.agent_devices with non-secret cloud sync & heartbeat status fields
alter table public.agent_devices
  add column if not exists credential_prefix text not null default '',
  add column if not exists heartbeat_consent boolean not null default false,
  add column if not exists cloud_sync_enabled boolean not null default false,
  add column if not exists capture_state text not null default 'unknown',
  add column if not exists last_cloud_sync_at timestamptz,
  add column if not exists pending_sync_count integer not null default 0 check (pending_sync_count >= 0),
  add column if not exists sync_requested_at timestamptz,
  add column if not exists revoked_at timestamptz,
  add column if not exists emergency_stop_active boolean not null default false;

-- Safely widen the status check constraint to support freshness states
alter table public.agent_devices drop constraint if exists agent_devices_status_check;
alter table public.agent_devices
  add constraint agent_devices_status_check
  check (status in ('online', 'offline', 'degraded', 'paused', 'stale', 'revoked', 'disconnected'));

-- Safely widen capture_state check constraint
alter table public.agent_devices drop constraint if exists agent_devices_capture_state_check;
alter table public.agent_devices
  add constraint agent_devices_capture_state_check
  check (capture_state in ('unknown', 'disabled', 'paused', 'emergency_stop', 'locked', 'idle', 'capturing', 'no_window', 'probe_error', 'waiting'));

create index if not exists idx_agent_devices_user_last_seen
  on public.agent_devices (user_id, last_seen_at desc);

-- 2. Server-only revocable device credentials (SHA-256 hash only; raw token shown once on pairing)
create table if not exists public.agent_device_credentials (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null unique references public.agent_devices (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  token_hash text not null unique,
  token_prefix text not null default '',
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_agent_device_credentials_user
  on public.agent_device_credentials (user_id);

create index if not exists idx_agent_device_credentials_hash_active
  on public.agent_device_credentials (token_hash)
  where revoked_at is null;

alter table public.agent_device_credentials enable row level security;
drop policy if exists agent_device_credentials_deny_all on public.agent_device_credentials;
create policy agent_device_credentials_deny_all
  on public.agent_device_credentials
  as restrictive
  for all
  to authenticated, anon
  using (false)
  with check (false);
revoke all on table public.agent_device_credentials from anon, authenticated, public;

-- Server-only service_role grants (mirrors 0012_fix_integration_grants.sql).
-- Required for outbound device-token endpoints using ARC's Supabase secret key (sb_secret_...).
-- Clients (anon/authenticated) remain strictly isolated by RLS and revoked grants.
grant usage on schema public to service_role;
grant select, insert, update, delete on table public.agent_device_credentials to service_role;
grant select, insert, update, delete on table public.agent_devices to service_role;
grant select, insert, update, delete on table public.activity_events to service_role;
grant select, insert, update, delete on table public.activity_tracking_settings to service_role;

drop trigger if exists trg_agent_device_credentials_updated_at on public.agent_device_credentials;
create trigger trg_agent_device_credentials_updated_at
  before update on public.agent_device_credentials
  for each row execute function public.set_updated_at();

-- 3. Database-level idempotency & device attribution for activity_events
alter table public.activity_events
  add column if not exists device_id uuid references public.agent_devices (id) on delete set null,
  add column if not exists sync_idempotency_key text;

create unique index if not exists idx_activity_events_user_idempotency
  on public.activity_events (user_id, sync_idempotency_key)
  where sync_idempotency_key is not null;

create index if not exists idx_activity_events_user_device_started
  on public.activity_events (user_id, device_id, started_at desc);
