import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { addDaysToDateOnly, getTodayDateStr } from '@/lib/domain/calculations';
import {
  answerProductivityQuestion,
  buildProductivityCommandSnapshot,
  createDefaultTrackingSettings,
} from '@/lib/domain/productivity-intelligence';
import { getAgentPreferencesSafe } from '@/guard/guard-engine';
import { routeAndCompleteModel } from '@/models/router';

const analyzeSchema = z.object({
  question: z.string().trim().min(2).max(600),
  range: z.enum(['1d', '7d', '30d', '90d']).optional().default('7d'),
  useAi: z.boolean().optional().default(true),
});

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = analyzeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid analyst question.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone);
  const daysBack = parsed.data.range === '90d' ? 89 : parsed.data.range === '30d' ? 29 : parsed.data.range === '1d' ? 0 : 6;
  const fromDate = addDaysToDateOnly(todayStr, -daysBack);

  const [activityEvents, studySessions, tasks, projects, goals, milestones, calendarEvents, settingsRows] =
    await Promise.all([
      repo.list('activity_events', auth.user.id).catch(() => []),
      repo.list('study_sessions', auth.user.id),
      repo.list('tasks', auth.user.id),
      repo.list('projects', auth.user.id),
      repo.list('goals', auth.user.id),
      repo.list('milestones', auth.user.id),
      repo.list('google_calendar_events', auth.user.id).catch(() => []),
      repo.list('activity_tracking_settings', auth.user.id).catch(() => []),
    ]);

  const settings = settingsRows[0] || createDefaultTrackingSettings(auth.user.id);
  const snapshot = buildProductivityCommandSnapshot({
    activityEvents,
    studySessions,
    tasks,
    projects,
    goals,
    milestones,
    calendarEvents,
    dailyStudyGoalMinutes: profile.daily_study_goal_minutes || 180,
    timeZone: profile.timezone,
    todayStr,
    fromDate,
    toDate: todayStr,
  });

  const deterministic = answerProductivityQuestion(parsed.data.question, snapshot);

  // Never send raw desktop activity to cloud models when local_only is enabled!
  if (!parsed.data.useAi || settings.local_only) {
    return NextResponse.json({
      ...deterministic,
      privacyNote: settings.local_only
        ? 'Local-only privacy mode is active — answered deterministically without sending desktop activity to cloud AI.'
        : undefined,
    });
  }

  try {
    const prefState = await getAgentPreferencesSafe(repo, auth.user.id);
    const contextSummary = JSON.stringify({
      range: snapshot.range,
      kpis: snapshot.kpis,
      projectAllocation: snapshot.projectAllocation.slice(0, 8),
      neglectedProjects: snapshot.neglectedProjects.slice(0, 5),
      tasksOverEstimate: snapshot.tasksOverEstimate.slice(0, 5),
      recommendations: snapshot.scheduleRecommendations,
      warnings: snapshot.workloadWarnings,
    });

    const aiRes = await routeAndCompleteModel({
      messages: [
        {
          role: 'system',
          content:
            'You are the ARC Productivity Analyst. Answer concisely using ONLY the verified aggregate JSON below. Cite exact numbers. Do not invent scores or hidden data. Never claim passive app activity equals completed outcomes.',
        },
        {
          role: 'user',
          content: `Question: ${parsed.data.question}\n\nVerified Aggregate Context:\n${contextSummary}`,
        },
      ],
      complexity: 'balanced',
      privacyMode: prefState.preferences.privacy_mode,
      preferredProvider: prefState.preferences.default_provider || 'groq',
      requireJson: false,
      maxTokens: 320,
      temperature: 0.2,
      timeoutMs: 12000,
    }, { userId: auth.user.id });

    return NextResponse.json({
      answer: aiRes.content.trim() || deterministic.answer,
      citations: [...deterministic.citations, `Model: ${aiRes.provider}/${aiRes.model}`],
      mode: 'ai_grounded',
    });
  } catch {
    return NextResponse.json(deterministic);
  }
}
