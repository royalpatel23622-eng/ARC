import { createClient } from '@supabase/supabase-js';
import { getAuthenticatedUser } from '@/lib/auth/session';
import { getSupabasePublicConfig } from '@/lib/config';
import { buildServiceRoleClientOptions } from '@/lib/integrations/token-vault';

export async function connectionMetadataTable(ownerId: string) {
  const owner = await getAuthenticatedUser();
  if (owner?.mode !== 'supabase' || owner.id !== ownerId) {
    throw new Error('Owner authentication required for integration metadata.');
  }
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!key) throw new Error('Configure SUPABASE_SERVICE_ROLE_KEY to access integration metadata.');
  const { url } = getSupabasePublicConfig();
  return createClient(url, key, buildServiceRoleClientOptions(key)).from('integration_connections');
}
