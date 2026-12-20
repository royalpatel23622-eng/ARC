import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  extractSafeErrorInfo,
  logAuthDiagnostic,
} from '@/lib/auth/diagnostics';
import {
  createLocalSessionToken,
  isEmailAllowed,
  LOCAL_SESSION_COOKIE,
  LOCAL_USER_ID,
  verifyOrInitializeLocalCredentials,
} from '@/lib/auth/session';
import { getAllowedEmail, missingOwnerEmailError, getSupabasePublicConfig } from '@/lib/config';
import { getRepository } from '@/lib/db';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const loginSchema = z.object({
  email: z.string().email().optional().or(z.literal('')),
  password: z.string().min(6, 'Password/passphrase must be at least 6 characters'),
});

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid credentials payload.' },
        { status: 400 }
      );
    }

    const sb = getSupabasePublicConfig();
    if (sb.configured && !getAllowedEmail()) {
      return NextResponse.json({ error: missingOwnerEmailError }, { status: 500 });
    }
    if (sb.partial) {
      logAuthDiagnostic('login', {
        step: 'supabase_config',
        code: 'PARTIAL_CONFIG',
        message: sb.error,
      });
      return NextResponse.json(
        { error: sb.error || 'Supabase configuration is incomplete or invalid.' },
        { status: 500 }
      );
    }

    if (sb.configured) {
      const email = parsed.data.email?.trim().toLowerCase();
      if (!email) {
        return NextResponse.json({ error: 'Email is required.' }, { status: 400 });
      }
      if (!isEmailAllowed(email)) {
        logAuthDiagnostic('login', {
          step: 'allowlist_precheck',
          code: 'EMAIL_NOT_ALLOWLISTED',
        });
        return NextResponse.json(
          { error: 'Access denied: this private ARC instance is restricted to an allowlisted account.' },
          { status: 403 }
        );
      }

      const supabase = await createSupabaseServerClient();
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password: parsed.data.password,
      });

      if (error || !data.user) {
        const info = extractSafeErrorInfo(error);
        logAuthDiagnostic('login', {
          step: 'supabase_sign_in',
          code: info.code || 'AUTH_SIGN_IN_FAILED',
          status: info.status ?? 401,
          message: info.message,
        });
        return NextResponse.json(
          { error: error?.message || 'Invalid email or password.' },
          { status: 401 }
        );
      }

      if (!isEmailAllowed(data.user.email)) {
        await supabase.auth.signOut();
        logAuthDiagnostic('login', {
          step: 'allowlist_postcheck',
          code: 'EMAIL_NOT_ALLOWLISTED',
        });
        return NextResponse.json({ error: 'Access denied for this email.' }, { status: 403 });
      }

      try {
        const repo = getRepository();
        await repo.getOrCreateProfile(data.user.id, data.user.email || email, supabase);
      } catch (profileErr) {
        const info = extractSafeErrorInfo(profileErr);
        logAuthDiagnostic('login', {
          step: 'profile_sync',
          code: info.code || 'PROFILE_SYNC_FAILED',
          status: info.status ?? 500,
          message: info.message,
        });
        const codeTag = info.code ? ` (${info.code})` : '';
        return NextResponse.json(
          {
            error: `Sign-in succeeded, but profile sync failed${codeTag}. Ensure Supabase authenticated grants and RLS policies are applied.`,
          },
          { status: 500 }
        );
      }

      return NextResponse.json({ ok: true, mode: 'supabase', email: data.user.email });
    }

    // Local Private Mode
    const check = await verifyOrInitializeLocalCredentials(
      parsed.data.email || '',
      parsed.data.password
    );

    if (!check.ok) {
      return NextResponse.json({ error: check.error }, { status: 401 });
    }

    const token = await createLocalSessionToken(check.email);
    const repo = getRepository();
    await repo.getOrCreateProfile(LOCAL_USER_ID, check.email);

    const response = NextResponse.json({
      ok: true,
      mode: 'local',
      email: check.email,
    });

    const isHttps =
      request.headers.get('x-forwarded-proto') === 'https' ||
      new URL(request.url).protocol === 'https:';

    response.cookies.set(LOCAL_SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps,
      path: '/',
      maxAge: 60 * 60 * 24 * 14,
    });

    return response;
  } catch (error) {
    const info = extractSafeErrorInfo(error);
    logAuthDiagnostic('login', {
      step: 'unhandled_exception',
      name: info.name,
      code: info.code || 'INTERNAL_ERROR',
      status: info.status ?? 500,
      message: info.message,
    });
    const codeTag = info.code || info.name || 'INTERNAL_ERROR';
    return NextResponse.json(
      { error: `Authentication error (${codeTag}). Check server logs for details.` },
      { status: 500 }
    );
  }
}
