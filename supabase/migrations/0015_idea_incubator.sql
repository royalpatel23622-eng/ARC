-- ARC 2.0 Phase 4: Intelligent Idea Incubator.
-- Safe, additive, backward-compatible migration with strict owner RLS.

begin;

create table if not exists public.startup_ideas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  original_idea text not null,
  summary text not null default '',
  category text not null default 'Startup',
  stage text not null default 'captured' check (
    stage in (
      'captured',
      'research',
      'validation',
      'evaluation',
      'ready_to_build',
      'converted',
      'parked',
      'rejected',
      'archived'
    )
  ),
  problem_statement text not null default '',
  proposed_solution text not null default '',
  target_audience text not null default '',
  market_research text not null default '',
  competitor_analysis text not null default '',
  unique_value_prop text not null default '',
  business_model text not null default '',
  technical_requirements text not null default '',
  estimated_resources text not null default '',
  estimated_cost numeric,
  estimated_hours numeric,
  risks_assumptions text not null default '',
  mvp_scope text not null default '',
  experiments jsonb not null default '[]'::jsonb,
  feedback jsonb not null default '[]'::jsonb,
  decision_history jsonb not null default '[]'::jsonb,
  evaluation_weights jsonb,
  score_overrides jsonb,
  linked_task_ids jsonb not null default '[]'::jsonb,
  linked_document_urls jsonb not null default '[]'::jsonb,
  converted_project_id uuid references public.projects(id) on delete set null,
  priority_override text check (priority_override in ('high', 'medium', 'low')),
  capture_source text not null default 'manual',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_startup_ideas_user_stage
  on public.startup_ideas (user_id, stage);

create index if not exists idx_startup_ideas_user_updated
  on public.startup_ideas (user_id, updated_at desc);

alter table public.startup_ideas enable row level security;

drop policy if exists "startup_ideas_own_all" on public.startup_ideas;
create policy "startup_ideas_own_all"
  on public.startup_ideas
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

revoke all on table public.startup_ideas from anon, public;
grant select, insert, update, delete on table public.startup_ideas to authenticated, service_role;

commit;
