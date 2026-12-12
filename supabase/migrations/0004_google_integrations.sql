-- ============================================================================
-- ARC Phase 3.1 — Google OAuth Connections & Server-Only Encrypted Secrets Vault
-- ============================================================================
-- Security guarantees:
-- 1. Preserves all existing tables, triggers, grants, and RLS policies (0001-0003).
-- 2. Stores ONLY safe connection metadata in `public.integration_connections`
--    protected by single-user RLS (`auth.uid() = user_id`).
-- 3. Enforces composite ownership integrity: `public.integration_secrets` references
--    `public.integration_connections(id, user_id)` so a secret row can NEVER
--    reference another user's connection at the database constraint level.
-- 4. Revokes ALL table privileges on `public.integration_secrets` and
--    `public.integration_oauth_nonces` from `anon`, `authenticated`, and `public`
--    (overriding migration 0003 default grants), applies restrictive RLS deny-all
--    for client roles, and grants explicit privileges to `service_role`.
-- 5. Accessed exclusively by server-side `token-vault.ts` using service role +
--    explicit `user_id` ownership filtering.
-- ============================================================================

create table if not exists public.integration_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('google')),
  google_sub text not null default '',
  account_email text not null default '',
  status text not null default 'disconnected' check (
    status in ('disconnected', 'connected', 'expired', 'revoked', 'error')
  ),
  granted_scopes text[] not null default '{}',
  gmail_enabled boolean not null default false,
  calendar_enabled boolean not null default false,
  token_status text not null default 'none' check (
    token_status in ('none', 'valid', 'expired', 'revoked', 'error')
  ),
  last_error_code text,
  last_checked_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint integration_connections_user_provider_unique unique (user_id, provider),
  constraint integration_connections_id_user_unique unique (id, user_id)
);

create table if not exists public.integration_secrets (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  refresh_token_ciphertext text not null,
  iv text not null,
  auth_tag text not null,
  key_version integer not null default 1 check (key_version >= 1),
  token_expires_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint integration_secrets_conn_owner_fkey
    foreign key (connection_id, user_id)
    references public.integration_connections(id, user_id)
    on delete cascade
);

create table if not exists public.integration_oauth_nonces (
  nonce text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  consumed_at timestamptz not null default timezone('utc', now())
);

-- Indexes
create index if not exists idx_integration_connections_user_provider
  on public.integration_connections(user_id, provider);
create index if not exists idx_integration_secrets_user_conn
  on public.integration_secrets(user_id, connection_id);
create index if not exists idx_integration_oauth_nonces_expires
  on public.integration_oauth_nonces(expires_at);

-- Updated_at triggers (reuses public.set_updated_at from 0001_initial_schema.sql)
drop trigger if exists set_integration_connections_updated_at on public.integration_connections;
create trigger set_integration_connections_updated_at
  before update on public.integration_connections
  for each row execute function public.set_updated_at();

drop trigger if exists set_integration_secrets_updated_at on public.integration_secrets;
create trigger set_integration_secrets_updated_at
  before update on public.integration_secrets
  for each row execute function public.set_updated_at();

-- RLS + Privileges for connection metadata
alter table public.integration_connections enable row level security;
drop policy if exists "integration_connections_own_all" on public.integration_connections;
create policy "integration_connections_own_all"
  on public.integration_connections
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

revoke all on table public.integration_connections from anon, public;
grant select, insert, update, delete on table public.integration_connections to authenticated;

-- Strict defense-in-depth lock on integration_secrets (zero client/PostgREST access)
alter table public.integration_secrets enable row level security;
drop policy if exists "integration_secrets_deny_client" on public.integration_secrets;
create policy "integration_secrets_deny_client"
  on public.integration_secrets
  as restrictive
  for all
  to authenticated, anon
  using (false)
  with check (false);

revoke all on table public.integration_secrets from anon, authenticated, public;
grant all privileges on table public.integration_secrets to service_role;

-- Strict defense-in-depth lock on cross-instance OAuth replay nonce table
alter table public.integration_oauth_nonces enable row level security;
drop policy if exists "integration_oauth_nonces_deny_client" on public.integration_oauth_nonces;
create policy "integration_oauth_nonces_deny_client"
  on public.integration_oauth_nonces
  as restrictive
  for all
  to authenticated, anon
  using (false)
  with check (false);

revoke all on table public.integration_oauth_nonces from anon, authenticated, public;
grant all privileges on table public.integration_oauth_nonces to service_role;
