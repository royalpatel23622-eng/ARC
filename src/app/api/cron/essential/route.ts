import {timingSafeEqual} from 'node:crypto';
import {sendNotification} from 'web-push';
import {getEssentialCronSecret,getWebPushConfig} from '@/lib/config';
import {access,pending} from '@/lib/essential/model';
import {database,fail,nextAlert,reply,save,type Row} from '@/lib/essential/server';

export async function POST(req:Request){
  const key=getEssentialCronSecret();
  const expected=Buffer.from('Bearer '+key);
  const supplied=Buffer.from(req.headers.get('authorization')||'');
  if(key.length<24||expected.length!==supplied.length||!timingSafeEqual(expected,supplied))
    return fail('Unauthorized',401);
  const web=getWebPushConfig();
  if(!web.configured)return fail('Web Push unavailable',503);
  try{
    const now=Date.now();
    const {data,error}=await database().from('essential_members').select('*')
      .not('subscription','is',null).lte('next_push',new Date(now).toISOString())
      .order('next_push').limit(20).returns<Row[]>();
    if(error)throw error;
    let sent=0,failed=0;
    await Promise.all(data.map(async row=>{
      if(!row.subscription||!row.profile)return;
      if(access(row,now).state==='Expired'||Date.parse(row.session_until||'')<=now){
        await save(row,{next_push:null,subscription:null});
        return;
      }
      const count=pending(row.tasks).filter(t=>Date.parse(t.due)<=now).length;
      const hindi=row.profile.language==='Hindi';
      const message=count
        ?(hindi?`${count} काम बाकी हैं। समय बदलें या पूरे करें।`:`${count} due. Complete or reschedule your tasks.`)
        :(hindi?'आपके ट्रायल का आखिरी दिन है।':'Your Essential trial ends within 24 hours.');
      // Claim with optimistic concurrency. A crashed worker releases the lease after five minutes.
      const claimed=await save(row,{next_push:new Date(now+300000).toISOString()});
      if(!claimed)return;
      try{
        await sendNotification(row.subscription,JSON.stringify({title:'ARC Essential',body:message,
          tag:'arc-essential',targetUrl:'/essential'}),{TTL:300,timeout:6000,vapidDetails:{
          subject:web.subject,publicKey:web.publicKey,privateKey:web.privateKey}});
        sent++;
      }catch(e){
        failed++;
        if(e&&typeof e==='object'&&'statusCode' in e&&[404,410].includes(Number(e.statusCode)))
          await save(claimed,{subscription:null,next_push:null});
        return;
      }
      await save(claimed,{next_push:nextAlert(row,now,true)});
    }));
    return reply({sent,failed});
  }catch{return fail('Reminder service unavailable',503)}
}
