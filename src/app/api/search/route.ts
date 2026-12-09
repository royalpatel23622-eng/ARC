import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';

export interface SearchResultItem {
  id: string;
  module: string;
  title: string;
  subtitle: string;
  href: string;
}

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const q = searchParams.get('q')?.trim().toLowerCase() || '';
  if (!q) {
    return NextResponse.json({ results: [] });
  }

  const repo = getRepository();
  const [tasks, projects, goals, notes, contacts, contentItems, chapters, mistakes, quotes] =
    await Promise.all([
      repo.list('tasks', auth.user.id),
      repo.list('projects', auth.user.id),
      repo.list('goals', auth.user.id),
      repo.list('notes', auth.user.id),
      repo.list('contacts', auth.user.id),
      repo.list('content_items', auth.user.id),
      repo.list('chapters', auth.user.id),
      repo.list('mistakes', auth.user.id),
      repo.list('quotes', auth.user.id),
    ]);

  const results: SearchResultItem[] = [];

  for (const t of tasks) {
    if (t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)) {
      results.push({
        id: t.id,
        module: 'Task',
        title: t.title,
        subtitle: `${t.priority} · ${t.status}${t.due_date ? ` · due ${t.due_date}` : ''}`,
        href: '/plan',
      });
    }
  }

  for (const p of projects) {
    if (p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q)) {
      results.push({
        id: p.id,
        module: 'Project',
        title: p.name,
        subtitle: `${p.category} · ${p.status}`,
        href: '/plan?tab=projects',
      });
    }
  }

  for (const g of goals) {
    if (g.title.toLowerCase().includes(q) || g.description.toLowerCase().includes(q)) {
      results.push({
        id: g.id,
        module: 'Goal',
        title: g.title,
        subtitle: `${g.category} · ${g.status}`,
        href: '/plan?tab=goals',
      });
    }
  }

  for (const n of notes) {
    if (
      n.title.toLowerCase().includes(q) ||
      n.content.toLowerCase().includes(q) ||
      n.tags.some((tag) => tag.toLowerCase().includes(q))
    ) {
      results.push({
        id: n.id,
        module: 'Vault Note',
        title: n.title,
        subtitle: `${n.record_type} · ${n.folder}`,
        href: '/vault',
      });
    }
  }

  for (const c of contacts) {
    if (
      c.name.toLowerCase().includes(q) ||
      c.company.toLowerCase().includes(q) ||
      c.industry.toLowerCase().includes(q) ||
      c.personal_notes.toLowerCase().includes(q)
    ) {
      results.push({
        id: c.id,
        module: 'Contact',
        title: c.name,
        subtitle: `${c.designation ? `${c.designation} @ ` : ''}${c.company || c.category}`,
        href: '/network',
      });
    }
  }

  for (const e of contentItems) {
    if (
      e.title.toLowerCase().includes(q) ||
      e.guest_name.toLowerCase().includes(q) ||
      e.research_notes.toLowerCase().includes(q)
    ) {
      results.push({
        id: e.id,
        module: 'Content Studio',
        title: e.title,
        subtitle: `${e.series} · ${e.stage}`,
        href: '/content',
      });
    }
  }

  for (const ch of chapters) {
    if (ch.name.toLowerCase().includes(q) || ch.notes.toLowerCase().includes(q)) {
      results.push({
        id: ch.id,
        module: 'Syllabus Chapter',
        title: ch.name,
        subtitle: `Status: ${ch.status} · Confidence ${ch.confidence}/5`,
        href: '/study',
      });
    }
  }

  for (const m of mistakes) {
    if (
      m.question_summary.toLowerCase().includes(q) ||
      m.correct_concept.toLowerCase().includes(q)
    ) {
      results.push({
        id: m.id,
        module: 'Mistake Book',
        title: m.question_summary,
        subtitle: m.reason.replace(/_/g, ' '),
        href: '/study?tab=mistakes',
      });
    }
  }

  for (const qt of quotes) {
    if (qt.quote_text.toLowerCase().includes(q) || qt.author.toLowerCase().includes(q)) {
      results.push({
        id: qt.id,
        module: 'Quote',
        title: qt.quote_text,
        subtitle: `— ${qt.author}`,
        href: '/quotes',
      });
    }
  }

  return NextResponse.json({ results: results.slice(0, 40) });
}
