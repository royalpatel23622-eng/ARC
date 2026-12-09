import { NextResponse } from 'next/server';
import { getRuntimeStatus } from '@/lib/config';
import { isLocalAuthInitialized } from '@/lib/auth/session';

export async function GET() {
  const status = getRuntimeStatus();
  const localInitialized = status.mode === 'local' ? await isLocalAuthInitialized() : true;
  return NextResponse.json({
    ok: true,
    ...status,
    localInitialized,
    timestamp: new Date().toISOString(),
  });
}
