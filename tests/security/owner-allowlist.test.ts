import { afterEach, expect, it, vi } from 'vitest';
import { getRuntimeStatus, isEmailAllowed } from '@/lib/config';
import { requireApiAuth } from '@/lib/auth/session';

afterEach(() => vi.unstubAllEnvs());

it('rejects Supabase access when the owner email is unset', async () => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.example');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'fixture');
  vi.stubEnv('ARC_ALLOWED_EMAIL', undefined);
  expect(isEmailAllowed('owner@example.com')).toBe(false);
  expect(getRuntimeStatus().supabaseError).toContain('ARC_ALLOWED_EMAIL');
  expect((await requireApiAuth()).errorResponse?.status).toBe(500);
});

it('allows only the configured owner and ignores case', () => {
  vi.stubEnv('ARC_ALLOWED_EMAIL', 'Owner@example.com');
  expect(isEmailAllowed('other@example.com')).toBe(false);
  expect(isEmailAllowed('OWNER@EXAMPLE.COM')).toBe(true);
});
