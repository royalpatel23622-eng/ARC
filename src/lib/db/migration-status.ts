import type { AgentPreferenceRecord } from '@/lib/types';

export const MIGRATION_0008_TABLES = new Set<string>([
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
  'automation_rules',
]);

export const MIGRATION_0008_MESSAGE =
  'Database migration supabase/migrations/0008_arc_os_core.sql has not been applied to your Supabase project yet. Open Supabase SQL Editor and execute 0008_arc_os_core.sql to enable persistent Agent OS tables.';

export function isMissingMigrationTableError(err: unknown): boolean {
  if (!err) return false;
  const code =
    typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : '';
  if (code === 'PGRST205' || code === '42P01') return true;

  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string'
        ? (err as { message: string }).message
        : String(err);

  const lower = message.toLowerCase();
  return (
    lower.includes('could not find the table') ||
    lower.includes('in the schema cache') ||
    (lower.includes('relation') && lower.includes('does not exist'))
  );
}

export function buildDefaultAgentPreferences(userId: string): AgentPreferenceRecord {
  const now = new Date().toISOString();
  return {
    id: 'unmigrated-default-preferences',
    user_id: userId,
    default_provider: 'groq',
    model_routing: {},
    privacy_mode: 'hybrid',
    emergency_stop: false,
    allowed_directories: [process.cwd()],
    max_actions_per_task: 20,
    task_timeout_seconds: 120,
    wake_enabled: false,
    wake_phrases: ['ARC arise', 'Wake up ARC', 'ARC wake up'],
    wake_engine: 'hotkey',
    wake_sensitivity: 0.6,
    wake_hotkey: 'CommandOrControl+Shift+A',
    microphone_device_id: 'default',
    voice_language: 'en-IN',
    standby_timeout_seconds: 30,
    launch_on_startup: false,
    orb_preferences: {
      position: 'bottom-right',
      monitorIndex: 0,
      alwaysOnTop: true,
      scale: 1,
    },
    leadsense_base_url: '',
    created_at: now,
    updated_at: now,
  };
}
