import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';

if(process.platform !== 'win32'||!process.argv.includes('--live')||!process.env.ARC_LOCAL_AGENT_TOKEN)
  throw Error('Requires a paired Windows session and --live.');
export async function call(path, body) {
  const response=await fetch('http://127.0.0.1:'+(Number(process.env.ARC_LOCAL_AGENT_PORT)||47821)+path,{
    method:body?'POST':'GET', headers:{Authorization:'Bearer '+process.env.ARC_LOCAL_AGENT_TOKEN,'Content-Type':'application/json'},
    body:JSON.stringify(body), signal:AbortSignal.timeout(90000),
  });
  return response.json();
}
export async function idle(){
  const h=await call('/desktop/health');
  assert(h.ok && !h.recovering && !h.emergencyStop && !h.taskRunning && h.desktop.connected);
  assert.equal((await call('/desktop/tasks')).remoteTasks?.structuredContent?.result?.length,0);
}
export function execute(command,approvalId=randomUUID()){
  return call('/execute/freefall',{actionType:'freefall.run_task',approvalId,payload:{command,mode:'background'}});
}
if(process.argv.includes('--cancel')){
  for(const command of ['Switch to Notepad','Switch to Chrome','Switch to Notepad']){
    await idle();
    const id=randomUUID();
    const task=execute(command,id);
    await sleep(175);
    const h=await call('/desktop/health');
    if(h.activeTask?.executionId!==id){ await task; throw Error('Task not observed in flight.'); }
    const start=Date.now();
    const stop=await call('/desktop/stop',{reason:'ARC live cancellation test'});
    const result=await task;
    console.log({command,id,ms:Date.now()-start,state:result.output?.lifecycleState,stopped:stop.stopped});
    assert(stop.ok && stop.stopped && !stop.stillRunning && result.output?.lifecycleState==='cancelled');
    await idle();
    assert.match((await execute(command,id)).error,/already used/);
  }
  const recovery=await execute('Switch to Chrome');
  assert(recovery.output?.verified);
  console.log('Recovery verified');
}
if(process.argv.includes('--browser')){
  for(const command of ['Open Chrome and search Wikipedia for Ada Lovelace','Visit https://example.com/']){
    await idle();
    const result=await execute(command);
    console.log(command,result.ok,result.output?.diagnostics?.freefallToolResponse,result.error?.slice(0,160));
    if(!result.output?.verified) process.exitCode=1;
  }
}
