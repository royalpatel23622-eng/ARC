import { isSupabaseConfigured } from '@/lib/config';
import { LocalRepository } from '@/lib/db/local-repository';
import type { ArcRepository } from '@/lib/db/repository';
import { SupabaseRepository } from '@/lib/db/supabase-repository';

const localRepo = new LocalRepository();
const supabaseRepo = new SupabaseRepository();

export function getRepository(): ArcRepository {
  return isSupabaseConfigured() ? supabaseRepo : localRepo;
}
