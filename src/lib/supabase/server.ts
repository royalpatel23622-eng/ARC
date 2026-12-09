import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { getSupabasePublicConfig } from '@/lib/config';

export async function createSupabaseServerClient() {
  const { configured, error, url, key } = getSupabasePublicConfig();
  if (!configured) {
    throw new Error(error || 'Supabase server credentials are not configured.');
  }

  const cookieStore = await cookies();

  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        } catch {
          // Called from a Server Component where mutating cookies is not allowed.
          // proxy.ts handles refreshing session cookies.
        }
      },
    },
  });
}
