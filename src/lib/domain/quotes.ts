import type { ArcRepository } from '@/lib/db/repository';
import { VERIFIED_STARTER_QUOTES } from '@/lib/domain/presets';
import type { Quote } from '@/lib/types';

/**
 * Ensures a user's Quote Library is populated with the curated verified collection
 * when empty so Quotes and the Daily Quote widget work immediately and persist.
 */
export async function ensureQuotesSeeded(
  repo: ArcRepository,
  userId: string
): Promise<Quote[]> {
  const existing = await repo.list('quotes', userId, {
    orderBy: 'created_at',
    ascending: false,
  });

  if (existing.length > 0) {
    return existing;
  }

  const seeded = await repo.insertMany(
    'quotes',
    userId,
    VERIFIED_STARTER_QUOTES.map((q) => ({
      ...q,
      is_favorite: false,
      is_verified: true,
    }))
  );

  return seeded;
}
