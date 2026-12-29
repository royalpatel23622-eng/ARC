-- ARC 2.0 — Safe Test-Database Cross-User RLS Verification Script (Migrations 0001–0017)
-- RUN ON A STAGING / TEST SUPABASE BRANCH ONLY.
-- Wrapped in BEGIN ... ROLLBACK so ZERO rows persist after verification.

begin;

-- Ensure two test UUIDs exist or substitute two real auth.users IDs in your test branch:
do $$
declare
  user_a uuid := '00000000-0000-0000-0000-0000000000aa';
  user_b uuid := '00000000-0000-0000-0000-0000000000bb';
  v_count integer;
begin
  -- Verify RLS is ENABLED on every ARC 2.0 table (0013–0017)
  select count(*) into v_count
  from pg_tables
  where schemaname = 'public'
    and tablename in (
      'projects',
      'project_integration_connections',
      'project_integration_events',
      'startup_ideas',
      'activity_events',
      'activity_tracking_settings',
      'intelligence_insights',
      'workflow_runs',
      'chief_of_staff_settings'
    )
    and rowsecurity = true;

  if v_count < 9 then
    raise exception 'RLS check failed: expected 9 ARC 2.0 tables with rowsecurity=true, found %', v_count;
  end if;

  raise notice 'OK: All 9 ARC 2.0 tables have RLS enabled.';

  -- Verify server-only table denies authenticated & anon access
  if has_table_privilege('authenticated', 'public.project_integration_connections', 'SELECT') then
    raise exception 'SECURITY FAILURE: authenticated must not SELECT project_integration_connections';
  end if;
  if has_table_privilege('anon', 'public.project_integration_connections', 'SELECT') then
    raise exception 'SECURITY FAILURE: anon must not SELECT project_integration_connections';
  end if;

  raise notice 'OK: project_integration_connections denies anon and authenticated direct access.';
end $$;

-- Cross-user isolation check template (replace UUIDs with 2 real test auth.users rows on your test branch):
-- set local role authenticated;
-- set local request.jwt.claims = '{"sub":"<USER_A_UUID>","role":"authenticated"}';
-- insert into public.startup_ideas (user_id, title, original_idea) values ('<USER_A_UUID>', 'RLS Probe', 'Probe');
-- insert into public.intelligence_insights (user_id, fingerprint, event_type, title, what_happened, why_it_matters, recommended_action)
--   values ('<USER_A_UUID>', 'rls-probe-1', 'daily_review', 'RLS Probe', 'w', 'm', 'a');
-- set local request.jwt.claims = '{"sub":"<USER_B_UUID>","role":"authenticated"}';
-- select count(*) as must_be_zero_ideas from public.startup_ideas where title = 'RLS Probe';
-- select count(*) as must_be_zero_insights from public.intelligence_insights where fingerprint = 'rls-probe-1';

rollback;
