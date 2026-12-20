import {requireApiAuth} from '@/lib/auth/session';
import {getRepository} from '@/lib/db';
import {getAgentPreferencesSafe} from '@/guard/guard-engine';

export async function POST(request:Request){
  const auth=await requireApiAuth();
  if(auth.errorResponse)return auth.errorResponse;
  if(request.headers.get('sec-fetch-site')!=='same-origin'||request.headers.get('x-arc-speech-consent')!=='groq')
    return Response.json({}, {status:403});
  const prefs=(await getAgentPreferencesSafe(getRepository(),auth.user.id)).preferences;
  if(prefs.emergency_stop||prefs.privacy_mode==='local_only')return Response.json({error:'Speech provider blocked by current permissions.'},{status:403});
  const size=Number(request.headers.get('content-length'));
  if(!size||size>2300000||request.headers.get('content-type')!=='audio/wav')return Response.json({},{status:400});
  const audio=await request.arrayBuffer();
  if(audio.byteLength!==size||Buffer.from(audio,0,4).toString()!=='RIFF')return Response.json({},{status:400});
  const body=new FormData();body.append('file',new Blob([audio],{type:'audio/wav'}),'command.wav');
  body.append('model','whisper-large-v3');body.append('temperature','0');
  body.append('response_format','verbose_json');
  const response=await fetch('https://api.groq.com/openai/v1/audio/transcriptions',{method:'POST',body,
    headers:{Authorization:'Bearer '+process.env.GROQ_API_KEY},redirect:'error',signal:AbortSignal.any([request.signal,AbortSignal.timeout(25000)])});
  if(!response.ok)return Response.json({error:'Transcription unavailable ('+response.status+')'},{status:502});
  const data=await response.json();
  const text=String(data.text||'').trim();
  if(!text||data.segments?.every((s:{no_speech_prob:number})=>s.no_speech_prob>.7))return Response.json({error:'No clear speech.'},{status:422});
  return Response.json({text});
}
