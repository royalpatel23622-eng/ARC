import { expect, it } from 'vitest';
import { reserveLoginAttempt } from '@/lib/auth/login-attempts';
import { verifyOrInitializeLocalCredentials } from '@/lib/auth/session';

it('reserves concurrent attempts, refunds successes and expires the lock', () => {
  const headers = new Headers({'x-forwarded-for': '127.0.0.1'});
  for (let i = 0; i < 8; i++) reserveLoginAttempt(headers, 'owner', 0)!();
  for (let i = 0; i < 5; i++) expect(reserveLoginAttempt(headers, 'owner', 0)).toBeTypeOf('function');
  expect(reserveLoginAttempt(new Headers(), 'OWNER', 1)).toBeNull();
  expect(reserveLoginAttempt(headers, 'other', 1)).toBeNull();
  for (let i = 0; i < 5; i++) expect(reserveLoginAttempt(headers, 'owner', 900_000)).toBeTypeOf('function');
  expect(reserveLoginAttempt(headers, 'owner', 1_800_000)).toBeNull();
  expect(reserveLoginAttempt(headers, 'owner', 2_700_000)).toBeTypeOf('function');
});

it('requires twelve characters for local bootstrap', async () => {
  expect(await verifyOrInitializeLocalCredentials('', '12345678901', true)).toMatchObject({ok:false});
});
