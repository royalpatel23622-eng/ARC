import { afterEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/agent/tasks/route';
import * as auth from '@/lib/auth/session';
import * as db from '@/lib/db';
import { LocalRepository } from '@/lib/db/local-repository';
import { setEmergencyStop } from '@/guard/guard-engine';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('keeps ARC stopped until the paired agent confirms reset', async () => {
  const repo = new LocalRepository();
  const user = { id: 'test-owner', email: 'owner@example.test', mode: 'local' as const };
  vi.spyOn(auth, 'requireApiAuth').mockResolvedValue({ user });
  vi.spyOn(db, 'getRepository').mockReturnValue(repo);
  vi.stubEnv('ARC_LOCAL_AGENT_TOKEN', 'fixture');
  await setEmergencyStop(repo, user.id, true);
  const fetchAgent = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ error: 'Wait for the current operation to stop.' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ok: true, emergencyStop: false }));
  const reset = () => POST(new Request('http://localhost/api/agent/tasks', {
    method: 'POST', body: JSON.stringify({ mode: 'emergency_stop', active: false }),
  }));
  expect((await reset()).ok).toBe(false);
  expect((await repo.list('agent_preferences', user.id))[0].emergency_stop).toBe(true);
  expect((await reset()).ok).toBe(true);
  expect((await repo.list('agent_preferences', user.id))[0].emergency_stop).toBe(false);
  expect(fetchAgent.mock.calls[0][0]).toMatch(/\/emergency-stop\/reset$/);
});
