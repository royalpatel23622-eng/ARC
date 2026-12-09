export interface RuntimeStatus {
  supabaseConfigured: boolean;
  aiConfigured: boolean;
  aiProvider: string;
  aiModel: string;
  allowlistedEmailConfigured: boolean;
  mode: 'supabase' | 'local';
}

export function isSupabaseConfigured(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !key) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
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
  const supabaseConfigured = isSupabaseConfigured();
  const aiConfigured = isAiConfigured();
  const aiConfig = getAiEndpointConfig();
  return {
    supabaseConfigured,
    aiConfigured,
    aiProvider: 'groq-compatible',
    aiModel: aiConfig.defaultModel,
    allowlistedEmailConfigured: Boolean(getAllowedEmail()),
    mode: supabaseConfigured ? 'supabase' : 'local',
  };
}
