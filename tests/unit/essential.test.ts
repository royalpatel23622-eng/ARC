import {afterEach,describe,expect,it,vi} from 'vitest';
import {NextRequest} from 'next/server';
import {access,briefing,following,profileSchema,taskSchema,type Profile,type Task} from '@/lib/essential/model';
import {canonicalOrigin,digest,nextAlert,type Row} from '@/lib/essential/server';
import {POST} from '@/app/api/essential/route';
import {POST as customers} from '@/app/api/customers/route';
import {POST as cron} from '@/app/api/cron/essential/route';
const start='2027-01-31T10:00:00.000Z';
const ts=Date.parse(start);
const profile:Profile={name:'Test',language:'Hindi',goal:'Study',interval:'60'};
const task:Task={id:crypto.randomUUID(),title:'Practice',due:start,anchor:31,repeat:'Monthly',priority:'High',status:'Pending'};
const makeRequest=(body:object,secret='',origin='https://arc.test')=>new NextRequest('https://arc.test/api/essential',{
  method:'POST',headers:{origin,'content-type':'application/json',cookie:'arc_essential='+secret},body:JSON.stringify(body)
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();vi.restoreAllMocks()});
describe('Essential trial',()=>{
  it('expires exactly 48 hours after setup and honors manual renewal',()=>{
    const row={started_at:start,paid_until:null};
    expect(access({...row,started_at:null},ts).state).toBe('Invited');
    expect(access(row,ts+172799999).state).toBe('Trial');
    expect(access(row,ts+172800000).state).toBe('Expired');
    expect(access({...row,paid_until:'2027-03-02T00:00:00Z'},ts+172800000).state).toBe('Paid');
  });
  it('retains original month day after a short month',()=>{
    const feb=following(task,ts)!;
    expect(feb).toBe('2027-02-28T10:00:00.000Z');
    expect(following({...task,due:feb},ts)).toBe('2027-03-31T10:00:00.000Z');
    expect(following({...task,repeat:'Daily'},ts+86400000)).toBe('2027-02-02T10:00:00.000Z');
    expect(following({...task,repeat:'Once'},ts)).toBeNull();
  });
  it('repeats only pending work and schedules a trial warning',()=>{
    const row={profile,subscription:{},started_at:start,tasks:[task]} as Row;
    expect(nextAlert(row,ts,true)).toBe('2027-01-31T11:00:00.000Z');
    expect(nextAlert({...row,tasks:[]},ts)).toBe('2027-02-01T10:00:00.000Z');
    expect(nextAlert({...row,tasks:[{...task,status:'Done'}],paid_until:start},ts)).toBeNull();
    expect(nextAlert({...row,subscription:null},ts)).toBeNull();
  });
  it('reads real titles in each language and rejects injected fields',()=>{
    for(const language of ['Hindi','Hinglish','English'] as const)
      expect(briefing({...profile,language},[task],ts)).toContain(task.title);
    expect(profileSchema.safeParse({...profile,role:'Owner'}).success).toBe(false);
    expect(taskSchema.safeParse({...task,user_id:'other'}).success).toBe(false);
  });
  it('rejects cross-site requests, unverified owners and unauthenticated cron',async()=>{
    const req=makeRequest({action:'read'},'','https://example.org');
    expect((await POST(req)).status).toBe(403);
    expect((await customers(req)).status).toBe(403);
    expect((await cron(req)).status).toBe(401);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://mock.invalid');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY','mock');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','mock');
    vi.stubEnv('ARC_ESSENTIAL_OWNER_ID',crypto.randomUUID());
    const localProxyReq=new NextRequest('http://localhost:3100/api/essential',{
      method:'POST',
      headers:{origin:'http://127.0.0.1:3100',host:'127.0.0.1:3100','content-type':'application/json'},
      body:JSON.stringify({action:'read'}),
    });
    expect((await POST(localProxyReq)).status).toBe(401); // Same-origin loopback alias passes CSRF check, fails session check

    // Spoofed X-Forwarded-Host / Host headers MUST NEVER bypass origin validation or poison invite links
    const spoofedReq=new NextRequest('https://arc.example.com/api/essential',{
      method:'POST',
      headers:{
        origin:'https://evil.example',
        host:'evil.example',
        'x-forwarded-host':'evil.example',
        'x-forwarded-proto':'https',
        'content-type':'application/json',
      },
      body:JSON.stringify({action:'read'}),
    });
    expect((await POST(spoofedReq)).status).toBe(403);
    expect((await customers(spoofedReq)).status).toBe(403);
    vi.stubEnv('NEXT_PUBLIC_APP_URL','https://arc-sigma-wheat.vercel.app');
    expect(canonicalOrigin(spoofedReq)).toBe('https://arc-sigma-wheat.vercel.app');
  });
  it('stops reminders after completion, expiration, logout, and disable; prevents duplicate cron sends',async()=>{
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://mock.invalid');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY','mock');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','mock');
    vi.stubEnv('ARC_ESSENTIAL_OWNER_ID',crypto.randomUUID());
    vi.stubEnv('ARC_ESSENTIAL_CRON_SECRET','test-essential-cron-secret-24plus');
    vi.stubEnv('ARC_CRON_SECRET','other-arc-cron-secret-24plus-chars');
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY','BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U');
    vi.stubEnv('VAPID_PRIVATE_KEY','UUxI4O8-FbRouAevSmBQ6o18hgE4nSG3qwvJTfKc-ls');
    vi.stubEnv('VAPID_SUBJECT','mailto:test@example.com');

    const now=Date.now();
    const expiredRow={
      id:crypto.randomUUID(),email:'exp@example.org',revision:1,profile,tasks:[],
      started_at:new Date(now-49*3600000).toISOString(),paid_until:null,
      session_hash:'s1',session_until:new Date(now+3600000).toISOString(),
      subscription:{endpoint:'https://push.invalid/exp',keys:{p256dh:'k',auth:'a'}},
      next_push:new Date(now-1000).toISOString(),
    } as Record<string,unknown>;
    const activeRow={
      id:crypto.randomUUID(),email:'act@example.org',revision:1,profile,
      tasks:[{...task,due:new Date(now-60000).toISOString()}],
      started_at:new Date(now-1000).toISOString(),paid_until:null,
      session_hash:'s2',session_until:new Date(now+3600000).toISOString(),
      subscription:{endpoint:'https://push.invalid/act',keys:{p256dh:'k',auth:'a'}},
      next_push:new Date(now-1000).toISOString(),
    } as Record<string,unknown>;
    const rows=[expiredRow,activeRow];
    vi.stubGlobal('fetch',async(input:URL|string,init:RequestInit)=>{
      const url=new URL(input);
      if(url.hostname==='mock.invalid'){
        let matched=rows.filter(r=>{
          for(const [k,v] of url.searchParams){
            if(['select','order','limit'].includes(k))continue;
            if(v.startsWith('eq.')&&String(r[k])!==v.slice(3))return false;
            if(v.startsWith('lte.')&&!(String(r[k])<=v.slice(4)))return false;
            if(v.startsWith('not.is.null')&&r[k]==null)return false;
          }
          return true;
        });
        if(init.method==='PATCH'){
          const body=JSON.parse(String(init.body));
          matched=matched.map(r=>Object.assign(r,body));
        }
        return Response.json(url.searchParams.has('id')?matched[0]??null:matched);
      }
      return Response.json({ok:true},{status:201});
    });

    const wrongSecretReq=new Request('https://arc.test/api/cron/essential',{
      method:'POST',headers:{authorization:'Bearer other-arc-cron-secret-24plus-chars'},
    });
    expect((await cron(wrongSecretReq)).status).toBe(401); // ARC_CRON_SECRET must NOT authorize Essential cron
    const cronReq=()=>new Request('https://arc.test/api/cron/essential',{
      method:'POST',headers:{authorization:'Bearer test-essential-cron-secret-24plus'},
    });
    // Two simultaneous cron calls: expiredRow is cleared (0 sent); activeRow lease allows at most 1 claim
    const [resA,resB]=await Promise.all([cron(cronReq()),cron(cronReq())]);
    const [jsonA,jsonB]=await Promise.all([resA.json(),resB.json()]);
    expect(expiredRow.subscription).toBeNull();
    expect(expiredRow.next_push).toBeNull();
    expect((jsonA.sent+jsonB.sent)+(jsonA.failed+jsonB.failed)).toBeLessThanOrEqual(1);
    // Disabling notifications clears next_push immediately
    expect(nextAlert({...activeRow,subscription:null} as unknown as Row,now)).toBeNull();
    // Completing all tasks on a paid account stops future reminders
    expect(nextAlert({...activeRow,tasks:[{...task,status:'Done'}],paid_until:new Date(now+86400000).toISOString()} as unknown as Row,now)).toBeNull();
  });
  it('scopes every read, consumes the invitation once and blocks expired writes',async()=>{
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://mock.invalid');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY','mock');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','mock');
    vi.stubEnv('ARC_ESSENTIAL_OWNER_ID',crypto.randomUUID());
    const code='f'.repeat(64);
    const row={id:crypto.randomUUID(),revision:0,tasks:[],invite_hash:digest(code),started_at:null,paid_until:null,
      invite_until:new Date(Date.now()+50000).toISOString(),email:'private@example.org'} as Record<string,unknown>;
    // In-memory PostgREST filter double. No production credentials or network.
    vi.stubGlobal('fetch',async(input:URL|string,init:RequestInit)=>{
      const url=new URL(input);
      expect(url.hostname).toBe('mock.invalid');
      for(const [field,value] of url.searchParams){
        if(field==='select')continue;
        if(value.startsWith('eq.')&&String(row[field])!==value.slice(3))return Response.json([]);
        if(value.startsWith('gt.')&&!(String(row[field])>value.slice(3)))return Response.json([]);
      }
      if(init.method==='PATCH')Object.assign(row,JSON.parse(String(init.body)));
      return Response.json([row]);
    });
    const redeem={action:'redeem',code,profile};
    const first=await POST(makeRequest(redeem));
    expect(first.status).toBe(200);
    const secret=first.cookies.get('arc_essential')!.value;
    expect(row.session_hash).toBe(digest(secret));
    expect((await POST(makeRequest(redeem))).status).toBe(401);
    expect((await POST(makeRequest({action:'read'},'another'))).status).toBe(401);
    const read=await POST(makeRequest({action:'read'},secret));
    expect(await read.json()).not.toHaveProperty('email');
    const change={action:'add',task:{title:'Work',due:start,priority:'High',repeat:'Daily'}};
    expect((await POST(makeRequest({change,workspace:'another',revision:1},secret))).status).toBe(409);
    expect((await POST(makeRequest({change,workspace:row.id,revision:1},secret))).status).toBe(200);
    expect((await POST(makeRequest({change,workspace:row.id,revision:1},secret))).status).toBe(409);
    row.started_at=new Date(Date.now()-172800001).toISOString();
    expect((await POST(makeRequest({change,workspace:row.id,revision:2},secret))).status).toBe(402);
    expect((await POST(makeRequest({action:'read'},secret))).status).toBe(200);
    expect(row.tasks).toHaveLength(1);
  });
});
