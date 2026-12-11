import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRuntimeStatus } from '@/lib/config';
import { getRepository } from '@/lib/db';

const widgetSchema = z.object({
  id: z.enum(['priorities', 'study', 'study_todos', 'tasks', 'deadlines', 'projects', 'network', 'notes', 'quote']),
  label: z.string().min(1),
  visible: z.boolean(),
  order: z.number().int().min(0),
});

const updateProfileSchema = z.object({
  display_name: z.string().min(1).max(80).optional(),
  tagline: z.string().max(160).optional(),
  timezone: z.string().min(1).max(60).optional(),
  currency: z.string().min(3).max(6).optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(),
  default_focus_minutes: z.number().int().min(1).max(180).optional(),
  daily_study_goal_minutes: z.number().int().min(30).max(960).optional(),
  notifications_enabled: z.boolean().optional(),
  dashboard_widgets: z.array(widgetSchema).optional(),
  ai_provider: z.string().min(1).max(40).optional(),
  ai_model: z.string().min(1).max(100).optional(),
  ai_allowed_categories: z
    .array(
      z.enum([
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
      ])
    )
    .optional(),
});

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  return NextResponse.json({
    profile,
    runtime: getRuntimeStatus(),
  });
}

export async function PATCH(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = updateProfileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid profile update.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const updated = await repo.updateProfile(auth.user.id, parsed.data);
  return NextResponse.json({ profile: updated });
}
