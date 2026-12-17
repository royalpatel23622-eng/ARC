import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { isMissingMigrationTableError, MIGRATION_0008_MESSAGE } from '@/lib/db/migration-status';
import type { ArcMemoryCategory } from '@/lib/types';
import {
  createMemory,
  deleteMemory,
  listActiveMemories,
  searchMemories,
  updateMemory,
} from '@/memory/memory-service';
import { createMemorySchema, updateMemorySchema } from '@/memory/types';

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const query = searchParams.get('q')?.trim() || '';
  const catParam = searchParams.get('category') as ArcMemoryCategory | null;

  const repo = getRepository();
  try {
    if (query) {
      const ranked = await searchMemories(repo, auth.user.id, {
        query,
        category: catParam || undefined,
        limit: 30,
      });
      return NextResponse.json({
        memories: ranked.map((r) => ({ ...r.memory, relevanceScore: r.score, matchedTerms: r.matchedTerms })),
        migrationRequired: false,
      });
    }

    const memories = await listActiveMemories(repo, auth.user.id, catParam || undefined);
    return NextResponse.json({ memories, migrationRequired: false });
  } catch (err) {
    if (isMissingMigrationTableError(err)) {
      return NextResponse.json({
        memories: [],
        migrationRequired: true,
        migrationError: MIGRATION_0008_MESSAGE,
      });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load memories.' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = createMemorySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid memory payload.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  try {
    const memory = await createMemory(repo, auth.user.id, parsed.data);
    return NextResponse.json({ memory }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to save memory.' },
      { status: 400 }
    );
  }
}

const patchBodySchema = updateMemorySchema.extend({
  id: z.string().min(1),
});

export async function PATCH(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = patchBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid memory update.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  try {
    const { id, ...patch } = parsed.data;
    const memory = await updateMemory(repo, auth.user.id, id, patch);
    return NextResponse.json({ memory });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to update memory.' },
      { status: 400 }
    );
  }
}

export async function DELETE(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id')?.trim();
  if (!id) {
    return NextResponse.json({ error: 'Memory id is required.' }, { status: 400 });
  }

  const repo = getRepository();
  const ok = await deleteMemory(repo, auth.user.id, id);
  return NextResponse.json({ deleted: ok });
}
