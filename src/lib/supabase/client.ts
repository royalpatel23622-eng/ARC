'use client';

import { createBrowserClient } from '@supabase/ssr';
import { getSupabasePublicConfig } from '@/lib/config';

export function createSupabaseBrowserClient() {
  const { configured, error, url, key } = getSupabasePublicConfig();
  if (!configured) {
    throw new Error(error || 'Supabase browser credentials are not configured.');
  }
  return createBrowserClient(url, key);
}
