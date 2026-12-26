import { afterEach, expect, it, vi } from 'vitest';
import { getAllowedEmails, getRuntimeStatus, isEmailAllowed, MAX_ALLOWLISTED_USERS } from '@/lib/config';
import { requireApiAuth } from '@/lib/auth/session';

afterEach(() => vi.unstubAllEnvs());

it('rejects Supabase access when no allowlisted email is configured', async () => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.example');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'fixture');
  vi.stubEnv('ARC_ALLOWED_EMAIL', undefined);
  vi.stubEnv('ARC_ALLOWED_EMAILS', undefined);
  expect(isEmailAllowed('owner@example.com')).toBe(false);
  expect(getRuntimeStatus().supabaseError).toContain('ARC_ALLOWED_EMAIL');
  expect((await requireApiAuth()).errorResponse?.status).toBe(500);
});

it('allows only configured owner and ignores case', () => {
  vi.stubEnv('ARC_ALLOWED_EMAIL', 'Owner@example.com');
  vi.stubEnv('ARC_ALLOWED_EMAILS', undefined);
  expect(isEmailAllowed('other@example.com')).toBe(false);
  expect(isEmailAllowed('OWNER@EXAMPLE.COM')).toBe(true);
});

it('supports up to 4 unique allowlisted users and rejects unlisted or 5th emails', () => {
  expect(MAX_ALLOWLISTED_USERS).toBe(4);
  vi.stubEnv(
    'ARC_ALLOWED_EMAIL',
    'User1@example.com, user2@example.com; USER3@example.com'
  );
  vi.stubEnv(
    'ARC_ALLOWED_EMAILS',
    'user2@example.com, user4@example.com, user5@example.com'
  );

  expect(getAllowedEmails()).toEqual([
    'user1@example.com',
    'user2@example.com',
    'user3@example.com',
    'user4@example.com',
  ]);
  expect(isEmailAllowed('USER1@example.com')).toBe(true);
  expect(isEmailAllowed('user2@example.com')).toBe(true);
  expect(isEmailAllowed('user3@example.com')).toBe(true);
  expect(isEmailAllowed('user4@example.com')).toBe(true);
  expect(isEmailAllowed('user5@example.com')).toBe(false);
  expect(isEmailAllowed('stranger@example.com')).toBe(false);
});
