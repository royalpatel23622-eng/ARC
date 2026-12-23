import { createClient } from '@supabase/supabase-js';
import { getAuthenticatedUser } from '@/lib/auth/session';
import { getSupabasePublicConfig, resolveSupabaseServiceRoleKey } from '@/lib/config';
import { buildServiceRoleClientOptions } from '@/lib/integrations/token-vault';

export async function connectionMetadataTable(ownerId: string) {
  const owner = await getAuthenticatedUser();
  if (owner?.mode !== 'supabase' || owner.id !== ownerId) {
    throw new Error('Owner authentication required for integration metadata.');
  }
  const key = resolveSupabaseServiceRoleKey();
  if (!key) {
    throw new Error(
      'Configure a valid server-only SUPABASE_SERVICE_ROLE_KEY (not a publishable sb_publishable_ key) or SUPABASE_SECRET_KEY to access integration metadata.'
    );
  }
  const { url } = getSupabasePublicConfig();
  return createClient(url, key, buildServiceRoleClientOptions(key)).from('integration_connections');
}
