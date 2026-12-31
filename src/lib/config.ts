export interface SupabasePublicConfig {
  configured: boolean;
  partial: boolean;
  error: string | null;
  url: string;
  key: string;
}

export interface RuntimeStatus {
  supabaseConfigured: boolean;
  supabasePartial: boolean;
  supabaseError: string | null;
  aiConfigured: boolean;
  aiProvider: string;
  aiModel: string;
  allowlistedEmailConfigured: boolean;
  mode: 'supabase' | 'local';
  googleOAuthConfigured: boolean;
  googleOAuthPartial: boolean;
  googleOAuthError: string | null;
  integrationVaultReady: boolean;
  webPushConfigured: boolean;
  webPushPartial: boolean;
  webPushError: string | null;
  webPushPublicKey: string;
  cronSecretConfigured: boolean;
}

export interface WebPushConfig {
  configured: boolean;
  partial: boolean;
  error: string | null;
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface GoogleOAuthConfig {
  configured: boolean;
  partial: boolean;
  error: string | null;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function getSupabasePublicConfig(): SupabasePublicConfig {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || '';
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    '';

  if (!url && !key) {
    return { configured: false, partial: false, error: null, url: '', key: '' };
  }

  if (url && !key) {
    return {
      configured: false,
      partial: true,
      error:
        'Supabase URL is set (NEXT_PUBLIC_SUPABASE_URL), but neither NEXT_PUBLIC_SUPABASE_ANON_KEY nor NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is configured.',
      url,
      key: '',
    };
  }

  if (!url && key) {
    return {
      configured: false,
      partial: true,
      error:
        'Supabase public key is set, but NEXT_PUBLIC_SUPABASE_URL is missing.',
      url: '',
      key,
    };
  }

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        configured: false,
        partial: true,
        error: 'NEXT_PUBLIC_SUPABASE_URL must use https:// or http://.',
        url,
        key,
      };
    }
    return { configured: true, partial: false, error: null, url, key };
  } catch {
    return {
      configured: false,
      partial: true,
      error: 'NEXT_PUBLIC_SUPABASE_URL is not a valid URL.',
      url,
      key,
    };
  }
}

export function isSupabaseConfigured(): boolean {
  return getSupabasePublicConfig().configured;
}

export function isAiConfigured(): boolean {
  return Boolean(process.env.GROQ_API_KEY?.trim());
}

export const MAX_ALLOWLISTED_USERS = 4;

/**
 * Parses up to MAX_ALLOWLISTED_USERS (4) unique, lowercase allowlisted emails from
 * `ARC_ALLOWED_EMAILS` and/or `ARC_ALLOWED_EMAIL` (comma, semicolon, or newline separated).
 */
export function getAllowedEmails(): string[] {
  const combined = [
    process.env.ARC_ALLOWED_EMAIL || '',
    process.env.ARC_ALLOWED_EMAILS || '',
  ].join(',');
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of combined.split(/[,;\r\n]+/)) {
    const clean = part.trim().toLowerCase();
    if (!clean || !clean.includes('@') || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= MAX_ALLOWLISTED_USERS) break;
  }
  return out;
}

export function getAllowedEmail(): string | null {
  return getAllowedEmails()[0] ?? null;
}

export const missingOwnerEmailError =
  'Set ARC_ALLOWED_EMAIL (or ARC_ALLOWED_EMAILS with up to 4 comma-separated emails) to enable Supabase sign-in.';

export function isEmailAllowed(email: string | null | undefined): boolean {
  const allowed = getAllowedEmails();
  if (allowed.length === 0) return false;
  const normalized = email?.trim().toLowerCase();
  if (!normalized) return false;
  return allowed.includes(normalized);
}

export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';

export const RETIRED_GROQ_MODELS = new Set<string>([
  'llama-3.3-70b-versatile',
  'llama3-70b-8192',
  'llama3-8b-8192',
  'mixtral-8x7b-32768',
  'gemma2-9b-it',
]);

export function resolveAiModel(requested?: string | null): string {
  const envRaw = process.env.ARC_AI_MODEL?.trim();
  const effectiveDefault =
    envRaw && !RETIRED_GROQ_MODELS.has(envRaw) ? envRaw : DEFAULT_GROQ_MODEL;
  const candidate = requested?.trim();
  if (!candidate || RETIRED_GROQ_MODELS.has(candidate)) {
    return effectiveDefault;
  }
  return candidate;
}

export function getAiEndpointConfig() {
  return {
    apiKey: process.env.GROQ_API_KEY?.trim() || '',
    baseUrl: (process.env.ARC_AI_BASE_URL?.trim() || 'https://api.groq.com/openai/v1').replace(/\/$/, ''),
    defaultModel: resolveAiModel(process.env.ARC_AI_MODEL),
  };
}

export function getGoogleOAuthConfig(): GoogleOAuthConfig {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || '';
  const explicitRedirect = process.env.GOOGLE_REDIRECT_URI?.trim() || '';
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() || '';

  let redirectUri = '';
  if (explicitRedirect) {
    redirectUri = explicitRedirect;
  } else if (appUrl) {
    redirectUri = `${appUrl.replace(/\/$/, '')}/api/integrations/google/callback`;
  }

  if (!clientId && !clientSecret && !explicitRedirect) {
    return {
      configured: false,
      partial: false,
      error: null,
      clientId: '',
      clientSecret: '',
      redirectUri,
    };
  }

  if (!clientId || !clientSecret) {
    return {
      configured: false,
      partial: true,
      error:
        'Google OAuth is partially configured. Both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set server-side.',
      clientId,
      clientSecret,
      redirectUri,
    };
  }

  if (!redirectUri) {
    return {
      configured: false,
      partial: true,
      error:
        'Google OAuth requires GOOGLE_REDIRECT_URI or NEXT_PUBLIC_APP_URL to enforce an exact registered callback URL.',
      clientId,
      clientSecret,
      redirectUri: '',
    };
  }

  try {
    const parsed = new URL(redirectUri);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        configured: false,
        partial: true,
        error: 'Google OAuth redirect URI must use https:// or http://.',
        clientId,
        clientSecret,
        redirectUri: '',
      };
    }
  } catch {
    return {
      configured: false,
      partial: true,
      error: 'Google OAuth redirect URI is not a valid URL.',
      clientId,
      clientSecret,
      redirectUri: '',
    };
  }

  return {
    configured: true,
    partial: false,
    error: null,
    clientId,
    clientSecret,
    redirectUri,
  };
}

/**
 * Resolves the server-only Supabase admin key safely.
 * Rejects mistakenly configured publishable (`sb_publishable_...`) keys and falls back
 * to `SUPABASE_SECRET_KEY` (provided by the Supabase Vercel integration) when valid.
 */
export function resolveSupabaseServiceRoleKey(): string {
  const primary = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  if (primary && !primary.startsWith('sb_publishable_')) {
    return primary;
  }
  const fallback = process.env.SUPABASE_SECRET_KEY?.trim() || '';
  if (fallback && !fallback.startsWith('sb_publishable_')) {
    return fallback;
  }
  return '';
}

export function isIntegrationVaultConfigured(): boolean {
  const rawKey = process.env.ARC_INTEGRATION_ENCRYPTION_KEY?.trim() || '';
  if (!rawKey) return false;
  if (isSupabaseConfigured() && !resolveSupabaseServiceRoleKey()) {
    return false;
  }
  return true;
}

export function getWebPushConfig(): WebPushConfig {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || '';
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() || '';
  const subject =
    process.env.VAPID_SUBJECT?.trim() ||
    (process.env.ARC_ALLOWED_EMAIL?.trim()
      ? `mailto:${process.env.ARC_ALLOWED_EMAIL.trim()}`
      : '');

  const hasAny = Boolean(publicKey || privateKey);
  if (!hasAny) {
    return {
      configured: false,
      partial: false,
      error: null,
      publicKey: '',
      privateKey: '',
      subject: '',
    };
  }

  if (!publicKey || !privateKey || !subject) {
    const missing: string[] = [];
    if (!publicKey) missing.push('NEXT_PUBLIC_VAPID_PUBLIC_KEY');
    if (!privateKey) missing.push('VAPID_PRIVATE_KEY');
    if (!subject) missing.push('VAPID_SUBJECT (or ARC_ALLOWED_EMAIL)');
    return {
      configured: false,
      partial: true,
      error: `Web Push VAPID configuration incomplete. Missing: ${missing.join(', ')}.`,
      publicKey,
      privateKey,
      subject,
    };
  }

  const validSubject =
    subject.startsWith('mailto:') ||
    subject.startsWith('https://');
  if (!validSubject) {
    return {
      configured: false,
      partial: true,
      error: 'VAPID_SUBJECT must start with mailto: or https://.',
      publicKey,
      privateKey,
      subject,
    };
  }

  return {
    configured: true,
    partial: false,
    error: null,
    publicKey,
    privateKey,
    subject,
  };
}

export function getCronSecret(): string {
  return process.env.ARC_CRON_SECRET?.trim() || '';
}

export function isCronSecretConfigured(): boolean {
  return getCronSecret().length >= 24;
}

export function getEssentialCronSecret(): string {
  return process.env.ARC_ESSENTIAL_CRON_SECRET?.trim() || '';
}

/**
 * Distinguishes remote cloud deployments (Vercel or explicit ARC_AGENT_MODE=cloud)
 * from local desktop sessions where 127.0.0.1:47821 loopback is reachable.
 */
export function isCloudDeployment(): boolean {
  const override = process.env.ARC_AGENT_MODE?.trim().toLowerCase();
  if (override === 'local') return false;
  if (override === 'cloud') return true;
  return Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
}

export function getAgentRuntimeMode(): 'cloud' | 'local' {
  return isCloudDeployment() ? 'cloud' : 'local';
}

export function getRuntimeStatus(): RuntimeStatus {
  const sb = getSupabasePublicConfig();
  const aiConfigured = isAiConfigured();
  const aiConfig = getAiEndpointConfig();
  const google = getGoogleOAuthConfig();
  const webPush = getWebPushConfig();
  return {
    supabaseConfigured: sb.configured,
    supabasePartial: sb.partial,
    supabaseError: sb.error ?? (sb.configured && !getAllowedEmail() ? missingOwnerEmailError : null),
    aiConfigured,
    aiProvider: 'groq-compatible',
    aiModel: aiConfig.defaultModel,
    allowlistedEmailConfigured: Boolean(getAllowedEmail()),
    mode: sb.configured ? 'supabase' : 'local',
    googleOAuthConfigured: google.configured,
    googleOAuthPartial: google.partial,
    googleOAuthError: google.error,
    integrationVaultReady: isIntegrationVaultConfigured(),
    webPushConfigured: webPush.configured,
    webPushPartial: webPush.partial,
    webPushError: webPush.error,
    webPushPublicKey: webPush.configured ? webPush.publicKey : '',
    cronSecretConfigured: isCronSecretConfigured(),
  };
}
