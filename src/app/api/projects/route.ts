import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { calculateProjectProgress } from '@/lib/domain/calculations';
import { PROJECT_WORKSPACE_STARTERS } from '@/lib/domain/presets';

const createProjectSchema = z.object({
  action: z.enum(['create', 'load_starters']).optional().default('create'),
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(2000).optional().default(''),
  category: z.string().max(80).optional().default('Venture'),
  status: z.enum(['planning', 'active', 'on_hold', 'completed', 'archived']).optional().default('active'),
  deadline: z.string().nullable().optional().default(null),
  color: z.string().max(20).optional().default('#2563EB'),
  risks_blockers: z.string().max(2000).optional().default(''),
  decisions_log: z.string().max(4000).optional().default(''),
});

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const [projects, milestones, tasks, documents, transactions] = await Promise.all([
    repo.list('projects', auth.user.id, { orderBy: 'created_at', ascending: false }),
    repo.list('milestones', auth.user.id, { orderBy: 'sort_order', ascending: true }),
    repo.list('tasks', auth.user.id),
    repo.list('project_documents', auth.user.id),
    repo.list('transactions', auth.user.id),
  ]);

  const enriched = projects.map((project) => {
    const projectTx = transactions.filter((t) => t.project_id === project.id);
    const totalIncome = projectTx
      .filter((t) => t.type === 'income')
      .reduce((s, t) => s + Number(t.amount), 0);
    const totalExpense = projectTx
      .filter((t) => t.type === 'expense')
      .reduce((s, t) => s + Number(t.amount), 0);
    return {
      ...project,
      progress: calculateProjectProgress(project, milestones, tasks),
      milestones: milestones.filter((m) => m.project_id === project.id),
      documents: documents.filter((d) => d.project_id === project.id),
      finance: { totalIncome, totalExpense },
    };
  });

  return NextResponse.json({ projects: enriched });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = createProjectSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid project input.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  if (parsed.data.action === 'load_starters') {
    const existing = await repo.list('projects', auth.user.id);
    const existingNames = new Set(existing.map((p) => p.name.toLowerCase()));
    const toCreate = PROJECT_WORKSPACE_STARTERS.filter(
      (s) => !existingNames.has(s.name.toLowerCase())
    );
    const created = await repo.insertMany(
      'projects',
      auth.user.id,
      toCreate.map((s) => ({
        name: s.name,
        description: s.description,
        category: s.category,
        status: 'active',
        deadline: null,
        color: s.color,
        risks_blockers: '',
        decisions_log: '',
      }))
    );
    return NextResponse.json({ created }, { status: 201 });
  }

  if (!parsed.data.name?.trim()) {
    return NextResponse.json({ error: 'Project name is required.' }, { status: 400 });
  }

  const created = await repo.insert('projects', auth.user.id, {
    name: parsed.data.name.trim(),
    description: parsed.data.description,
    category: parsed.data.category,
    status: parsed.data.status,
    deadline: parsed.data.deadline,
    color: parsed.data.color,
    risks_blockers: parsed.data.risks_blockers,
    decisions_log: parsed.data.decisions_log,
  });

  return NextResponse.json({ project: created }, { status: 201 });
}
