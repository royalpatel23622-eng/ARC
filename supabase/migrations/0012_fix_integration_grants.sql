-- Fix 42501 "permission denied for table integration_connections" for server-only service_role access.
-- Safe and idempotent: run once in Supabase SQL Editor.

begin;

grant usage on schema public to service_role;

drop policy if exists "integration_connections_own_all" on public.integration_connections;
drop policy if exists "integration_connections_deny_client" on public.integration_connections;
create policy "integration_connections_deny_client"
  on public.integration_connections
  as restrictive
  for all
  to authenticated, anon
  using (false)
  with check (false);

revoke all on table public.integration_connections from anon, authenticated, public;
grant select, insert, update, delete on table public.integration_connections to service_role;

grant select, insert, update, delete on table public.integration_secrets to service_role;
grant select, insert, update, delete on table public.integration_oauth_nonces to service_role;

grant select, insert, update, delete on table public.google_calendars to service_role, authenticated;
grant select, insert, update, delete on table public.google_calendar_events to service_role, authenticated;
grant select, insert, update, delete on table public.google_calendar_audit_logs to service_role, authenticated;

commit;
