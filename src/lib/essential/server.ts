import {createHash,randomBytes} from 'node:crypto';
import {NextRequest,NextResponse} from 'next/server';
import {createClient} from '@supabase/supabase-js';
import {getSupabasePublicConfig,getWebPushConfig,resolveSupabaseServiceRoleKey} from '@/lib/config';
import {buildServiceRoleClientOptions} from '@/lib/integrations/token-vault';
import {access, type Access,type Profile,type Task, pending} from './model';
import type {PushSubscription} from 'web-push';

export type Row=Access & {
  id:string; email:string; profile:Profile|null; revision:number; tasks:Task[];
  subscription:PushSubscription|null; next_push:string|null; session_until:string|null;
};
export const cookie='arc_essential';
export const sessionSeconds=30*86400;
export const token=()=>randomBytes(32).toString('hex');
export const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
export function database(){
  const cfg=getSupabasePublicConfig(), key=resolveSupabaseServiceRoleKey();
  if(!cfg.configured||!key||!process.env.ARC_ESSENTIAL_OWNER_ID) throw Error('Disabled');
  return createClient(cfg.url,key,buildServiceRoleClientOptions(key));
}
export function reply(data:unknown,status=200){
  return NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
}
export const fail=(error:string,status=400)=>reply({error},status);
function normalizeOrigin(raw:string|undefined|null):string|null{
  if(!raw)return null;
  try{
    const url=new URL(raw.startsWith('http')?raw:`https://${raw}`);
    if(url.protocol!=='https:'&&url.protocol!=='http:')return null;
    return url.origin;
  }catch{return null}
}
export function getTrustedOrigins(req:NextRequest):string[]{
  const origins=new Set<string>();
  const add=(value:string|null|undefined)=>{const o=normalizeOrigin(value);if(o)origins.add(o)};
  add(req.nextUrl.origin);
  add(process.env.NEXT_PUBLIC_APP_URL?.trim());
  if(process.env.VERCEL_URL?.trim())add(`https://${process.env.VERCEL_URL.trim()}`);
  if(process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim())add(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`);
  // Permit loopback alias matching strictly when the server itself is bound to loopback
  const host=req.nextUrl.hostname;
  if(host==='localhost'||host==='127.0.0.1'){
    const port=req.nextUrl.port?`:${req.nextUrl.port}`:'';
    add(`http://localhost${port}`);
    add(`http://127.0.0.1${port}`);
  }
  return [...origins];
}
export function validOrigin(req:NextRequest){
  const contentType=req.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if(contentType!=='application/json')return false;
  const origin=normalizeOrigin(req.headers.get('origin'));
  if(!origin)return false;
  // Strictly compare against server-side trusted origins; never trust arbitrary Host or X-Forwarded-Host headers
  return getTrustedOrigins(req).includes(origin);
}
export function canonicalOrigin(req:NextRequest):string{
  return (
    normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL?.trim()) ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
      ? normalizeOrigin(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`)
      : null) ||
    req.nextUrl.origin
  );
}
export async function save(row:Row, changes:Record<string,unknown>){
  const {data,error}=await database().from('essential_members')
    .update({...changes,revision:row.revision+1}).eq('id',row.id).eq('revision',row.revision)
    .select().maybeSingle<Row>();
  if(error?.code==='23505')throw new Error('Device in use');
  if(error)throw error;
  return data;
}
export function view(row:Row,now:number){
  const web=getWebPushConfig();
  return reply({...access(row,now),workspace:row.id,profile:row.profile,tasks:row.tasks,revision:row.revision,
    push:!!row.subscription,key:web.configured?web.publicKey:'',
    upi:process.env.ARC_ESSENTIAL_UPI?.trim()||''});
}
export function nextAlert(row:Row,now:number,afterSend=false){
  if(!row.profile||!row.subscription||!row.started_at)return null;
  const reminder=now+Number(row.profile.interval)*60000;
  const dates=pending(row.tasks).map(t=>Date.parse(t.due));
  const trialWarning=Date.parse(row.started_at)+86400000;
  if(!row.paid_until&&trialWarning>now) dates.push(trialWarning);
  if(!dates.length)return null;
  const first=Math.min(...dates.map(d=>afterSend&&d<=now?reminder:d));
  return new Date(Math.max(now,first)).toISOString();
}
