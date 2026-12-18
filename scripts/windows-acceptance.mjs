// Opt-in only. Run from the ARC root with node --env-file=.env.local.
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, appendFileSync, copyFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

if (process.platform !== 'win32' || !process.argv.includes('--live') || !process.env.ARC_LOCAL_AGENT_TOKEN)
  throw new Error('Requires Windows, paired agent and --live. This operates the interactive desktop.');
const port = Number(process.env.ARC_LOCAL_AGENT_PORT || 47821);
const headers = {Authorization: 'Bearer ' + process.env.ARC_LOCAL_AGENT_TOKEN, 'Content-Type':'application/json'};
const root = resolve(process.env.ARC_DATA_DIR || '.arc-data');
const run = randomUUID();
const report = resolve(root, 'acceptance-' + run + '.jsonl');
mkdirSync(root,{recursive:true});
const history = resolve(root,'local-agent-tasks.json');
if (existsSync(history)) copyFileSync(history, resolve(root, 'before-' + run + '.json'));
function record(data) {
  appendFileSync(report, JSON.stringify({time:new Date().toISOString(), ...data})+'\n', {flush:true});
}
async function call(path, body) {
  const response = await fetch('http://127.0.0.1:'+port+path, {
    method:body ? 'POST' : 'GET',headers, body:JSON.stringify(body), signal:AbortSignal.timeout(30000),
  });
  return response.json();
}
async function idle() {
  const h = await call('/desktop/health');
  const t = await call('/desktop/tasks');
  if (!h.ok || h.recovering || h.emergencyStop || h.taskRunning || !h.desktop.connected ||
      !h.desktop.brainRunning || t.remoteTasks?.structuredContent?.result?.length !== 0)
    throw new Error('Agent not ready or another task owns the session. Aborting.');
  return h;
}
const initial = await idle();
record({run,mode:initial.desktop.mode,brain:initial.desktop.brainRunning,client:initial.desktop.windowsClientRunning});
console.log('Report', report);
const scratch = 'ARC-check-'+run.slice(0,8)+run.slice(-8)+'.txt';
const file = resolve(root,scratch);
writeFileSync(file,'',{flag:'wx'});
const {SystemRoot,USERPROFILE,LOCALAPPDATA,APPDATA,TEMP,TMP,ProgramFiles} = process.env;
const child = spawn(resolve(SystemRoot,'System32','notepad.exe'),[file],{
  stdio:'ignore',detached:true,env:{SystemRoot,USERPROFILE,LOCALAPPDATA,APPDATA,TEMP,TMP,ProgramFiles}
});
child.unref();
await sleep(2400);
const rounds = process.argv.includes('--smoke') ? 1 : 10;
let passed = 0;
let first;
for (let round=1; round<=rounds; round++) {
  await idle();
  let complete = true;
  let notepad = false;
  for (const [step,command] of ['Open Calculator','Open Chrome','Open Notepad',
    'Type ARC verification sentence '+round+' in '+scratch, 'Switch to Chrome'].entries()) {
    if (step===3 && !notepad) {
      record({round,step,skipped:'No verified Notepad window',ok:false});
      complete=false;
      continue;
    }
    const start = Date.now();
    const body = {approvalId:'accept-'+randomUUID(),actionType:'freefall.run_task',payload:{mode:'background',command}};
    first ??= body;
    const res = await call('/execute/freefall',body);
    const out = res.output;
    const evidence = out?.diagnostics?.freefallToolResponse;
    const ok = Boolean(res.ok && out?.verified && evidence?.verified && evidence.visible &&
      (step!==4 || evidence.focused) && (step!==3 || evidence.textVerified));
    if (step===2) notepad=ok;
    const ms = Date.now()-start;
    record({round,step,ok,ms,executionId:body.approvalId,state:out?.lifecycleState,evidence,
      error:ok ? undefined : (res.error || 'Missing verification').slice(0,240)});
    console.log(round,step,ok,ms,evidence?.hwnd,evidence?.pid,evidence?.focused,ok?'':res.error);
    complete &&= ok;
    if (!out || !['completed','failed','cancelled','timed_out','interrupted'].includes(out.lifecycleState)) {
      throw new Error('Missing terminal result. Refusing to continue.');
    }
  }
  if (complete) passed++;
}
await idle();
const replay = await call('/execute/freefall',first);
const rejected = !replay.ok && /already used/.test(replay.error || '');
record({passed,rounds,rejected});
console.log({passed,rounds,rejected});
if (passed !== rounds || !rejected) process.exitCode=1;
