import {
  extractSafeBriefingErrorInfo,
  logBriefingDiagnostic,
} from '@/lib/briefings/diagnostics';
import { deriveCapabilityFlags, createGoogleOAuthClient } from '@/lib/integrations/google-oauth';
import { getRefreshTokenSecret } from '@/lib/integrations/token-vault';
import type { IntegrationConnection } from '@/lib/types';

export type GmailHighlightCategory =
  | 'deadline'
  | 'academic'
  | 'finance'
  | 'actionable'
  | 'fyi';

export interface GmailHighlightMessage {
  id: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
  isUnread?: boolean;
  category?: GmailHighlightCategory;
}

export interface GmailHighlightsResult {
  connected: boolean;
  statusNote: string;
  messages: GmailHighlightMessage[];
}

export type GmailFetcherFn = (
  userId: string,
  connection: IntegrationConnection
) => Promise<GmailHighlightsResult>;

interface GmailListResponse {
  messages?: Array<{ id?: string; threadId?: string }>;
}

interface GmailMetadataResponse {
  id?: string;
  labelIds?: string[];
  snippet?: string;
  payload?: {
    headers?: Array<{ name?: string; value?: string }>;
  };
}

function getHeader(
  headers: Array<{ name?: string; value?: string }> | undefined,
  targetName: string
): string {
  if (!headers) return '';
  const match = headers.find(
    (h) => (h.name || '').toLowerCase() === targetName.toLowerCase()
  );
  return (match?.value || '').trim();
}

export function cleanGmailSenderName(rawFrom: string): string {
  const trimmed = (rawFrom || '').trim();
  if (!trimmed) return 'Unknown sender';
  const match = trimmed.match(/^"?([^"<]+?)"?\s*<[^>]+>$/);
  if (match && match[1].trim()) {
    return match[1].trim();
  }
  return trimmed.replace(/[<>]/g, '').trim();
}

export function classifyGmailMessage(
  subject: string,
  snippet: string
): GmailHighlightCategory {
  const text = `${subject} ${snippet}`.toLowerCase();
  if (
    /\b(due|deadline|expires?|expiring|overdue|urgent|last date|reminder|action required|verify|confirm your)\b/.test(
      text
    )
  ) {
    return 'deadline';
  }
  if (
    /\b(jee|nta|admit card|exam|mock|test|syllabus|assignment|allen|coaching|result|scorecard|marks|university|college|lecture|scholarship)\b/.test(
      text
    )
  ) {
    return 'academic';
  }
  if (
    /\b(invoice|payment|receipt|bill|bank|upi|credited|debited|transaction|statement|subscription|refund|order)\b/.test(
      text
    )
  ) {
    return 'finance';
  }
  if (
    /\b(reply|meeting|call|invite|calendar|schedule|proposal|interview|onboarding|follow[\s-]?up|review|feedback)\b/.test(
      text
    )
  ) {
    return 'actionable';
  }
  return 'fyi';
}

async function listMessageRefs(
  accessToken: string,
  query: string,
  maxResults: number
): Promise<{ ok: boolean; status: number; refs: Array<{ id: string }> }> {
  const listUrl =
    'https://gmail.googleapis.com/gmail/v1/users/me/messages?q=' +
    encodeURIComponent(query) +
    `&maxResults=${maxResults}`;

  const listRes = await fetch(listUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });

  if (!listRes.ok) {
    return { ok: false, status: listRes.status, refs: [] };
  }

  const listJson = (await listRes.json()) as GmailListResponse;
  const refs = (listJson.messages || [])
    .filter((m): m is { id: string } => Boolean(m.id));
  return { ok: true, status: listRes.status, refs };
}

export async function fetchGmailUnreadHighlights(
  userId: string,
  connection: IntegrationConnection | null,
  query = 'is:unread in:inbox'
): Promise<GmailHighlightsResult> {
  if (!connection || connection.status !== 'connected') {
    return {
      connected: false,
      statusNote:
        'Google account not connected. Connect Google in Settings to include inbox highlights.',
      messages: [],
    };
  }

  const caps = deriveCapabilityFlags(connection.granted_scopes || []);
  if (!caps.gmailEnabled) {
    return {
      connected: false,
      statusNote:
        'Gmail read-only access is not granted yet. Grant Gmail permission in Settings to surface inbox messages.',
      messages: [],
    };
  }

  let secret: Awaited<ReturnType<typeof getRefreshTokenSecret>> = null;
  try {
    secret = await getRefreshTokenSecret({
      userId,
      connectionId: connection.id,
    });
  } catch (err) {
    const info = extractSafeBriefingErrorInfo(err, 'gmail_highlights');
    logBriefingDiagnostic('warn', 'gmail_vault_secret_unavailable', {
      stage: info.stage,
      errorName: info.errorName,
      errorCode: info.errorCode,
      message: info.message,
    });
    secret = null;
  }

  if (!secret?.refreshToken) {
    return {
      connected: false,
      statusNote:
        'Gmail refresh credential unavailable in the encrypted vault. Reconnect Google in Settings.',
      messages: [],
    };
  }

  try {
    const { client } = createGoogleOAuthClient();
    client.setCredentials({ refresh_token: secret.refreshToken });
    const accessTokenRes = await client.getAccessToken();
    const accessToken = accessTokenRes?.token;

    if (!accessToken) {
      return {
        connected: true,
        statusNote: 'Unable to obtain a fresh Gmail access token. Reconnect Google if this persists.',
        messages: [],
      };
    }

    // 1. Primary pass: unread inbox messages
    const unreadRes = await listMessageRefs(accessToken, query, 8);
    if (!unreadRes.ok) {
      return {
        connected: true,
        statusNote: `Gmail inbox metadata request returned HTTP ${unreadRes.status}.`,
        messages: [],
      };
    }

    const combinedIds: string[] = [];
    const seenIds = new Set<string>();
    for (const ref of unreadRes.refs) {
      if (!seenIds.has(ref.id)) {
        seenIds.add(ref.id);
        combinedIds.push(ref.id);
      }
    }

    // 2. Supplement with recent important/starred inbox mail so briefings stay useful
    // even after the user has skimmed unread items.
    let includedRecentFallback = false;
    if (combinedIds.length < 5) {
      const recentRes = await listMessageRefs(
        accessToken,
        'in:inbox (is:important OR is:starred OR newer_than:2d)',
        6
      );
      if (recentRes.ok) {
        for (const ref of recentRes.refs) {
          if (combinedIds.length >= 8) break;
          if (!seenIds.has(ref.id)) {
            seenIds.add(ref.id);
            combinedIds.push(ref.id);
            includedRecentFallback = true;
          }
        }
      }
    }

    if (combinedIds.length === 0) {
      return {
        connected: true,
        statusNote: 'Inbox is clear — no unread or recent highlighted emails found.',
        messages: [],
      };
    }

    const fetched = await Promise.all(
      combinedIds.slice(0, 8).map(async (msgId): Promise<GmailHighlightMessage | null> => {
        const msgUrl =
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msgId)}` +
          '?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date';
        const msgRes = await fetch(msgUrl, {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: 'no-store',
        });
        if (!msgRes.ok) return null;
        const msgJson = (await msgRes.json()) as GmailMetadataResponse;
        const headers = msgJson.payload?.headers;
        const subject = getHeader(headers, 'Subject') || '(No subject)';
        const snippet = (msgJson.snippet || '').trim().slice(0, 180);
        const rawFrom = getHeader(headers, 'From') || 'Unknown sender';
        const labels = msgJson.labelIds || [];
        return {
          id: msgJson.id || msgId,
          subject,
          from: cleanGmailSenderName(rawFrom),
          date: getHeader(headers, 'Date') || '',
          snippet,
          isUnread: labels.includes('UNREAD'),
          category: classifyGmailMessage(subject, snippet),
        };
      })
    );

    const priorityRank: Record<GmailHighlightCategory, number> = {
      deadline: 5,
      academic: 4,
      actionable: 3,
      finance: 2,
      fyi: 1,
    };

    const messages = fetched
      .filter((item): item is GmailHighlightMessage => item !== null)
      .sort((a, b) => {
        const unreadDiff = Number(Boolean(b.isUnread)) - Number(Boolean(a.isUnread));
        if (unreadDiff !== 0) return unreadDiff;
        const catA = priorityRank[a.category || 'fyi'];
        const catB = priorityRank[b.category || 'fyi'];
        return catB - catA;
      });

    const unreadCount = messages.filter((m) => m.isUnread).length;
    const deadlineCount = messages.filter((m) => m.category === 'deadline').length;

    let statusNote = 'No inbox messages could be retrieved.';
    if (messages.length > 0) {
      if (unreadCount > 0 && includedRecentFallback) {
        statusNote = `${unreadCount} unread + ${messages.length - unreadCount} recent highlighted email${messages.length - unreadCount === 1 ? '' : 's'} surfaced from Gmail.`;
      } else if (unreadCount > 0) {
        statusNote = `${unreadCount} unread inbox message${unreadCount === 1 ? '' : 's'} surfaced from Gmail metadata.`;
      } else {
        statusNote = `Zero unread — showing ${messages.length} recent important/inbox email${messages.length === 1 ? '' : 's'}.`;
      }
      if (deadlineCount > 0) {
        statusNote += ` ${deadlineCount} may have a deadline or action.`;
      }
    }

    return {
      connected: true,
      statusNote,
      messages,
    };
  } catch (err) {
    const info = extractSafeBriefingErrorInfo(err, 'gmail_highlights');
    logBriefingDiagnostic('warn', 'gmail_highlights_fetch_failed', {
      stage: info.stage,
      errorName: info.errorName,
      errorCode: info.errorCode,
      message: info.message,
    });
    return {
      connected: true,
      statusNote: 'Gmail metadata fetch failed temporarily; briefing generated without inbox items.',
      messages: [],
    };
  }
}
