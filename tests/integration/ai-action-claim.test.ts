import { afterEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/ai/actions/route';
import * as auth from '@/lib/auth/session';
import * as db from '@/lib/db';
import { LocalRepository } from '@/lib/db/local-repository';

afterEach(() => vi.restoreAllMocks());

async function setup() {
  const repo = new LocalRepository();
  const user = { id: crypto.randomUUID(), email: 'test@example.test', mode: 'local' as const };
  vi.spyOn(auth, 'requireApiAuth').mockResolvedValue({ user });
  vi.spyOn(db, 'getRepository').mockReturnValue(repo);
  const message = await repo.insert('ai_messages', user.id, {
    action_status: 'pending', pending_action: { type: 'create_task', summary: 'Create task', payload: {title: 'Read chapter'} },
  });
  const confirm = () => POST(new Request('http://localhost/', {method:'POST', body:JSON.stringify({decision:'confirm',messageId:message.id})}));
  return { repo, user, message, confirm };
}

it('allows exactly one concurrent task confirmation', async () => {
  const { repo, user, confirm } = await setup();
  expect((await Promise.all([confirm(), confirm()])).map(r => r.status).sort()).toEqual([200, 409]);
  expect(await repo.list('tasks', user.id)).toHaveLength(1);
});

it('allows retry after a partial write without duplicating the task', async () => {
  const { repo, user, confirm } = await setup();
  const insert = repo.insert.bind(repo);
  vi.spyOn(repo, 'insert').mockImplementation(async (table, uid, record) => {
    if (table === 'ai_memories') throw Error('Temporary failure');
    return insert(table, uid, record);
  });
  expect((await confirm()).status).toBe(400);
  vi.mocked(repo.insert).mockRestore();
  expect((await confirm()).status).toBe(200);
  expect((await confirm()).status).toBe(409);
  expect(await repo.list('tasks', user.id)).toHaveLength(1);
});
