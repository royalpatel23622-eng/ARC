import {
  calculateCompletedStudyMinutes,
  calculateFinanceSummary,
  calculateMistakePatterns,
  calculateMockTestAnalytics,
  calculateProjectProgress,
  calculateSyllabusProgress,
  getTodayDateStr,
  partitionRevisions,
} from '@/lib/domain/calculations';
import type { ArcRepository } from '@/lib/db/repository';
import type { AiContextCategory, AiSourceReference, Profile } from '@/lib/types';

export interface RetrievedAiContext {
  allowedCategories: AiContextCategory[];
  blockedCategories: AiContextCategory[];
  contextSummaryText: string;
  sources: AiSourceReference[];
}

const ALL_CATEGORIES: AiContextCategory[] = [
  'tasks',
  'projects',
  'goals',
  'study',
  'notes',
  'contacts',
  'content',
  'journal',
  'finance',
  'quotes',
];

function scoreQueryMatch(text: string, queryTerms: string[]): number {
  if (queryTerms.length === 0) return 1;
  const lower = text.toLowerCase();
  let hits = 0;
  for (const term of queryTerms) {
    if (lower.includes(term)) hits += 1;
  }
  return hits;
}

export async function retrieveGroundedAiContext(
  repo: ArcRepository,
  userId: string,
  profile: Profile,
  userQuery: string
): Promise<RetrievedAiContext> {
  const allowed = new Set<AiContextCategory>(profile.ai_allowed_categories || []);
  const blockedCategories = ALL_CATEGORIES.filter((c) => !allowed.has(c));
  const todayStr = getTodayDateStr(profile.timezone);
  const terms = userQuery
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9]/g, ''))
    .filter((t) => t.length >= 3);

  const sections: string[] = [];
  const sources: AiSourceReference[] = [];

  sections.push(
    `User Profile: ${profile.display_name}, Timezone: ${profile.timezone}, Today: ${todayStr}, Currency: ${profile.currency}, Daily Study Target: ${profile.daily_study_goal_minutes} mins.`
  );

  if (allowed.has('tasks')) {
    const tasks = await repo.list('tasks', userId, { orderBy: 'created_at', ascending: false });
    const active = tasks.filter((t) => t.status !== 'done').slice(0, 25);
    const doneRecent = tasks.filter((t) => t.status === 'done').slice(0, 10);
    sections.push(
      `TASKS (${active.length} open shown, ${doneRecent.length} recently completed):\n` +
        (active.length === 0 && doneRecent.length === 0
          ? '- No tasks saved yet.'
          : [
              ...active.map(
                (t) =>
                  `- [id:${t.id}] [${t.priority.toUpperCase()}] ${t.title} (status:${t.status}, created:${t.created_at.slice(0, 10)}, due:${t.due_date || 'none'}, top3:${t.is_top_three})`
              ),
              ...doneRecent.map(
                (t) => `- [DONE id:${t.id}] ${t.title} (created:${t.created_at.slice(0, 10)}, completed:${t.completed_at?.slice(0, 10) || 'unknown'})`
              ),
            ].join('\n'))
    );
    active.slice(0, 5).forEach((t) => sources.push({ type: 'task', id: t.id, title: t.title }));
  }

  if (allowed.has('projects') || allowed.has('goals')) {
    const [projects, goals, milestones, tasks] = await Promise.all([
      repo.list('projects', userId),
      repo.list('goals', userId),
      repo.list('milestones', userId),
      repo.list('tasks', userId),
    ]);

    if (allowed.has('projects')) {
      sections.push(
        `PROJECTS (${projects.length}):\n` +
          (projects.length === 0
            ? '- No projects saved yet.'
            : projects
                .map((p) => {
                  const prog = calculateProjectProgress(p, milestones, tasks);
                  return `- [id:${p.id}] ${p.name} (${p.category}, status:${p.status}, deadline:${p.deadline || 'none'}, progress:${prog.percent}% | decisions:${p.decisions_log.slice(0, 140)} | risks:${p.risks_blockers.slice(0, 140)})`;
                })
                .join('\n'))
      );
      projects.slice(0, 4).forEach((p) => sources.push({ type: 'project', id: p.id, title: p.name }));
    }

    if (allowed.has('goals')) {
      sections.push(
        `GOALS (${goals.length}):\n` +
          (goals.length === 0
            ? '- No goals saved yet.'
            : goals
                .map((g) => `- [id:${g.id}] ${g.title} (status:${g.status}, target:${g.target_date || 'none'})`)
                .join('\n'))
      );
    }
  }

  if (allowed.has('study')) {
    const [exams, subjects, chapters, topics, sessions, revisions, mistakes, mockTests, mockResults] =
      await Promise.all([
        repo.list('exams', userId),
        repo.list('subjects', userId),
        repo.list('chapters', userId),
        repo.list('topics', userId),
        repo.list('study_sessions', userId),
        repo.list('revisions', userId),
        repo.list('mistakes', userId),
        repo.list('mock_tests', userId),
        repo.list('mock_test_results', userId),
      ]);

    const syllabus = calculateSyllabusProgress(subjects, chapters, topics);
    const todayMins = calculateCompletedStudyMinutes(sessions, {
      fromDate: todayStr,
      toDate: todayStr,
      timeZone: profile.timezone,
    });
    const revParts = partitionRevisions(revisions, todayStr);
    const mockAnalytics = calculateMockTestAnalytics(mockTests, mockResults);
    const mistakeStats = calculateMistakePatterns(mistakes);
    const needsRevisionChapters = chapters.filter(
      (c) => c.status === 'needs_revision' || c.confidence <= 2
    );

    sections.push(
      `STUDY CENTER:\n` +
        `- Active Exams: ${exams.filter((e) => e.is_active).map((e) => `${e.name} (${e.exam_date || 'no date'}, target:${e.target_score ?? 'n/a'})`).join('; ') || 'None'}\n` +
        `- Today Completed Study Time: ${todayMins} mins / ${profile.daily_study_goal_minutes} mins target\n` +
        `- Syllabus Overall: ${syllabus.overallPercent}% (${syllabus.completedCount}/${syllabus.totalCount})\n` +
        `- Subject Breakdown: ${syllabus.bySubject.map((s) => `${s.subjectName}: ${s.completionPercent}%`).join(', ') || 'None'}\n` +
        `- Chapters Needing Revision / Low Confidence: ${needsRevisionChapters.slice(0, 12).map((c) => `${c.name} (status:${c.status}, conf:${c.confidence}/5)`).join(', ') || 'None'}\n` +
        `- Due Revisions: ${revParts.overdue.length} overdue, ${revParts.dueToday.length} due today (${[...revParts.overdue, ...revParts.dueToday].slice(0, 8).map((r) => r.title).join(', ') || 'none'})\n` +
        `- Mock Tests (${mockAnalytics.progression.length} recorded, avg score: ${mockAnalytics.avgScorePercent ?? 'n/a'}%, avg accuracy: ${mockAnalytics.avgAccuracyPercent ?? 'n/a'}%): ${mockAnalytics.progression.slice(-5).map((m) => `${m.name} (${m.testDate}): ${m.totalMarks}/${m.maxMarks} (${m.scorePercent}%)`).join('; ') || 'None'}\n` +
        `- Mistakes (${mistakeStats.total} logged): top reason=${mistakeStats.topReason || 'none'}, retest pass rate=${mistakeStats.retestPassRate ?? 'n/a'}%`
    );
  }

  if (allowed.has('notes')) {
    const notes = await repo.list('notes', userId, { orderBy: 'updated_at', ascending: false });
    const scored = notes
      .map((n) => ({
        n,
        score: scoreQueryMatch(`${n.title} ${n.content} ${n.tags.join(' ')} ${n.record_type}`, terms),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 12);

    sections.push(
      `VAULT NOTES (${notes.length} total, top relevant shown):\n` +
        (scored.length === 0
          ? '- No notes saved yet.'
          : scored
              .map(
                ({ n }) =>
                  `- [id:${n.id}] (${n.record_type}) ${n.title}: ${n.content.slice(0, 220).replace(/\n/g, ' ')}`
              )
              .join('\n'))
    );
    scored.slice(0, 4).forEach(({ n }) => sources.push({ type: 'note', id: n.id, title: n.title }));
  }

  if (allowed.has('contacts')) {
    const contacts = await repo.list('contacts', userId);
    const followUps = contacts.filter(
      (c) => c.next_follow_up_date && c.next_follow_up_date <= todayStr
    );
    sections.push(
      `NETWORK CRM (${contacts.length} contacts, ${followUps.length} due/overdue follow-ups):\n` +
        (contacts.length === 0
          ? '- No contacts saved yet.'
          : contacts
              .slice(0, 15)
              .map(
                (c) =>
                  `- [id:${c.id}] ${c.name} (${c.designation || ''} @ ${c.company || 'n/a'}, cat:${c.category}, followUp:${c.next_follow_up_date || 'none'})`
              )
              .join('\n'))
    );
  }

  if (allowed.has('content')) {
    const items = await repo.list('content_items', userId);
    sections.push(
      `CONTENT STUDIO (${items.length} episodes/ideas):\n` +
        (items.length === 0
          ? '- No content items saved yet.'
          : items
              .slice(0, 12)
              .map(
                (i) =>
                  `- [id:${i.id}] ${i.title} (series:${i.series}, stage:${i.stage}, guest:${i.guest_name || 'n/a'}, record:${i.recording_date || 'tbd'})`
              )
              .join('\n'))
    );
  }

  if (allowed.has('journal')) {
    const entries = await repo.list('journal_entries', userId, {
      orderBy: 'entry_date',
      ascending: false,
    });
    sections.push(
      `JOURNAL & REVIEWS (${entries.length} entries, latest 5):\n` +
        (entries.length === 0
          ? '- No journal entries saved yet.'
          : entries
              .slice(0, 5)
              .map(
                (e) =>
                  `- [${e.entry_type} ${e.entry_date}] ${e.title || 'Untitled'}: ${e.content.slice(0, 160)}`
              )
              .join('\n'))
    );
  }

  if (allowed.has('finance')) {
    const [transactions, budgets] = await Promise.all([
      repo.list('transactions', userId),
      repo.list('finance_budgets', userId),
    ]);
    const currentMonth = todayStr.slice(0, 7);
    const summary = calculateFinanceSummary(transactions, budgets, currentMonth);
    sections.push(
      `FINANCE (${currentMonth}): Income=${summary.income} ${profile.currency}, Expense=${summary.expense} ${profile.currency}, Savings=${summary.savings}, Net=${summary.netCashflow}, Business Rev=${summary.businessRevenue}`
    );
  }

  if (allowed.has('quotes')) {
    const quotes = await repo.list('quotes', userId);
    sections.push(`QUOTES LIBRARY: ${quotes.length} saved quotes.`);
  }

  if (blockedCategories.length > 0) {
    sections.push(
      `PRIVACY SETTINGS: The user has NOT permitted sending these categories to external AI: ${blockedCategories.join(', ')}. Do not claim you inspected them.`
    );
  }

  return {
    allowedCategories: Array.from(allowed),
    blockedCategories,
    contextSummaryText: sections.join('\n\n'),
    sources,
  };
}
