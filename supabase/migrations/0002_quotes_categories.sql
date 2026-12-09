-- ============================================================================
-- ARC — Migration 0002: Expand Quote Categories
-- Non-destructive additive constraint update preserving existing rows.
-- ============================================================================

alter table public.quotes drop constraint if exists quotes_category_check;

alter table public.quotes
  add constraint quotes_category_check
  check (
    category in (
      'Entrepreneurship',
      'Discipline',
      'Leadership',
      'Ambition',
      'Focus',
      'Personal Growth',
      'Strategy',
      'Philosophy',
      'Negotiation',
      'Execution',
      'Resilience',
      'Creativity'
    )
  );
