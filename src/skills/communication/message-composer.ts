import crypto from 'node:crypto';
import type { MessageDraft, MessagePreview, MessagingContact } from '@/skills/communication/types';

export function composeMessageDraft(params: {
  recipient: MessagingContact;
  content: string;
  messageType?: 'text' | 'template';
  templateName?: string;
  contextNote?: string;
  idempotencyKey?: string;
}): MessageDraft {
  const cleanContent = params.content.trim();
  if (!cleanContent) {
    throw new Error('Message content cannot be empty.');
  }
  if (cleanContent.length > 4096) {
    throw new Error('Message content exceeds 4096 character limit.');
  }

  return {
    id: crypto.randomUUID(),
    platform: params.recipient.platform,
    recipient: params.recipient,
    content: cleanContent,
    messageType: params.messageType || 'text',
    templateName: params.templateName,
    contextNote: params.contextNote,
    idempotencyKey:
      params.idempotencyKey ||
      crypto
        .createHash('sha256')
        .update(`${params.recipient.platform}:${params.recipient.handle}:${cleanContent}:${Date.now()}`)
        .digest('hex')
        .slice(0, 32),
  };
}

export function buildMessagePreview(draft: MessageDraft): MessagePreview {
  const isWhatsApp = draft.platform === 'whatsapp';
  return {
    draft,
    headerLabel: isWhatsApp ? 'WHATSAPP MESSAGE PREVIEW' : 'INSTAGRAM MESSAGE PREVIEW',
    platformLabel: isWhatsApp ? 'WhatsApp' : 'Instagram',
    recipientLabel: draft.recipient.displayName,
    handleLabel: isWhatsApp
      ? `Number: ${draft.recipient.handle}${draft.recipient.verified ? ' (Verified)' : ' (Unverified contact)'}`
      : `Handle: @${draft.recipient.handle.replace(/^@+/, '')}${draft.recipient.verified ? ' (Verified)' : ''}`,
    exactBody: draft.content,
    requiresConfirmation: true,
    policyNote: isWhatsApp
      ? 'Requires explicit confirmation. Official Meta Cloud API obeys template & 24h customer-service window rules.'
      : 'Requires explicit confirmation. Official Instagram Messaging API supports Professional accounts replying within the 24h user-initiated window.',
  };
}
