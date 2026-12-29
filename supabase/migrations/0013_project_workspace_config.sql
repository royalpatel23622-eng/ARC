-- ARC 2.0 Phase 2: Optional per-project workspace configuration columns.
-- Safe, additive, and backward-compatible: run once in Supabase SQL Editor.
-- Existing RLS policies on public.projects remain strictly enforced.

begin;

alter table public.projects
  add column if not exists workspace_template text;

alter table public.projects
  add column if not exists enabled_sections jsonb;

alter table public.projects
  add column if not exists objectives text not null default '';

alter table public.projects
  add column if not exists repo_url text not null default '';

commit;
