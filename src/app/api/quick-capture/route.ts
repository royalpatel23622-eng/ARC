import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { findDuplicateTask, getTodayDateStr } from '@/lib/domain/calculations';
import { extractIdeaDraftFromText } from '@/lib/domain/idea-incubator';
import { QUOTE_CATEGORIES } from '@/lib/domain/presets';

const quickCaptureSchema = z.object({
  kind: z.enum(['task', 'note', 'expense', 'income', 'contact', 'quote', 'idea']),
  title: z.string().min(1, 'Title or text is required').max(300),
  details: z.string().max(4000).optional().default(''),
  due_date: z.string().nullable().optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  amount: z.number().nonnegative().optional(),
  category: z.string().max(80).optional(),
  author: z.string().max(120).optional(),
  source: z.string().max(160).optional(),
  company: z.string().max(120).optional(),
});

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = quickCaptureSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid quick capture input.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone);
  const d = parsed.data;

  if (d.kind === 'idea') {
    const raw = d.details ? `${d.title.trim()}. ${d.details.trim()}` : d.title.trim();
    const draft = extractIdeaDraftFromText(raw);
    const created = await repo.insert('startup_ideas', auth.user.id, {
      title: d.title.trim() || draft.title,
      original_idea: raw,
      summary: d.details?.trim() || draft.summary,
      category: d.category?.trim() || draft.category,
      stage: 'captured',
      problem_statement: '',
      proposed_solution: '',
      target_audience: '',
      market_research: '',
      competitor_analysis: '',
      unique_value_prop: '',
      business_model: '',
      technical_requirements: '',
      estimated_resources: '',
      estimated_cost: null,
      estimated_hours: null,
      risks_assumptions: '',
      mvp_scope: '',
      experiments: [],
      feedback: [],
      decision_history: [],
      evaluation_weights: null,
      score_overrides: null,
      linked_task_ids: [],
      linked_document_urls: [],
      converted_project_id: null,
      priority_override: null,
      capture_source: 'quick_capture',
    });
    return NextResponse.json({ kind: 'idea', item: created }, { status: 201 });
  }

  if (d.kind === 'task') {
    const existing = await repo.list('tasks', auth.user.id);
    const dueDate = d.due_date === undefined ? todayStr : d.due_date;
    const duplicate = findDuplicateTask(existing, d.title, dueDate);
    if (duplicate) {
      return NextResponse.json(
        { error: `An open task "${duplicate.title}" already exists for that date.` },
        { status: 409 }
      );
    }
    const created = await repo.insert('tasks', auth.user.id, {
      title: d.title.trim(),
      description: d.details,
      status: 'todo',
      priority: d.priority || 'medium',
      due_date: dueDate,
      start_date: null,
      is_top_three: false,
      project_id: null,
      goal_id: null,
      subject_id: null,
      chapter_id: null,
      topic_id: null,
      recurrence: 'none',
      reminder_at: null,
      estimated_minutes: null,
      actual_minutes: null,
      completed_at: null,
    });
    return NextResponse.json({ kind: 'task', item: created }, { status: 201 });
  }

  if (d.kind === 'note') {
    const created = await repo.insert('notes', auth.user.id, {
      title: d.title.trim(),
      content: d.details || d.title.trim(),
      record_type: 'general',
      folder: d.category || 'Inbox',
      tags: ['quick-capture'],
      is_pinned: false,
      url: '',
      project_id: null,
      contact_id: null,
      goal_id: null,
      subject_id: null,
      chapter_id: null,
      topic_id: null,
    });
    return NextResponse.json({ kind: 'note', item: created }, { status: 201 });
  }

  if (d.kind === 'expense' || d.kind === 'income') {
    if (typeof d.amount !== 'number' || d.amount <= 0) {
      return NextResponse.json({ error: 'Amount must be greater than 0.' }, { status: 400 });
    }
    const created = await repo.insert('transactions', auth.user.id, {
      type: d.kind,
      amount: d.amount,
      currency: profile.currency,
      category: d.category || 'General',
      description: d.title.trim(),
      transaction_date: d.due_date || todayStr,
      project_id: null,
      is_business: false,
    });
    return NextResponse.json({ kind: d.kind, item: created }, { status: 201 });
  }

  if (d.kind === 'contact') {
    const created = await repo.insert('contacts', auth.user.id, {
      name: d.title.trim(),
      photo_url: '',
      email: '',
      phone: '',
      company: d.company || '',
      designation: '',
      industry: '',
      location: '',
      linkedin_url: '',
      website_url: '',
      how_we_met: d.details,
      category: d.category || 'Founder',
      personal_notes: d.details,
      tags: [],
      last_interaction_at: null,
      next_follow_up_date: d.due_date || null,
      project_id: null,
    });
    return NextResponse.json({ kind: 'contact', item: created }, { status: 201 });
  }

  const quoteCategory =
    d.category && (QUOTE_CATEGORIES as readonly string[]).includes(d.category)
      ? (d.category as (typeof QUOTE_CATEGORIES)[number])
      : 'Ambition';

  const created = await repo.insert('quotes', auth.user.id, {
    quote_text: d.title.trim(),
    author: d.author || 'Personal Note',
    source: d.source || '',
    category: quoteCategory,
    interpretation: d.details,
    tags: [],
    is_favorite: false,
    is_verified: true,
  });
  return NextResponse.json({ kind: 'quote', item: created }, { status: 201 });
}
