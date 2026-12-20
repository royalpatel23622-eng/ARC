import type { NextApiRequest, NextApiResponse } from 'next';
import { getSupabasePublicConfig } from '@/lib/config';
import { isLocalAuthInitialized, verifyOrInitializeLocalCredentials } from '@/lib/auth/session';

export default async function setup(req: NextApiRequest, res: NextApiResponse) {
  const sb = getSupabasePublicConfig();
  const peer = req.socket.remoteAddress;
  const loopback = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1';
  if (req.method !== 'POST' || process.env.NODE_ENV !== 'development' || sb.configured || sb.partial ||
      !loopback || req.headers.forwarded || req.headers['x-forwarded-for']?.toString().split(',').some(ip => !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip.trim())) ||
      !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '') ||
      !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '')) {
    return res.status(403).json({ error: 'Open ARC on localhost in development to initialize your account.' });
  }
  if (typeof req.body?.password !== 'string' || typeof req.body?.email !== 'string') {
    return res.status(400).json({ error: 'Invalid credentials.' });
  }
  if (await isLocalAuthInitialized()) return res.status(409).json({ error: 'Local account already initialized. Sign in to continue.' });
  const result = await verifyOrInitializeLocalCredentials(req.body.email, req.body.password, true);
  return res.status(result.ok ? 200 : 401).json(result);
}
