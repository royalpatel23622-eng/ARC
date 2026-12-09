import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';

const updateProjectSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(2000).optional(),
  category: z.string().max(80).optional(),
  status: z.enum(['planning', 'active', 'on_hold', 'completed', 'archived']).optional(),
  deadline: z.string().nullable().optional(),
  color: z.string().max(20).optional(),
  risks_blockers: z.string().max(2000).optional(),
  decisions_log: z.string().max(4000).optional(),
  add_document: z
    .object({
      name: z.string().min(1).max(200),
      url: z.string().max(1000).optional().default(''),
      mime_type: z.string().max(120).optional().default('link'),
    })
    .optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = updateProjectSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid project update.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const { add_document, ...patch } = parsed.data;
  if (add_document) {
    await repo.insert('project_documents', auth.user.id, {
      project_id: id,
      name: add_document.name.trim(),
      url: add_document.url,
      mime_type: add_document.mime_type,
      file_path: '',
      size_bytes: 0,
    });
  }

  const updated = await repo.update('projects', auth.user.id, id, patch);
  if (!updated) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }
  return NextResponse.json({ project: updated });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const repo = getRepository();
  const ok = await repo.remove('projects', auth.user.id, id);
  if (!ok) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
