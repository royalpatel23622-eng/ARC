import { getSupabasePublicConfig } from '@/lib/config';
import { LocalRepository } from '@/lib/db/local-repository';
import type { ArcRepository } from '@/lib/db/repository';
import { SupabaseRepository } from '@/lib/db/supabase-repository';

const localRepo = new LocalRepository();
const supabaseRepo = new SupabaseRepository();

export function getRepository(): ArcRepository {
  const sb = getSupabasePublicConfig();
  if (sb.partial) {
    throw new Error(sb.error || 'Supabase configuration is incomplete or invalid.');
  }
  return sb.configured ? supabaseRepo : localRepo;
}
