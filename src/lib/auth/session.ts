import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  extractSafeErrorInfo,
  logAuthDiagnostic,
} from '@/lib/auth/diagnostics';
import {
  getAllowedEmails,
  getSupabasePublicConfig,
  isEmailAllowed,
  missingOwnerEmailError,
} from '@/lib/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';

import { LOCAL_SESSION_COOKIE } from './cookie-name';
export { LOCAL_SESSION_COOKIE };
export const LOCAL_USER_ID = '00000000-0000-4000-8000-000000000001';

export interface AuthUser {
  id: string;
  email: string;
  mode: 'supabase' | 'local';
}

interface LocalAuthRecord {
  email: string;
  passwordHash: string;
  salt: string;
  sessionSecret: string;
}

const DATA_DIR = process.env.ARC_DATA_DIR || path.join(process.cwd(), '.arc-data');
const AUTH_FILE = path.join(DATA_DIR, 'auth.json');

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

async function readLocalAuthRecord(): Promise<LocalAuthRecord | null> {
  try {
    const raw = await fs.readFile(/*turbopackIgnore: true*/ AUTH_FILE, 'utf8');
    return JSON.parse(raw) as LocalAuthRecord;
  } catch {
    return null;
  }
}

async function writeLocalAuthRecord(record: LocalAuthRecord): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(AUTH_FILE, JSON.stringify(record, null, 2), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

async function getLocalSessionSecret(): Promise<string> {
  const envSecret = process.env.ARC_SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) return envSecret;
  const record = await readLocalAuthRecord();
  if (record?.sessionSecret) return record.sessionSecret;
  throw new Error('Configure ARC_SESSION_SECRET with at least 16 characters before using environment-based local login.');
}

export const localPasswordRequired = 'Set ARC_LOCAL_PASSWORD to use Local Private Mode in production.';

export function localConfigError(): boolean {
  return process.env.NODE_ENV === 'production' && !process.env.ARC_LOCAL_PASSWORD?.trim();
}

export async function isLocalAuthInitialized(): Promise<boolean> {
  if (process.env.ARC_LOCAL_PASSWORD?.trim()) return true;
  const record = await readLocalAuthRecord();
  return Boolean(record?.passwordHash);
}

export async function verifyOrInitializeLocalCredentials(
  emailInput: string,
  passwordInput: string,
  loopbackSetup = false
): Promise<{ ok: true; email: string } | { ok: false; error: string }> {
  if (localConfigError()) return { ok: false, error: localPasswordRequired };
  const allowedEmails = getAllowedEmails();
  const normalizedEmail = (emailInput || allowedEmails[0] || 'commander@arc.local').trim().toLowerCase();
  if (allowedEmails.length > 0 && !isEmailAllowed(normalizedEmail)) {
    return { ok: false, error: 'Access restricted to approved private workspace emails.' };
  }
  if (!passwordInput || passwordInput.length < 12) {
    return { ok: false, error: 'Passphrase must be at least 12 characters.' };
  }

  const envPassword = process.env.ARC_LOCAL_PASSWORD?.trim();
  if (envPassword) {
    if (!timingSafeMatch(passwordInput, envPassword)) {
      return { ok: false, error: 'Invalid passphrase.' };
    }
    return { ok: true, email: normalizedEmail };
  }

  const existing = await readLocalAuthRecord();
  if (!existing) {
    if (process.env.NODE_ENV !== 'development' || !loopbackSetup) {
      return { ok: false, error: 'Initialize Local Private Mode from localhost in development.' };
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const sessionSecret = crypto.randomBytes(32).toString('hex');
    await writeLocalAuthRecord({
      email: normalizedEmail,
      passwordHash: hashPassword(passwordInput, salt),
      salt,
      sessionSecret,
    });
    return { ok: true, email: normalizedEmail };
  }

  if (existing.email && normalizedEmail !== existing.email) {
    return { ok: false, error: 'Email does not match the initialized private ARC account.' };
  }

  const candidateHash = hashPassword(passwordInput, existing.salt);
  if (!timingSafeMatch(candidateHash, existing.passwordHash)) {
    return { ok: false, error: 'Invalid passphrase.' };
  }

  return { ok: true, email: existing.email };
}

export async function createLocalSessionToken(email: string): Promise<string> {
  const secret = await getLocalSessionSecret();
  const exp = Date.now() + 1000 * 60 * 60 * 24 * 14; // 14 days
  const payload = Buffer.from(
    JSON.stringify({ uid: LOCAL_USER_ID, email, exp }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export async function verifyLocalSessionToken(token: string): Promise<AuthUser | null> {
  try {
    const [payload, sig] = token.split('.');
    if (!payload || !sig) return null;
    const secret = await getLocalSessionSecret();
    const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
    if (!timingSafeMatch(sig, expectedSig)) return null;
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid: string;
      email: string;
      exp: number;
    };
    if (!parsed.uid || !parsed.exp || Date.now() > parsed.exp) return null;
    const allowedEmails = getAllowedEmails();
    if (allowedEmails.length > 0 && !isEmailAllowed(parsed.email)) return null;
    return { id: parsed.uid, email: parsed.email, mode: 'local' };
  } catch {
    return null;
  }
}

export { isEmailAllowed };

export async function getAuthenticatedUser(): Promise<AuthUser | null> {
  const sb = getSupabasePublicConfig();
  if (sb.partial || (sb.configured && getAllowedEmails().length === 0)) {
    return null;
  }
  if (sb.configured) {
    try {
      const supabase = await createSupabaseServerClient();
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();
      if (error) {
        const info = extractSafeErrorInfo(error);
        if (info.status !== 400 && info.name !== 'AuthSessionMissingError') {
          logAuthDiagnostic('session', {
            step: 'get_user',
            code: info.code || info.name,
            status: info.status,
            message: info.message,
          });
        }
        return null;
      }
      if (!user || !user.email) return null;
      if (!isEmailAllowed(user.email)) {
        logAuthDiagnostic('session', {
          step: 'allowlist_check',
          code: 'EMAIL_NOT_ALLOWLISTED',
        });
        return null;
      }
      return {
        id: user.id,
        email: user.email,
        mode: 'supabase',
      };
    } catch (err) {
      const info = extractSafeErrorInfo(err);
      if (!info.message.includes('During prerendering')) {
        logAuthDiagnostic('session', {
          step: 'get_user_exception',
          code: info.code || info.name,
          message: info.message,
        });
      }
      return null;
    }
  }

  if (localConfigError()) return null;
  const cookieStore = await cookies();
  const token = cookieStore.get(LOCAL_SESSION_COOKIE)?.value;
  if (!token) return null;
  return verifyLocalSessionToken(token);
}

export async function requireApiAuth(): Promise<
  { user: AuthUser; errorResponse?: never } | { user?: never; errorResponse: NextResponse }
> {
  const sb = getSupabasePublicConfig();
  if (sb.partial || (sb.configured && getAllowedEmails().length === 0)) {
    return {
      errorResponse: NextResponse.json(
        { error: sb.error || missingOwnerEmailError },
        { status: 500 }
      ),
    };
  }
  if (!sb.configured && localConfigError()) {
    return { errorResponse: NextResponse.json({ error: localPasswordRequired }, { status: 500 }) };
  }
  const user = await getAuthenticatedUser();
  if (!user) {
    return {
      errorResponse: NextResponse.json(
        { error: 'Unauthorized. Please sign in to ARC.' },
        { status: 401 }
      ),
    };
  }
  return { user };
}
