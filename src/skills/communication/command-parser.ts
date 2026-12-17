import type { MessagingPlatform } from '@/lib/types';

export interface ParsedMessagingCommand {
  matched: boolean;
  platform: MessagingPlatform | null;
  recipientQuery: string | null;
  content: string | null;
  action: 'send_text' | 'prepare_reply' | 'clarify';
  missingFields: Array<'platform' | 'recipient' | 'content'>;
}

export function parseMessagingCommand(rawCommand: string): ParsedMessagingCommand {
  const clean = rawCommand.replace(/^(?:arc\s*,?\s*(?:arise\s*,?\s*)?)/i, '').trim();
  const lower = clean.toLowerCase();

  const mentionsWhatsApp = /\bwhatsapp\b/i.test(lower);
  const mentionsInstagram = /\b(?:instagram|insta|ig)\b/i.test(lower);
  const mentionsDmOrMessage = /\b(?:send|message|dm|text|reply)\b/i.test(lower);

  if (!mentionsWhatsApp && !mentionsInstagram) {
    return {
      matched: false,
      platform: null,
      recipientQuery: null,
      content: null,
      action: 'clarify',
      missingFields: ['platform'],
    };
  }

  const platform: MessagingPlatform = mentionsWhatsApp ? 'whatsapp' : 'instagram';

  if (/\b(?:prepare|draft)\s+(?:a\s+)?reply\b/i.test(lower) && !/\bsaying\b/i.test(lower)) {
    return {
      matched: true,
      platform,
      recipientQuery: null,
      content: null,
      action: 'prepare_reply',
      missingFields: ['recipient', 'content'],
    };
  }

  // Pattern 1: "send a whatsapp message to Rahul saying I will reach in 10 minutes"
  // Pattern 2: "send Vivek an instagram message saying check your email"
  // Pattern 3: "open whatsapp and message Mom that I am coming home"
  let recipientQuery: string | null = null;
  let content: string | null = null;

  const p1 = clean.match(
    /(?:send(?:\s+an?)?(?:\s+whatsapp|\s+instagram|\s+insta|\s+ig)?\s+(?:message|dm|text)\s+to|(?:message|dm))\s+([a-z0-9@._\s-]{1,60}?)\s+(?:saying|that|:)\s+(.+)$/i
  );
  if (p1) {
    recipientQuery = p1[1].replace(/\s+on\s+(?:whatsapp|instagram|insta|ig)$/i, '').trim();
    content = p1[2].trim();
  } else {
    const p2 = clean.match(
      /send\s+([a-z0-9@._\s-]{1,60}?)\s+(?:an?\s+)?(?:whatsapp|instagram|insta|ig)\s+(?:message|dm|text)\s+(?:saying|that|:)\s+(.+)$/i
    );
    if (p2) {
      recipientQuery = p2[1].replace(/\s+on\s+(?:whatsapp|instagram|insta|ig)$/i, '').trim();
      content = p2[2].trim();
    } else {
      const p3 = clean.match(
        /(?:to|message|dm)\s+([a-z0-9@._-]{1,40})\b/i
      );
      if (p3 && mentionsDmOrMessage) {
        recipientQuery = p3[1].trim();
      }
    }
  }

  if (content) {
    content = content.replace(/^["']|["']$/g, '').trim();
  }

  const missingFields: Array<'platform' | 'recipient' | 'content'> = [];
  if (!recipientQuery) missingFields.push('recipient');
  if (!content) missingFields.push('content');

  return {
    matched: true,
    platform,
    recipientQuery,
    content,
    action: 'send_text',
    missingFields,
  };
}
