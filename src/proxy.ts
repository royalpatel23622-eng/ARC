import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { getAllowedEmails, getSupabasePublicConfig, isEmailAllowed, missingOwnerEmailError } from '@/lib/config';
import { LOCAL_SESSION_COOKIE } from '@/lib/auth/cookie-name';
import { sanitizePostLoginRedirect } from '@/lib/auth/redirect';

const PUBLIC_PATHS = [
  '/login',
  '/essential',
  '/essential.webmanifest',
  '/api/essential', // Dedicated customer session checked inside this handler.
  '/manifest.webmanifest',
  '/sw.js',
  '/favicon.ico',
];

function isPublicPath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '').toLowerCase() || '/';
  if (PUBLIC_PATHS.includes(normalized)) return true;
  if (normalized.startsWith('/icons/')) return true;
  if (normalized.startsWith('/_next/')) return true;
  if (normalized.startsWith('/api/health')) return true;
  if (normalized.startsWith('/api/auth/')) return true;
  if (normalized === '/api/cron/briefings' || normalized.startsWith('/api/cron/')) return true;
  // Device-token endpoints perform strict SHA-256 Bearer token auth inside their route handlers
  if (normalized === '/api/agent/cloud/heartbeat' || normalized === '/api/agent/cloud/activity-sync') return true;
  return false;
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Disable public sign-ups explicitly
  if (pathname === '/signup' || pathname === '/register') {
    return NextResponse.redirect(new URL('/login?notice=private-only', request.url));
  }

  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  const sbConfig = getSupabasePublicConfig();

  // Fail loudly on partial or invalid Supabase configuration rather than falling back silently
  if (sbConfig.partial || (sbConfig.configured && getAllowedEmails().length === 0)) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        { error: sbConfig.error || missingOwnerEmailError },
        { status: 500 }
      );
    }
    return NextResponse.redirect(new URL('/login?error=supabase-config', request.url));
  }

  // API routes enforce full cryptographic auth in each route handler too,
  // but we keep proxy fast and clean for page navigation + Supabase cookie refresh.
  if (sbConfig.configured) {
    let response = NextResponse.next({ request });

    const supabase = createServerClient(sbConfig.url, sbConfig.key, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    });

    const {
      data: { user },
    } = await supabase.auth.getUser();

    const emailAllowed = isEmailAllowed(user?.email);

    if (!user || !emailAllowed) {
      if (pathname.startsWith('/api/')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      const loginUrl = new URL('/login', request.url);
      if (user && !emailAllowed) {
        loginUrl.searchParams.set('error', 'unauthorized-email');
      } else {
        const nextPath = sanitizePostLoginRedirect(
          `${pathname}${request.nextUrl.search}`
        );
        if (nextPath !== '/') {
          loginUrl.searchParams.set('next', nextPath);
        }
      }
      return NextResponse.redirect(loginUrl);
    }

    return response;
  }

  // Local Private Mode check (full HMAC verification happens in Node runtime via requireApiAuth & server components)
  const localCookie = request.cookies.get(LOCAL_SESSION_COOKIE)?.value;
  if (!localCookie) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const loginUrl = new URL('/login', request.url);
    const nextPath = sanitizePostLoginRedirect(
      `${pathname}${request.nextUrl.search}`
    );
    if (nextPath !== '/') {
      loginUrl.searchParams.set('next', nextPath);
    }
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!api/cron(?:/|$)|api/agent/cloud(?:/|$)|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
