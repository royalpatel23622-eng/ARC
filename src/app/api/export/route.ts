import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';

function toCsv(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const escape = (val: unknown) => {
    const s = typeof val === 'object' && val !== null ? JSON.stringify(val) : String(val ?? '');
    return `"${s.replace(/"/g, '""')}"`;
  };
  return [
    headers.join(','),
    ...rows.map((r) => headers.map((h) => escape(r[h])).join(',')),
  ].join('\n');
}

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const format = searchParams.get('format') || 'json';
  const entity = searchParams.get('entity') || 'tasks';

  const repo = getRepository();

  if (format === 'csv') {
    const csvTables = new Set([
      'tasks',
      'projects',
      'goals',
      'notes',
      'contacts',
      'transactions',
      'quotes',
      'study_sessions',
      'mock_tests',
    ]);
    if (!csvTables.has(entity)) {
      return NextResponse.json({ error: 'Unsupported CSV export entity.' }, { status: 400 });
    }
    const rows = await repo.list(
      entity as
        | 'tasks'
        | 'projects'
        | 'goals'
        | 'notes'
        | 'contacts'
        | 'transactions'
        | 'quotes'
        | 'study_sessions'
        | 'mock_tests',
      auth.user.id
    );
    const csv = toCsv(rows as unknown as Array<Record<string, unknown>>);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="arc-${entity}.csv"`,
      },
    });
  }

  const snapshot = await repo.exportAll(auth.user.id, auth.user.email);
  return new NextResponse(JSON.stringify(snapshot, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="arc-backup.json"',
    },
  });
}
