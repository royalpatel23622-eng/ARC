import { NextResponse } from 'next/server';
import { getAuthenticatedUser, isLocalAuthInitialized } from '@/lib/auth/session';
import { getRuntimeStatus } from '@/lib/config';

export async function GET() {
  const status = getRuntimeStatus();
  const user = await getAuthenticatedUser();
  const localInitialized = status.mode === 'local' ? await isLocalAuthInitialized() : true;

  return NextResponse.json({
    authenticated: Boolean(user),
    user,
    localInitialized,
    status,
  });
}
