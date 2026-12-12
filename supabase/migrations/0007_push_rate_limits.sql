-- ============================================================================
-- ARC Phase 3.3 — Persistent Atomic Server-Side Push API Rate Limiting
-- ============================================================================
-- Prerequisites: 0006_push_and_briefings.sql
-- Security guarantees:
-- 1. Strictly server-only (`push_rate_limits_deny_client` + zero grants for
--    `anon`, `authenticated`, and `public`; `service_role` only).
-- 2. Row-level locking (`SELECT ... FOR UPDATE`) inside `consume_push_rate_limit`
--    prevents concurrent Vercel serverless invocations from bypassing limits.
-- 3. `EXECUTE` on `consume_push_rate_limit` is revoked from `public`, `anon`,
--    and `authenticated`, and granted exclusively to `service_role`.
-- 4. Rejected requests never append timestamps or extend lockout windows.
-- ============================================================================

create table if not exists public.push_rate_limits (
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in ('push_test', 'push_subscribe')),
  recent_timestamps timestamptz[] not null default '{}',
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, action)
);

alter table public.push_rate_limits enable row level security;
drop policy if exists "push_rate_limits_deny_client" on public.push_rate_limits;
create policy "push_rate_limits_deny_client"
  on public.push_rate_limits
  as restrictive
  for all
  to authenticated, anon
  using (false)
  with check (false);

revoke all on table public.push_rate_limits from anon, authenticated, public;
grant all privileges on table public.push_rate_limits to service_role;

create or replace function public.consume_push_rate_limit(
  p_user_id uuid,
  p_action text,
  p_short_window_seconds integer,
  p_short_limit integer,
  p_long_window_seconds integer default null,
  p_long_limit integer default null,
  p_now timestamptz default timezone('utc', now())
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_retention_seconds integer;
  v_retention_cutoff timestamptz;
  v_short_cutoff timestamptz;
  v_long_cutoff timestamptz;
  v_events timestamptz[];
  v_pruned timestamptz[];
  v_short_events timestamptz[];
  v_long_events timestamptz[];
  v_short_count integer;
  v_long_count integer;
  v_blocking_ts timestamptz;
  v_retry_after integer;
begin
  if p_user_id is null then
    raise exception 'p_user_id is required';
  end if;
  if p_action not in ('push_test', 'push_subscribe') then
    raise exception 'Invalid push rate limit action';
  end if;
  if p_short_window_seconds is null or p_short_window_seconds <= 0 or p_short_limit is null or p_short_limit <= 0 then
    raise exception 'Invalid short window rate limit configuration';
  end if;
  if (p_long_window_seconds is not null and (p_long_window_seconds <= 0 or p_long_limit is null or p_long_limit <= 0)) then
    raise exception 'Invalid long window rate limit configuration';
  end if;

  v_retention_seconds := greatest(p_short_window_seconds, coalesce(p_long_window_seconds, 0));
  v_retention_cutoff := p_now - make_interval(secs => v_retention_seconds);
  v_short_cutoff := p_now - make_interval(secs => p_short_window_seconds);

  insert into public.push_rate_limits (user_id, action, recent_timestamps, updated_at)
  values (p_user_id, p_action, '{}', p_now)
  on conflict (user_id, action) do nothing;

  select recent_timestamps
  into v_events
  from public.push_rate_limits
  where user_id = p_user_id and action = p_action
  for update;

  select coalesce(array_agg(ts order by ts asc), '{}')
  into v_pruned
  from unnest(coalesce(v_events, '{}')) as ts
  where ts > v_retention_cutoff;

  select coalesce(array_agg(ts order by ts asc), '{}')
  into v_short_events
  from unnest(v_pruned) as ts
  where ts > v_short_cutoff;

  v_short_count := coalesce(array_length(v_short_events, 1), 0);

  if v_short_count >= p_short_limit then
    v_blocking_ts := v_short_events[1 + v_short_count - p_short_limit];
    v_retry_after := greatest(
      1,
      ceil(extract(epoch from ((v_blocking_ts + make_interval(secs => p_short_window_seconds)) - p_now)))::integer
    );

    if v_pruned is distinct from v_events then
      update public.push_rate_limits
      set recent_timestamps = v_pruned, updated_at = p_now
      where user_id = p_user_id and action = p_action;
    end if;

    return jsonb_build_object(
      'allowed', false,
      'retry_after_seconds', v_retry_after,
      'limit_scope', 'short_window',
      'short_remaining', 0,
      'long_remaining', case when p_long_limit is null then null else greatest(0, p_long_limit - coalesce(array_length(v_pruned, 1), 0)) end
    );
  end if;

  if p_long_window_seconds is not null and p_long_limit is not null then
    v_long_cutoff := p_now - make_interval(secs => p_long_window_seconds);
    select coalesce(array_agg(ts order by ts asc), '{}')
    into v_long_events
    from unnest(v_pruned) as ts
    where ts > v_long_cutoff;

    v_long_count := coalesce(array_length(v_long_events, 1), 0);
    if v_long_count >= p_long_limit then
      v_blocking_ts := v_long_events[1 + v_long_count - p_long_limit];
      v_retry_after := greatest(
        1,
        ceil(extract(epoch from ((v_blocking_ts + make_interval(secs => p_long_window_seconds)) - p_now)))::integer
      );

      if v_pruned is distinct from v_events then
        update public.push_rate_limits
        set recent_timestamps = v_pruned, updated_at = p_now
        where user_id = p_user_id and action = p_action;
      end if;

      return jsonb_build_object(
        'allowed', false,
        'retry_after_seconds', v_retry_after,
        'limit_scope', 'daily_window',
        'short_remaining', greatest(0, p_short_limit - v_short_count),
        'long_remaining', 0
      );
    end if;
  else
    v_long_count := 0;
  end if;

  v_pruned := array_append(v_pruned, p_now);
  update public.push_rate_limits
  set recent_timestamps = v_pruned, updated_at = p_now
  where user_id = p_user_id and action = p_action;

  return jsonb_build_object(
    'allowed', true,
    'retry_after_seconds', 0,
    'limit_scope', null,
    'short_remaining', greatest(0, p_short_limit - v_short_count - 1),
    'long_remaining', case when p_long_limit is null then null else greatest(0, p_long_limit - v_long_count - 1) end
  );
end;
$$;

revoke all on function public.consume_push_rate_limit(uuid, text, integer, integer, integer, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.consume_push_rate_limit(uuid, text, integer, integer, integer, integer, timestamptz) to service_role;
