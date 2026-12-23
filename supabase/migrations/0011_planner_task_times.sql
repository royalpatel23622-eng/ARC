-- ============================================================================
-- ARC — Migration 0011: Planner Task Times, Idempotency Keys & Skipped Status
-- ============================================================================
-- Prerequisites: 0001_initial_schema.sql, 0003_authenticated_grants.sql
-- Security guarantees:
-- 1. No new tables created; existing strict single-user RLS policies on
--    public.tasks, public.revisions, public.chapters, and public.topics remain
--    unchanged and apply to all new columns.
-- 2. Partial unique indexes enforce idempotent planner writes per
--    (user_id, plan_id, plan_item_key) so retried approvals never duplicate rows.
-- 3. Extends chapters.status and topics.status to support 'skipped'
--    (intentionally skipped chapters kept out of study plans & denominators).
-- ============================================================================

-- 1. Task time-of-day blocks and planner idempotency keys
alter table public.tasks
  add column if not exists start_time text
    check (start_time is null or start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  add column if not exists end_time text
    check (end_time is null or end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  add column if not exists plan_id text,
  add column if not exists plan_item_key text;

alter table public.tasks
  drop constraint if exists tasks_time_order_check;
alter table public.tasks
  add constraint tasks_time_order_check
  check (start_time is null or end_time is null or end_time > start_time);

create unique index if not exists idx_tasks_user_plan_item
  on public.tasks(user_id, plan_id, plan_item_key)
  where plan_id is not null and plan_item_key is not null;

create index if not exists idx_tasks_user_plan_id
  on public.tasks(user_id, plan_id)
  where plan_id is not null;

-- 2. Revision planner idempotency keys
alter table public.revisions
  add column if not exists plan_id text,
  add column if not exists plan_item_key text;

create unique index if not exists idx_revisions_user_plan_item
  on public.revisions(user_id, plan_id, plan_item_key)
  where plan_id is not null and plan_item_key is not null;

create index if not exists idx_revisions_user_plan_id
  on public.revisions(user_id, plan_id)
  where plan_id is not null;

-- 3. Intentionally skipped syllabus status on chapters & topics
do $$
declare
  c_name text;
begin
  select con.conname into c_name
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
  where nsp.nspname = 'public'
    and rel.relname = 'chapters'
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) like '%status%'
  limit 1;

  if c_name is not null then
    execute format('alter table public.chapters drop constraint %I;', c_name);
  end if;
end $$;

alter table public.chapters
  add constraint chapters_status_check
  check (status in ('not_started', 'in_progress', 'completed', 'needs_revision', 'skipped'));

do $$
declare
  c_name text;
begin
  select con.conname into c_name
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
  where nsp.nspname = 'public'
    and rel.relname = 'topics'
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) like '%status%'
  limit 1;

  if c_name is not null then
    execute format('alter table public.topics drop constraint %I;', c_name);
  end if;
end $$;

alter table public.topics
  add constraint topics_status_check
  check (status in ('not_started', 'in_progress', 'completed', 'needs_revision', 'skipped'));
