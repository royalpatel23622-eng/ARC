-- ============================================================================
-- ARC — Migration 0003: Explicit Authenticated Role Grants (RLS Preserved)
-- ============================================================================
-- Security guarantees:
-- 1. RLS remains enabled on every table (0001_initial_schema.sql policies intact).
-- 2. Grants ONLY schema usage and DML (SELECT, INSERT, UPDATE, DELETE) + sequence
--    usage to the `authenticated` role.
-- 3. Explicitly revokes table access from `anon` and grants nothing to `public`.
-- 4. Sets default privileges so future tables/sequences created in `public` grant
--    the same scoped DML privileges to `authenticated` (while still requiring RLS).
-- ============================================================================

grant usage on schema public to authenticated;

revoke all on all tables in schema public from anon;

grant select, insert, update, delete on table
  public.profiles,
  public.goals,
  public.milestones,
  public.projects,
  public.project_documents,
  public.tasks,
  public.task_subtasks,
  public.exams,
  public.subjects,
  public.chapters,
  public.topics,
  public.study_sessions,
  public.revisions,
  public.practice_questions,
  public.mistakes,
  public.mock_tests,
  public.mock_test_results,
  public.notes,
  public.flashcards,
  public.contacts,
  public.interactions,
  public.content_items,
  public.habits,
  public.habit_logs,
  public.journal_entries,
  public.transactions,
  public.finance_budgets,
  public.savings_goals,
  public.quotes,
  public.ai_conversations,
  public.ai_messages,
  public.ai_memories,
  public.notifications
to authenticated;

grant usage, select on all sequences in schema public to authenticated;

alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;

alter default privileges in schema public
  grant usage, select on sequences to authenticated;
