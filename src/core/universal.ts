export type Source = 'web'|'news'|'papers'|'youtube'|'github'|'reddit'|'files'|'apps'|'gmail'|'calendar'|'messages'|'arc'|'docs';
export type Plan = {kind:'search'; sources:Source[]; query:string; limit:number; compare:boolean; extension?:string; code?:boolean; project?:boolean; chrome?:boolean} |
  {kind:'launch'; app:string} | {kind:'other'} | {kind:'clarify'};
export type SearchPlan = Extract<Plan,{kind:'search'}>;
export type Hit = {title:string; summary:string; url?:string; date?:string; source:string; path?:string};

export function normalizeCommand(raw:string) {
  let s=raw.normalize('NFKC').trim().replace(/^(?:(?:hey|ok|okay) +)?(?:arc|ark|आर्क)(?:[ ,.:]+(?:arise|अराइज़|अराइज))?[\s,.:;-]+/iu,'')
    .replace(/^(?:can you|could you|would you|please|कृपया|ज़रा|जरा)\s+/iu,'')
    .replace(/[।.!?]+$/u,'').replace(/\s+/g,' ').trim();
  const names:Record<string,string>={'क्रोम':'Chrome','गूगल क्रोम':'Chrome','स्पॉटिफाई':'Spotify','स्पॉटिफ़ाई':'Spotify','माइक्रोसॉफ्ट एज':'Microsoft Edge','एज':'Edge','एंटीग्रैविटी':'Antigravity','नोटपैड':'Notepad','कैलकुलेटर':'Calculator'};
  s=s.replace(/यूट्यूब|यू ट्यूब/gu,'YouTube').replace(/गिट ?हब/gu,'GitHub').replace(/रेडिट/gu,'Reddit').replace(/एआई|ए आई/gu,'AI')
    .replace(/(?:ताज़ा|ताजा|लेटेस्ट|latest) (?:AI की |AI )?(?:खबरें|ख़बरें|न्यूज़|न्यूज)/giu,m=>m.includes('AI')?'latest AI news':'latest news')
    .replace(/^(?:मेरे कंप्यूटर पर |mere computer par )/iu,'');
  const open=s.match(/^(.{1,60}?) (?:खोलो|खोलिए|खोल दो|खोल दीजिए|ओपन करो|चालू करो|kholo|khol do|open karo|launch karo)$/iu);
  if(open) return 'Open '+(names[open[1]]||open[1]);
  const search=s.match(/^(?:(?:कि|अच्छा|अं|um|uh)\s+)?(?:(youtube|github|reddit|google) (?:पर|पे|par|pe) )?(.+?) (?:सर्च करो|खोजो|ढूंढो|ढूँढो|बताओ|दिखाओ|search karo|dhundo|batao|dikhao)(?:[, ]+(?:अ|अं|जी|please|प्लीज|प्लीज़))?$/iu);
  if(search) return 'Search '+(search[1]?search[1]+' for ':'')+search[2];
  return s.replace(/^(?:लॉन्च|ओपन) (.+)$/u,(_,name)=>'Open '+(names[name]||name));
}

export function planCommand(raw:string):Plan {
  const text=normalizeCommand(raw);
  const chrome=/^open (?:google )?chrome and (?:search|look up|find)\b/i.test(text);
  const clean=text.replace(/^open (?:google )?chrome and /i,'')
    .replace(/^tell me (?:about |some |the )?(?=.*\b(?:news|headlines|research|documentation|models|projects)\b)/i,'find ');
  const app=clean.match(/^(?:open|launch|start)\s+(?:(?:the|my) )?([\p{L}\p{N}][\p{L}\p{N} .+()_-]{0,70})$/iu);
  if(app && !/\b(and|then|with|for|about|in arc|tasks?|goals?|notes?|calendar|settings|downloads|project|chat|arc)\b/i.test(app[1]))
    return {kind:'launch',app:app[1]};
  if(!/^(?:(?:search|look up|find|compare|research|show me|give me|summarize|get me|what(?:'s| is| are))\b|latest .+news)/i.test(clean)
    || /^(?:search wikipedia for|find (?:my )?downloads folder)/i.test(clean)) return {kind:'other'};
  if (/^(?:what|show me|give me|get me)/i.test(clean)&&!/\b(latest|news|youtube|github|reddit|tutorials?|documentation|research|search results)\b/i.test(clean)) return {kind:'other'};
  const rest=clean.replace(/^(?:search|look up|find|compare|research|show me|give me|summarize|get me|what(?:'s| is| are))\s+(?:for\s+)?/i,'');
  const counts:Record<string,number>={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10};
  const count=rest.match(/\b([1-9]|10|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:most |best |top )?(?:useful )?(?:projects|results|videos|papers|repositories|models)\b/i)?.[1]?.toLowerCase();
  const limit=count?(counts[count]??Number(count)):5;
  const compare=/\b(compare|best|summarize|most useful|versus)\b/i.test(clean);
  const base={kind:'search' as const,limit,compare,chrome};
  const make=(sources:Source[],query:string,extra:Partial<SearchPlan>={}):Plan=>{
    query=query.replace(/^(?:(?:the|my|all|for|about|related to|on|in|best|latest)\s+)+/i,'').trim();
    if((!query&&!extra.extension)||query.length>240)return {kind:'clarify'};
    return {...base,sources,query,...extra};
  };
  const privateSource=rest.match(/\b(gmail|emails?|inbox|calendar|messages?|whatsapp|instagram|outlook|slack|google drive)\b/i);
  if(privateSource && (/\b(my|in|from|on)\b/i.test(rest)||/^(gmail|inbox|calendar|emails?|messages?|whatsapp|instagram|outlook|slack|google drive)\b/i.test(rest))){
    const target=privateSource[1].toLowerCase();
    if(['slack','outlook','google drive'].includes(target))return {kind:'clarify'};
    return make([target==='calendar'?'calendar':/mail|inbox/.test(target)?'gmail':'messages'],rest.replace(/\b(?:in |on |from )?(?:my )?(?:gmail|emails?|inbox|calendar|messages?|whatsapp|instagram)\b/gi,'').trim());
  }
  if(/\b(?:my |in )?arc (?:notes|tasks|goals|projects)|^my (?:tasks|goals|notes)\b/i.test(rest))
    return make(['arc'],rest.replace(/^(?:my )?(?:arc )?(?:notes|tasks|goals|projects) (?:for |about )?/i,''));
  if(/\b(?:installed apps?|installed applications?|applications on my computer)\b/i.test(rest))
    return make(['apps'],rest.replace(/(?:installed apps?|installed applications?|applications on my computer)/i,'').trim()||'*');
  if(/\b(?:github|youtube|reddit)\b/i.test(rest)&&!/\b(?:my computer|local files|my .+ project for)\b/i.test(rest)){
    const sources:Source[]=[];
    for(const key of ['github','youtube','reddit'] as const) if(new RegExp('\\b'+key+'\\b','i').test(rest))sources.push(key);
    return make(sources,rest.replace(/\b(?:on |in |from )?(?:github|youtube|reddit)\b/gi,'').replace(/^(?:\s*and\s*)?/i,'').trim()
      .replace(/^(?:repositories|repos|projects|source code|code|videos|discussions) (?:for|about|on) /i,''),{code:/\b(?:source code|code on github|github code)\b/i.test(rest)});
  }
  if(/\b(?:files?|folders?|pdfs?|documents?|photos?|images?|my computer|my pc|local drive|my .+ project|project files|local code)\b/i.test(rest) || /[A-Za-z]:\\/.test(rest)){
    const extension=/\bpdfs?\b/i.test(rest)?'pdf':/\bimages?|photos?\b/i.test(rest)?'image':undefined;
    const project=/\bARC project\b/i.test(rest);
    return make(['files'],rest.replace(/\b(?:in |on |from )?(?:my )?(?:computer|pc|local drive|arc project)\b/gi,'')
      .replace(/\b(?:all|my|local|project files?|files?|folders?|pdfs?|documents?|images?|photos?|related to|integration)\b/gi,' ').replace(/\s+/g,' ').trim(),{extension,project});
  }
  if(/\b(?:my|private|passwords?|tokens?|api key|secret|credentials?|contacts?|personal)\b|@|\\|(?:[a-z]+:)?\/\//i.test(rest))return {kind:'clarify'};
  if(/\b(?:docs|documentation)\b/i.test(rest))return make(['docs'],rest.replace(/\b(?:the|official|docs|documentation|for)\b/gi,' ').trim());
  if(/\b(?:news|headlines|latest developments)\b/i.test(rest))return make(['news'],rest.replace(/\b(?:latest|the|news|headlines|developments)\b/gi,' ').trim());
  const research=/\b(?:research|papers|studies)\b/i.test(clean);
  const projects=/\b(?:projects|open.source|libraries|repositories)\b/i.test(rest);
  const q=rest.replace(/\s+and (?:compare|summarize|explain).*$/i,'').replace(/^(?:the )?(?:latest )?research (?:on|about) /i,'');
  return make(research?(projects?['github','papers']:['papers','web']):projects?['github','web']:['web'],q);
}
