import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { calculateHabitSummary, getTodayDateStr } from '@/lib/domain/calculations';

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone);

  const [habits, habitLogs, journalEntries] = await Promise.all([
    repo.list('habits', auth.user.id, { orderBy: 'created_at', ascending: true }),
    repo.list('habit_logs', auth.user.id),
    repo.list('journal_entries', auth.user.id, { orderBy: 'entry_date', ascending: false }),
  ]);

  const enrichedHabits = habits.map((habit) => ({
    ...habit,
    summary: calculateHabitSummary(habit, habitLogs, todayStr),
  }));

  return NextResponse.json({
    todayStr,
    habits: enrichedHabits,
    habitLogs,
    journalEntries,
  });
}

const personalActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create_habit'),
    name: z.string().min(1).max(140),
    description: z.string().max(500).optional().default(''),
    frequency: z.enum(['daily', 'weekdays', 'weekly', 'custom']).optional().default('daily'),
    target_per_week: z.number().int().min(1).max(7).optional().default(7),
    category: z.string().max(60).optional().default('Routine'),
  }),
  z.object({
    action: z.literal('toggle_habit_log'),
    habit_id: z.string().min(1),
    log_date: z.string().min(8),
  }),
  z.object({
    action: z.literal('create_journal_entry'),
    entry_type: z.enum(['daily', 'weekly_review', 'monthly_review']).optional().default('daily'),
    entry_date: z.string().min(8),
    title: z.string().max(200).optional().default(''),
    content: z.string().max(15000).optional().default(''),
    mood: z.string().max(40).optional().default(''),
    energy: z.number().int().min(1).max(5).nullable().optional().default(null),
    planned_summary: z.string().max(3000).optional().default(''),
    completed_summary: z.string().max(3000).optional().default(''),
    missed_summary: z.string().max(3000).optional().default(''),
    learned_summary: z.string().max(3000).optional().default(''),
    biggest_achievement: z.string().max(1000).optional().default(''),
    biggest_obstacle: z.string().max(1000).optional().default(''),
    next_week_priorities: z.array(z.string()).optional().default([]),
    skills_practiced: z.array(z.string()).optional().default([]),
  }),
]);

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = personalActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid personal development input.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const d = parsed.data;

  if (d.action === 'create_habit') {
    const created = await repo.insert('habits', auth.user.id, {
      name: d.name.trim(),
      description: d.description,
      frequency: d.frequency,
      target_per_week: d.target_per_week,
      category: d.category,
      is_active: true,
    });
    return NextResponse.json({ habit: created }, { status: 201 });
  }

  if (d.action === 'toggle_habit_log') {
    const logs = await repo.list('habit_logs', auth.user.id, {
      eq: { habit_id: d.habit_id, log_date: d.log_date },
    });
    if (logs.length > 0) {
      const existing = logs[0];
      const updated = await repo.update('habit_logs', auth.user.id, existing.id, {
        completed: !existing.completed,
      });
      return NextResponse.json({ log: updated });
    }
    const created = await repo.insert('habit_logs', auth.user.id, {
      habit_id: d.habit_id,
      log_date: d.log_date,
      completed: true,
      notes: '',
    });
    return NextResponse.json({ log: created }, { status: 201 });
  }

  const created = await repo.insert('journal_entries', auth.user.id, {
    entry_type: d.entry_type,
    entry_date: d.entry_date,
    title: d.title.trim(),
    content: d.content,
    mood: d.mood,
    energy: d.energy,
    planned_summary: d.planned_summary,
    completed_summary: d.completed_summary,
    missed_summary: d.missed_summary,
    learned_summary: d.learned_summary,
    biggest_achievement: d.biggest_achievement,
    biggest_obstacle: d.biggest_obstacle,
    next_week_priorities: d.next_week_priorities,
    skills_practiced: d.skills_practiced,
  });
  return NextResponse.json({ entry: created }, { status: 201 });
}

export async function DELETE(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const entity = searchParams.get('entity');
  const id = searchParams.get('id');
  if (!id || (entity !== 'habits' && entity !== 'journal_entries')) {
    return NextResponse.json({ error: 'Invalid delete target.' }, { status: 400 });
  }
  const repo = getRepository();
  const ok = await repo.remove(entity, auth.user.id, id);
  if (!ok) return NextResponse.json({ error: 'Record not found.' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
