import { NextRequest, NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import {
  getOrCreateNotificationPreferences,
  updateNotificationPreferences,
} from '@/lib/push/web-push-service';

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const preferences = await getOrCreateNotificationPreferences(repo, auth.user.id);
  return NextResponse.json({ preferences });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  try {
    const repo = getRepository();
    const preferences = await updateNotificationPreferences(repo, auth.user.id, body);
    return NextResponse.json({ preferences });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Invalid notification preferences.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
