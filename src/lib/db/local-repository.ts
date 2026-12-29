import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { RETIRED_GROQ_MODELS, resolveAiModel } from '@/lib/config';
import {
  DEFAULT_DASHBOARD_WIDGETS,
  type ArcExportSnapshot,
  type ArcRepository,
  type ListOptions,
  type TableMap,
  type UserTableName,
} from '@/lib/db/repository';
import type { Profile } from '@/lib/types';

const DATA_DIR = process.env.ARC_DATA_DIR || path.join(process.cwd(), '.arc-data');
const STORE_FILE = path.join(DATA_DIR, 'arc-store.json');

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

interface LocalStoreData {
  profiles: Profile[];
  tables: {
    [K in UserTableName]: TableMap[K][];
  };
}

function createEmptyStore(): LocalStoreData {
  const tables = {} as LocalStoreData['tables'];
  for (const tbl of ALL_USER_TABLES) {
    tables[tbl] = [];
  }
  return { profiles: [], tables };
}

export class LocalStoreCorruptionError extends Error {
  public readonly storeFile: string;
  public readonly quarantinePath: string | null;

  constructor(storeFile: string, message: string, quarantinePath: string | null = null) {
    super(message);
    this.name = 'LocalStoreCorruptionError';
    this.storeFile = storeFile;
    this.quarantinePath = quarantinePath;
  }
}

function parseStoreJson(raw: string): LocalStoreData {
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SyntaxError('Root JSON value must be an object.');
  }
  const obj = parsed as Partial<LocalStoreData>;
  const empty = createEmptyStore();
  return {
    profiles: Array.isArray(obj.profiles) ? obj.profiles : [],
    tables: { ...empty.tables, ...(obj.tables && typeof obj.tables === 'object' ? obj.tables : {}) },
  };
}

let writeQueue: Promise<void> = Promise.resolve();

async function readStore(storeFile = STORE_FILE): Promise<LocalStoreData> {
  let raw: string;
  try {
    raw = await fs.readFile(/*turbopackIgnore: true*/ storeFile, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      // Interrupted atomic rotation check: recover from .bak if main file is missing
      const backupFile = `${storeFile}.bak`;
      try {
        const backupRaw = await fs.readFile(/*turbopackIgnore: true*/ backupFile, 'utf8');
        const recovered = parseStoreJson(backupRaw);
        console.warn(
          `[ARC LocalRepository] Main store missing; recovered from backup ${backupFile}.`
        );
        return recovered;
      } catch (bakErr) {
        const bakCode = (bakErr as NodeJS.ErrnoException)?.code;
        if (bakCode === 'ENOENT') {
          return createEmptyStore();
        }
        throw new LocalStoreCorruptionError(
          storeFile,
          `Main store missing and backup ${backupFile} is corrupted: ${bakErr instanceof Error ? bakErr.message : String(bakErr)}`
        );
      }
    }
    throw new LocalStoreCorruptionError(
      storeFile,
      `Failed to read local store (${code || 'unknown error'}): ${err instanceof Error ? err.message : String(err)}`
    );
  }

  try {
    return parseStoreJson(raw);
  } catch (parseErr) {
    // Preserve the corrupted file before attempting recovery from the rolling backup
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const quarantinePath = `${storeFile}.corrupt-${stamp}.bak`;
    let savedQuarantine: string | null = null;
    try {
      await fs.copyFile(/*turbopackIgnore: true*/ storeFile, /*turbopackIgnore: true*/ quarantinePath);
      savedQuarantine = quarantinePath;
    } catch {
      savedQuarantine = null;
    }

    const backupFile = `${storeFile}.bak`;
    try {
      const backupRaw = await fs.readFile(/*turbopackIgnore: true*/ backupFile, 'utf8');
      const recovered = parseStoreJson(backupRaw);
      console.warn(
        `[ARC LocalRepository] Recovered store from backup after JSON corruption. Corrupt snapshot preserved at: ${savedQuarantine || 'unavailable'}`
      );
      return recovered;
    } catch {
      throw new LocalStoreCorruptionError(
        storeFile,
        `Local store JSON is corrupted (${parseErr instanceof Error ? parseErr.message : 'parse error'}) and no valid backup was found. Refusing to overwrite existing data.${savedQuarantine ? ` Corrupt copy saved at ${savedQuarantine}.` : ''}`,
        savedQuarantine
      );
    }
  }
}

async function writeStore(store: LocalStoreData, storeFile = STORE_FILE): Promise<void> {
  await fs.mkdir(/*turbopackIgnore: true*/ path.dirname(storeFile), { recursive: true });
  const payload = JSON.stringify(store, null, 2);
  const tmpFile = `${storeFile}.tmp`;
  const backupFile = `${storeFile}.bak`;

  try {
    await fs.writeFile(/*turbopackIgnore: true*/ tmpFile, payload, 'utf8');
    // Atomically rotate the previous valid store into .bak (metadata rename, zero byte copy)
    try {
      await fs.rename(/*turbopackIgnore: true*/ storeFile, /*turbopackIgnore: true*/ backupFile);
    } catch {
      // Previous file may not exist yet on first write or may be transiently locked
    }
    try {
      await fs.rename(/*turbopackIgnore: true*/ tmpFile, /*turbopackIgnore: true*/ storeFile);
    } catch {
      // Fallback for Windows/OneDrive transient file lock on atomic rename
      await fs.writeFile(/*turbopackIgnore: true*/ storeFile, payload, 'utf8');
      await fs.unlink(/*turbopackIgnore: true*/ tmpFile).catch(() => {});
    }
  } catch {
    await fs.writeFile(/*turbopackIgnore: true*/ storeFile, payload, 'utf8');
    await fs.unlink(/*turbopackIgnore: true*/ tmpFile).catch(() => {});
  }
}

function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(fn, fn);
  writeQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export class LocalRepository implements ArcRepository {
  private readonly storeFile: string;

  constructor(storeFile = STORE_FILE) {
    this.storeFile = storeFile;
  }

  async getOrCreateProfile(userId: string, email: string): Promise<Profile> {
    return withWriteLock(async () => {
      const store = await readStore(this.storeFile);
      const existing = store.profiles.find((p) => p.id === userId);
      if (existing) {
        if (existing.ai_model && RETIRED_GROQ_MODELS.has(existing.ai_model.trim())) {
          return { ...existing, ai_model: resolveAiModel(existing.ai_model) };
        }
        return existing;
      }

      const now = new Date().toISOString();
      const profile: Profile = {
        id: userId,
        email,
        display_name: 'Commander',
        avatar_url: null,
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
        created_at: now,
        updated_at: now,
      };
      store.profiles.push(profile);
      await writeStore(store, this.storeFile);
      return profile;
    });
  }

  async updateProfile(userId: string, patch: Partial<Profile>): Promise<Profile> {
    return withWriteLock(async () => {
      const store = await readStore(this.storeFile);
      const idx = store.profiles.findIndex((p) => p.id === userId);
      const now = new Date().toISOString();
      if (idx === -1) {
        const created: Profile = {
          id: userId,
          email: patch.email || 'commander@arc.local',
          display_name: patch.display_name || 'Commander',
          avatar_url: patch.avatar_url ?? null,
          tagline: patch.tagline || 'Your Personal Command System.',
          timezone: patch.timezone || 'Asia/Kolkata',
          currency: patch.currency || 'INR',
          theme: patch.theme || 'system',
          default_focus_minutes: patch.default_focus_minutes ?? 25,
          daily_study_goal_minutes: patch.daily_study_goal_minutes ?? 360,
          notifications_enabled: patch.notifications_enabled ?? true,
          dashboard_widgets: patch.dashboard_widgets || DEFAULT_DASHBOARD_WIDGETS,
          ai_provider: patch.ai_provider || 'groq',
          ai_model: resolveAiModel(patch.ai_model),
          ai_allowed_categories: patch.ai_allowed_categories || [
            'tasks',
            'projects',
            'goals',
            'study',
            'notes',
            'quotes',
          ],
          created_at: now,
          updated_at: now,
        };
        store.profiles.push(created);
        await writeStore(store, this.storeFile);
        return created;
      }

      const updated: Profile = {
        ...store.profiles[idx],
        ...patch,
        id: userId,
        updated_at: now,
      };
      store.profiles[idx] = updated;
      await writeStore(store, this.storeFile);
      return updated;
    });
  }

  async list<K extends UserTableName>(
    table: K,
    userId: string,
    options?: ListOptions
  ): Promise<TableMap[K][]> {
    const store = await readStore(this.storeFile);
    let rows = (store.tables[table] as Array<TableMap[K] & { user_id: string }>).filter(
      (row) => row.user_id === userId
    );

    if (options?.eq) {
      for (const [key, val] of Object.entries(options.eq)) {
        rows = rows.filter((row) => (row as unknown as Record<string, unknown>)[key] === val);
      }
    }

    if (options?.orderBy) {
      const field = options.orderBy;
      const dir = options.ascending ? 1 : -1;
      rows = [...rows].sort((a, b) => {
        const av = (a as unknown as Record<string, unknown>)[field];
        const bv = (b as unknown as Record<string, unknown>)[field];
        if (av === bv) return 0;
        if (av === null || av === undefined) return 1;
        if (bv === null || bv === undefined) return -1;
        return String(av).localeCompare(String(bv)) * dir;
      });
    }

    if (options?.offset !== undefined || options?.limit !== undefined) {
      const start = Math.max(0, options.offset ?? 0);
      if (options.limit !== undefined) {
        const len = Math.max(0, options.limit);
        rows = rows.slice(start, start + len);
      } else {
        rows = rows.slice(start);
      }
    }

    return rows;
  }

  async count<K extends UserTableName>(
    table: K,
    userId: string,
    eq?: ListOptions['eq']
  ): Promise<number> {
    const store = await readStore(this.storeFile);
    let rows = (store.tables[table] as Array<TableMap[K] & { user_id: string }>).filter(
      (row) => row.user_id === userId
    );
    if (eq) {
      for (const [key, val] of Object.entries(eq)) {
        rows = rows.filter((row) => (row as unknown as Record<string, unknown>)[key] === val);
      }
    }
    return rows.length;
  }

  async getById<K extends UserTableName>(
    table: K,
    userId: string,
    id: string
  ): Promise<TableMap[K] | null> {
    const store = await readStore(this.storeFile);
    const row = (store.tables[table] as Array<TableMap[K] & { id: string; user_id: string }>).find(
      (r) => r.id === id && r.user_id === userId
    );
    return row || null;
  }

  async insert<K extends UserTableName>(
    table: K,
    userId: string,
    record: Partial<TableMap[K]>
  ): Promise<TableMap[K]> {
    const [created] = await this.insertMany(table, userId, [record]);
    return created;
  }

  async insertMany<K extends UserTableName>(
    table: K,
    userId: string,
    records: Partial<TableMap[K]>[]
  ): Promise<TableMap[K][]> {
    return withWriteLock(async () => {
      const store = await readStore(this.storeFile);
      const now = new Date().toISOString();
      const createdRows: TableMap[K][] = records.map((record) => {
        const row = {
          ...record,
          id: (record as { id?: string }).id || crypto.randomUUID(),
          user_id: userId,
          created_at: (record as { created_at?: string }).created_at || now,
          updated_at: now,
        } as unknown as TableMap[K];
        return row;
      });

      (store.tables[table] as TableMap[K][]).push(...createdRows);
      await writeStore(store, this.storeFile);
      return createdRows;
    });
  }

  async update<K extends UserTableName>(
    table: K,
    userId: string,
    id: string,
    patch: Partial<TableMap[K]>
  ): Promise<TableMap[K] | null> {
    return withWriteLock(async () => {
      const store = await readStore(this.storeFile);
      const rows = store.tables[table] as Array<TableMap[K] & { id: string; user_id: string }>;
      const idx = rows.findIndex((r) => r.id === id && r.user_id === userId);
      if (idx === -1) return null;

      const updated = {
        ...rows[idx],
        ...patch,
        id,
        user_id: userId,
        updated_at: new Date().toISOString(),
      } as TableMap[K] & { id: string; user_id: string };
      rows[idx] = updated;
      await writeStore(store, this.storeFile);
      return updated;
    });
  }

  async updateWhere<K extends UserTableName>(
    table: K,
    userId: string,
    id: string,
    expectedEq: Partial<Record<string, unknown>>,
    patch: Partial<TableMap[K]>
  ): Promise<TableMap[K] | null> {
    return withWriteLock(async () => {
      const store = await readStore(this.storeFile);
      const rows = store.tables[table] as Array<TableMap[K] & Record<string, unknown>>;
      const idx = rows.findIndex((r) => r.id === id && r.user_id === userId);
      if (idx === -1) return null;

      const current = rows[idx];
      for (const [key, expected] of Object.entries(expectedEq)) {
        if (current[key] !== expected) {
          return null;
        }
      }

      const updated = {
        ...current,
        ...patch,
        id,
        user_id: userId,
        updated_at: new Date().toISOString(),
      } as TableMap[K] & Record<string, unknown>;
      rows[idx] = updated;
      await writeStore(store, this.storeFile);
      return updated as TableMap[K];
    });
  }

  async remove<K extends UserTableName>(
    table: K,
    userId: string,
    id: string
  ): Promise<boolean> {
    return withWriteLock(async () => {
      const store = await readStore(this.storeFile);
      const rows = store.tables[table] as Array<TableMap[K] & { id: string; user_id: string }>;
      const before = rows.length;
      const filtered = rows.filter((r) => !(r.id === id && r.user_id === userId));
      if (filtered.length === before) return false;
      (store.tables[table] as unknown[]) = filtered;

      // Mirror ON DELETE CASCADE relationships from SQL migration
      if (table === 'tasks') {
        store.tables.task_subtasks = store.tables.task_subtasks.filter(
          (s) => !(s.task_id === id && s.user_id === userId)
        );
      } else if (table === 'projects') {
        store.tables.milestones = store.tables.milestones.filter(
          (m) => !(m.project_id === id && m.user_id === userId)
        );
        store.tables.project_documents = store.tables.project_documents.filter(
          (d) => !(d.project_id === id && d.user_id === userId)
        );
      } else if (table === 'subjects') {
        store.tables.chapters = store.tables.chapters.filter(
          (c) => !(c.subject_id === id && c.user_id === userId)
        );
        store.tables.topics = store.tables.topics.filter(
          (t) => !(t.subject_id === id && t.user_id === userId)
        );
      } else if (table === 'chapters') {
        store.tables.topics = store.tables.topics.filter(
          (t) => !(t.chapter_id === id && t.user_id === userId)
        );
      } else if (table === 'mock_tests') {
        store.tables.mock_test_results = store.tables.mock_test_results.filter(
          (r) => !(r.mock_test_id === id && r.user_id === userId)
        );
      } else if (table === 'contacts') {
        store.tables.interactions = store.tables.interactions.filter(
          (i) => !(i.contact_id === id && i.user_id === userId)
        );
      } else if (table === 'habits') {
        store.tables.habit_logs = store.tables.habit_logs.filter(
          (l) => !(l.habit_id === id && l.user_id === userId)
        );
      } else if (table === 'ai_conversations') {
        store.tables.ai_messages = store.tables.ai_messages.filter(
          (m) => !(m.conversation_id === id && m.user_id === userId)
        );
      } else if (table === 'google_calendars') {
        store.tables.google_calendar_events = store.tables.google_calendar_events.filter(
          (ev) => !(ev.calendar_record_id === id && ev.user_id === userId)
        );
      }

      await writeStore(store, this.storeFile);
      return true;
    });
  }

  async removeMany<K extends UserTableName>(
    table: K,
    userId: string,
    ids: string[]
  ): Promise<number> {
    if (ids.length === 0) return 0;
    const idSet = new Set(ids);
    return withWriteLock(async () => {
      const store = await readStore(this.storeFile);
      const rows = store.tables[table] as Array<TableMap[K] & { id: string; user_id: string }>;
      const before = rows.length;
      const filtered = rows.filter((r) => !(r.user_id === userId && idSet.has(r.id)));
      const removedCount = before - filtered.length;
      if (removedCount === 0) return 0;
      (store.tables[table] as unknown[]) = filtered;

      if (table === 'tasks') {
        store.tables.task_subtasks = store.tables.task_subtasks.filter(
          (s) => !(s.user_id === userId && idSet.has(s.task_id))
        );
      } else if (table === 'projects') {
        store.tables.milestones = store.tables.milestones.filter(
          (m) => !(m.user_id === userId && m.project_id && idSet.has(m.project_id))
        );
        store.tables.project_documents = store.tables.project_documents.filter(
          (d) => !(d.user_id === userId && idSet.has(d.project_id))
        );
      }
      await writeStore(store, this.storeFile);
      return removedCount;
    });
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
      (tables as Record<string, unknown[]>)[tbl] = await this.list(tbl, userId);
    }
    return {
      version: 1,
      exported_at: new Date().toISOString(),
      profile,
      tables,
    };
  }
}
