import { authorizeWithGuard } from '@/guard/guard-engine';
import { decideGuardApproval } from '@/guard/approval-manager';
import type { ArcRepository } from '@/lib/db/repository';
import type { AgentApprovalRecord, MessagingHistoryRecord, MessagingPlatform } from '@/lib/types';
import { parseMessagingCommand } from '@/skills/communication/command-parser';
import { resolveMessagingRecipient } from '@/skills/communication/contact-resolver';
import { buildMessagePreview, composeMessageDraft } from '@/skills/communication/message-composer';
import {
  createDefaultMessagingRegistry,
  type MessagingRegistry,
} from '@/skills/communication/messaging-registry';
import type {
  ContactResolutionResult,
  MessagePreview,
  MessageResult,
} from '@/skills/communication/types';

export interface PrepareMessageOutcome {
  stage: 'clarify' | 'ambiguous_recipient' | 'awaiting_approval' | 'blocked';
  message: string;
  platform: MessagingPlatform | null;
  resolution?: ContactResolutionResult;
  preview?: MessagePreview;
  approval?: AgentApprovalRecord;
  historyRecord?: MessagingHistoryRecord;
}

export class MessagingOrchestrator {
  private readonly registry: MessagingRegistry;

  constructor(
    private readonly repo: ArcRepository,
    registry?: MessagingRegistry
  ) {
    this.registry = registry || createDefaultMessagingRegistry(repo);
  }

  async prepareOutgoingMessage(params: {
    userId: string;
    taskId?: string | null;
    rawCommand?: string;
    platform?: MessagingPlatform;
    recipientQuery?: string;
    content?: string;
    selectedContactId?: string;
    idempotencyKey?: string;
  }): Promise<PrepareMessageOutcome> {
    let platform = params.platform || null;
    let recipientQuery = params.recipientQuery || null;
    let content = params.content || null;

    if (params.rawCommand) {
      const parsed = parseMessagingCommand(params.rawCommand);
      platform = platform || parsed.platform;
      recipientQuery = recipientQuery || parsed.recipientQuery;
      content = content || parsed.content;
    }

    if (!platform) {
      return {
        stage: 'clarify',
        platform: null,
        message: 'Which platform should ARC use — WhatsApp or Instagram?',
      };
    }

    if (!recipientQuery && !params.selectedContactId) {
      return {
        stage: 'clarify',
        platform,
        message: `Who should receive the ${platform === 'whatsapp' ? 'WhatsApp' : 'Instagram'} message?`,
      };
    }

    const resolution = await resolveMessagingRecipient(
      this.repo,
      params.userId,
      platform,
      recipientQuery || params.selectedContactId || ''
    );

    let recipient = resolution.selected;
    if (!recipient && params.selectedContactId) {
      recipient =
        resolution.candidates.find(
          (c) => c.id === params.selectedContactId || c.aliasId === params.selectedContactId
        ) || null;
    }

    if (!recipient) {
      if (resolution.status === 'ambiguous') {
        return {
          stage: 'ambiguous_recipient',
          platform,
          resolution,
          message: resolution.message,
        };
      }
      return {
        stage: 'clarify',
        platform,
        resolution,
        message: resolution.message,
      };
    }

    if (!content || !content.trim()) {
      return {
        stage: 'clarify',
        platform,
        resolution,
        message: `Recipient resolved to ${recipient.displayName} (${recipient.handle}). What exact message should I prepare?`,
      };
    }

    const draft = composeMessageDraft({
      recipient,
      content,
      idempotencyKey: params.idempotencyKey,
    });
    const preview = buildMessagePreview(draft);

    // Check duplicate idempotency before staging approval
    const existingHistory = await this.repo.list('messaging_history', params.userId, {
      eq: { idempotency_key: draft.idempotencyKey },
    });
    if (existingHistory[0]) {
      return {
        stage: 'blocked',
        platform,
        message: `Duplicate send prevented (idempotency key ${draft.idempotencyKey} already recorded with status "${existingHistory[0].status}").`,
        historyRecord: existingHistory[0],
      };
    }

    const actionPayload = {
      platform,
      recipientId: recipient.id,
      recipientName: recipient.displayName,
      recipientHandle: recipient.handle,
      instagramUserId: recipient.instagramUserId || '',
      content: draft.content,
      idempotencyKey: draft.idempotencyKey,
    };

    const guardRes = await authorizeWithGuard(this.repo, {
      userId: params.userId,
      taskId: params.taskId ?? null,
      actionType: `messaging.send.${platform}`,
      commandText: params.rawCommand || `Send ${platform} message to ${recipient.displayName}`,
      category: 'messaging_send',
      explicitMinRisk: 'L4',
      title: `Send ${platform === 'whatsapp' ? 'WhatsApp' : 'Instagram'} message to ${recipient.displayName}`,
      summary: `"${draft.content}" -> ${recipient.displayName} (${recipient.handle})`,
      payload: actionPayload,
      scopeSummary: `${platform}:${recipient.handle}`,
    });

    if (guardRes.blocked || !guardRes.approvalRecord) {
      return {
        stage: 'blocked',
        platform,
        message: guardRes.reason,
      };
    }

    const historyRecord = await this.repo.insert('messaging_history', params.userId, {
      approval_id: guardRes.approvalRecord.id,
      platform,
      recipient_name: recipient.displayName,
      recipient_handle: recipient.handle,
      content_preview: draft.content,
      status: 'awaiting_approval',
      delivery_mode: 'pending_confirmation',
      idempotency_key: draft.idempotencyKey,
      external_message_id: null,
      error_message: null,
      metadata: {
        verifiedContact: recipient.verified,
      },
      sent_at: null,
    });

    return {
      stage: 'awaiting_approval',
      platform,
      resolution,
      preview,
      approval: guardRes.approvalRecord,
      historyRecord,
      message: `Prepared ${platform === 'whatsapp' ? 'WhatsApp' : 'Instagram'} message to ${recipient.displayName}. Should I send this message?`,
    };
  }

  async editPendingMessage(params: {
    userId: string;
    approvalId: string;
    newContent: string;
  }): Promise<PrepareMessageOutcome> {
    const existing = await this.repo.getById('agent_approvals', params.userId, params.approvalId);
    if (!existing || existing.status !== 'pending') {
      throw new Error('Only pending message previews can be edited.');
    }
    const payload = existing.payload as Record<string, unknown>;
    await decideGuardApproval(this.repo, {
      userId: params.userId,
      approvalId: params.approvalId,
      decision: 'reject',
      channel: 'ui',
    });

    const oldHistoryRows = await this.repo.list('messaging_history', params.userId, {
      eq: { approval_id: params.approvalId },
    });
    if (oldHistoryRows[0]) {
      await this.repo.update('messaging_history', params.userId, oldHistoryRows[0].id, {
        status: 'cancelled',
        error_message: 'Superseded by edited message draft.',
      });
    }

    return this.prepareOutgoingMessage({
      userId: params.userId,
      taskId: existing.task_id,
      platform: payload.platform as MessagingPlatform,
      recipientQuery: String(payload.recipientName || payload.recipientHandle || ''),
      selectedContactId: String(payload.recipientId || ''),
      content: params.newContent,
    });
  }

  async confirmAndSend(params: {
    userId: string;
    approvalId: string;
    channel?: 'ui' | 'voice' | 'orb' | 'api';
  }): Promise<MessageResult> {
    const approval = await decideGuardApproval(this.repo, {
      userId: params.userId,
      approvalId: params.approvalId,
      decision: 'approve',
      channel: params.channel || 'ui',
    });

    const payload = approval.payload as {
      platform: MessagingPlatform;
      recipientId: string;
      recipientName: string;
      recipientHandle: string;
      instagramUserId?: string;
      content: string;
      idempotencyKey: string;
    };

    const guardCheck = await authorizeWithGuard(this.repo, {
      userId: params.userId,
      taskId: approval.task_id,
      actionType: approval.action_type,
      category: 'messaging_send',
      explicitMinRisk: 'L4',
      title: approval.title,
      summary: approval.summary,
      payload: approval.payload,
      scopeSummary: approval.scope_summary,
      approvalId: approval.id,
    });

    if (!guardCheck.permitted) {
      return {
        ok: false,
        status: 'failed',
        platform: payload.platform,
        deliveryMode: 'unavailable',
        externalMessageId: null,
        verified: false,
        summary: `Send blocked by ARC Guard: ${guardCheck.reason}`,
        error: guardCheck.reason,
      };
    }

    const provider = this.registry.get(payload.platform);
    if (!provider) {
      return {
        ok: false,
        status: 'failed',
        platform: payload.platform,
        deliveryMode: 'unavailable',
        externalMessageId: null,
        verified: false,
        summary: `No messaging adapter registered for "${payload.platform}".`,
        error: 'MISSING_MESSAGING_ADAPTER',
      };
    }

    const draft = composeMessageDraft({
      recipient: {
        id: payload.recipientId,
        displayName: payload.recipientName,
        platform: payload.platform,
        handle: payload.recipientHandle,
        instagramUserId: payload.instagramUserId,
        verified: true,
        source: 'contact_aliases',
      },
      content: payload.content,
      idempotencyKey: payload.idempotencyKey,
    });

    const sendResult = await provider.sendTextMessage({
      draft,
      approvalId: approval.id,
    });

    const historyRows = await this.repo.list('messaging_history', params.userId, {
      eq: { approval_id: approval.id },
    });
    const historyRow = historyRows[0];
    let updatedHistory: MessagingHistoryRecord | undefined;
    if (historyRow) {
      updatedHistory =
        (await this.repo.update('messaging_history', params.userId, historyRow.id, {
          status: sendResult.status,
          delivery_mode: sendResult.deliveryMode,
          external_message_id: sendResult.externalMessageId,
          error_message: sendResult.error || null,
          sent_at: sendResult.ok ? new Date().toISOString() : null,
        })) || historyRow;
    }

    return {
      ...sendResult,
      historyRecord: updatedHistory,
    };
  }

  async cancelPendingMessage(userId: string, approvalId: string): Promise<void> {
    await decideGuardApproval(this.repo, {
      userId,
      approvalId,
      decision: 'reject',
      channel: 'ui',
    });
    const historyRows = await this.repo.list('messaging_history', userId, {
      eq: { approval_id: approvalId },
    });
    if (historyRows[0]) {
      await this.repo.update('messaging_history', userId, historyRows[0].id, {
        status: 'cancelled',
      });
    }
  }
}
