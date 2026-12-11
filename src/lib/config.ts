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

export function getAllowedEmail(): string | null {
  const email = process.env.ARC_ALLOWED_EMAIL?.trim().toLowerCase();
  return email && email.length > 0 ? email : null;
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

export function getRuntimeStatus(): RuntimeStatus {
  const sb = getSupabasePublicConfig();
  const aiConfigured = isAiConfigured();
  const aiConfig = getAiEndpointConfig();
  return {
    supabaseConfigured: sb.configured,
    supabasePartial: sb.partial,
    supabaseError: sb.error,
    aiConfigured,
    aiProvider: 'groq-compatible',
    aiModel: aiConfig.defaultModel,
    allowlistedEmailConfigured: Boolean(getAllowedEmail()),
    mode: sb.configured ? 'supabase' : 'local',
  };
}
