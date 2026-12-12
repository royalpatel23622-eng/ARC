import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  getAllowedEmail,
  getSupabasePublicConfig,
} from '@/lib/config';
import { getRepository } from '@/lib/db';
import type { ArcRepository, TableMap, UserTableName } from '@/lib/db/repository';
import { buildServiceRoleClientOptions } from '@/lib/integrations/token-vault';
import {
  listUserPushSubscriptions,
  type PushVaultOptions,
  updateUserPushSubscription,
} from '@/lib/push/push-vault';
import type {
  BriefingReport,
  BriefingReportType,
  NotificationDelivery,
  NotificationPreference,
  Profile,
  PushSubscriptionRecord,
} from '@/lib/types';

export interface BriefingStoreAdapter {
  list<K extends UserTableName>(table: K, userId: string): Promise<TableMap[K][]>;
  getProfile(userId: string): Promise<Profile | null>;
  upsertBriefingReport(
    userId: string,
    reportType: BriefingReportType,
    reportDate: string,
    payload: Partial<BriefingReport>
  ): Promise<BriefingReport>;
  getDeliveryByKey(
    userId: string,
    deliveryKey: string,
    channel?: 'web_push' | 'in_app'
  ): Promise<NotificationDelivery | null>;
  upsertNotificationDelivery(
    userId: string,
    deliveryKey: string,
    channel: 'web_push' | 'in_app',
    payload: Partial<NotificationDelivery>
  ): Promise<NotificationDelivery>;
  listPushSubscriptions(userId: string): Promise<PushSubscriptionRecord[]>;
  updatePushSubscription(
    userId: string,
    id: string,
    patch: Partial<
      Pick<
        PushSubscriptionRecord,
        'device_label' | 'is_active' | 'failure_count' | 'last_error_code' | 'last_sent_at'
      >
    >
  ): Promise<void>;
  listTargetCronUsers(): Promise<
    Array<{
      userId: string;
      email: string;
      profile: Profile;
      preferences: NotificationPreference;
    }>
  >;
}

export function createRepositoryBriefingStore(
  repo: ArcRepository,
  pushVaultOpts?: PushVaultOptions
): BriefingStoreAdapter {
  return {
    list(table, userId) {
      return repo.list(table, userId);
    },
    async getProfile(userId) {
      return repo.getOrCreateProfile(userId, '');
    },
    async upsertBriefingReport(userId, reportType, reportDate, payload) {
      const existing = await repo.list('briefing_reports', userId);
      const match = existing.find(
        (r) => r.report_type === reportType && r.report_date === reportDate
      );
      if (match) {
        const updated = await repo.update('briefing_reports', userId, match.id, payload);
        if (updated) return updated;
      }
      return repo.insert('briefing_reports', userId, {
        ...payload,
        report_type: reportType,
        report_date: reportDate,
      });
    },
    async getDeliveryByKey(userId, deliveryKey, channel = 'web_push') {
      const existing = await repo.list('notification_deliveries', userId);
      return (
        existing.find(
          (d) => d.delivery_key === deliveryKey && d.channel === channel
        ) || null
      );
    },
    async upsertNotificationDelivery(userId, deliveryKey, channel, payload) {
      const existing = await repo.list('notification_deliveries', userId);
      const match = existing.find(
        (d) => d.delivery_key === deliveryKey && d.channel === channel
      );
      if (match) {
        const updated = await repo.update('notification_deliveries', userId, match.id, payload);
        if (updated) return updated;
      }
      return repo.insert('notification_deliveries', userId, {
        ...payload,
        delivery_key: deliveryKey,
        channel,
      });
    },
    async listPushSubscriptions(userId) {
      return listUserPushSubscriptions(userId, pushVaultOpts);
    },
    async updatePushSubscription(userId, id, patch) {
      await updateUserPushSubscription(userId, id, patch, pushVaultOpts);
    },
    async listTargetCronUsers() {
      const fs = await import('node:fs/promises');
      const path = await import('node:path');
      const dataDir = process.env.ARC_DATA_DIR || path.join(process.cwd(), '.arc-data');
      const storePath = path.join(dataDir, 'arc-store.json');
      try {
        const raw = await fs.readFile(storePath, 'utf8');
        const parsed = JSON.parse(raw) as {
          profiles?: Profile[];
          tables?: { notification_preferences?: NotificationPreference[] };
        };
        const profiles = Array.isArray(parsed.profiles) ? parsed.profiles : [];
        const prefs = Array.isArray(parsed.tables?.notification_preferences)
          ? parsed.tables!.notification_preferences!
          : [];
        const allowedEmail = getAllowedEmail();

        const results: Array<{
          userId: string;
          email: string;
          profile: Profile;
          preferences: NotificationPreference;
        }> = [];
        for (const pref of prefs) {
          const prof = profiles.find((p) => p.id === pref.user_id);
          if (!prof) continue;
          if (allowedEmail && prof.email.toLowerCase() !== allowedEmail) continue;
          results.push({
            userId: prof.id,
            email: prof.email,
            profile: prof,
            preferences: pref,
          });
        }
        return results;
      } catch {
        return [];
      }
    },
  };
}

function createCronServiceRoleClient(): SupabaseClient {
  const sb = getSupabasePublicConfig();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  if (!sb.configured || !serviceKey) {
    throw new Error('Supabase cron runner requires SUPABASE_SERVICE_ROLE_KEY.');
  }
  return createClient(sb.url, serviceKey, buildServiceRoleClientOptions(serviceKey));
}

export function createSupabaseCronBriefingStore(): BriefingStoreAdapter {
  const client = createCronServiceRoleClient();

  return {
    async list<K extends UserTableName>(table: K, userId: string): Promise<TableMap[K][]> {
      const { data, error } = await client
        .from(table)
        .select('*')
        .eq('user_id', userId);
      if (error) throw new Error(`Cron store read error (${table}).`);
      return (data || []) as TableMap[K][];
    },
    async getProfile(userId) {
      const { data, error } = await client
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle();
      if (error) throw new Error('Cron profile read error.');
      return (data as Profile | null) || null;
    },
    async upsertBriefingReport(userId, reportType, reportDate, payload) {
      const { data, error } = await client
        .from('briefing_reports')
        .upsert(
          {
            ...payload,
            user_id: userId,
            report_type: reportType,
            report_date: reportDate,
          },
          { onConflict: 'user_id,report_type,report_date' }
        )
        .select('*')
        .single();
      if (error) throw new Error('Cron briefing upsert error.');
      return data as BriefingReport;
    },
    async getDeliveryByKey(userId, deliveryKey, channel = 'web_push') {
      const { data, error } = await client
        .from('notification_deliveries')
        .select('*')
        .eq('user_id', userId)
        .eq('delivery_key', deliveryKey)
        .eq('channel', channel)
        .maybeSingle();
      if (error) throw new Error('Cron delivery read error.');
      return (data as NotificationDelivery | null) || null;
    },
    async upsertNotificationDelivery(userId, deliveryKey, channel, payload) {
      const { data, error } = await client
        .from('notification_deliveries')
        .upsert(
          {
            ...payload,
            user_id: userId,
            delivery_key: deliveryKey,
            channel,
          },
          { onConflict: 'user_id,delivery_key,channel' }
        )
        .select('*')
        .single();
      if (error) throw new Error('Cron delivery upsert error.');
      return data as NotificationDelivery;
    },
    async listPushSubscriptions(userId) {
      return listUserPushSubscriptions(userId);
    },
    async updatePushSubscription(userId, id, patch) {
      await updateUserPushSubscription(userId, id, patch);
    },
    async listTargetCronUsers() {
      const { data: prefs, error: prefErr } = await client
        .from('notification_preferences')
        .select('*');
      if (prefErr) throw new Error('Cron preferences query error.');

      const prefList = (prefs || []) as NotificationPreference[];
      if (prefList.length === 0) return [];

      const { data: profiles, error: profErr } = await client
        .from('profiles')
        .select('*')
        .in(
          'id',
          prefList.map((p) => p.user_id)
        );
      if (profErr) throw new Error('Cron profiles query error.');

      const profMap = new Map<string, Profile>();
      for (const prof of (profiles || []) as Profile[]) {
        profMap.set(prof.id, prof);
      }

      const allowedEmail = getAllowedEmail();
      const results: Array<{
        userId: string;
        email: string;
        profile: Profile;
        preferences: NotificationPreference;
      }> = [];

      for (const pref of prefList) {
        const prof = profMap.get(pref.user_id);
        if (!prof) continue;
        if (allowedEmail && prof.email.toLowerCase() !== allowedEmail) continue;
        results.push({
          userId: prof.id,
          email: prof.email,
          profile: prof,
          preferences: pref,
        });
      }
      return results;
    },
  };
}

export function getActiveCronBriefingStore(): BriefingStoreAdapter {
  const sb = getSupabasePublicConfig();
  if (sb.configured) {
    return createSupabaseCronBriefingStore();
  }
  return createRepositoryBriefingStore(getRepository());
}
