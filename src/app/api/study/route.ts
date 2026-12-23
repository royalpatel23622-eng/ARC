import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import {
  addDaysToDateOnly,
  calculateCompletedStudyMinutes,
  calculateMistakePatterns,
  calculateMockTestAnalytics,
  calculateNextRevisionSchedule,
  calculateSyllabusProgress,
  getTodayDateStr,
  getWeekBounds,
  partitionRevisions,
} from '@/lib/domain/calculations';
import {
  startStudySessionOnRepo,
  updateStudySessionOnRepo,
} from '@/lib/domain/focus-timer-service';
import { isStudyTask } from '@/lib/domain/study-tasks';
import { JEE_SUBJECT_PRESETS } from '@/lib/domain/presets';

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone);
  const week = getWeekBounds(todayStr);

  const [
    exams,
    subjects,
    chapters,
    topics,
    sessions,
    revisions,
    practiceQuestions,
    mistakes,
    mockTests,
    mockTestResults,
    flashcards,
    allNotes,
    allTasks,
  ] = await Promise.all([
    repo.list('exams', auth.user.id, { orderBy: 'created_at', ascending: false }),
    repo.list('subjects', auth.user.id, { orderBy: 'sort_order', ascending: true }),
    repo.list('chapters', auth.user.id, { orderBy: 'sort_order', ascending: true }),
    repo.list('topics', auth.user.id, { orderBy: 'created_at', ascending: true }),
    repo.list('study_sessions', auth.user.id, { orderBy: 'started_at', ascending: false }),
    repo.list('revisions', auth.user.id, { orderBy: 'due_date', ascending: true }),
    repo.list('practice_questions', auth.user.id, { orderBy: 'attempted_at', ascending: false }),
    repo.list('mistakes', auth.user.id, { orderBy: 'created_at', ascending: false }),
    repo.list('mock_tests', auth.user.id, { orderBy: 'test_date', ascending: false }),
    repo.list('mock_test_results', auth.user.id),
    repo.list('flashcards', auth.user.id, { orderBy: 'created_at', ascending: false }),
    repo.list('notes', auth.user.id, { orderBy: 'updated_at', ascending: false }),
    repo.list('tasks', auth.user.id, { orderBy: 'created_at', ascending: false }),
  ]);

  const studyTasks = allTasks.filter(isStudyTask);

  const studyNotes = allNotes.filter(
    (n) => n.record_type === 'study_note' || n.record_type === 'formula' || n.subject_id !== null
  );

  const syllabusProgress = calculateSyllabusProgress(subjects, chapters, topics);
  const todayStudyMinutes = calculateCompletedStudyMinutes(sessions, {
    fromDate: todayStr,
    toDate: todayStr,
    timeZone: profile.timezone,
  });
  const weekStudyMinutes = calculateCompletedStudyMinutes(sessions, {
    fromDate: week.start,
    toDate: week.end,
    timeZone: profile.timezone,
  });

  const dailyStudySeries = Array.from({ length: 7 }, (_, i) => {
    const d = addDaysToDateOnly(todayStr, i - 6);
    const actualMinutes = calculateCompletedStudyMinutes(sessions, {
      fromDate: d,
      toDate: d,
      timeZone: profile.timezone,
    });
    return {
      date: d,
      label: d.slice(5),
      actualMinutes,
      targetMinutes: profile.daily_study_goal_minutes,
    };
  });

  const revisionBuckets = partitionRevisions(revisions, todayStr);
  const mistakePatterns = calculateMistakePatterns(mistakes);
  const mockAnalytics = calculateMockTestAnalytics(mockTests, mockTestResults);

  return NextResponse.json({
    todayStr,
    profile,
    exams,
    subjects,
    chapters,
    topics,
    sessions,
    revisions,
    practiceQuestions,
    mistakes,
    mockTests,
    mockTestResults,
    flashcards,
    studyNotes,
    studyTasks,
    analytics: {
      syllabusProgress,
      todayStudyMinutes,
      weekStudyMinutes,
      dailyStudySeries,
      revisionBuckets,
      mistakePatterns,
      mockAnalytics,
    },
  });
}

const studyActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create_exam'),
    name: z.string().min(1).max(120),
    preset_type: z.string().optional().default('custom'),
    exam_date: z.string().nullable().optional().default(null),
    target_score: z.number().nullable().optional().default(null),
    max_score: z.number().nullable().optional().default(null),
    notes: z.string().optional().default(''),
  }),
  z.object({
    action: z.literal('update_exam'),
    id: z.string().min(1),
    name: z.string().min(1).max(120).optional(),
    exam_date: z.string().nullable().optional(),
    target_score: z.number().nullable().optional(),
    max_score: z.number().nullable().optional(),
    is_active: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('load_jee_presets'),
    preset: z.enum(['jee_main', 'jee_advanced', 'pcm_subjects']),
  }),
  z.object({
    action: z.literal('create_subject'),
    name: z.string().min(1).max(100),
    code: z.string().max(12).optional().default(''),
    color: z.string().max(20).optional().default('#FF6D1F'),
    target_hours: z.number().positive().optional().default(100),
    exam_id: z.string().nullable().optional().default(null),
  }),
  z.object({
    action: z.literal('create_chapter'),
    subject_id: z.string().min(1),
    name: z.string().min(1).max(180),
    notes: z.string().optional().default(''),
  }),
  z.object({
    action: z.literal('update_chapter'),
    id: z.string().min(1),
    status: z.enum(['not_started', 'in_progress', 'completed', 'needs_revision', 'skipped']).optional(),
    confidence: z.number().int().min(1).max(5).optional(),
    notes: z.string().optional(),
  }),
  z.object({
    action: z.literal('create_topic'),
    chapter_id: z.string().min(1),
    subject_id: z.string().min(1),
    name: z.string().min(1).max(180),
  }),
  z.object({
    action: z.literal('update_topic'),
    id: z.string().min(1),
    status: z.enum(['not_started', 'in_progress', 'completed', 'needs_revision', 'skipped']).optional(),
    confidence: z.number().int().min(1).max(5).optional(),
    notes: z.string().optional(),
  }),
  z.object({
    action: z.literal('start_session'),
    subject_id: z.string().nullable().optional().default(null),
    chapter_id: z.string().nullable().optional().default(null),
    topic_id: z.string().nullable().optional().default(null),
    task_id: z.string().nullable().optional().default(null),
    mode: z.enum(['focus', 'pomodoro']).optional().default('focus'),
    planned_minutes: z.number().int().min(1).max(180),
    notes: z.string().optional().default(''),
  }),
  z.object({
    action: z.literal('update_session'),
    id: z.string().min(1),
    status: z.enum(['active', 'paused', 'completed', 'abandoned']),
    actual_minutes: z.number().int().min(0).max(600),
    notes: z.string().optional(),
    end_at_ms: z.number().nullable().optional(),
    paused_remaining_seconds: z.number().int().min(0).max(10800).optional(),
    paused_elapsed_seconds: z.number().int().min(0).max(10800).optional(),
  }),
  z.object({
    action: z.literal('create_revision'),
    title: z.string().min(1).max(200),
    subject_id: z.string().nullable().optional().default(null),
    chapter_id: z.string().nullable().optional().default(null),
    topic_id: z.string().nullable().optional().default(null),
    due_date: z.string().min(8),
    custom_intervals: z.array(z.number().int().min(1).max(365)).optional().default([1, 3, 7, 14, 30]),
    confidence_before: z.number().int().min(1).max(5).optional().default(2),
  }),
  z.object({
    action: z.literal('complete_revision'),
    id: z.string().min(1),
    confidence_after: z.number().int().min(1).max(5),
    schedule_next: z.boolean().optional().default(true),
  }),
  z.object({
    action: z.literal('postpone_revision'),
    id: z.string().min(1),
    new_due_date: z.string().min(8),
  }),
  z.object({
    action: z.literal('log_practice_and_mistake'),
    subject_id: z.string().nullable().optional().default(null),
    chapter_id: z.string().nullable().optional().default(null),
    topic_id: z.string().nullable().optional().default(null),
    source: z.string().max(140).optional().default(''),
    question_text: z.string().min(1).max(2000),
    difficulty: z.enum(['easy', 'medium', 'hard']).optional().default('medium'),
    result: z.enum(['correct', 'incorrect', 'unattempted']),
    time_spent_seconds: z.number().int().nonnegative().nullable().optional().default(null),
    mistake_reason: z
      .enum(['conceptual_gap', 'calculation_error', 'misread_question', 'silly_mistake', 'time_management'])
      .optional(),
    user_explanation: z.string().max(2000).optional().default(''),
    correct_concept: z.string().max(2000).optional().default(''),
  }),
  z.object({
    action: z.literal('retest_mistake'),
    id: z.string().min(1),
    passed: z.boolean(),
  }),
  z.object({
    action: z.literal('create_mock_test'),
    exam_id: z.string().nullable().optional().default(null),
    name: z.string().min(1).max(160),
    test_date: z.string().min(8),
    max_marks: z.number().positive(),
    total_marks: z.number().min(0),
    total_questions: z.number().int().positive().nullable().optional().default(null),
    attempted_questions: z.number().int().nonnegative().nullable().optional().default(null),
    correct_answers: z.number().int().nonnegative().nullable().optional().default(null),
    incorrect_answers: z.number().int().nonnegative().nullable().optional().default(null),
    duration_minutes: z.number().int().positive().nullable().optional().default(null),
    time_used_minutes: z.number().int().nonnegative().nullable().optional().default(null),
    notes: z.string().max(2000).optional().default(''),
    subject_results: z
      .array(
        z.object({
          subject_id: z.string().nullable().optional().default(null),
          subject_name: z.string().min(1),
          marks_obtained: z.number().min(0),
          max_marks: z.number().positive(),
          attempted: z.number().int().nonnegative().nullable().optional().default(null),
          correct: z.number().int().nonnegative().nullable().optional().default(null),
          incorrect: z.number().int().nonnegative().nullable().optional().default(null),
          weak_topics: z.array(z.string()).optional().default([]),
        })
      )
      .optional()
      .default([]),
  }),
  z.object({
    action: z.literal('create_flashcard'),
    subject_id: z.string().nullable().optional().default(null),
    chapter_id: z.string().nullable().optional().default(null),
    topic_id: z.string().nullable().optional().default(null),
    front: z.string().min(1).max(1000),
    back: z.string().min(1).max(2000),
    formula: z.string().max(500).optional().default(''),
  }),
  z.object({
    action: z.literal('review_flashcard'),
    id: z.string().min(1),
    confidence: z.number().int().min(1).max(5),
  }),
]);

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = studyActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid study action payload.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone);
  const data = parsed.data;

  switch (data.action) {
    case 'create_exam': {
      const created = await repo.insert('exams', auth.user.id, {
        name: data.name.trim(),
        preset_type: data.preset_type,
        exam_date: data.exam_date,
        target_score: data.target_score,
        max_score: data.max_score,
        notes: data.notes,
        is_active: true,
      });
      return NextResponse.json({ exam: created }, { status: 201 });
    }

    case 'update_exam': {
      const { id, action: _a, ...patch } = data;
      void _a;
      const updated = await repo.update('exams', auth.user.id, id, patch);
      if (!updated) return NextResponse.json({ error: 'Exam not found.' }, { status: 404 });
      return NextResponse.json({ exam: updated });
    }

    case 'load_jee_presets': {
      if (data.preset === 'jee_main' || data.preset === 'jee_advanced') {
        const isAdv = data.preset === 'jee_advanced';
        const created = await repo.insert('exams', auth.user.id, {
          name: isAdv ? 'JEE Advanced' : 'JEE Main',
          preset_type: data.preset,
          exam_date: null,
          target_score: isAdv ? 220 : 250,
          max_score: isAdv ? 360 : 300,
          notes: 'Set your official target exam date in Exam Settings.',
          is_active: true,
        });
        return NextResponse.json({ exam: created }, { status: 201 });
      }
      const existingSubjects = await repo.list('subjects', auth.user.id);
      const existingNames = new Set(existingSubjects.map((s) => s.name.toLowerCase()));
      const createdSubjects = [];
      for (let i = 0; i < JEE_SUBJECT_PRESETS.length; i++) {
        const p = JEE_SUBJECT_PRESETS[i];
        if (existingNames.has(p.name.toLowerCase())) continue;
        const subj = await repo.insert('subjects', auth.user.id, {
          name: p.name,
          code: p.code,
          color: p.color,
          target_hours: p.target_hours,
          exam_id: null,
          sort_order: existingSubjects.length + i,
        });
        await repo.insertMany(
          'chapters',
          auth.user.id,
          p.chapters.map((ch, idx) => ({
            subject_id: subj.id,
            name: ch.name,
            status: 'not_started',
            confidence: 2,
            last_studied_at: null,
            notes: '',
            sort_order: idx,
          }))
        );
        createdSubjects.push(subj);
      }
      return NextResponse.json({ subjects: createdSubjects }, { status: 201 });
    }

    case 'create_subject': {
      const existing = await repo.list('subjects', auth.user.id);
      const created = await repo.insert('subjects', auth.user.id, {
        name: data.name.trim(),
        code: data.code.trim().toUpperCase(),
        color: data.color,
        target_hours: data.target_hours,
        exam_id: data.exam_id,
        sort_order: existing.length,
      });
      return NextResponse.json({ subject: created }, { status: 201 });
    }

    case 'create_chapter': {
      const existing = await repo.list('chapters', auth.user.id, {
        eq: { subject_id: data.subject_id },
      });
      const created = await repo.insert('chapters', auth.user.id, {
        subject_id: data.subject_id,
        name: data.name.trim(),
        status: 'not_started',
        confidence: 2,
        last_studied_at: null,
        notes: data.notes,
        sort_order: existing.length,
      });
      return NextResponse.json({ chapter: created }, { status: 201 });
    }

    case 'update_chapter': {
      const patch: Record<string, unknown> = {};
      if (data.status !== undefined) {
        patch.status = data.status;
        if (data.status !== 'not_started') {
          patch.last_studied_at = new Date().toISOString();
        }
      }
      if (data.confidence !== undefined) patch.confidence = data.confidence;
      if (data.notes !== undefined) patch.notes = data.notes;
      const updated = await repo.update('chapters', auth.user.id, data.id, patch);
      if (!updated) return NextResponse.json({ error: 'Chapter not found.' }, { status: 404 });
      return NextResponse.json({ chapter: updated });
    }

    case 'create_topic': {
      const created = await repo.insert('topics', auth.user.id, {
        chapter_id: data.chapter_id,
        subject_id: data.subject_id,
        name: data.name.trim(),
        status: 'not_started',
        confidence: 2,
        last_studied_at: null,
        notes: '',
      });
      return NextResponse.json({ topic: created }, { status: 201 });
    }

    case 'update_topic': {
      const patch: Record<string, unknown> = {};
      if (data.status !== undefined) {
        patch.status = data.status;
        if (data.status !== 'not_started') patch.last_studied_at = new Date().toISOString();
      }
      if (data.confidence !== undefined) patch.confidence = data.confidence;
      if (data.notes !== undefined) patch.notes = data.notes;
      const updated = await repo.update('topics', auth.user.id, data.id, patch);
      if (!updated) return NextResponse.json({ error: 'Topic not found.' }, { status: 404 });
      return NextResponse.json({ topic: updated });
    }

    case 'start_session': {
      const outcome = await startStudySessionOnRepo(repo, auth.user.id, data);
      if (outcome.status >= 400) {
        return NextResponse.json(
          { error: outcome.error, existingSession: outcome.existingSession },
          { status: outcome.status }
        );
      }
      return NextResponse.json({ session: outcome.session }, { status: outcome.status });
    }

    case 'update_session': {
      const outcome = await updateStudySessionOnRepo(repo, auth.user.id, data);
      if (outcome.status >= 400) {
        return NextResponse.json(
          { error: outcome.error, session: outcome.session },
          { status: outcome.status }
        );
      }
      return NextResponse.json({
        session: outcome.session,
        alreadyCompleted: outcome.alreadyCompleted,
        alreadyAbandoned: outcome.alreadyAbandoned,
      });
    }

    case 'create_revision': {
      const created = await repo.insert('revisions', auth.user.id, {
        title: data.title.trim(),
        subject_id: data.subject_id,
        chapter_id: data.chapter_id,
        topic_id: data.topic_id,
        interval_days: data.custom_intervals[0] || 1,
        custom_intervals: data.custom_intervals,
        due_date: data.due_date,
        status: 'pending',
        confidence_before: data.confidence_before,
        confidence_after: null,
        revision_count: 0,
        last_revised_at: null,
      });
      return NextResponse.json({ revision: created }, { status: 201 });
    }

    case 'complete_revision': {
      const existing = await repo.getById('revisions', auth.user.id, data.id);
      if (!existing) return NextResponse.json({ error: 'Revision not found.' }, { status: 404 });

      const nextCount = existing.revision_count + 1;
      const updated = await repo.update('revisions', auth.user.id, data.id, {
        status: 'completed',
        confidence_after: data.confidence_after,
        revision_count: nextCount,
        last_revised_at: new Date().toISOString(),
      });

      let nextRevision = null;
      if (data.schedule_next) {
        const next = calculateNextRevisionSchedule(
          todayStr,
          nextCount,
          existing.custom_intervals
        );
        nextRevision = await repo.insert('revisions', auth.user.id, {
          title: existing.title,
          subject_id: existing.subject_id,
          chapter_id: existing.chapter_id,
          topic_id: existing.topic_id,
          interval_days: next.nextIntervalDays,
          custom_intervals: existing.custom_intervals,
          due_date: next.nextDueDate,
          status: 'pending',
          confidence_before: data.confidence_after,
          confidence_after: null,
          revision_count: nextCount,
          last_revised_at: new Date().toISOString(),
        });
      }

      return NextResponse.json({ revision: updated, nextRevision });
    }

    case 'postpone_revision': {
      const updated = await repo.update('revisions', auth.user.id, data.id, {
        status: 'postponed',
        due_date: data.new_due_date,
      });
      if (!updated) return NextResponse.json({ error: 'Revision not found.' }, { status: 404 });
      return NextResponse.json({ revision: updated });
    }

    case 'log_practice_and_mistake': {
      const question = await repo.insert('practice_questions', auth.user.id, {
        subject_id: data.subject_id,
        chapter_id: data.chapter_id,
        topic_id: data.topic_id,
        source: data.source,
        question_text: data.question_text.trim(),
        difficulty: data.difficulty,
        result: data.result,
        time_spent_seconds: data.time_spent_seconds,
        attempted_at: new Date().toISOString(),
      });

      let mistake = null;
      if (data.result === 'incorrect' && data.mistake_reason) {
        mistake = await repo.insert('mistakes', auth.user.id, {
          question_id: question.id,
          subject_id: data.subject_id,
          chapter_id: data.chapter_id,
          topic_id: data.topic_id,
          source: data.source,
          question_summary: data.question_text.trim().slice(0, 240),
          reason: data.mistake_reason,
          user_explanation: data.user_explanation,
          correct_concept: data.correct_concept,
          retested: false,
          retest_passed: null,
        });
      }

      return NextResponse.json({ question, mistake }, { status: 201 });
    }

    case 'retest_mistake': {
      const updated = await repo.update('mistakes', auth.user.id, data.id, {
        retested: true,
        retest_passed: data.passed,
      });
      if (!updated) return NextResponse.json({ error: 'Mistake not found.' }, { status: 404 });
      return NextResponse.json({ mistake: updated });
    }

    case 'create_mock_test': {
      if (data.total_marks > data.max_marks) {
        return NextResponse.json(
          { error: 'Total marks cannot exceed maximum marks.' },
          { status: 400 }
        );
      }
      const test = await repo.insert('mock_tests', auth.user.id, {
        exam_id: data.exam_id,
        name: data.name.trim(),
        test_date: data.test_date,
        max_marks: data.max_marks,
        total_marks: data.total_marks,
        total_questions: data.total_questions,
        attempted_questions: data.attempted_questions,
        correct_answers: data.correct_answers,
        incorrect_answers: data.incorrect_answers,
        duration_minutes: data.duration_minutes,
        time_used_minutes: data.time_used_minutes,
        notes: data.notes,
      });

      const results = await repo.insertMany(
        'mock_test_results',
        auth.user.id,
        data.subject_results.map((r) => ({
          mock_test_id: test.id,
          subject_id: r.subject_id,
          subject_name: r.subject_name,
          marks_obtained: r.marks_obtained,
          max_marks: r.max_marks,
          attempted: r.attempted,
          correct: r.correct,
          incorrect: r.incorrect,
          weak_topics: r.weak_topics,
        }))
      );

      return NextResponse.json({ mockTest: test, results }, { status: 201 });
    }

    case 'create_flashcard': {
      const card = await repo.insert('flashcards', auth.user.id, {
        subject_id: data.subject_id,
        chapter_id: data.chapter_id,
        topic_id: data.topic_id,
        front: data.front.trim(),
        back: data.back.trim(),
        formula: data.formula.trim(),
        confidence: 2,
        last_reviewed_at: null,
        next_review_date: todayStr,
      });
      return NextResponse.json({ flashcard: card }, { status: 201 });
    }

    case 'review_flashcard': {
      const days = data.confidence >= 4 ? 7 : data.confidence === 3 ? 3 : 1;
      const updated = await repo.update('flashcards', auth.user.id, data.id, {
        confidence: data.confidence,
        last_reviewed_at: new Date().toISOString(),
        next_review_date: addDaysToDateOnly(todayStr, days),
      });
      if (!updated) return NextResponse.json({ error: 'Flashcard not found.' }, { status: 404 });
      return NextResponse.json({ flashcard: updated });
    }
  }
}

export async function DELETE(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const entity = searchParams.get('entity');
  const id = searchParams.get('id');
  const allowed = new Set([
    'exams',
    'subjects',
    'chapters',
    'topics',
    'study_sessions',
    'revisions',
    'mistakes',
    'mock_tests',
    'flashcards',
  ]);
  if (!entity || !id || !allowed.has(entity)) {
    return NextResponse.json({ error: 'Invalid delete target.' }, { status: 400 });
  }

  const repo = getRepository();
  const ok = await repo.remove(
    entity as
      | 'exams'
      | 'subjects'
      | 'chapters'
      | 'topics'
      | 'study_sessions'
      | 'revisions'
      | 'mistakes'
      | 'mock_tests'
      | 'flashcards',
    auth.user.id,
    id
  );
  if (!ok) return NextResponse.json({ error: 'Record not found.' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
