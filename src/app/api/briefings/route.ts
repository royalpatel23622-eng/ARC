import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { createRepositoryBriefingStore } from '@/lib/briefings/cron-store';
import { generateAndSaveBriefingReport } from '@/lib/briefings/generator';
import { getOrCreateNotificationPreferences } from '@/lib/push/web-push-service';

const generateSchema = z.object({
  reportType: z.enum(['morning', 'nightly']),
  reportDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const reportId = req.nextUrl.searchParams.get('reportId')?.trim() || '';
  const typeFilter = req.nextUrl.searchParams.get('type')?.trim() || '';

  const allReports = await repo.list('briefing_reports', auth.user.id, {
    orderBy: 'report_date',
    ascending: false,
  });

  const sorted = [...allReports].sort((a, b) => {
    const dCmp = b.report_date.localeCompare(a.report_date);
    if (dCmp !== 0) return dCmp;
    return b.updated_at.localeCompare(a.updated_at);
  });

  const reports =
    typeFilter === 'morning' || typeFilter === 'nightly'
      ? sorted.filter((r) => r.report_type === typeFilter)
      : sorted;

  let selectedReport = reports[0] || null;
  if (reportId) {
    const match = allReports.find((r) => r.id === reportId) || null;
    if (!match) {
      return NextResponse.json(
        { error: 'Briefing report not found.' },
        { status: 404 }
      );
    }
    selectedReport = match;
  }

  return NextResponse.json({
    selectedReport,
    reports: reports.slice(0, 30),
  });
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

  const parsed = generateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Specify reportType ("morning" or "nightly").' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const [profile, prefs] = await Promise.all([
    repo.getOrCreateProfile(auth.user.id, auth.user.email),
    getOrCreateNotificationPreferences(repo, auth.user.id),
  ]);

  const report = await generateAndSaveBriefingReport({
    store: createRepositoryBriefingStore(repo),
    userId: auth.user.id,
    profile,
    reportType: parsed.data.reportType,
    reportDate: parsed.data.reportDate,
    timeZone: prefs.timezone || profile.timezone || 'Asia/Kolkata',
    generatedBy: 'manual',
  });

  return NextResponse.json({ report }, { status: 201 });
}
