import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/cron/briefings/route';
import { LocalRepository } from '@/lib/db/local-repository';
import * as stores from '@/lib/briefings/cron-store';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const secret = 'fixture-only-cron-authentication';
it.each([
  [undefined, secret, 503],
  ['short', 'short', 503],
  [secret, 'x'.repeat(secret.length), 401],
  [secret, secret, 200],
] as const)('enforces the configured cron secret (case %#)', async (configured, supplied, expected) => {
  vi.stubEnv('ARC_CRON_SECRET', configured);
  const store = vi.spyOn(stores, 'getActiveCronBriefingStore').mockImplementation(() => ({
    ...stores.createRepositoryBriefingStore(new LocalRepository()), listTargetCronUsers: async () => [],
  }));
  const response = await POST(new NextRequest('http://localhost/api/cron/briefings', {
    method: 'POST', headers: { Authorization: 'Bearer ' + supplied },
  }));
  expect(response.status).toBe(expected);
  expect(store).toHaveBeenCalledTimes(expected === 200 ? 1 : 0);
});
