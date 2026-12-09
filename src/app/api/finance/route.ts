import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import {
  calculateFinanceSummary,
  getTodayDateStr,
  roundCurrency,
} from '@/lib/domain/calculations';

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone);
  const month = searchParams.get('month') || todayStr.slice(0, 7);

  const [transactions, budgets, savingsGoals, projects] = await Promise.all([
    repo.list('transactions', auth.user.id, { orderBy: 'transaction_date', ascending: false }),
    repo.list('finance_budgets', auth.user.id),
    repo.list('savings_goals', auth.user.id, { orderBy: 'created_at', ascending: false }),
    repo.list('projects', auth.user.id),
  ]);

  const summary = calculateFinanceSummary(transactions, budgets, month);

  return NextResponse.json({
    currency: profile.currency,
    month,
    todayStr,
    summary,
    transactions,
    budgets,
    savingsGoals,
    projects,
  });
}

const financeActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create_transaction'),
    type: z.enum(['income', 'expense', 'savings']),
    amount: z.number().positive('Amount must be greater than 0'),
    currency: z.string().max(6).optional(),
    category: z.string().min(1).max(80),
    description: z.string().max(300).optional().default(''),
    transaction_date: z.string().min(8),
    project_id: z.string().nullable().optional().default(null),
    is_business: z.boolean().optional().default(false),
  }),
  z.object({
    action: z.literal('set_budget'),
    month: z.string().regex(/^\d{4}-\d{2}$/),
    category: z.string().min(1).max(80).default('Overall'),
    limit_amount: z.number().nonnegative(),
  }),
  z.object({
    action: z.literal('create_savings_goal'),
    name: z.string().min(1).max(140),
    target_amount: z.number().positive(),
    current_amount: z.number().nonnegative().optional().default(0),
    target_date: z.string().nullable().optional().default(null),
  }),
  z.object({
    action: z.literal('update_savings_goal'),
    id: z.string().min(1),
    current_amount: z.number().nonnegative(),
  }),
]);

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = financeActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid finance input.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const d = parsed.data;

  if (d.action === 'create_transaction') {
    const created = await repo.insert('transactions', auth.user.id, {
      type: d.type,
      amount: roundCurrency(d.amount),
      currency: d.currency || profile.currency,
      category: d.category.trim(),
      description: d.description.trim(),
      transaction_date: d.transaction_date,
      project_id: d.project_id,
      is_business: d.is_business,
    });
    return NextResponse.json({ transaction: created }, { status: 201 });
  }

  if (d.action === 'set_budget') {
    const existing = await repo.list('finance_budgets', auth.user.id, {
      eq: { month: d.month, category: d.category },
    });
    if (existing.length > 0) {
      const updated = await repo.update('finance_budgets', auth.user.id, existing[0].id, {
        limit_amount: roundCurrency(d.limit_amount),
      });
      return NextResponse.json({ budget: updated });
    }
    const created = await repo.insert('finance_budgets', auth.user.id, {
      month: d.month,
      category: d.category,
      limit_amount: roundCurrency(d.limit_amount),
      currency: profile.currency,
    });
    return NextResponse.json({ budget: created }, { status: 201 });
  }

  if (d.action === 'create_savings_goal') {
    const created = await repo.insert('savings_goals', auth.user.id, {
      name: d.name.trim(),
      target_amount: roundCurrency(d.target_amount),
      current_amount: roundCurrency(d.current_amount),
      currency: profile.currency,
      target_date: d.target_date,
    });
    return NextResponse.json({ savingsGoal: created }, { status: 201 });
  }

  const updated = await repo.update('savings_goals', auth.user.id, d.id, {
    current_amount: roundCurrency(d.current_amount),
  });
  if (!updated) return NextResponse.json({ error: 'Savings goal not found.' }, { status: 404 });
  return NextResponse.json({ savingsGoal: updated });
}

export async function DELETE(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const entity = searchParams.get('entity') || 'transactions';
  const id = searchParams.get('id');
  if (!id || !['transactions', 'finance_budgets', 'savings_goals'].includes(entity)) {
    return NextResponse.json({ error: 'Invalid delete target.' }, { status: 400 });
  }

  const repo = getRepository();
  const ok = await repo.remove(
    entity as 'transactions' | 'finance_budgets' | 'savings_goals',
    auth.user.id,
    id
  );
  if (!ok) return NextResponse.json({ error: 'Record not found.' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
