import { savedAnswer } from '@/lib/briefings/manager';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import {
  AiBudgetExceededError,
  assertUserAiBudget,
  estimateTokenCount,
  recordModelUsageMetric,
} from '@/models/router';
import { getAiProvider } from '@/lib/ai/provider';
import { cleanTextForSpeech } from '@/lib/ai/speech-cleaner';
import { isAiConfigured } from '@/lib/config';
import { getRepository } from '@/lib/db';
import type { BriefingReport } from '@/lib/types';

const askSchema = z.object({
  reportId: z.string().trim().min(1).max(120),
  question: z.string().trim().min(1).max(600),
});

export function answerBriefingQuestionDeterministic(
  report: BriefingReport,
  question: string
): string {
  const q = question.toLowerCase();
  const s = report.sections;

  if (/\b(first|priority|priorities|start|focus|most important|top)\b/i.test(q)) {
    const topTitles = s.prioritiesAndTasks.topThree.map((t) => t.title).join(', ');
    return [
      report.recommended_first_priority,
      topTitles ? `Top listed priorities: ${topTitles}.` : '',
    ]
      .filter(Boolean)
      .join(' ');
  }

  if (/\b(calendar|schedule|meeting|meetings|event|events|conflict|free|slot|time)\b/i.test(q)) {
    const eventsText =
      s.calendarSummary.events.length > 0
        ? s.calendarSummary.events
            .map((e) => `${e.summary} (${e.timeLabel}, ${e.calendarName})`)
            .join('; ')
        : s.calendarSummary.headline;
    const conflictsText =
      s.calendarSummary.conflicts.length > 0
        ? `Conflicts: ${s.calendarSummary.conflicts.join('; ')}.`
        : 'No calendar conflicts were detected.';
    const freeText =
      s.calendarSummary.freeSlots.length > 0
        ? `Open windows: ${s.calendarSummary.freeSlots.slice(0, 3).join(', ')}.`
        : '';
    return [eventsText, conflictsText, freeText].filter(Boolean).join(' ');
  }

  if (/\b(study|jee|allen|revision|revisions|chapter|exam|session|hours|minutes)\b/i.test(q)) {
    return [
      `Recorded study today: ${s.studySummary.completedTodayMinutes} min across ${s.studySummary.sessionsRecordedCount} completed session${s.studySummary.sessionsRecordedCount === 1 ? '' : 's'} (target ${s.studySummary.targetMinutes} min).`,
      s.studySummary.dueRevisions.length > 0
        ? `Due revisions: ${s.studySummary.dueRevisions.map((r) => r.title).join(', ')}.`
        : 'No revisions due.',
      s.studySummary.studyTodosPending.length > 0
        ? `Pending study to-dos: ${s.studySummary.studyTodosPending.map((t) => t.title).join(', ')}.`
        : '',
    ]
      .filter(Boolean)
      .join(' ');
  }

  if (/\b(business|leadsense|lead|prospect|client|project|follow[- ]?up|contact)\b/i.test(q)) {
    return [
      s.businessSummary.businessTasks.length > 0
        ? `Business tasks: ${s.businessSummary.businessTasks.map((t) => t.title).join(', ')}.`
        : 'No open business tasks recorded in this report.',
      s.businessSummary.dueFollowUps.length > 0
        ? `Follow-ups due: ${s.businessSummary.dueFollowUps.map((f) => `${f.name}${f.company ? ` (${f.company})` : ''}`).join(', ')}.`
        : 'No due contact follow-ups.',
    ].join(' ');
  }

  if (/\b(gmail|email|emails|message|messages|inbox|unread)\b/i.test(q)) {
    if (!s.gmailHighlights.connected) {
      return s.gmailHighlights.statusNote;
    }
    return s.gmailHighlights.messages.length > 0
      ? `Unread Gmail messages: ${s.gmailHighlights.messages.map((m) => `${m.subject} (from ${m.from})`).join('; ')}.`
      : s.gmailHighlights.statusNote;
  }

  if (/\b(tomorrow|next day)\b/i.test(q) && s.tomorrowPreview) {
    return [
      `Tomorrow (${s.tomorrowPreview.date}): ${s.tomorrowPreview.events.length} calendar event${s.tomorrowPreview.events.length === 1 ? '' : 's'}`,
      s.tomorrowPreview.events.length > 0
        ? `(${s.tomorrowPreview.events.map((e) => `${e.summary} at ${e.timeLabel}`).join('; ')})`
        : '',
      `${s.tomorrowPreview.tasksDue.length} task${s.tomorrowPreview.tasksDue.length === 1 ? '' : 's'} due`,
      `and ${s.tomorrowPreview.revisionsDue.length} revision${s.tomorrowPreview.revisionsDue.length === 1 ? '' : 's'} due.`,
    ]
      .filter(Boolean)
      .join(' ');
  }

  if (/\b(overdue|attention|risk|miss|missed|pending)\b/i.test(q)) {
    return [
      s.prioritiesAndTasks.overdue.length > 0
        ? `Overdue tasks: ${s.prioritiesAndTasks.overdue.map((t) => `${t.title}${t.dueDate ? ` (${t.dueDate})` : ''}`).join(', ')}.`
        : 'No overdue tasks recorded in this report.',
      s.attentionAreas.length > 0 ? `Attention areas: ${s.attentionAreas.join(' ')}` : '',
    ]
      .filter(Boolean)
      .join(' ');
  }

  return `${report.summary_text}${report.sections.attentionAreas.length > 0 ? ` Attention areas: ${report.sections.attentionAreas.join(' ')}` : ''}`;
}

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = askSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Both reportId and question are required.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const report = await repo.getById(
    'briefing_reports',
    auth.user.id,
    parsed.data.reportId
  );
  if (!report) {
    return NextResponse.json(
      { error: 'Briefing report not found.' },
      { status: 404 }
    );
  }

  const grounded = savedAnswer(report,parsed.data.question);
  if (grounded) return NextResponse.json({answer:grounded,speechText:cleanTextForSpeech(grounded,{maxLength:1000}),usedAi:false});
  if (!isAiConfigured()) {
    const answer = answerBriefingQuestionDeterministic(
      report,
      parsed.data.question
    );
    return NextResponse.json({
      answer,
      speechText: cleanTextForSpeech(answer, { maxLength: 1000 }),
      usedAi: false,
      warning: null,
    });
  }

  try {
    assertUserAiBudget(auth.user.id);
    const provider = getAiProvider();
    const startedAt = Date.now();
    const messages = [
      {
        role: 'system' as const,
        content: [
          'You are ARC, the user’s private executive assistant.',
          'Answer the user’s question strictly using the saved ARC briefing report below.',
          'Rules:',
          '- NEVER invent events, tasks, completions, emails, or study minutes not present in the report.',
          '- Never claim a scheduled calendar event was attended or completed unless explicitly recorded.',
          '- Be direct, clear, concise, and avoid Markdown formatting.',
          '',
          `Report Title: ${report.title}`,
          `Report Date: ${report.report_date} (${report.timezone})`,
          `Recommended First Priority: ${report.recommended_first_priority}`,
          `Summary: ${report.summary_text}`,
          `Structured Data: ${JSON.stringify(report.sections)}`,
        ].join('\n'),
      },
      {
        role: 'user' as const,
        content: parsed.data.question,
      },
    ];
    const completion = await provider.complete({ temperature: 0.2, messages });
    const promptTok = estimateTokenCount(messages.map((m) => m.content).join('\n'));
    const completionTok = estimateTokenCount(completion.content);
    recordModelUsageMetric({
      userId: auth.user.id,
      timestamp: new Date().toISOString(),
      provider: 'groq',
      model: completion.model || 'groq',
      promptTokens: promptTok,
      completionTokens: completionTok,
      totalTokens: promptTok + completionTok,
      estimatedCostUsd: 0,
      latencyMs: Date.now() - startedAt,
    });

    const answer = completion.content.trim();
    if (!answer) {
      throw new Error('Empty AI answer');
    }

    return NextResponse.json({
      answer,
      speechText: cleanTextForSpeech(answer, { maxLength: 1200 }),
      usedAi: true,
      warning: null,
    });
  } catch (err) {
    const fallback = answerBriefingQuestionDeterministic(
      report,
      parsed.data.question
    );
    return NextResponse.json({
      answer: fallback,
      speechText: cleanTextForSpeech(fallback, { maxLength: 1000 }),
      usedAi: false,
      warning:
        err instanceof AiBudgetExceededError
          ? `${err.message} Answered directly from saved briefing records.`
          : 'AI provider unavailable; answered directly from saved briefing records.',
    });
  }
}
