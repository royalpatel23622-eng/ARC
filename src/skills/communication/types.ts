import type {
  AgentApprovalRecord,
  MessagingAccountRecord,
  MessagingDeliveryStatus,
  MessagingHistoryRecord,
  MessagingPlatform,
} from '@/lib/types';

export interface MessagingContact {
  id: string;
  aliasId?: string;
  displayName: string;
  aliasName?: string;
  platform: MessagingPlatform;
  handle: string; // E.164 phone for WhatsApp or IG username/ID for Instagram
  instagramUserId?: string;
  verified: boolean;
  source: 'contact_aliases' | 'contacts';
}

export interface ContactResolutionResult {
  status: 'matched' | 'ambiguous' | 'not_found';
  query: string;
  platform: MessagingPlatform;
  selected: MessagingContact | null;
  candidates: MessagingContact[];
  message: string;
}

export interface MessageDraft {
  id: string;
  platform: MessagingPlatform;
  recipient: MessagingContact;
  content: string;
  messageType: 'text' | 'template';
  templateName?: string;
  contextNote?: string;
  idempotencyKey: string;
}

export interface MessagePreview {
  draft: MessageDraft;
  headerLabel: string;
  platformLabel: string;
  recipientLabel: string;
  handleLabel: string;
  exactBody: string;
  requiresConfirmation: true;
  policyNote: string;
}

export interface MessageApproval {
  approvalRecord: AgentApprovalRecord;
  preview: MessagePreview;
}

export interface MessageResult {
  ok: boolean;
  status: MessagingDeliveryStatus;
  platform: MessagingPlatform;
  deliveryMode: 'official_cloud_api' | 'official_graph_api' | 'desktop_controlled' | 'unavailable';
  externalMessageId: string | null;
  submissionAccepted?: boolean;
  deliveryConfirmed?: boolean;
  verified: boolean;
  summary: string;
  error?: string;
  historyRecord?: MessagingHistoryRecord;
}

export interface MessagingAccount {
  record: MessagingAccountRecord;
  officialConfigured: boolean;
  desktopFallbackAvailable: boolean;
  limitations: string[];
}

export interface MessagingProvider {
  readonly platform: MessagingPlatform;
  getAccountStatus(userId: string): Promise<MessagingAccount>;
  sendTextMessage(params: {
    draft: MessageDraft;
    approvalId: string;
  }): Promise<MessageResult>;
}
