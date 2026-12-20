export async function playNeural(text:string, speed:number, signal:AbortSignal, started:()=>void) {
  const chunks = (text.match(/.{1,68}(?:[.!?।](?=\s|$)|\s+|$)|.{1,68}/gu) ?? []).map(s=>s.trim()).filter(Boolean);
  const owner = crypto.randomUUID();
  const session = new AbortController();
  const active = AbortSignal.any([session.signal,signal]);
  async function synthesize(chunk:string) {
    const response = await fetch('/api/wake/speech',{
      method:'POST',headers:{'Content-Type':'application/json'},signal:active,
      body:JSON.stringify({action:'synthesize',owner,text:chunk,speed}),
    });
    if (!response.ok) throw Error('Voice unavailable');
    const {audio} = await response.json();
    if (!audio) throw Error('Empty audio');
    return audio as string;
  }
  if(!chunks.length)return;
  let next=synthesize(chunks[0]);
  try {
   for (let index=0;index<chunks.length;index++) {
    const audio=await next;
    active.throwIfAborted();
    if(index+1<chunks.length){
      next=synthesize(chunks[index+1]);
      // Handle a rejection during playback. Awaiting next still surfaces it.
      void next.catch(()=>undefined);
    }
    const player = new Audio('data:audio/wav;base64,'+audio);
    const pause = () => { player.pause(); player.removeAttribute('src'); player.load(); };
    try {
      await new Promise<void>((resolve,reject)=>{
        const abort = () => { pause(); reject(signal.reason); };
        signal.addEventListener('abort',abort,{once:true});
        player.onended=()=>{ signal.removeEventListener('abort',abort); resolve(); };
        player.onerror=()=>{ signal.removeEventListener('abort',abort); reject(Error('Playback failed')); };
        player.play().then(started,error=>{signal.removeEventListener('abort',abort);reject(error);});
      });
    } finally { pause(); }
   }
  } finally { session.abort(); }
}
