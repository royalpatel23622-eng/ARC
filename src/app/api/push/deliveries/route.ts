import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { toSafeNotificationDeliveryDto } from '@/lib/push/web-push-service';

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const rows = await repo.list('notification_deliveries', auth.user.id, {
    orderBy: 'created_at',
    ascending: false,
  });

  return NextResponse.json({
    deliveries: rows.slice(0, 25).map(toSafeNotificationDeliveryDto),
  });
}
