import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { isSupabaseConfigured } from '@/lib/config';
import {
  deleteUserPushSubscription,
  getUserPushSubscriptionById,
  updateUserPushSubscription,
} from '@/lib/push/push-vault';
import { toSafePushSubscriptionDto } from '@/lib/push/web-push-service';

const idSchema = z.string().trim().min(1).max(120);

const patchSchema = z
  .object({
    deviceLabel: z.string().trim().min(1).max(80).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

function assertVaultReady(): NextResponse | null {
  if (isSupabaseConfigured() && !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    return NextResponse.json(
      {
        error:
          'SUPABASE_SERVICE_ROLE_KEY is required on the server for Web Push subscription management.',
      },
      { status: 503 }
    );
  }
  return null;
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const vaultErr = assertVaultReady();
  if (vaultErr) return vaultErr;

  const { id } = await context.params;
  if (!idSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid subscription ID.' }, { status: 400 });
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = patchSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid device update payload.' }, { status: 400 });
  }

  const existing = await getUserPushSubscriptionById(auth.user.id, id);
  if (!existing) {
    return NextResponse.json({ error: 'Device subscription not found.' }, { status: 404 });
  }

  const updated = await updateUserPushSubscription(auth.user.id, id, {
    device_label: parsed.data.deviceLabel ?? existing.device_label,
    is_active: parsed.data.isActive ?? existing.is_active,
  });

  if (!updated) {
    return NextResponse.json({ error: 'Device subscription not found.' }, { status: 404 });
  }

  return NextResponse.json({ subscription: toSafePushSubscriptionDto(updated) });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const vaultErr = assertVaultReady();
  if (vaultErr) return vaultErr;

  const { id } = await context.params;
  if (!idSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid subscription ID.' }, { status: 400 });
  }

  const deleted = await deleteUserPushSubscription(auth.user.id, id);
  if (!deleted) {
    return NextResponse.json({ error: 'Device subscription not found.' }, { status: 404 });
  }

  return NextResponse.json({ removed: true, id });
}
