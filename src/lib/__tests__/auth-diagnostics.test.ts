import { describe, expect, it, vi } from 'vitest';
import { extractSafeErrorInfo } from '@/lib/auth/diagnostics';
import { SupabaseRepository } from '@/lib/db/supabase-repository';

describe('Safe Auth Diagnostic Logging & Client Reuse', () => {
  it('preserves error code and status while redacting tokens and keys', () => {
    const info = extractSafeErrorInfo({
      name: 'PostgrestError',
      code: '42501',
      status: 401,
      message:
        'permission denied for table profiles with Bearer secret.jwt.token and sb_publishable_abc123',
    });

    expect(info.name).toBe('PostgrestError');
    expect(info.code).toBe('42501');
    expect(info.status).toBe(401);
    expect(info.message).toContain('permission denied for table profiles');
    expect(info.message).not.toContain('secret.jwt.token');
    expect(info.message).not.toContain('sb_publishable_abc123');
    expect(info.message).toContain('Bearer [REDACTED]');
    expect(info.message).toContain('sb_publishable_[REDACTED]');
  });

  it('reuses the passed authenticated Supabase client in getOrCreateProfile', async () => {
    const fakeProfile = {
      id: 'user-123',
      email: 'user@example.com',
      display_name: 'Commander',
    };
    const maybeSingle = vi.fn().mockResolvedValue({ data: fakeProfile, error: null });
    const eq = vi.fn().mockReturnValue({ maybeSingle });
    const select = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ select });
    const passedClient = { from };

    const repo = new SupabaseRepository();
    const profile = await repo.getOrCreateProfile(
      'user-123',
      'user@example.com',
      passedClient
    );

    expect(from).toHaveBeenCalledWith('profiles');
    expect(eq).toHaveBeenCalledWith('id', 'user-123');
    expect(profile).toEqual(fakeProfile);
  });
});
