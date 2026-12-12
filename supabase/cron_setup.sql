-- ============================================================================
-- ARC Phase 3.3 — Supabase pg_cron + pg_net + Vault Background Scheduler Setup
-- ============================================================================
-- Run this manually in Supabase SQL Editor AFTER:
--   1. Executing supabase/migrations/0006_push_and_briefings.sql
--   2. Deploying ARC to Vercel with ARC_CRON_SECRET, NEXT_PUBLIC_VAPID_PUBLIC_KEY,
--      VAPID_PRIVATE_KEY, VAPID_SUBJECT, and SUPABASE_SERVICE_ROLE_KEY configured.
-- ============================================================================

-- 1. Inspect installed extensions first (pg_cron, pg_net, supabase_vault)
select extname, extversion
from pg_extension
where extname in ('pg_cron', 'pg_net', 'supabase_vault')
order by extname;

-- Enable extensions if not already active on your Supabase project:
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
-- create extension if not exists supabase_vault;

-- 2. Store ARC app URL and cron bearer token safely inside Supabase Vault
-- Replace the placeholder values below BEFORE executing in SQL Editor!
-- (Avoid re-creating duplicates: delete old secret with same name if updating.)
select vault.create_secret(
  'https://YOUR-ARC-DOMAIN.vercel.app',
  'arc_app_url',
  'Production base URL for ARC scheduled briefings'
);

select vault.create_secret(
  'REPLACE_WITH_YOUR_LONG_RANDOM_ARC_CRON_SECRET',
  'arc_cron_secret',
  'Bearer secret matching Vercel ARC_CRON_SECRET'
);

-- 3. Remove previous schedule if re-configuring
do $$
begin
  perform cron.unschedule('arc-briefings-dispatch');
exception
  when others then null;
end $$;

-- 4. Schedule reliable every-10-minute dispatch (handles Asia/Kolkata 07:00 AM & 09:00 PM
--    or custom user times, retries, quiet hours, and stale cutoff safely server-side)
select cron.schedule(
  'arc-briefings-dispatch',
  '*/10 * * * *',
  $$
  select net.http_post(
    url := (
      select decrypted_secret
      from vault.decrypted_secrets
      where name = 'arc_app_url'
      limit 1
    ) || '/api/cron/briefings',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'arc_cron_secret'
        limit 1
      )
    ),
    body := jsonb_build_object('source', 'supabase_pg_cron')
  ) as request_id;
  $$
);

-- 5. Verify scheduled job & recent HTTP responses
-- select jobid, jobname, schedule, active from cron.job where jobname = 'arc-briefings-dispatch';
-- select status, start_time, end_time, return_message from cron.job_run_details order by start_time desc limit 10;
