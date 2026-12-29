import { connectionMetadataTable } from '@/lib/integrations/connection-metadata';
import {
  extractSafeErrorInfo,
  logAuthDiagnostic,
} from '@/lib/auth/diagnostics';
import { RETIRED_GROQ_MODELS, resolveAiModel } from '@/lib/config';
import {
  isMissingMigrationTableError,
  MIGRATION_0008_MESSAGE,
  MIGRATION_0008_TABLES,
} from '@/lib/db/migration-status';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import {
  DEFAULT_DASHBOARD_WIDGETS,
  type ArcExportSnapshot,
  type ArcRepository,
  type ListOptions,
  type TableMap,
  type UserTableName,
} from '@/lib/db/repository';
import type { Profile } from '@/lib/types';

const ALL_USER_TABLES: UserTableName[] = [
  'goals',
  'milestones',
  'projects',
  'project_documents',
  'tasks',
  'task_subtasks',
  'exams',
  'subjects',
  'chapters',
  'topics',
  'study_sessions',
  'revisions',
  'practice_questions',
  'mistakes',
  'mock_tests',
  'mock_test_results',
  'notes',
  'flashcards',
  'contacts',
  'interactions',
  'content_items',
  'habits',
  'habit_logs',
  'journal_entries',
  'transactions',
  'finance_budgets',
  'savings_goals',
  'quotes',
  'ai_conversations',
  'ai_messages',
  'ai_memories',
  'notifications',
  'integration_connections',
  'google_calendars',
  'google_calendar_events',
  'google_calendar_audit_logs',
  'notification_preferences',
  'briefing_reports',
  'notification_deliveries',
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
  'startup_ideas',
  'automation_rules',
  'activity_events',
  'activity_tracking_settings',
  'intelligence_insights',
  'workflow_runs',
  'chief_of_staff_settings',
];

type SupabaseServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

async function ownerTable(table: UserTableName, userId: string) {
  if (table === 'integration_connections') return connectionMetadataTable(userId);
  return (await createSupabaseServerClient()).from(table);
}

function throwSupabaseRepoError(
  table: string,
  error: { message: string; code?: string }
): never {
  if (MIGRATION_0008_TABLES.has(table) && isMissingMigrationTableError(error)) {
    throw Object.assign(new Error(MIGRATION_0008_MESSAGE), {
      code: 'MIGRATION_0008_REQUIRED',
      originalMessage: error.message,
    });
  }
  throw Object.assign(new Error(error.message), { code: error.code });
}

export class SupabaseRepository implements ArcRepository {
  async getOrCreateProfile(
    userId: string,
    email: string,
    client?: unknown
  ): Promise<Profile> {
    const supabase =
      (client as SupabaseServerClient | undefined) ||
      (await createSupabaseServerClient());
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    if (error) {
      const info = extractSafeErrorInfo(error);
      logAuthDiagnostic('supabase-repo', {
        table: 'profiles',
        operation: 'select',
        code: info.code,
        message: info.message,
      });
      const wrapped = new Error(error.message) as Error & { code?: string };
      wrapped.code = error.code;
      throw wrapped;
    }
    if (data) {
      const profile = data as Profile;
      if (profile.ai_model && RETIRED_GROQ_MODELS.has(profile.ai_model.trim())) {
        return { ...profile, ai_model: resolveAiModel(profile.ai_model) };
      }
      return profile;
    }

    const { data: inserted, error: insertError } = await supabase
      .from('profiles')
      .insert({
        id: userId,
        email,
        display_name: 'Commander',
        tagline: 'Your Personal Command System.',
        timezone: 'Asia/Kolkata',
        currency: 'INR',
        theme: 'system',
        default_focus_minutes: 25,
        daily_study_goal_minutes: 360,
        notifications_enabled: true,
        dashboard_widgets: DEFAULT_DASHBOARD_WIDGETS,
        ai_provider: 'groq',
        ai_model: resolveAiModel(process.env.ARC_AI_MODEL),
        ai_allowed_categories: ['tasks', 'projects', 'goals', 'study', 'notes', 'quotes'],
      })
      .select('*')
      .single();

    if (insertError) {
      const info = extractSafeErrorInfo(insertError);
      logAuthDiagnostic('supabase-repo', {
        table: 'profiles',
        operation: 'insert',
        code: info.code,
        message: info.message,
      });
      const wrapped = new Error(insertError.message) as Error & { code?: string };
      wrapped.code = insertError.code;
      throw wrapped;
    }
    return inserted as Profile;
  }

  async updateProfile(userId: string, patch: Partial<Profile>): Promise<Profile> {
    const supabase = await createSupabaseServerClient();
    const safePatch = { ...patch };
    delete (safePatch as { id?: string }).id;
    const { data, error } = await supabase
      .from('profiles')
      .update(safePatch)
      .eq('id', userId)
      .select('*')
      .single();

    if (error) throw new Error(error.message);
    return data as Profile;
  }

  async list<K extends UserTableName>(
    table: K,
    userId: string,
    options?: ListOptions
  ): Promise<TableMap[K][]> {
    const relation = await ownerTable(table, userId);
    let query = relation.select('*').eq('user_id', userId);

    if (options?.eq) {
      for (const [key, val] of Object.entries(options.eq)) {
        if (val === null) {
          query = query.is(key, null);
        } else {
          query = query.eq(key, val);
        }
      }
    }

    if (options?.orderBy) {
      query = query.order(options.orderBy, { ascending: Boolean(options.ascending) });
    }

    if (options?.limit !== undefined) {
      const start = Math.max(0, options.offset ?? 0);
      const end = start + Math.max(1, options.limit) - 1;
      query = query.range(start, end);
    } else if (options?.offset !== undefined && options.offset > 0) {
      const start = Math.max(0, options.offset);
      query = query.range(start, start + 999);
    }

    const { data, error } = await query;
    if (error) throwSupabaseRepoError(table, error);
    return (data || []) as TableMap[K][];
  }

  async count<K extends UserTableName>(
    table: K,
    userId: string,
    eq?: ListOptions['eq']
  ): Promise<number> {
    const relation = await ownerTable(table, userId);
    let query = relation.select('id', { count: 'exact', head: true }).eq('user_id', userId);
    if (eq) {
      for (const [key, val] of Object.entries(eq)) {
        if (val === null) {
          query = query.is(key, null);
        } else {
          query = query.eq(key, val);
        }
      }
    }
    const { count, error } = await query;
    if (error) throwSupabaseRepoError(table, error);
    return count ?? 0;
  }

  async getById<K extends UserTableName>(
    table: K,
    userId: string,
    id: string
  ): Promise<TableMap[K] | null> {
    const relation = await ownerTable(table, userId);
    const { data, error } = await relation
      .select('*')
      .eq('user_id', userId)
      .eq('id', id)
      .maybeSingle();

    if (error) throwSupabaseRepoError(table, error);
    return (data as TableMap[K]) || null;
  }

  async insert<K extends UserTableName>(
    table: K,
    userId: string,
    record: Partial<TableMap[K]>
  ): Promise<TableMap[K]> {
    const relation = await ownerTable(table, userId);
    const payload = { ...record, user_id: userId };
    const { data, error } = await relation.insert(payload).select('*').single();
    if (error) throwSupabaseRepoError(table, error);
    return data as TableMap[K];
  }

  async insertMany<K extends UserTableName>(
    table: K,
    userId: string,
    records: Partial<TableMap[K]>[]
  ): Promise<TableMap[K][]> {
    if (records.length === 0) return [];
    const relation = await ownerTable(table, userId);
    const payload = records.map((r) => ({ ...r, user_id: userId }));
    const { data, error } = await relation.insert(payload).select('*');
    if (error) throwSupabaseRepoError(table, error);
    return (data || []) as TableMap[K][];
  }

  async update<K extends UserTableName>(
    table: K,
    userId: string,
    id: string,
    patch: Partial<TableMap[K]>
  ): Promise<TableMap[K] | null> {
    const relation = await ownerTable(table, userId);
    const safePatch = { ...patch } as Record<string, unknown>;
    delete safePatch.id;
    delete safePatch.user_id;
    const { data, error } = await relation
      .update(safePatch)
      .eq('user_id', userId)
      .eq('id', id)
      .select('*')
      .maybeSingle();

    if (error) throwSupabaseRepoError(table, error);
    return (data as TableMap[K]) || null;
  }

  async updateWhere<K extends UserTableName>(
    table: K,
    userId: string,
    id: string,
    expectedEq: Partial<Record<string, unknown>>,
    patch: Partial<TableMap[K]>
  ): Promise<TableMap[K] | null> {
    const relation = await ownerTable(table, userId);
    const safePatch = { ...patch } as Record<string, unknown>;
    delete safePatch.id;
    delete safePatch.user_id;

    let query = relation
      .update(safePatch)
      .eq('user_id', userId)
      .eq('id', id);

    for (const [key, val] of Object.entries(expectedEq)) {
      if (val === null) {
        query = query.is(key, null);
      } else {
        query = query.eq(key, val);
      }
    }

    const { data, error } = await query.select('*').maybeSingle();
    if (error) throwSupabaseRepoError(table, error);
    return (data as TableMap[K]) || null;
  }

  async remove<K extends UserTableName>(
    table: K,
    userId: string,
    id: string
  ): Promise<boolean> {
    const relation = await ownerTable(table, userId);
    const { error, count } = await relation
      .delete({ count: 'exact' })
      .eq('user_id', userId)
      .eq('id', id);

    if (error) throwSupabaseRepoError(table, error);
    return (count ?? 0) > 0;
  }

  async exportAll(userId: string, email: string): Promise<ArcExportSnapshot> {
    const profile = await this.getOrCreateProfile(userId, email);
    const tables = {} as ArcExportSnapshot['tables'];
    for (const tbl of ALL_USER_TABLES) {
      if (
        tbl === 'integration_connections' ||
        tbl === 'google_calendars' ||
        tbl === 'google_calendar_events' ||
        tbl === 'google_calendar_audit_logs' ||
        tbl === 'notification_deliveries' ||
        tbl === 'agent_devices' ||
        tbl === 'messaging_accounts'
      ) {
        continue;
      }
      try {
        (tables as Record<string, unknown[]>)[tbl] = await this.list(tbl, userId);
      } catch (err) {
        if (MIGRATION_0008_TABLES.has(tbl) && isMissingMigrationTableError(err)) {
          (tables as Record<string, unknown[]>)[tbl] = [];
        } else {
          throw err;
        }
      }
    }
    return {
      version: 1,
      exported_at: new Date().toISOString(),
      profile,
      tables,
    };
  }
}
