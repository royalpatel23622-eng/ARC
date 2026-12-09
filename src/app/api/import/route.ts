import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';

const importSchema = z.object({
  entity: z.enum(['tasks', 'notes', 'contacts', 'quotes', 'transactions']),
  records: z.array(z.record(z.string(), z.unknown())).min(1).max(500),
});

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = importSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid import payload.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const sanitized = parsed.data.records.map((r) => {
    const copy = { ...r };
    delete copy.id;
    delete copy.user_id;
    delete copy.created_at;
    delete copy.updated_at;
    return copy;
  });

  const inserted = await repo.insertMany(
    parsed.data.entity,
    auth.user.id,
    sanitized as never[]
  );
  return NextResponse.json({ importedCount: inserted.length }, { status: 201 });
}
