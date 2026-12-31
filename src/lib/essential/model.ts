import {z} from 'zod';

export const profileSchema = z.object({
  name:z.string().trim().min(1).max(40),
  language:z.enum(['English','Hindi','Hinglish']),
  interval:z.enum(['30','60','180','1440']),
  goal:z.enum(['Personal','Study','Work'])
}).strict();
export type Profile = z.infer<typeof profileSchema>;
export const taskSchema = z.object({
  title:z.string().trim().min(1).max(140),
  due:z.string().datetime(),
  repeat:z.enum(['Once','Daily','Weekly','Monthly']),
  priority:z.enum(['High','Normal','Low'])
}).strict();
export type Task = z.infer<typeof taskSchema> & {
  id:string; status:'Pending'|'In progress'|'Done'; completed?:string; anchor:number;
};
export type Access = {started_at:string|null; paid_until:string|null};
export function access(row:Access, now:number){
  if(!row.started_at) return {state:'Invited',until:null};
  const end = row.paid_until ? Date.parse(row.paid_until) : Date.parse(row.started_at)+48*3600000;
  return {state: now>=end?'Expired':row.paid_until?'Paid':'Trial',until:new Date(end).toISOString()};
}
export type Desk = ReturnType<typeof access> & {
  workspace:string; profile:Profile; tasks:Task[]; revision:number; push:boolean; key:string; upi:string;
};
export const byDue = (a:Task,b:Task)=> Date.parse(a.due)-Date.parse(b.due);
export const pending = (tasks:Task[])=>tasks.filter(t=>t.status!=='Done').sort(byDue);
export const ist = (stamp:number)=>new Date(stamp+330*60000).toISOString().slice(0,16);
export const dayOfMonth = (due:string)=>Number(ist(Date.parse(due)).slice(8,10));

// A recurring task remains overdue until acknowledged. Skip missed occurrences.
export function following(task:Task,now:number){
  if(task.repeat==='Once') return null;
  const d = new Date(Date.parse(task.due)+330*60000);
  do {
    if(task.repeat==='Monthly'){
      d.setUTCMonth(d.getUTCMonth()+2,0);
      d.setUTCDate(Math.min(task.anchor,d.getUTCDate()));
    }else d.setUTCDate(d.getUTCDate()+(task.repeat==='Weekly'?7:1));
  }while(d.getTime()-330*60000<=now);
  return new Date(d.getTime()-330*60000).toISOString();
}
export function briefing(profile:Profile,tasks:Task[],now:number){
  const open=pending(tasks);
  const late=open.filter(t=>Date.parse(t.due)<=now);
  const today=ist(now).slice(0,10);
  const done=tasks.filter(t=>t.completed&&ist(Date.parse(t.completed)).startsWith(today)).length;
  const next=late.find(t=>t.priority==='High')??open[0];
  const evening=Number(ist(now).slice(11,13))>=17;
  const name=profile.name;
  const when=next?new Date(next.due).toLocaleString(profile.language==='Hindi'?'hi-IN':'en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',hour:'numeric',minute:'2-digit'}):'';
  if(profile.language==='Hindi') return `नमस्ते ${name}। ${evening?'शाम की समीक्षा':'आज की योजना'}। आज ${done} काम पूरे हुए। ${open.length} काम बाकी हैं। ${late.length} की समय सीमा बीत गई है। ${next?`अगला काम है ${next.title}। तय समय ${when}।`:'अभी कोई काम बाकी नहीं है।'} ${late.length?'पहले इसे पूरा करें या नया समय चुनें।':''}`;
  if(profile.language==='Hinglish') return `Hi ${name}! ${evening?'Shaam ka review':'Aaj ka plan'}. Aaj ${done} tasks complete hue. ${open.length} pending hain aur ${late.length} overdue. ${next?`Agla kaam hai ${next.title}, ${when}.`:'Saare kaam ho gaye!'} ${late.length?'Pehle ise finish karo ya naya time set karo.':''}`;
  return `${evening?'Good evening':'Hello'}, ${name}. You finished ${done} today. ${open.length} pending, ${late.length} overdue. ${next?`Next up, ${next.title}, due ${when}.`:'You’re all caught up.'} ${late.length?'Finish it first or choose a new time.':''}`;
}
