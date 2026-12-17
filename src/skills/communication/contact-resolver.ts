import type { ArcRepository } from '@/lib/db/repository';
import type { MessagingPlatform } from '@/lib/types';
import type { ContactResolutionResult, MessagingContact } from '@/skills/communication/types';

function normalizePhone(raw: string): string {
  const cleaned = raw.replace(/[\s()-]/g, '').trim();
  return cleaned;
}

function normalizeHandle(raw: string): string {
  return raw.replace(/^@+/, '').trim();
}

export async function resolveMessagingRecipient(
  repo: ArcRepository,
  userId: string,
  platform: MessagingPlatform,
  recipientQuery: string
): Promise<ContactResolutionResult> {
  const cleanQuery = recipientQuery.trim().toLowerCase().replace(/^@+/, '');
  if (!cleanQuery) {
    return {
      status: 'not_found',
      query: recipientQuery,
      platform,
      selected: null,
      candidates: [],
      message: 'Recipient name or handle is required.',
    };
  }

  const [aliases, contacts] = await Promise.all([
    repo.list('contact_aliases', userId),
    repo.list('contacts', userId),
  ]);

  const candidates: MessagingContact[] = [];

  for (const alias of aliases) {
    const handle =
      platform === 'whatsapp'
        ? normalizePhone(alias.whatsapp_phone)
        : normalizeHandle(alias.instagram_handle);
    if (!handle) continue;

    const aliasLower = alias.alias_name.toLowerCase();
    const displayLower = alias.display_name.toLowerCase();
    const handleLower = handle.toLowerCase();

    if (
      aliasLower === cleanQuery ||
      displayLower === cleanQuery ||
      handleLower === cleanQuery ||
      displayLower.includes(cleanQuery) ||
      aliasLower.includes(cleanQuery)
    ) {
      candidates.push({
        id: alias.contact_id || alias.id,
        aliasId: alias.id,
        displayName: alias.display_name,
        aliasName: alias.alias_name,
        platform,
        handle,
        instagramUserId: alias.instagram_user_id || undefined,
        verified: alias.verified,
        source: 'contact_aliases',
      });
    }
  }

  // Also check core ARC contacts for WhatsApp phone numbers (never guess unmapped handles)
  if (platform === 'whatsapp') {
    for (const contact of contacts) {
      const phone = normalizePhone(contact.phone || '');
      if (!phone) continue;
      if (candidates.some((c) => c.id === contact.id || c.handle === phone)) continue;
      const nameLower = contact.name.toLowerCase();
      if (nameLower === cleanQuery || nameLower.includes(cleanQuery)) {
        candidates.push({
          id: contact.id,
          displayName: contact.name,
          platform: 'whatsapp',
          handle: phone,
          verified: false,
          source: 'contacts',
        });
      }
    }
  }

  if (candidates.length === 0) {
    return {
      status: 'not_found',
      query: recipientQuery,
      platform,
      selected: null,
      candidates: [],
      message: `No authorized ${platform === 'whatsapp' ? 'WhatsApp' : 'Instagram'} recipient found matching "${recipientQuery}". Add a contact mapping in Messaging Settings first.`,
    };
  }

  const exactMatches = candidates.filter(
    (c) =>
      c.displayName.toLowerCase() === cleanQuery ||
      (c.aliasName && c.aliasName.toLowerCase() === cleanQuery) ||
      c.handle.toLowerCase() === cleanQuery
  );

  if (exactMatches.length === 1 && candidates.length === 1) {
    return {
      status: 'matched',
      query: recipientQuery,
      platform,
      selected: exactMatches[0],
      candidates,
      message: `Resolved ${exactMatches[0].displayName} (${exactMatches[0].handle}).`,
    };
  }

  if (candidates.length === 1) {
    return {
      status: 'matched',
      query: recipientQuery,
      platform,
      selected: candidates[0],
      candidates,
      message: `Resolved ${candidates[0].displayName} (${candidates[0].handle}).`,
    };
  }

  return {
    status: 'ambiguous',
    query: recipientQuery,
    platform,
    selected: null,
    candidates,
    message: `Multiple ${platform === 'whatsapp' ? 'WhatsApp' : 'Instagram'} contacts match "${recipientQuery}". Please select the exact recipient.`,
  };
}
