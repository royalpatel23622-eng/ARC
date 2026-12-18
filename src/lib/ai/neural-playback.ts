export async function playNeural(text:string, speed:number, signal:AbortSignal, started:()=>void) {
  const chunks = text.match(/.{1,200}(?:[.!?।](?=\s|$)|\s+|$)|.{1,200}/gu) ?? [];
  const owner = crypto.randomUUID();
  for (const chunk of chunks) {
    signal.throwIfAborted();
    if (!chunk.trim()) continue;
    const response = await fetch('/api/wake/speech',{
      method:'POST',headers:{'Content-Type':'application/json'},signal,
      body:JSON.stringify({action:'synthesize',owner,text:chunk.trim(),speed}),
    });
    if (!response.ok) throw Error('Voice unavailable');
    const {audio} = await response.json();
    if (!audio) throw Error('Empty audio');
    signal.throwIfAborted();
    const player = new Audio('data:audio/wav;base64,'+audio);
    const pause = () => { player.pause(); player.removeAttribute('src'); player.load(); };
    try {
      await new Promise<void>((resolve,reject)=>{
        const abort = () => { pause(); reject(signal.reason); };
        signal.addEventListener('abort',abort,{once:true});
        player.onended=()=>{ signal.removeEventListener('abort',abort); resolve(); };
        player.onerror=()=>{ signal.removeEventListener('abort',abort); reject(Error('Playback failed')); };
        player.play().then(started,reject);
      });
    } finally { pause(); }
  }
}
