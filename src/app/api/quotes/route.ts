import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { QUOTE_CATEGORIES, VERIFIED_STARTER_QUOTES } from '@/lib/domain/presets';
import { ensureQuotesSeeded } from '@/lib/domain/quotes';

const CATEGORY_ENUM = z.enum(
  QUOTE_CATEGORIES as [typeof QUOTE_CATEGORIES[number], ...typeof QUOTE_CATEGORIES[number][]]
);

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const repo = getRepository();
    const quotes = await ensureQuotesSeeded(repo, auth.user.id);
    return NextResponse.json({ quotes });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load quotes.' },
      { status: 500 }
    );
  }
}

const createOrLoadSchema = z.object({
  action: z.enum(['create', 'load_verified_starter']).optional().default('create'),
  quote_text: z.string().min(1).max(1000).optional(),
  author: z.string().min(1).max(140).optional(),
  source: z.string().max(200).optional().default(''),
  category: CATEGORY_ENUM.optional().default('Ambition'),
  interpretation: z.string().max(1000).optional().default(''),
  tags: z.array(z.string()).optional().default([]),
  is_favorite: z.boolean().optional().default(false),
});

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = createOrLoadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid quote input.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  if (parsed.data.action === 'load_verified_starter') {
    const existing = await repo.list('quotes', auth.user.id);
    const existingTexts = new Set(existing.map((q) => q.quote_text.toLowerCase()));
    const toAdd = VERIFIED_STARTER_QUOTES.filter(
      (q) => !existingTexts.has(q.quote_text.toLowerCase())
    );
    const created = await repo.insertMany(
      'quotes',
      auth.user.id,
      toAdd.map((q) => ({
        ...q,
        is_favorite: false,
        is_verified: true,
      }))
    );
    return NextResponse.json({ created }, { status: 201 });
  }

  if (!parsed.data.quote_text?.trim() || !parsed.data.author?.trim()) {
    return NextResponse.json(
      { error: 'Quote text and attribution/author are required.' },
      { status: 400 }
    );
  }

  const created = await repo.insert('quotes', auth.user.id, {
    quote_text: parsed.data.quote_text.trim(),
    author: parsed.data.author.trim(),
    source: parsed.data.source.trim(),
    category: parsed.data.category,
    interpretation: parsed.data.interpretation.trim(),
    tags: parsed.data.tags,
    is_favorite: parsed.data.is_favorite,
    is_verified: true,
  });

  return NextResponse.json({ quote: created }, { status: 201 });
}

const patchQuoteSchema = z.object({
  id: z.string().min(1),
  quote_text: z.string().min(1).max(1000).optional(),
  author: z.string().min(1).max(140).optional(),
  source: z.string().max(200).optional(),
  category: CATEGORY_ENUM.optional(),
  interpretation: z.string().max(1000).optional(),
  is_favorite: z.boolean().optional(),
});

export async function PATCH(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = patchQuoteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid quote update.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const { id, ...patch } = parsed.data;
  const updated = await repo.update('quotes', auth.user.id, id, patch);
  if (!updated) return NextResponse.json({ error: 'Quote not found.' }, { status: 404 });
  return NextResponse.json({ quote: updated });
}

export async function DELETE(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'id is required.' }, { status: 400 });

  const repo = getRepository();
  const ok = await repo.remove('quotes', auth.user.id, id);
  if (!ok) return NextResponse.json({ error: 'Quote not found.' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
