import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { LocalRepository } from '@/lib/db/local-repository';
import { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';
import * as auth from '@/lib/auth/session';
import * as db from '@/lib/db';
import { POST as chat } from '@/app/api/ai/chat/route';
import { POST as decide } from '@/app/api/ai/actions/route';

afterEach(() => vi.restoreAllMocks());

it('binds a desktop preview to one atomic decision and forbids replay after denial', async () => {
  const repo = new LocalRepository(path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'arc-chat-test-')), 'store.json'));
  const user = await repo.getOrCreateProfile('fixture', 'fixture@arc.local');
  vi.spyOn(auth, 'requireApiAuth').mockResolvedValue({user:{id:user.id,email:user.email}} as Awaited<ReturnType<typeof auth.requireApiAuth>>);
  vi.spyOn(db, 'getRepository').mockReturnValue(repo);
  const live = process.env.ARC_LIVE_WINDOW_TEST === '1';
  const dispatch = vi.spyOn(LocalAgentBridge.prototype, 'executeFreefallCommand');
  if (!live) {
    vi.spyOn(LocalAgentBridge.prototype, 'getStatus').mockResolvedValue({
      reachable: true, paired: true, freefallInstalled: true,
    } as Awaited<ReturnType<LocalAgentBridge['getStatus']>>);
    dispatch.mockResolvedValue({ok:true,output:{verified:true,summary:'Visible'}});
  }
  const request = (data: object) => new Request('http://127.0.0.1/', {method:'POST',body:JSON.stringify(data)});
  const preview = async (message: string) => {
    const response = await chat(request({message}));
    const result = await response.json();
    expect(result.assistantMessage.action_status).toBe('pending');
    return result.assistantMessage.id;
  };
  const denied = await preview('Click on the Save button.');
  expect((await decide(request({decision:'reject',messageId:denied}))).status).toBe(200);
  expect((await decide(request({decision:'confirm',messageId:denied}))).status).toBe(409);
  expect(dispatch).not.toHaveBeenCalled();
  const messageId = await preview('ARC, click on the Send button.');
  const confirm = () => decide(request({decision:'confirm',messageId}));
  const results = await Promise.all([confirm(),confirm()]);
  expect(results.map(res=>res.status).sort()).toEqual([200,409]);
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch.mock.calls[0][0].approvalId).toBe('arc-chat-' + messageId);
  expect((await confirm()).status).toBe(409);
}, 30000);

it.each(['ARC, open Notepad.', 'Open YouTube in Chrome'])('dispatches %s immediately without an approval card', async (command) => {
  const repo = new LocalRepository(path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'arc-chat-fast-')), 'store.json'));
  const user = await repo.getOrCreateProfile('fixture', 'fixture@arc.local');
  vi.spyOn(auth, 'requireApiAuth').mockResolvedValue({user:{id:user.id,email:user.email}} as Awaited<ReturnType<typeof auth.requireApiAuth>>);
  vi.spyOn(db, 'getRepository').mockReturnValue(repo);
  vi.spyOn(LocalAgentBridge.prototype, 'getStatus').mockResolvedValue({
    reachable: true, paired: true, freefallInstalled: true,
  } as Awaited<ReturnType<LocalAgentBridge['getStatus']>>);
  const dispatch = vi.spyOn(LocalAgentBridge.prototype, 'executeFreefallCommand');
  dispatch.mockClear();
  dispatch.mockResolvedValue({ok:true,output:{verified:true,summary:'Launch verified.'}});
  const response = await chat(new Request('http://127.0.0.1/', {method:'POST',body:JSON.stringify({message:command})}));
  const result = await response.json();
  expect(result.assistantMessage.action_status).toBe('confirmed');
  expect(result.assistantMessage.content).toBe('Launch verified.');
  expect(result.assistantMessage.pending_action).toBeNull();
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch.mock.calls[0][0].approvalId).toBe('arc-chat-' + result.assistantMessage.id);
  expect(dispatch.mock.calls[0][0].payload.skipVisionVerify).toBe(true);
}, 30000);
