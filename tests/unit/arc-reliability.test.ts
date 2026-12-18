import { it, expect, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FreefallTaskRunner } from '../../local-agent/src/freefall-task-runner';
import type { FreefallManager } from '../../local-agent/src/freefall-manager';
import { resolveLocalFreefallConfig } from '../../local-agent/src/freefall-config';
import { browserAction } from '../../local-agent/src/browser-action';
import { isComputerCommandIntent } from '@/core/command-intent';

const config = {...resolveLocalFreefallConfig(),pythonPath:'fixture'};
const manager = {setTaskRunning:vi.fn(),ensureConnected:async()=>{}} as unknown as FreefallManager;
const request = {command:'Open Chrome',mode:'background' as const};

it('retains replay protection across history eviction and process restart', async()=>{
  const root = mkdtempSync(join(tmpdir(),'arc-ledger-'));
  try {
    const options = {stateFilePath:join(root,'state.json'),windowExecutor:async()=>({width:800,height:600})};
    const runner = new FreefallTaskRunner(manager,config,options);
    for(let i=0;i<32;i++) expect((await runner.runTask({...request,executionId:String(i)})).verified).toBe(true);
    const next = new FreefallTaskRunner(manager,config,options);
    await next.reconcileOnStartup();
    expect(next.getHistory()).toHaveLength(30);
    await expect(next.runTask({...request,executionId:'0'})).rejects.toThrow(/already used/);
  } finally { rmSync(root,{recursive:true,force:true}); }
});

it('does not release the session until the aborted worker exits',async()=>{
  let release!:()=>void;
  let started!:()=>void;
  const ready = new Promise<void>(resolve=>{started=resolve;});
  const runner = new FreefallTaskRunner(manager,config,{windowExecutor:async(_path,_action,signal)=>{
    await new Promise<void>(resolve=>{release=resolve;started();});
    signal.throwIfAborted();
    return {width:1,height:1};
  }});
  const task = runner.runTask(request);
  await ready;
  const stop = runner.stopActiveTask('test','cancelled');
  await expect(runner.runTask(request)).rejects.toThrow(/Cancellation/);
  expect(runner.isRunning()).toBe(true);
  release();
  expect((await task).lifecycleState).toBe('cancelled');
  expect((await stop).stopped).toBe(true);
  expect(runner.isRunning()).toBe(false);
});
it('blocks unowned live MCP work on startup without stopping it',async()=>{
  const callTool=vi.fn(async()=>({structuredContent:{result:[{id:22,state:'running'}]}}));
  const runner=new FreefallTaskRunner({...manager,isConnected:()=>true,callTool} as unknown as FreefallManager,config);
  await expect(runner.reconcileOnStartup()).rejects.toThrow(/controller/);
  expect(callTool).toHaveBeenCalledTimes(1);
});
it('limits browser tasks to scoped read-only destinations',()=>{
  expect(isComputerCommandIntent('Search Wikipedia for Ada Lovelace')).toBe(true);
  expect(browserAction('Open Chrome and search Wikipedia for Ada Lovelace')?.query).toBe('Ada Lovelace');
  for (const url of ['https://localhost','https://example.com.evil','https://user@example.com','https://en.wikipedia.org/wiki/Special:Login','https://en.wikipedia.org/wiki/A?action=edit']) {
    expect(()=>browserAction('Visit '+url)).toThrow();
  }
});
it('does not treat missing task data as an idle runtime',async()=>{
  const runner=new FreefallTaskRunner({...manager,isConnected:()=>true,callTool:async()=>({})} as unknown as FreefallManager,config);
  await expect(runner.reconcileOnStartup()).rejects.toThrow(/unavailable/);
});
