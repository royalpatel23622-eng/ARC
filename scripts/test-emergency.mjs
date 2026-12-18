// Use a disposable state directory and pairing token. No connection to the real Freefall service.
import {fork} from 'node:child_process';
import {mkdtempSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
const root=mkdtempSync(join(tmpdir(),'arc-emergency-'));
const token=randomUUID();
const port=String(49152+Math.floor(Math.random()*15000));
const {SystemRoot,TEMP,TMP,USERPROFILE,LOCALAPPDATA,APPDATA,ProgramFiles}=process.env;
async function call(path,body){
  const res=await fetch('http://127.0.0.1:'+port+path,{method:body?'POST':'GET',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),
    signal:AbortSignal.timeout(5000)});
  return res.json();
}
for(let i=0;i<2;i++){
  const child=fork(new URL('../local-agent/dist/index.js',import.meta.url),[],{cwd:root,execArgv:[],
    stdio:['ignore','ignore','ignore','ipc'],env:{SystemRoot,TEMP,TMP,USERPROFILE,LOCALAPPDATA,APPDATA,ProgramFiles,
      ARC_DATA_DIR:root,ARC_LOCAL_AGENT_PORT:port,ARC_LOCAL_AGENT_TOKEN:token,FREEFALL_MCP_ENABLED:'false'}});
  try{
    for(let n=0;n<50;n++){
      const h=await call('/desktop/health').catch(()=>null);
      if(h?.ok && !h.recovering)break;
      await sleep(150);
    }
    assert.equal((await call('/desktop/health')).emergencyStop,i===1);
    if(!i) assert((await call('/emergency-stop',{})).emergencyStop);
    assert(existsSync(join(root,'emergency-stop.active')));
    assert.match((await call('/desktop/describe',{})).error,/emergency stop/i);
    console.log(i?'Stop persisted after restart':'Stop blocked observation');
  }finally{
    if(child.exitCode===null){
      const exit=once(child,'exit');
      if(child.connected)child.disconnect();
      const timer=setTimeout(()=>child.kill(),6000);
      await exit;clearTimeout(timer);
    }
  }
}
