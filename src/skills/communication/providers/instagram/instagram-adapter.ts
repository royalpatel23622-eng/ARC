import type { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';
import type { ArcRepository } from '@/lib/db/repository';
import type { MessagingAccountRecord } from '@/lib/types';
import type {
  MessageDraft,
  MessageResult,
  MessagingAccount,
  MessagingProvider,
} from '@/skills/communication/types';

export class InstagramAdapter implements MessagingProvider {
  readonly platform = 'instagram' as const;

  constructor(
    private readonly repo: ArcRepository,
    private readonly options?: {
      fetchFn?: typeof fetch;
      localAgent?: LocalAgentBridge;
      accessToken?: string;
      igUserId?: string;
      graphVersion?: string;
    }
  ) {}

  private getOfficialConfig() {
    const token = (this.options?.accessToken ?? process.env.INSTAGRAM_ACCESS_TOKEN ?? '').trim();
    const igUserId = (this.options?.igUserId ?? process.env.INSTAGRAM_IG_USER_ID ?? '').trim();
    const version = (this.options?.graphVersion ?? process.env.META_GRAPH_API_VERSION ?? 'v21.0').trim();
    return {
      configured: Boolean(token && igUserId),
      token,
      igUserId,
      version,
    };
  }

  async getAccountStatus(userId: string): Promise<MessagingAccount> {
    const cfg = this.getOfficialConfig();
    const existing = (await this.repo.list('messaging_accounts', userId)).find(
      (a) => a.platform === 'instagram'
    );

    const mode: MessagingAccountRecord['mode'] = cfg.configured
      ? 'official_graph_api'
      : 'unconfigured';

    const status: MessagingAccountRecord['status'] =
      mode !== 'unconfigured' ? 'connected' : 'disconnected';

    let record: MessagingAccountRecord;
    if (existing) {
      record =
        (await this.repo.update('messaging_accounts', userId, existing.id, {
          mode,
          status,
          external_account_id: cfg.igUserId || existing.external_account_id,
          capabilities: {
            officialGraphApiConfigured: cfg.configured,
            desktopControlledAvailable: false,
          },
          last_verified_at: new Date().toISOString(),
        })) || existing;
    } else {
      record = await this.repo.insert('messaging_accounts', userId, {
        platform: 'instagram',
        mode,
        account_label: cfg.configured
          ? 'Instagram Professional Messaging API'
          : 'Instagram (Desktop / Unconfigured)',
        external_account_id: cfg.igUserId || '',
        status,
        capabilities: {
          officialGraphApiConfigured: cfg.configured,
          desktopControlledAvailable: false,
        },
        last_verified_at: new Date().toISOString(),
        last_error: null,
      });
    }

    return {
      record,
      officialConfigured: cfg.configured,
      desktopFallbackAvailable: false,
      limitations: [
        'Official Instagram Messaging API requires an Instagram Business or Creator account with App Review permissions (instagram_business_basic, instagram_business_manage_messages).',
        'Meta prohibits initiating cold DMs via the Messaging API: recipients must have interacted within the 24-hour messaging window (or 7-day Human Agent / ad-initiated window).',
      ],
    };
  }

  async sendTextMessage(params: {
    draft: MessageDraft;
    approvalId: string;
  }): Promise<MessageResult> {
    const cfg = this.getOfficialConfig();
    const fetchFn = this.options?.fetchFn || fetch;

    if (cfg.configured) {
      if (!params.approvalId.trim()) throw Error('A consumed approval is required.');
      const recipientId = params.draft.recipient.instagramUserId || '';
      if (!recipientId) {
        return {
          ok: false,
          status: 'failed',
          platform: 'instagram',
          deliveryMode: 'official_graph_api',
          externalMessageId: null,
          verified: false,
          summary: `Cannot send via Official Instagram Messaging API: recipient "${params.draft.recipient.displayName}" does not have an Instagram scoped user ID (IGSID) from a user-initiated conversation within the 24-hour window.`,
          error: 'MISSING_RECIPIENT_IGSID_OR_WINDOW',
        };
      }

      const endpoint = `https://graph.instagram.com/${cfg.version}/${encodeURIComponent(cfg.igUserId)}/messages`;
      try {
        const res = await fetchFn(endpoint, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.token}`,
          },
          body: JSON.stringify({
            recipient: { id: recipientId },
            message: { text: params.draft.content },
          }),
          signal: AbortSignal.timeout(12000),
        });

        const json = (await res.json().catch(() => ({}))) as {
          message_id?: string;
          error?: { message?: string; code?: number };
        };

        if (!res.ok || !json.message_id) {
          return {
            ok: false,
            status: 'failed',
            platform: 'instagram',
            deliveryMode: 'official_graph_api',
            externalMessageId: null,
            verified: false,
            summary: `Instagram Messaging API did not confirm submission (HTTP ${res.status}).`,
            error: json.error?.message || `HTTP ${res.status}`,
          };
        }

        return {
          ok: true,
          status: 'sent',
          platform: 'instagram',
          deliveryMode: 'official_graph_api',
          externalMessageId: json.message_id || null,
          verified: false,
          submissionAccepted: true,
          deliveryConfirmed: false,
          summary: `Submitted Instagram DM to @${params.draft.recipient.handle} via Official Messaging API.`,
        };
      } catch (err) {
        return {
          ok: false,
          status: 'failed',
          platform: 'instagram',
          deliveryMode: 'official_graph_api',
          externalMessageId: null,
          verified: false,
          summary: 'Instagram Messaging API network error.',
          error: err instanceof Error ? err.message : 'Network error',
        };
      }
    }

    return {
      ok: false,
      status: 'failed',
      platform: 'instagram',
      deliveryMode: 'unavailable',
      externalMessageId: null,
      verified: false,
      summary: 'Configure the official API to send. Desktop delivery cannot be verified.',
      error: 'NO_INSTAGRAM_TRANSPORT_AVAILABLE',
    };
  }
}
