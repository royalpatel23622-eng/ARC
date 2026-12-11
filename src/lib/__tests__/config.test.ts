import { afterEach, describe, expect, it } from 'vitest';
import { getRuntimeStatus, getSupabasePublicConfig } from '@/lib/config';
import { getRepository } from '@/lib/db';
import { LocalRepository } from '@/lib/db/local-repository';
import { SupabaseRepository } from '@/lib/db/supabase-repository';

describe('getSupabasePublicConfig & Repository Selection', () => {
  const origUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const origAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const origPub = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  afterEach(() => {
    if (origUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = origUrl;

    if (origAnon === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = origAnon;

    if (origPub === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = origPub;
  });

  it('uses LocalRepository when no Supabase variables are set', () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

    const cfg = getSupabasePublicConfig();
    expect(cfg).toEqual({
      configured: false,
      partial: false,
      error: null,
      url: '',
      key: '',
    });
    expect(getRuntimeStatus().mode).toBe('local');
    expect(getRuntimeStatus().aiModel).toBe('openai/gpt-oss-120b');
    expect(getRepository()).toBeInstanceOf(LocalRepository);
  });

  it('supports NEXT_PUBLIC_SUPABASE_ANON_KEY and selects SupabaseRepository', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test-key';
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

    const cfg = getSupabasePublicConfig();
    expect(cfg.configured).toBe(true);
    expect(cfg.partial).toBe(false);
    expect(cfg.key).toBe('anon-test-key');
    expect(getRuntimeStatus().mode).toBe('supabase');
    expect(getRepository()).toBeInstanceOf(SupabaseRepository);
  });

  it('supports NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and selects SupabaseRepository', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test_key';

    const cfg = getSupabasePublicConfig();
    expect(cfg.configured).toBe(true);
    expect(cfg.partial).toBe(false);
    expect(cfg.key).toBe('sb_publishable_test_key');
    expect(getRuntimeStatus().mode).toBe('supabase');
    expect(getRepository()).toBeInstanceOf(SupabaseRepository);
  });

  it('detects partial or invalid Supabase config and refuses silent fallback to LocalRepository', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

    const missingKey = getSupabasePublicConfig();
    expect(missingKey.configured).toBe(false);
    expect(missingKey.partial).toBe(true);
    expect(missingKey.error).toContain('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
    expect(() => getRepository()).toThrow();

    process.env.NEXT_PUBLIC_SUPABASE_URL = 'not-a-valid-url';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test_key';
    const invalidUrl = getSupabasePublicConfig();
    expect(invalidUrl.configured).toBe(false);
    expect(invalidUrl.partial).toBe(true);
    expect(invalidUrl.error).toContain('valid URL');
    expect(() => getRepository()).toThrow();
  });
});
