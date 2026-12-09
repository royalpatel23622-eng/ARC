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

export function getAiEndpointConfig() {
  return {
    apiKey: process.env.GROQ_API_KEY?.trim() || '',
    baseUrl: (process.env.ARC_AI_BASE_URL?.trim() || 'https://api.groq.com/openai/v1').replace(/\/$/, ''),
    defaultModel: process.env.ARC_AI_MODEL?.trim() || 'llama-3.3-70b-versatile',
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
