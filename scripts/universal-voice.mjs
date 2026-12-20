import {spawn} from 'node:child_process';
import {mkdtempSync,appendFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {chromium} from 'playwright-core';
const root=mkdtempSync(join(tmpdir(),'arc-interaction-'));
const email='tester@arc.local', password=randomUUID(), base='http://127.0.0.1:3297';
const env={...process.env,ARC_DATA_DIR:root,ARC_LOCAL_PASSWORD:password,ARC_SESSION_SECRET:randomUUID()+randomUUID(),ARC_ALLOWED_EMAIL:email,ARC_ACCEPTANCE_WEB:'1',
 NEXT_PUBLIC_SUPABASE_URL:' ',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:' ',NEXT_PUBLIC_SUPABASE_ANON_KEY:' ',SUPABASE_SERVICE_ROLE_KEY:' '};
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--hostname','127.0.0.1','--port','3297'],{env,stdio:'ignore',windowsHide:true});
let browser;
let cycles=0,stops=0;
const run=randomUUID();
mkdirSync('.arc-data',{recursive:true});
const record=(kind,detail={})=>appendFileSync('.arc-data/universal-acceptance.jsonl',JSON.stringify({run,at:new Date().toISOString(),kind,...detail})+'\n');
try{
 for(let i=0;i<90;i++){if(server.exitCode!==null)throw Error('Test server failed');if(await fetch(base+'/login').then(r=>r.ok).catch(()=>false))break;await sleep(650);}
 const {SystemRoot,TEMP,TMP,USERPROFILE,LOCALAPPDATA,APPDATA,ProgramFiles}=process.env;
 browser=await chromium.launch({channel:'chrome',chromiumSandbox:true,headless:false,env:{SystemRoot,TEMP,TMP,USERPROFILE,LOCALAPPDATA,APPDATA,ProgramFiles}});
 const context=await browser.newContext();
 const login=await context.request.post(base+'/api/auth/login',{data:{email,password}});
 if(!login.ok())throw Error('Test login failed '+login.status());
 const page=await context.newPage();await page.goto(base+'/arc');
 let lastWake=0,current=false,lastPrompt='',pendingLaunch='',spokenApproval=false;
 await page.evaluate(()=>{window.__arcAudio=null;const Original=window.Audio;window.Audio=function(src){return window.__arcAudio=new Original(src);};});
 page.on('response',async res=>{
 try{
 const path=new URL(res.url()).pathname;
 if(path==='/api/wake/speech' && res.request().method()==='POST'){
 const data=await res.json();if(data.error)console.log('Voice API',res.status(),String(data.error).slice(0,170));for(const event of data.events||[]){
 if(event.kind==='standby')console.log('Windows recognizer on standby');
 if(event.kind==='listening'){lastWake=Date.now();current=false;pendingLaunch='';spokenApproval=false;console.log('Listening');}
 if(event.kind==='confirm'&&pendingLaunch)spokenApproval=true;
 if(event.kind==='missed')console.log('Missed command',event.value||'no match');
 if(event.kind==='command'){lastPrompt=event.value;current=Date.now()-lastWake<60000;console.log('Command recognized');}
 if(event.kind==='stop')console.log('Spoken stop detected');
 }}
 if(path==='/api/wake/transcribe'){
 const d=await res.json();if(d.text){lastPrompt=d.text;current=Date.now()-lastWake<60000;console.log('Transcribed command');}else console.log('Transcription error',res.status(),d.error);
 }
 if(path==='/api/ai/chat'&&res.request().method()==='POST'){
 const data=await res.json();
 if(current)console.log('Voice chat response',{status:res.status(),matched:data.userMessage?.content===lastPrompt,
   action:data.assistantMessage?.pending_action?.type,sources:data.assistantMessage?.sources?.length});
 if(current && data.userMessage?.content===lastPrompt && data.assistantMessage?.pending_action?.type==='execute_computer_command'){
   pendingLaunch=data.assistantMessage.id;
 }
 if(current && data.userMessage?.content===lastPrompt && data.assistantMessage?.sources?.some(s=>s.type==='search')){
 current=false;record('verified search',{sources:data.assistantMessage.sources.length});console.log('Verified voice search',++cycles,data.assistantMessage.sources.length);
 }}
 if(path==='/api/ai/actions'&&res.request().method()==='POST'&&current&&spokenApproval){
   const decision=res.request().postDataJSON();
   const d=await res.json();
   if(res.ok()&&decision.decision==='confirm'&&decision.messageId===pendingLaunch&&d.message?.id===pendingLaunch&&/visible|foreground/i.test(d.result)){
     current=false;pendingLaunch='';spokenApproval=false;
     record('verified app');console.log('Verified voice app',++cycles);
   }
 }
 }catch{}
 });
 await page.evaluate(()=>{window.__arcInterrupted=0;const real=window.fetch;window.fetch=async(...args)=>{
 const response=await real(...args);if(String(args[0]).endsWith('/api/wake/speech') && String(args[1]?.body).includes('"poll"')){
 const events=(await response.clone().json()).events||[];const player=window.__arcAudio;
 if(events.some(e=>e.kind==='stop')){
   if(player&&!player.paused&&player.currentTime>0){
     const paused=()=>{if(!player.ended)window.__arcInterrupted++;};
     player.addEventListener('pause',paused,{once:true});
     setTimeout(()=>player.removeEventListener('pause',paused),700);
   }else if(window.speechSynthesis.speaking&&!window.speechSynthesis.paused){
     const synth=window.speechSynthesis;
     const cancel=synth.cancel;
     const observed=function(){synth.cancel=cancel;cancel.call(synth);
       setTimeout(()=>{if(!synth.speaking)window.__arcInterrupted++;},100);};
     synth.cancel=observed;
     setTimeout(()=>{if(synth.cancel===observed)synth.cancel=cancel;},700);
   }
 }
 }return response;};});
 const typed=await context.request.post(base+'/api/ai/chat',{data:{message:'Find the official Ollama documentation.'}});
 const verified=await typed.json();if(!verified.assistantMessage?.sources?.some(s=>s.id.includes('docs.ollama.com')))throw Error('Typed routing failed');
 console.log('Typed chat and verified source passed.');
 if(process.argv.includes('--groq'))await page.getByLabel('Wake command language').selectOption('groq');
 await page.getByRole('button',{name:'Enable ARC arise'}).click();
 let ready=false;
 for(let n=0;n<24;n++){const h=await (await fetch('http://127.0.0.1:47821/health')).json();
 if(h.wakeActive&&h.microphoneEnabled){ready=true;break;}await sleep(500);}
 if(!ready)throw Error('Windows microphone lease failed');
 console.log('MIC READY. Say ARC arise, wait for Listening, then your request.');
 const until=Date.now()+10*60000;
 while(Date.now()<until&&(cycles<10||stops<3)){
 await sleep(500);
 const actual=await page.evaluate(()=>window.__arcInterrupted);if(actual>stops){stops=actual;record('spoken interruption',{total:stops});console.log('Spoken interruptions',stops);}
 }
 console.log({cycles,stops});if(cycles<10||stops<3)process.exitCode=1;
}finally{
 record('run ended',{cycles,stops});
 try{await browser?.close();}finally{server.kill();}
}
