import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GET as cronGet, POST as cronPost } from '@/app/api/cron/briefings/route';
import { config as proxyConfig, proxy } from '@/proxy';

const ORIGINAL_ENV = { ...process.env };

function compileMatcherRegex(matcherPattern: string): RegExp {
  // Mirrors Next.js App Router path-to-regexp matcher compilation for negative lookahead paths
  expect(matcherPattern.startsWith('/')).toBe(true);
  const body = matcherPattern.slice(1);
  return new RegExp(`^\\/${body}(?:\\/)?$`);
}

describe('ARC Proxy Cron Exemption & Auth Preservation', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = '';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = '';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = '';
    process.env.ARC_CRON_SECRET = 'cron_secret_minimum_24_chars_value';
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('excludes /api/cron/ routes from proxy config.matcher while keeping protected API routes matched', () => {
    expect(Array.isArray(proxyConfig.matcher)).toBe(true);
    const regex = compileMatcherRegex(proxyConfig.matcher[0]);

    // Cron endpoints MUST be excluded from the matcher
    expect(regex.test('/api/cron/briefings')).toBe(false);
    expect(regex.test('/api/cron/briefings/')).toBe(false);
    expect(regex.test('/api/cron')).toBe(false);
    expect(regex.test('/api/cron/anything')).toBe(false);

    // Other API & app routes MUST remain protected by the matcher
    expect(regex.test('/api/tasks')).toBe(true);
    expect(regex.test('/api/briefings')).toBe(true);
    expect(regex.test('/api/push/subscriptions')).toBe(true);
    expect(regex.test('/api/integrations/google/status')).toBe(true);
    expect(regex.test('/briefings')).toBe(true);
    expect(regex.test('/')).toBe(true);
  });

  it('allows /api/cron/briefings and /api/cron/briefings/ through proxy defense-in-depth without session cookies', async () => {
    for (const url of [
      'https://arc.example.com/api/cron/briefings',
      'https://arc.example.com/api/cron/briefings/',
      'https://arc.example.com/api/cron/Briefings',
    ]) {
      const res = await proxy(new NextRequest(url, { method: 'GET' }));
      expect(res.status).toBe(200);
      expect(res.headers.get('x-middleware-next')).toBe('1');
    }
  });

  it('still blocks unauthenticated requests to other /api/* routes with 401 Unauthorized', async () => {
    for (const url of [
      'https://arc.example.com/api/tasks',
      'https://arc.example.com/api/briefings',
      'https://arc.example.com/api/push/subscriptions',
      'https://arc.example.com/api/profile',
    ]) {
      const res = await proxy(new NextRequest(url, { method: 'GET' }));
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'Unauthorized' });
    }
  });

  it('routes unauthenticated /api/cron/briefings requests directly to the cron handler and returns its own 401 response', async () => {
    const reqGet = new NextRequest('https://arc.example.com/api/cron/briefings', {
      method: 'GET',
    });
    const proxyRes = await proxy(reqGet);
    expect(proxyRes.headers.get('x-middleware-next')).toBe('1');

    const getRes = await cronGet(reqGet);
    expect(getRes.status).toBe(401);
    expect(await getRes.json()).toEqual({ error: 'Unauthorized cron request.' });

    const reqPostBad = new NextRequest('https://arc.example.com/api/cron/briefings', {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong_cron_secret_value_123456' },
    });
    const postRes = await cronPost(reqPostBad);
    expect(postRes.status).toBe(401);
    expect(await postRes.json()).toEqual({ error: 'Unauthorized cron request.' });
  });
});
