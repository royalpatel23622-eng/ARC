import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { getTodayDateStr, partitionRevisions } from '@/lib/domain/calculations';

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const url = new URL(request.url);
  const limitRaw = url.searchParams.get('limit');
  const offsetRaw = url.searchParams.get('offset');
  const limit = limitRaw ? Math.min(200, Math.max(1, Number.parseInt(limitRaw, 10) || 50)) : null;
  const offset = offsetRaw ? Math.max(0, Number.parseInt(offsetRaw, 10) || 0) : 0;

  try {
    const repo = getRepository();
    const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
    const todayStr = getTodayDateStr(profile.timezone);

    const [tasks, revisions, contacts, saved] = await Promise.all([
      repo.list('tasks', auth.user.id),
      repo.list('revisions', auth.user.id),
      repo.list('contacts', auth.user.id),
      repo.list('notifications', auth.user.id, { orderBy: 'created_at', ascending: false }),
    ]);

    const computedReminders: Array<{
      id: string;
      title: string;
      body: string;
      category: string;
      link_url: string;
      is_read: boolean;
    }> = [];

    const overdueTasks = tasks.filter(
      (t) => t.status !== 'done' && t.due_date && t.due_date < todayStr
    );
    if (overdueTasks.length > 0) {
      computedReminders.push({
        id: 'rem-overdue-tasks',
        title: `${overdueTasks.length} overdue task${overdueTasks.length > 1 ? 's' : ''}`,
        body: overdueTasks.slice(0, 2).map((t) => t.title).join(', '),
        category: 'tasks',
        link_url: '/plan',
        is_read: false,
      });
    }

    const revParts = partitionRevisions(revisions, todayStr);
    const dueRevs = revParts.overdue.length + revParts.dueToday.length;
    if (dueRevs > 0) {
      computedReminders.push({
        id: 'rem-revisions',
        title: `${dueRevs} revision${dueRevs > 1 ? 's' : ''} due`,
        body: [...revParts.overdue, ...revParts.dueToday]
          .slice(0, 2)
          .map((r) => r.title)
          .join(', '),
        category: 'study',
        link_url: '/study?tab=revisions',
        is_read: false,
      });
    }

    const dueContacts = contacts.filter(
      (c) => c.next_follow_up_date && c.next_follow_up_date <= todayStr
    );
    if (dueContacts.length > 0) {
      computedReminders.push({
        id: 'rem-followups',
        title: `${dueContacts.length} follow-up${dueContacts.length > 1 ? 's' : ''} due`,
        body: dueContacts.slice(0, 2).map((c) => c.name).join(', '),
        category: 'network',
        link_url: '/network',
        is_read: false,
      });
    }

    const allReminders = [...computedReminders, ...saved];
    const page = limit !== null ? allReminders.slice(offset, offset + limit) : allReminders;

    return NextResponse.json({
      reminders: page,
      total: allReminders.length,
      limit,
      offset,
      hasMore: limit !== null ? offset + page.length < allReminders.length : false,
      unreadCount: computedReminders.length + saved.filter((n) => !n.is_read).length,
    });
  } catch (err) {
    console.warn('[ARC Notifications] upstream error:', err instanceof Error ? err.message.slice(0, 160) : err);
    return NextResponse.json(
      { error: 'Notifications temporarily unavailable (upstream retry needed).' },
      { status: 503 }
    );
  }
}

export async function PATCH(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = (await request.json().catch(() => ({}))) as { id?: string };
  if (!body.id) return NextResponse.json({ ok: true });

  const repo = getRepository();
  await repo.update('notifications', auth.user.id, body.id, { is_read: true });
  return NextResponse.json({ ok: true });
}
