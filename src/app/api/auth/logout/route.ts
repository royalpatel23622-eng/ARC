import { NextResponse } from 'next/server';
import { LOCAL_SESSION_COOKIE } from '@/lib/auth/session';
import { isSupabaseConfigured } from '@/lib/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export async function POST() {
  if (isSupabaseConfigured()) {
    try {
      const supabase = await createSupabaseServerClient();
      const { error } = await supabase.auth.signOut();
      if (error) {
        return NextResponse.json(
          {
            ok: false,
            error: `Could not terminate Supabase session: ${error.message}`,
          },
          { status: 502 }
        );
      }
    } catch (err) {
      return NextResponse.json(
        {
          ok: false,
          error:
            err instanceof Error
              ? `Failed to sign out from Supabase: ${err.message}`
              : 'Failed to sign out from Supabase.',
        },
        { status: 502 }
      );
    }
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.delete(LOCAL_SESSION_COOKIE);
  return response;
}
