import type { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';
import type { ArcRepository } from '@/lib/db/repository';
import type { MessagingAccountRecord } from '@/lib/types';
import type {
  MessageDraft,
  MessageResult,
  MessagingAccount,
  MessagingProvider,
} from '@/skills/communication/types';

export class WhatsAppAdapter implements MessagingProvider {
  readonly platform = 'whatsapp' as const;

  constructor(
    private readonly repo: ArcRepository,
    private readonly options?: {
      fetchFn?: typeof fetch;
      localAgent?: LocalAgentBridge;
      accessToken?: string;
      phoneNumberId?: string;
      graphVersion?: string;
    }
  ) {}

  private getOfficialConfig() {
    const token = (this.options?.accessToken ?? process.env.WHATSAPP_CLOUD_API_TOKEN ?? '').trim();
    const phoneNumberId = (this.options?.phoneNumberId ?? process.env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim();
    const version = (this.options?.graphVersion ?? process.env.META_GRAPH_API_VERSION ?? 'v21.0').trim();
    return {
      configured: Boolean(token && phoneNumberId),
      token,
      phoneNumberId,
      version,
    };
  }

  async getAccountStatus(userId: string): Promise<MessagingAccount> {
    const cfg = this.getOfficialConfig();
    const existing = (await this.repo.list('messaging_accounts', userId)).find(
      (a) => a.platform === 'whatsapp'
    );

    const mode: MessagingAccountRecord['mode'] = cfg.configured
      ? 'official_cloud_api'
      : 'unconfigured';

    const status: MessagingAccountRecord['status'] =
      mode !== 'unconfigured' ? 'connected' : 'disconnected';

    let record: MessagingAccountRecord;
    if (existing) {
      record =
        (await this.repo.update('messaging_accounts', userId, existing.id, {
          mode,
          status,
          external_account_id: cfg.phoneNumberId || existing.external_account_id,
          capabilities: {
            officialCloudApiConfigured: cfg.configured,
            desktopControlledAvailable: false,
          },
          last_verified_at: new Date().toISOString(),
        })) || existing;
    } else {
      record = await this.repo.insert('messaging_accounts', userId, {
        platform: 'whatsapp',
        mode,
        account_label: cfg.configured ? 'WhatsApp Business Cloud API' : 'WhatsApp (Desktop / Unconfigured)',
        external_account_id: cfg.phoneNumberId || '',
        status,
        capabilities: {
          officialCloudApiConfigured: cfg.configured,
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
        'Official WhatsApp Cloud API requires a Meta Business Portfolio, WABA, System User token, and approved templates outside the 24h customer-service window.',
        'Personal WhatsApp desktop sending is disabled.',
      ],
    };
  }

  async sendTextMessage(params: {
    draft: MessageDraft;
    approvalId: string;
  }): Promise<MessageResult> {
    const cfg = this.getOfficialConfig();
    const fetchFn = this.options?.fetchFn || fetch;

    if (!params.approvalId.trim()) throw Error('A consumed approval is required.');
    if (cfg.configured) {
      const recipientPhone = params.draft.recipient.handle.replace(/[ ()-]/g, '');
      if (!/^\+?[1-9]\d{6,14}$/.test(recipientPhone)) throw Error('Invalid recipient phone number.');
      const endpoint = `https://graph.facebook.com/${cfg.version}/${encodeURIComponent(cfg.phoneNumberId)}/messages`;

      try {
        const res = await fetchFn(endpoint, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.token}`,
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: recipientPhone,
            type: 'text',
            text: { preview_url: false, body: params.draft.content },
          }),
          signal: AbortSignal.timeout(12000),
        });

        const json = (await res.json().catch(() => ({}))) as {
          messages?: Array<{ id?: string }>;
          error?: { message?: string; code?: number };
        };

        if (!res.ok || !json.messages?.[0]?.id) {
          return {
            ok: false,
            status: 'failed',
            platform: 'whatsapp',
            deliveryMode: 'official_cloud_api',
            externalMessageId: null,
            verified: false,
            summary: `WhatsApp Cloud API did not confirm submission (HTTP ${res.status}).`,
            error: json.error?.message || `HTTP ${res.status}`,
          };
        }

        const msgId = json.messages?.[0]?.id || null;
        return {
          ok: true,
          status: 'sent',
          platform: 'whatsapp',
          deliveryMode: 'official_cloud_api',
          externalMessageId: msgId,
          verified: false,
          submissionAccepted: true,
          deliveryConfirmed: false,
          summary: `Submitted WhatsApp message to ${params.draft.recipient.displayName} via Official Cloud API (ID: ${msgId || 'accepted'}).`,
        };
      } catch (err) {
        return {
          ok: false,
          status: 'failed',
          platform: 'whatsapp',
          deliveryMode: 'official_cloud_api',
          externalMessageId: null,
          verified: false,
          summary: 'WhatsApp Cloud API network error.',
          error: err instanceof Error ? err.message : 'Network error',
        };
      }
    }

    return {
      ok: false,
      status: 'failed',
      platform: 'whatsapp',
      deliveryMode: 'unavailable',
      externalMessageId: null,
      verified: false,
      summary: 'Configure the official API to send. Desktop delivery cannot be verified.',
      error: 'NO_WHATSAPP_TRANSPORT_AVAILABLE',
    };
  }
}
