import { afterEach, expect, it, vi } from 'vitest';
import { verifyOrInitializeLocalCredentials } from '@/lib/auth/session';

afterEach(() => vi.unstubAllEnvs());

it('requires an environment password in production even from localhost', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('ARC_LOCAL_PASSWORD', '');
  const result = await verifyOrInitializeLocalCredentials('', 'example passphrase', true);
  expect(result).toMatchObject({ ok: false, error: expect.stringContaining('ARC_LOCAL_PASSWORD') });
});

it('only permits first-time development setup through the loopback entry point', async () => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('ARC_LOCAL_PASSWORD', '');
  expect((await verifyOrInitializeLocalCredentials('', 'example passphrase')).ok).toBe(false);
  expect((await verifyOrInitializeLocalCredentials('', 'example passphrase', true)).ok).toBe(true);
});
