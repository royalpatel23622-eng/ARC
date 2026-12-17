import { containsSecretOrCredential } from '@/guard/policy-engine';
import type { ArcRepository } from '@/lib/db/repository';
import type {
  ArcMemoryCategory,
  ArcMemoryRecord,
  ArcMemoryRetentionPolicy,
} from '@/lib/types';
import {
  createMemorySchema,
  updateMemorySchema,
  type CreateMemoryInput,
  type RankedMemoryResult,
  type UpdateMemoryInput,
} from '@/memory/types';

function computeExpiration(policy: ArcMemoryRetentionPolicy): string | null {
  const now = Date.now();
  if (policy === '30d') return new Date(now + 30 * 86_400_000).toISOString();
  if (policy === '90d') return new Date(now + 90 * 86_400_000).toISOString();
  if (policy === 'session') return new Date(now + 24 * 3_600_000).toISOString();
  return null;
}

const SENSITIVE_MEMORY_PATTERNS: RegExp[] = [
  /password\s*[:=]/i,
  /passphrase\s*[:=]/i,
  /otp\s*[:=]/i,
  /data:image\/(?:png|jpeg|webp);base64,/i,
];

export function assertSafeMemoryContent(title: string, content: string): void {
  const combined = `${title}\n${content}`;
  if (containsSecretOrCredential(combined)) {
    throw new Error(
      'ARC Memory refuses to store raw API keys, access tokens, or private key credentials.'
    );
  }
  if (SENSITIVE_MEMORY_PATTERNS.some((rx) => rx.test(combined))) {
    throw new Error(
      'ARC Memory refuses to store passwords, OTP codes, or raw screen-frame image blobs.'
    );
  }
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

export async function createMemory(
  repo: ArcRepository,
  userId: string,
  rawInput: CreateMemoryInput
): Promise<ArcMemoryRecord> {
  const input = createMemorySchema.parse(rawInput);
  assertSafeMemoryContent(input.title, input.content);

  return repo.insert('arc_memories', userId, {
    category: input.category,
    title: input.title,
    content: input.content,
    tags: input.tags,
    provenance_type: input.provenanceType,
    provenance_id: input.provenanceId,
    confidence: input.confidence,
    retention_policy: input.retentionPolicy,
    expires_at: computeExpiration(input.retentionPolicy),
    pinned: input.pinned,
    last_accessed_at: null,
  });
}

export async function updateMemory(
  repo: ArcRepository,
  userId: string,
  memoryId: string,
  rawPatch: UpdateMemoryInput
): Promise<ArcMemoryRecord> {
  const patch = updateMemorySchema.parse(rawPatch);
  const existing = await repo.getById('arc_memories', userId, memoryId);
  if (!existing) {
    throw new Error('Memory record not found.');
  }

  const nextTitle = patch.title ?? existing.title;
  const nextContent = patch.content ?? existing.content;
  assertSafeMemoryContent(nextTitle, nextContent);

  const updatePayload: Partial<ArcMemoryRecord> = {
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.content !== undefined ? { content: patch.content } : {}),
    ...(patch.category !== undefined ? { category: patch.category } : {}),
    ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
    ...(patch.confidence !== undefined ? { confidence: patch.confidence } : {}),
    ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
    ...(patch.retentionPolicy !== undefined
      ? {
          retention_policy: patch.retentionPolicy,
          expires_at: computeExpiration(patch.retentionPolicy),
        }
      : {}),
  };

  const updated = await repo.update('arc_memories', userId, memoryId, updatePayload);
  if (!updated) throw new Error('Failed to update memory record.');
  return updated;
}

export async function deleteMemory(
  repo: ArcRepository,
  userId: string,
  memoryId: string
): Promise<boolean> {
  return repo.remove('arc_memories', userId, memoryId);
}

export async function listActiveMemories(
  repo: ArcRepository,
  userId: string,
  category?: ArcMemoryCategory
): Promise<ArcMemoryRecord[]> {
  const all = await repo.list('arc_memories', userId, {
    ...(category ? { eq: { category } } : {}),
    orderBy: 'updated_at',
    ascending: false,
  });
  const now = Date.now();
  return all.filter((m) => !m.expires_at || Date.parse(m.expires_at) > now);
}

export async function searchMemories(
  repo: ArcRepository,
  userId: string,
  params: {
    query: string;
    category?: ArcMemoryCategory;
    limit?: number;
  }
): Promise<RankedMemoryResult[]> {
  const active = await listActiveMemories(repo, userId, params.category);
  const queryTerms = Array.from(new Set(tokenize(params.query)));
  const limit = Math.min(Math.max(params.limit ?? 10, 1), 50);

  if (queryTerms.length === 0) {
    return active.slice(0, limit).map((memory) => ({
      memory,
      score: (memory.pinned ? 2 : 0) + memory.confidence,
      matchedTerms: [],
    }));
  }

  // Document frequency for lightweight offline TF-IDF relevance ranking
  const docTokens = active.map((m) =>
    new Set(tokenize(`${m.title} ${m.content} ${(m.tags || []).join(' ')} ${m.category}`))
  );
  const df = new Map<string, number>();
  for (const term of queryTerms) {
    df.set(
      term,
      docTokens.reduce((acc, set) => acc + (set.has(term) ? 1 : 0), 0)
    );
  }

  const nowMs = Date.now();
  const ranked: RankedMemoryResult[] = [];

  for (let i = 0; i < active.length; i++) {
    const m = active[i];
    const tokens = docTokens[i];
    const matchedTerms: string[] = [];
    let tfidfScore = 0;

    for (const term of queryTerms) {
      if (tokens.has(term)) {
        matchedTerms.push(term);
        const idf = Math.log(1 + active.length / Math.max(1, df.get(term) || 1));
        const inTitleBoost = m.title.toLowerCase().includes(term) ? 1.5 : 1.0;
        tfidfScore += idf * inTitleBoost;
      }
    }

    if (matchedTerms.length === 0 && !m.pinned) continue;

    const ageDays = Math.max(0, (nowMs - Date.parse(m.updated_at)) / 86_400_000);
    const recencyBoost = 1 / (1 + ageDays * 0.05);
    const pinBoost = m.pinned ? 1.25 : 0;
    const score =
      Math.round((tfidfScore * (0.6 + 0.4 * m.confidence) + recencyBoost + pinBoost) * 1000) /
      1000;

    ranked.push({ memory: m, score, matchedTerms });
  }

  ranked.sort((a, b) => b.score - a.score);
  return ranked.slice(0, limit);
}

export async function purgeExpiredMemories(
  repo: ArcRepository,
  userId: string
): Promise<number> {
  const all = await repo.list('arc_memories', userId);
  const now = Date.now();
  let purged = 0;
  for (const m of all) {
    if (m.expires_at && Date.parse(m.expires_at) <= now) {
      const ok = await repo.remove('arc_memories', userId, m.id);
      if (ok) purged += 1;
    }
  }
  return purged;
}
