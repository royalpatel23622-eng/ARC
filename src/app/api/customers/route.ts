import {NextRequest} from 'next/server';
import {z} from 'zod';
import {requireApiAuth} from '@/lib/auth/session';
import {canonicalOrigin,database,digest,fail,reply,token,validOrigin} from '@/lib/essential/server';
import {access} from '@/lib/essential/model';
import {isEmailAllowed} from '@/lib/config';

const command=z.discriminatedUnion('action',[
  z.object({action:z.literal('invite'),email:z.string().trim().email().max(254)}).strict(),
  z.object({action:z.literal('replace'),id:z.string().uuid()}).strict(),
  z.object({action:z.literal('renew'),id:z.string().uuid(),reference:z.string().regex(/^\d{12}$/)}).strict()
]);
export async function POST(req:NextRequest){
  if(!validOrigin(req))return fail('Invalid request',403);
  const auth=await requireApiAuth();
  if(!auth.user||auth.user.mode!=='supabase'||auth.user.id!==process.env.ARC_ESSENTIAL_OWNER_ID)
    return fail('Owner access required',403);
  try{
    const db=database();
    const body=await req.json().catch(()=>null);
    if(body?.action==='list'){
      const {data,error}=await db.from('essential_members').select('id,email,started_at,paid_until').order('email');
      if(error)throw error;
      return reply({members:data.map(r=>({id:r.id,email:r.email,...access(r,Date.now())}))});
    }
    const parsed=command.safeParse(body);
    if(!parsed.success)return fail('Check the email or 12-digit UPI reference.');
    const c=parsed.data;
    if(c.action==='renew'){
      const {data,error}=await db.rpc('essential_renew',{member:c.id,utr:c.reference,verifier:auth.user.id});
      if(error?.code==='23505')return fail('This payment was already credited.',409);
      if(error)throw error;
      return reply({until:data});
    }
    const secret=token();
    const invite={invite_hash:digest(secret),invite_until:new Date(Date.now()+86400000).toISOString()};
    if(c.action==='invite'&&isEmailAllowed(c.email))return fail('Private accounts cannot join the trial.');
    const table=db.from('essential_members');
    const {error,data}=await (c.action==='invite'
      ?table.insert({...invite,email:c.email.toLowerCase()})
      :table.update(invite).eq('id',c.id)).select('id').single();
    if(error?.code==='23505')return fail('Already invited. Use a replacement link.',409);
    if(error||!data)throw error;
    return reply({link:new URL('/essential#'+secret,canonicalOrigin(req)).href});
  }catch{return fail('Customer service unavailable. Check configuration and migration 0019.',503)}
}
