import { afterEach, expect, it, vi } from 'vitest';
import { connectionMetadataTable } from '@/lib/integrations/connection-metadata';
import * as auth from '@/lib/auth/session';
import * as supabase from '@supabase/supabase-js';

vi.mock('@supabase/supabase-js', { spy: true });

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it('checks the signed-in owner before constructing the metadata client', async () => {
  vi.spyOn(auth, 'getAuthenticatedUser').mockResolvedValue({ id: 'owner', mode: 'supabase', email: 'owner@example.test' });
  const create = vi.mocked(supabase.createClient);
  await expect(connectionMetadataTable('other')).rejects.toThrow('Owner authentication required');
  expect(create).not.toHaveBeenCalled();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.test');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-only');
  const from = vi.fn().mockReturnValue({});
  create.mockReturnValue({ from } as unknown as ReturnType<typeof supabase.createClient>);
  await connectionMetadataTable('owner');
  expect(from).toHaveBeenCalledWith('integration_connections');
});
