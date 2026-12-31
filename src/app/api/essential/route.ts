import {NextRequest} from 'next/server';
import {z} from 'zod';
import {access,dayOfMonth,following,profileSchema,taskSchema,type Task} from '@/lib/essential/model';
import {database,digest,cookie,fail,reply,token,view,save,validOrigin,nextAlert,sessionSeconds,type Row} from '@/lib/essential/server';
import {pushSubscriptionInputSchema} from '@/lib/push/web-push-service';

const redeem=z.object({action:z.literal('redeem'),code:z.string().regex(/^[a-f0-9]{64}$/),profile:profileSchema.optional()}).strict();
const id=z.string().uuid();
const edit=z.discriminatedUnion('action',[
  z.object({action:z.literal('add'),task:taskSchema}).strict(),
  z.object({action:z.literal('move'),id,due:z.string().datetime()}).strict(),
  z.object({action:z.literal('finish'),id}).strict(),
  z.object({action:z.literal('start'),id}).strict(),
  z.object({action:z.literal('profile'),profile:profileSchema}).strict(),
  z.object({action:z.literal('push'),subscription:pushSubscriptionInputSchema.nullable()}).strict()
]);

export async function POST(req:NextRequest){
  if(!validOrigin(req))return fail('Invalid request',403);
  const body=await req.json().catch(()=>null);
  const now=Date.now();
  const denied=()=>fail('Open a fresh invitation or ask the owner for a sign-in link.',401);
  try{
    const db=database();
    if(body?.action==='redeem'||body?.action==='inspect'){
      const parsed=redeem.safeParse({...body,action:'redeem'});
      if(!parsed.success)return denied();
      const hash=digest(parsed.data.code);
      const {data:row,error}=await db.from('essential_members').select('id,started_at,revision')
        .eq('invite_hash',hash).gt('invite_until',new Date(now).toISOString()).maybeSingle();
      if(error)throw error;
      if(!row)return denied();
      if(body.action==='inspect')return reply({returning:!!row.started_at});
      if(!row.started_at&&!parsed.data.profile)return fail('Finish setup to activate.');
      const secret=token();
      const {data,error:writeError}=await db.from('essential_members').update({
        invite_hash:null,invite_until:null,session_hash:digest(secret),revision:row.revision+1,
        session_until:new Date(now+sessionSeconds*1000).toISOString(),subscription:null,next_push:null,
        ...(!row.started_at?{profile:parsed.data.profile,started_at:new Date(now).toISOString()}:{})
      }).eq('id',row.id).eq('invite_hash',hash).eq('revision',row.revision).select().maybeSingle<Row>();
      if(writeError)throw writeError;
      if(!data)return denied();
      const res=view(data,now);
      res.cookies.set(cookie,secret,{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',path:'/api/essential',maxAge:sessionSeconds});
      return res;
    }
    const secret=req.cookies.get(cookie)?.value;
    if(!secret)return denied();
    const {data:row,error}=await db.from('essential_members').select('*').eq('session_hash',digest(secret))
      .gt('session_until',new Date(now).toISOString()).maybeSingle<Row>();
    if(error)throw error;
    if(!row?.profile)return denied();
    if(body?.action==='read')return view(row,now);
    const conflict=()=>fail('Your workspace changed. Refresh and try again.',409);
    if(body?.action==='logout'){
      if(!await save(row,{session_hash:null,session_until:null,subscription:null,next_push:null}))return conflict();
      const res=reply({ok:true});
      res.cookies.set(cookie,'',{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',maxAge:0,path:'/api/essential'});
      return res;
    }
    const parsed=edit.safeParse(body?.change);
    if(!parsed.success)return fail('Check your changes and try again.');
    const c=parsed.data;
    if(access(row,now).state==='Expired'&&!(c.action==='push'&&!c.subscription))
      return fail('Your plan has ended. Your history is still available.',402);
    if(row.id!==body.workspace||row.revision!==body.revision)return conflict();
    if(c.action==='push')row.subscription=c.subscription;
    else if(c.action==='profile')row.profile=c.profile;
    else if(c.action==='add'){
      const task:Task={...c.task,id:crypto.randomUUID(),status:'Pending',anchor:dayOfMonth(c.task.due)};
      row.tasks.push(task);
    }else{
      const task=row.tasks.find(t=>t.id===c.id&&t.status!=='Done');
      if(!task)return fail('Open task unavailable.',404);
      if(c.action==='move'){
        task.due=c.due;
        task.anchor=dayOfMonth(c.due);
      }else if(c.action==='start')task.status='In progress';
      else{
        const due=following(task,now);
        if(due)row.tasks.push({...task,due,id:crypto.randomUUID(),status:'Pending'});
        task.status='Done';
        task.completed=new Date(now).toISOString();
      }
    }
    // Keep the next repeat for existing overdue tasks when editing unrelated items.
    let next=nextAlert(row,now);
    if(row.next_push&&next&&Date.parse(next)<=now&&Date.parse(row.next_push)>now&&
       c.action!=='profile'&&c.action!=='push'&&
       !(c.action==='add'&&Date.parse(c.task.due)<=now)&&
       !(c.action==='move'&&Date.parse(c.due)<=now)){
      const nextDue=nextAlert(row,now,true);
      next=nextDue&&Date.parse(nextDue)<Date.parse(row.next_push)?nextDue:row.next_push;
    }
    const saved=await save(row,{tasks:row.tasks,profile:row.profile,subscription:row.subscription,next_push:next});
    return saved?view(saved,now):conflict();
  }catch(error){
    if(error instanceof Error&&error.message==='Device in use')
      return fail('This browser already receives alerts for another account. Sign out there first.',409);
    return fail('Cannot load ARC Essential. Try again shortly.',503)}
}
