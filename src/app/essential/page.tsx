'use client';
import {useEffect,useState,type FormEvent} from 'react';
import {Bell,Play,RefreshCw,Check,Plus,Square} from 'lucide-react';
import {briefing,ist,pending,type Desk,type Profile} from '@/lib/essential/model';
import s from './desk.module.css';

async function request(body:object){
  const response=await fetch('/api/essential',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error);
  return data;
}
function Preferences({initial,busy,submit}:{initial?:Profile;busy:boolean;submit:(profile:object)=>void}){
  return <form onSubmit={e=>{e.preventDefault();submit(Object.fromEntries(new FormData(e.currentTarget)))}}>
    <label>Call me<input name="name" defaultValue={initial?.name} required maxLength={40} placeholder="Your first name"/></label>
    <label>Main focus<select name="goal" defaultValue={initial?.goal}><option>Personal</option><option>Study</option><option>Work</option></select></label>
    <label>Spoken briefing<select name="language" defaultValue={initial?.language}><option>English</option><option>Hindi</option><option>Hinglish</option></select></label>
    <label>Repeat overdue alerts<select name="interval" defaultValue={initial?.interval??'60'}><option value="30">Every 30 minutes</option><option value="60">Every hour</option><option value="180">Every 3 hours</option><option value="1440">Every day</option></select></label>
    <button disabled={busy} className={s.primary}>{initial?'Save preferences':'Start my 48-hour trial'}</button>
  </form>;
}
const local=(value:string)=>{
  const d=new Date(value+'+05:30');
  if(!value||Number.isNaN(d.getTime()))throw new Error('Choose a valid date and time.');
  return d.toISOString();
};
const dateText=(value:string)=>new Date(value).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata'});
export default function Essential(){
  const [desk,setDesk]=useState<Desk>();
  const [invite,setInvite]=useState<{code:string;returning:boolean}>();
  const [notice,tell]=useState('Opening your workspace…');
  const [busy,wait]=useState(false);
  const [now,tick]=useState(0);
  const [talking,speak]=useState(false);
  const [tab,choose]=useState('Today');
  useEffect(()=>{
    const code=location.hash.slice(1);
    let active=true;
    const start=async()=>{
      try{
        if(code){
          const result=await request({action:'inspect',code});
          if(active)setInvite({code,returning:result.returning});
        }else{
          const result=await request({action:'read'});
          if(active)setDesk(result);
        }
        if(active)tell('');
      }catch(e){if(active)tell((e as Error).message)}
      if(active)tick(Date.now());
    };
    void start();
    const timer=setInterval(()=>tick(Date.now()),15000);
    return ()=>{active=false;clearInterval(timer);window.speechSynthesis?.cancel()};
  },[]);
  async function run(body:object,success=''){
    wait(true);tell('');
    try{
      const data=await request(body);
      if(data.ok){window.speechSynthesis?.cancel();setDesk(undefined);tell('Signed out. Ask the owner for a new sign-in link.')}
      else{history.replaceState(history.state,'','/essential');setInvite(undefined);setDesk(data);tick(Date.now());tell(success)}
      return true;
    }catch(e){tell((e as Error).message);return false}
    finally{wait(false)}
  }
  const edit=(change:object,success='')=>run({change,workspace:desk?.workspace,revision:desk?.revision},success);
  async function enable(){
    try{
      if(!desk?.key||!('PushManager' in window)||!('serviceWorker' in navigator)||!('Notification' in window))
        throw Error('Web Push unavailable. Use a supported browser and check setup.');
      if(await Notification.requestPermission()!=='granted')throw Error('Allow notifications in your browser settings.');
      const reg=await navigator.serviceWorker.register('/sw.js',{scope:'/essential'});
      if(!reg.active){
        await new Promise<void>((resolve,reject)=>{
          const worker=reg.installing||reg.waiting;
          if(!worker)return resolve();
          const timer=setTimeout(()=>reject(new Error('Reminder service took too long to start. Try again.')),10000);
          worker.addEventListener('statechange',()=>{
            if(worker.state==='activated'){clearTimeout(timer);resolve();}
            else if(worker.state==='redundant'){clearTimeout(timer);reject(new Error('Reminder service failed to activate.'));}
          });
        });
      }
      const subscription=await reg.pushManager.getSubscription()??await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:desk.key});
      await edit({action:'push',subscription:subscription.toJSON()},'Reminders enabled on this device.');
    }catch(e){tell((e as Error).message)}
  }
  function listen(text:string){
    if(!window.speechSynthesis)return tell('Audio unavailable. You can still read the briefing.');
    speechSynthesis.cancel();
    if(talking){speak(false);return}
    const lang=desk?.profile.language==='Hindi'?'hi-IN':'en-IN';
    const utterance=new SpeechSynthesisUtterance(text);
    utterance.lang=lang;
    const voices=speechSynthesis.getVoices();
    const voice=voices.find(v=>v.lang===lang)??voices.find(v=>v.lang.startsWith(lang.slice(0,2)));
    if(voices.length&&!voice)return tell('Install a '+lang+' voice on this device to listen.');
    if(voice)utterance.voice=voice;
    utterance.onend=()=>speak(false);
    utterance.onerror=()=>{speak(false);tell('Playback stopped. Check your device voice settings.')};
    speak(true);speechSynthesis.speak(utterance);
  }
  async function add(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=e.currentTarget;
    const task=Object.fromEntries(new FormData(form));
    try{
      if(await edit({action:'add',task:{...task,due:local(String(task.due))}},'Task added.')){
        form.reset();choose('All');
      }
    }catch(err){tell((err as Error).message)}
  }
  const expired=!!desk?.until&&now>=Date.parse(desk.until);
  const open=pending(desk?.tasks??[]);
  const today=ist(now).slice(0,10);
  const done=(desk?.tasks??[]).filter(t=>t.status==='Done').reverse();
  const items=tab==='Done'?done:tab==='All'?open:open.filter(t=>ist(Date.parse(t.due)).slice(0,10)<= (tab==='Today'?today:ist(now+6*86400000).slice(0,10)));
  const text=desk?briefing(desk.profile,desk.tasks,now):'';
  return <main className={s.wrap}>
    <header className={s.bar}><span className={s.tag}>ARC / Essential</span>
      {desk&&<div className={s.row}><button disabled={busy} onClick={()=>run({action:'read'})}><RefreshCw size={15}/>Refresh</button>
        <button disabled={busy} onClick={()=>{if(confirm('Sign out and stop reminders? You’ll need a new link to sign in.'))void run({action:'logout'})}}>Sign out</button></div>}
    </header>
    {notice&&<div className={s.notice} role="status">{notice}</div>}
    {invite&&<section className={s.narrow}><div className={s.hero}>
      {invite.returning?<><h1>Welcome back</h1><p>Continue here and sign out your previous device. Enable reminders again after signing in.</p>
        <button className={s.primary} disabled={busy} onClick={()=>run({action:'redeem',code:invite.code})}>Continue on this device</button></>:
        <><h1>Make ARC yours</h1><p>Try Essential for 48 hours. No card or automatic renewal. Continue for ₹199 a month or keep read-only access.</p>
          <Preferences busy={busy} submit={profile=>run({action:'redeem',code:invite.code,profile})}/></>}
    </div></section>}
    {desk&&<>
      <section className={s.hero}>
        <div className={s.bar}><span className={s.tag}>{desk.profile.goal} / Daily briefing</span>
          <strong>{expired?'Read only':desk.state+' until '+dateText(desk.until!)} · IST</strong></div>
        <h1>{desk.profile.name}, {open.length?open.length+' to do':'you’re all caught up'}</h1>
        <p lang={desk.profile.language==='Hindi'?'hi':'en'}>{text}</p>
        <div className={s.row}><button className={s.primary} onClick={()=>listen(text)}>{talking?<><Square size={16}/>Stop</>:<><Play size={16}/>Listen in {desk.profile.language}</>}</button>
        {!expired&&<button disabled={busy} onClick={()=>desk.push?edit({action:'push',subscription:null}):enable()}><Bell size={16}/>{desk.push?'Turn off alerts':'Enable reminders'}</button>}</div>
      </section>
      {expired&&<p className={s.notice}>Your access ended. Renew below and refresh to resume editing and reminders.</p>}
      <div className={s.grid}><div>
        <section className={s.box}><h2>Your tasks</h2>
          <div className={s.row}>{['Today','7 days','All','Done'].map(t=><button key={t} aria-pressed={tab===t} onClick={()=>choose(t)}>{t}</button>)}</div>
          <p style={{margin:'14px 0'}}>{tab==='Done'?'Completed task history':'Overdue tasks carry forward until you finish or reschedule them.'}</p>
          {!items.length&&<p>No tasks in this view.</p>}
          {items.map(t=><article className={s.item} key={t.id}>
            <div className={s.bar}><strong>{t.title}</strong><small>{t.status} · {t.priority}</small></div>
            <small>{t.completed?'Completed '+dateText(t.completed):(Date.parse(t.due)<=now?'Overdue · ':'')+dateText(t.due)} IST · {t.repeat}</small>
            {!expired&&!t.completed&&<>
              <div className={s.row}><button className={s.primary} disabled={busy} onClick={()=>edit({action:'finish',id:t.id})}><Check size={16}/>Done</button>
                {t.status==='Pending'&&<button disabled={busy} onClick={()=>edit({action:'start',id:t.id})}>Start</button>}</div>
              <details><summary>Reschedule</summary><form onSubmit={e=>{
                e.preventDefault();
                try{
                  void edit({action:'move',id:t.id,due:local(String(new FormData(e.currentTarget).get('due')))},'Rescheduled.');
                }catch(err){tell((err as Error).message)}
              }}><label>New time · IST<input type="datetime-local" name="due" defaultValue={ist(Date.parse(t.due))} required/></label>
              <button disabled={busy}>Save new time</button></form></details></>}
          </article>)}
        </section></div>
        <aside>
          {!expired&&<section className={s.box}><h2>Add a task</h2>
            <form onSubmit={add}>
              <label>Task<input required maxLength={140} name="title" placeholder="Pay electricity bill"/></label>
              <label>Due · India time<input type="datetime-local" name="due" required defaultValue={ist(now+3600000)}/></label>
              <label>Repeat<select name="repeat"><option>Once</option><option>Daily</option><option>Weekly</option><option>Monthly</option></select></label>
              <label>Priority<select name="priority"><option>Normal</option><option>High</option><option>Low</option></select></label>
              <button className={s.primary} disabled={busy}><Plus size={16}/>Add task</button>
            </form>
          </section>}
          {!expired&&<details className={s.box}><summary>Briefing & reminder settings</summary>
            <Preferences initial={desk.profile} busy={busy} submit={profile=>edit({action:'profile',profile},'Preferences updated.')}/></details>}
          <section className={s.box}><h2>₹199 / month</h2>
            <p>No automatic charges. {desk.upi?'Pay via UPI and share the bank reference with the owner for verification.':'Contact the owner for payment instructions.'}</p>
            {desk.upi&&<div className={s.fields}><strong style={{overflowWrap:'anywhere'}}>{desk.upi}</strong>
              <a href={'upi://pay?pa='+encodeURIComponent(desk.upi)+'&pn=ARC&am=199&cu=INR'}>Open UPI app</a></div>}
          </section>
        </aside>
      </div>
    </>}
  </main>;
}
