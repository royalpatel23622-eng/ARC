import {
  extractSafeBriefingErrorInfo,
  logBriefingDiagnostic,
} from '@/lib/briefings/diagnostics';
import { deriveCapabilityFlags, createGoogleOAuthClient } from '@/lib/integrations/google-oauth';
import { getRefreshTokenSecret } from '@/lib/integrations/token-vault';
import type { IntegrationConnection } from '@/lib/types';

export interface GmailHighlightsResult {
  connected: boolean;
  statusNote: string;
  messages: Array<{
    id: string;
    subject: string;
    from: string;
    date: string;
    snippet: string;
  }>;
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
        'Gmail read-only access is not granted yet. Grant Gmail permission in Settings to surface unread messages.',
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

    const listUrl =
      'https://gmail.googleapis.com/gmail/v1/users/me/messages?q=' +
      encodeURIComponent(query) +
      '&maxResults=5';

    const listRes = await fetch(listUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
    });

    if (!listRes.ok) {
      return {
        connected: true,
        statusNote: `Gmail inbox metadata request returned HTTP ${listRes.status}.`,
        messages: [],
      };
    }

    const listJson = (await listRes.json()) as GmailListResponse;
    const refs = (listJson.messages || []).filter((m) => Boolean(m.id)).slice(0, 5);

    if (refs.length === 0) {
      return {
        connected: true,
        statusNote: 'No unread inbox messages found.',
        messages: [],
      };
    }

    const fetched = await Promise.all(
      refs.map(async (ref) => {
        const msgId = ref.id as string;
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
        return {
          id: msgJson.id || msgId,
          subject: getHeader(headers, 'Subject') || '(No subject)',
          from: getHeader(headers, 'From') || 'Unknown sender',
          date: getHeader(headers, 'Date') || '',
          snippet: (msgJson.snippet || '').trim().slice(0, 160),
        };
      })
    );

    const messages = fetched.filter(
      (item): item is NonNullable<typeof item> => item !== null
    );

    return {
      connected: true,
      statusNote:
        messages.length > 0
          ? `${messages.length} unread inbox message${messages.length === 1 ? '' : 's'} surfaced from Gmail metadata.`
          : 'No unread inbox messages could be retrieved.',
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
