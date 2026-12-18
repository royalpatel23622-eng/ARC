// Explicit, bounded physical microphone acceptance. No transcript, file recording or AI provider.
import {call,execute,idle} from './live-session.mjs';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import assert from 'node:assert/strict';
if(!process.argv.includes('--microphone')) throw Error('Requires --microphone');
const owner=randomUUID();
const request=action=>call('/speech',{action,owner});
const reply=await call('/speech',{action:'synthesize',text:'Google Chrome is visible. The window is verified.',speed:.8});
assert(reply.audio,'Neural synthesis failed');
let playback;
function play(){
  const {SystemRoot,TEMP,TMP,USERPROFILE}=process.env;
  const child=spawn(join(SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',`$ErrorActionPreference="Stop"
    $audio=[IO.MemoryStream]::new([Convert]::FromBase64String([Console]::ReadLine()))
    $sound=[Media.SoundPlayer]::new($audio)
    $sound.Load()
    [Console]::WriteLine('ready')
    $sound.PlaySync()`],{env:{SystemRoot,TEMP,TMP,USERPROFILE},windowsHide:true,stdio:['pipe','pipe','ignore']});
  child.stdin.on('error',()=>{});
  child.stdin.end(reply.audio+'\n');
  child.stdout.once('data',()=>{if(playback===child)child.playing=true;});
  child.on('close',code=>{if(playback===child){console.log('Playback exit',code);playback=undefined;}});
  playback=child;
}
await idle();
let confirmed=0, interrupted=0, pending=0, last=Date.now();
const end=last+360000;
try{
  assert((await request('start')).events);
  console.log('Mic lease active');
  while(Date.now()<end && Date.now()-last<75000 && (confirmed<10||playback)){
    await sleep(250);
    const {events}=await request('poll');
    assert(events,'Lost microphone lease.');
    for(const event of events){
      if(event.kind==='standby'||event.kind==='listening'||event.kind==='stop') console.log(event.kind);
      if(event.kind==='listening'||event.kind==='stop'){
        if(playback?.playing && playback.exitCode===null && playback.kill()) {
          interrupted++;console.log('Speech interruption',interrupted);
        } else playback?.kill();
        playback=undefined;
        if(event.kind==='stop') pending=0;
        last=Date.now();
      }
      if(event.kind==='command'){
        pending=event.value.toLowerCase()==='open chrome'?Date.now()+30000:0;
        console.log(pending?'Awaiting exact Chrome confirmation':'Command did not match');
      }
      if(event.kind==='confirm'){
        const valid=event.value==='confirm open chrome'&&pending>Date.now()&&confirmed<10;
        pending=0;
        if(!valid)continue;
        await idle();
        const r=await execute('Open Chrome');
        if(!r.output?.verified){console.log('Window unverified');continue;}
        console.log('Verified cycle',++confirmed,r.output.executionId);
        play();
        last=Date.now();
      }
      if(event.kind==='missed')console.log('Missed command',event.value);
    }
  }
}finally{
  playback?.kill();
  await request('stop');
  console.log({confirmed,interrupted});
}
if(confirmed!==10||interrupted<3)process.exitCode=1;
