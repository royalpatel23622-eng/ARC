import { isIP } from 'node:net';

const windowMs = 15 * 60_000;
const maxFailures = 5;
const attempts = new Map<string, { count: number; expires: number; duration: number }>();

// ARC has exactly one account. Even an untrusted forwarding header cannot
// increase the number of guesses against that account.
export function reserveLoginAttempt(headers: Headers, account: string, now = Date.now()) {
  const forwarded = headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() || '';
  const ip = isIP(forwarded) ? forwarded : 'unknown';
  const keys = ['ip:' + ip, 'account:' + account.trim().toLowerCase(), 'instance'];
  for (const [key, entry] of attempts) {
    if (entry.expires > now) continue;
    if (entry.count >= maxFailures && now < entry.expires + windowMs) {
      attempts.set(key, { count: 0, duration: Math.min(entry.duration * 2, 4 * windowMs), expires: now + windowMs });
    } else {
      attempts.delete(key);
    }
  }
  if (keys.some(key => (attempts.get(key)?.count || 0) >= maxFailures)) return null;

  // Reserve before asynchronous credential verification so simultaneous
  // requests consume the same budget. Successful requests refund their slot.
  const entries = keys.map(key => {
    const entry = attempts.get(key) || { count: 0, expires: now + windowMs, duration: windowMs };
    entry.count++;
    if (entry.count === maxFailures) entry.expires = now + entry.duration;
    attempts.set(key, entry);
    return entry;
  });
  return () => entries.forEach(entry => { entry.count--; });
}
