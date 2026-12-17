-- ============================================================================
-- ARC OS — Migration 0008: Core Orchestration, Memory, Guard, Skills & Messaging
-- ============================================================================
-- Prerequisites: 0001_initial_schema.sql, 0003_authenticated_grants.sql
-- Security guarantees:
-- 1. Strict RLS (`auth.uid() = user_id`) enabled on every new user-owned table.
-- 2. Explicit `REVOKE ALL` from `anon`, `authenticated`, and `public` before
--    granting least-privilege DML (`SELECT, INSERT, UPDATE, DELETE`) to
--    `authenticated` and explicit `ALL PRIVILEGES` to `service_role`.
-- 3. Composite ownership integrity (`agent_events` -> `agent_tasks` and
--    `agent_approvals` -> `agent_tasks`) prevents cross-user references.
-- 4. No plaintext API keys, passwords, OAuth tokens, or raw screen frames are
--    stored in any of these tables.
-- ============================================================================

-- 1. agent_tasks: Stateful task lifecycle managed by ARC Core state machine
create table if not exists public.agent_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  raw_command text not null,
  status text not null default 'created' check (
    status in (
      'created',
      'planning',
      'awaiting_approval',
      'approved',
      'executing',
      'verifying',
      'completed',
      'failed',
      'cancelled',
      'interrupted'
    )
  ),
  risk_level text not null default 'L1' check (risk_level in ('L0', 'L1', 'L2', 'L3', 'L4', 'L5')),
  domain text not null default 'Personal',
  skill_id text,
  selected_provider text,
  selected_model text,
  plan_steps jsonb not null default '[]'::jsonb,
  execution_context jsonb not null default '{}'::jsonb,
  verification_result jsonb,
  error_message text,
  idempotency_key text,
  started_at timestamptz,
  completed_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint agent_tasks_user_id_unique unique (user_id, id),
  constraint agent_tasks_user_idempotency_unique unique (user_id, idempotency_key)
);

-- 2. agent_events: Observable lifecycle timeline for Live Agent UI & audits
create table if not exists public.agent_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null,
  event_type text not null,
  from_status text,
  to_status text,
  message text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  constraint agent_events_task_owner_fkey
    foreign key (user_id, task_id)
    references public.agent_tasks(user_id, id)
    on delete cascade
);

-- 3. agent_approvals: Cryptographically hash-bound Guard & messaging approvals
create table if not exists public.agent_approvals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid,
  category text not null default 'tool_execution' check (
    category in ('tool_execution', 'desktop_action', 'messaging_send', 'email_send', 'file_write', 'deletion', 'automation')
  ),
  risk_level text not null default 'L3' check (risk_level in ('L0', 'L1', 'L2', 'L3', 'L4', 'L5')),
  title text not null,
  summary text not null,
  action_type text not null,
  payload jsonb not null default '{}'::jsonb,
  payload_hash text not null,
  scope_summary text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'expired', 'executed', 'cancelled')),
  expires_at timestamptz not null,
  decided_at timestamptz,
  executed_at timestamptz,
  decision_channel text not null default 'ui' check (decision_channel in ('ui', 'voice', 'orb', 'api')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint agent_approvals_task_owner_fkey
    foreign key (user_id, task_id)
    references public.agent_tasks(user_id, id)
    on delete cascade
);

-- 4. agent_devices: Registered local Windows companion & device metadata (no raw secrets)
create table if not exists public.agent_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_name text not null,
  platform text not null default 'windows',
  agent_version text not null default '1.0.0',
  loopback_port integer not null default 47821,
  pairing_fingerprint text not null default '',
  status text not null default 'offline' check (status in ('online', 'offline', 'degraded', 'paused')),
  freefall_available boolean not null default false,
  wake_engine text not null default 'hotkey' check (wake_engine in ('openwakeword', 'porcupine', 'hotkey', 'disabled')),
  last_seen_at timestamptz,
  capabilities jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- 5. agent_preferences: Non-secret routing, Guard, wake, orb, and voice settings
create table if not exists public.agent_preferences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade unique,
  default_provider text not null default 'groq',
  model_routing jsonb not null default '{}'::jsonb,
  privacy_mode text not null default 'hybrid' check (privacy_mode in ('hybrid', 'local_only', 'cloud_preferred')),
  emergency_stop boolean not null default false,
  allowed_directories jsonb not null default '[]'::jsonb,
  max_actions_per_task integer not null default 20 check (max_actions_per_task >= 1 and max_actions_per_task <= 100),
  task_timeout_seconds integer not null default 120 check (task_timeout_seconds >= 10 and task_timeout_seconds <= 900),
  wake_enabled boolean not null default false,
  wake_phrases jsonb not null default '["ARC arise","Wake up ARC","ARC wake up"]'::jsonb,
  wake_engine text not null default 'hotkey' check (wake_engine in ('openwakeword', 'porcupine', 'hotkey', 'disabled')),
  wake_sensitivity numeric not null default 0.6 check (wake_sensitivity >= 0.1 and wake_sensitivity <= 0.99),
  wake_hotkey text not null default 'CommandOrControl+Shift+A',
  microphone_device_id text not null default 'default',
  voice_language text not null default 'en-IN',
  standby_timeout_seconds integer not null default 30 check (standby_timeout_seconds >= 10 and standby_timeout_seconds <= 300),
  launch_on_startup boolean not null default false,
  orb_preferences jsonb not null default '{"position":"bottom-right","monitorIndex":0,"alwaysOnTop":true,"scale":1}'::jsonb,
  leadsense_base_url text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- 6. arc_memories: Structured multi-category long-term personal memory
create table if not exists public.arc_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in ('profile', 'preferences', 'project', 'episodic', 'knowledge')),
  title text not null,
  content text not null,
  tags jsonb not null default '[]'::jsonb,
  provenance_type text not null default 'manual' check (provenance_type in ('manual', 'conversation', 'task', 'integration', 'system')),
  provenance_id text,
  confidence numeric not null default 0.9 check (confidence >= 0 and confidence <= 1),
  retention_policy text not null default 'permanent' check (retention_policy in ('permanent', '90d', '30d', 'session')),
  expires_at timestamptz,
  pinned boolean not null default false,
  last_accessed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- 7. arc_skill_registry: User-scoped enablement & configuration for ARC Skills
create table if not exists public.arc_skill_registry (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  skill_id text not null,
  enabled boolean not null default true,
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint arc_skill_registry_user_skill_unique unique (user_id, skill_id)
);

-- 8. messaging_accounts: Non-secret metadata for WhatsApp & Instagram connectors
create table if not exists public.messaging_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('whatsapp', 'instagram')),
  mode text not null default 'unconfigured' check (mode in ('official_cloud_api', 'official_graph_api', 'desktop_controlled', 'unconfigured')),
  account_label text not null default '',
  external_account_id text not null default '',
  status text not null default 'disconnected' check (status in ('connected', 'disconnected', 'pending_verification', 'error')),
  capabilities jsonb not null default '{}'::jsonb,
  last_verified_at timestamptz,
  last_error text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint messaging_accounts_user_platform_unique unique (user_id, platform)
);

-- 9. contact_aliases: Authorized alias -> handle / phone mappings for messaging resolution
create table if not exists public.contact_aliases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  alias_name text not null,
  display_name text not null,
  whatsapp_phone text not null default '',
  instagram_handle text not null default '',
  instagram_user_id text not null default '',
  verified boolean not null default false,
  notes text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- 10. messaging_history: Audited outgoing message attempts & idempotency log
create table if not exists public.messaging_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  approval_id uuid,
  platform text not null check (platform in ('whatsapp', 'instagram')),
  recipient_name text not null,
  recipient_handle text not null,
  content_preview text not null,
  status text not null check (status in ('drafted', 'awaiting_approval', 'sending', 'sent', 'delivered', 'read', 'failed', 'cancelled', 'unknown')),
  delivery_mode text not null default 'official_api',
  idempotency_key text not null,
  external_message_id text,
  error_message text,
  metadata jsonb not null default '{}'::jsonb,
  sent_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint messaging_history_user_idempotency_unique unique (user_id, idempotency_key)
);

-- 11. automation_rules: Controlled opt-in scheduled / conditional tasks
create table if not exists public.automation_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  trigger_type text not null check (trigger_type in ('schedule', 'conditional')),
  cron_expression text not null default '',
  condition_summary text not null default '',
  command_template text not null,
  execution_scope jsonb not null default '{}'::jsonb,
  require_approval boolean not null default true,
  enabled boolean not null default false,
  max_retries integer not null default 1 check (max_retries >= 0 and max_retries <= 5),
  expires_at timestamptz,
  last_run_at timestamptz,
  last_status text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- Indexes
create index if not exists idx_agent_tasks_user_status on public.agent_tasks(user_id, status, created_at desc);
create index if not exists idx_agent_events_task on public.agent_events(task_id, created_at asc);
create index if not exists idx_agent_approvals_user_status on public.agent_approvals(user_id, status, expires_at);
create index if not exists idx_arc_memories_user_cat on public.arc_memories(user_id, category, updated_at desc);
create index if not exists idx_contact_aliases_user_alias on public.contact_aliases(user_id, alias_name);
create index if not exists idx_messaging_history_user_created on public.messaging_history(user_id, created_at desc);
create index if not exists idx_automation_rules_user_enabled on public.automation_rules(user_id, enabled);

-- Updated_at triggers
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'agent_tasks',
    'agent_approvals',
    'agent_devices',
    'agent_preferences',
    'arc_memories',
    'arc_skill_registry',
    'messaging_accounts',
    'contact_aliases',
    'messaging_history',
    'automation_rules'
  ]
  loop
    execute format('drop trigger if exists trg_%s_updated_at on public.%s;', tbl, tbl);
    execute format(
      'create trigger trg_%s_updated_at before update on public.%s for each row execute function public.set_updated_at();',
      tbl,
      tbl
    );
  end loop;
end $$;

-- RLS + Least-Privilege Grants
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'agent_tasks',
    'agent_events',
    'agent_approvals',
    'agent_devices',
    'agent_preferences',
    'arc_memories',
    'arc_skill_registry',
    'messaging_accounts',
    'contact_aliases',
    'messaging_history',
    'automation_rules'
  ]
  loop
    execute format('alter table public.%s enable row level security;', tbl);
    execute format('drop policy if exists "%s_own_all" on public.%s;', tbl, tbl);
    execute format(
      'create policy "%s_own_all" on public.%s for all using (auth.uid() = user_id) with check (auth.uid() = user_id);',
      tbl,
      tbl
    );
    execute format('revoke all on table public.%s from anon, authenticated, public;', tbl);
    execute format('grant select, insert, update, delete on table public.%s to authenticated;', tbl);
    execute format('grant all privileges on table public.%s to service_role;', tbl);
  end loop;
end $$;

-- ============================================================================
-- Non-destructive Rollback Reference (Manual only if reverting 0008):
-- drop table if exists public.automation_rules, public.messaging_history,
--   public.contact_aliases, public.messaging_accounts, public.arc_skill_registry,
--   public.arc_memories, public.agent_preferences, public.agent_devices,
--   public.agent_approvals, public.agent_events, public.agent_tasks;
-- ============================================================================
