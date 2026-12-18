// Real muted Chrome audio element + synthetic stop. Does not test a microphone.
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {chromium} from 'playwright-core';
import {call} from './live-session.mjs';
import assert from 'node:assert/strict';
const reply=await call('/speech',{action:'synthesize',text:'Google Chrome is visible.',speed:1});
assert(reply.audio);
const source=readFileSync('src/lib/ai/neural-playback.ts','utf8');
const moduleText=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {SystemRoot,TEMP,TMP,USERPROFILE,LOCALAPPDATA,APPDATA,ProgramFiles}=process.env;
const browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true,
  env:{SystemRoot,TEMP,TMP,USERPROFILE,LOCALAPPDATA,APPDATA,ProgramFiles},args:['--mute-audio']});
try {
  const page=await browser.newPage();
  await page.route('**/*',route=>route.fulfill(route.request().url().endsWith('/api/wake/speech')?
    {json:reply}:{contentType:'text/html',body:'<button>Test</button>'}));
  await page.goto('https://arc.invalid/');
  await page.locator('button').click();
  const runs=await page.evaluate(async code=>{
    const url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
    const {playNeural}=await import(url);
    const AudioClass=window.Audio;
    const players=[];
    window.Audio=function(src){ const player=new AudioClass(src); players.push(player);return player; };
    const result=[];
    for(let i=0;i<3;i++){
      const ctrl=new AbortController();
      let during=false;
      try{
        await playNeural('Google Chrome is visible.',1,ctrl.signal,()=>setTimeout(()=>{
          const player=players.at(-1);
          during=!player.paused&&player.currentTime>0;
          ctrl.abort();
        },240));
      }catch(error){
        result.push(during && error.name==='AbortError' && players.at(-1).paused);
      }
    }
    return result;
  },moduleText);
  console.log('Programmatic playback stops',runs);
  assert.deepEqual(runs,[true,true,true]);
} finally {await browser.close();}

