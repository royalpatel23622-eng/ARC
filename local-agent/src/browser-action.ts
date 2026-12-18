import { chromium } from 'playwright-core';

export function allowedPage(url:URL) {
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
  switch (url.hostname) {
    case 'en.wikipedia.org': return url.pathname.startsWith('/wiki/') && !url.search && !decodeURIComponent(url.pathname).includes(':');
    case 'developer.mozilla.org': return url.pathname.startsWith('/en-US/docs/') && !url.search;
    case 'example.com': return url.pathname === '/' && !url.search;
    default: return false;
  }
}

export function browserAction(command:string) {
  const text = command.trim().replace(/^arc[, ]+/i,'').replace(/^please /i,'');
  const query = text.match(/^(?:open (?:google )?chrome and )?search wikipedia for ([\p{L}\p{N} ,()'-]{1,100})[.?!]?$/iu);
  if (query) return { query:query[1].trim(), url:'https://en.wikipedia.org/wiki/Main_Page' };
  const visit = text.match(/^(?:visit|navigate to|open (?:google )?chrome and (?:visit|navigate to)) (https:\/\/\S+)$/i);
  if (!visit) return null;
  const url = new URL(visit[1]);
  if (!allowedPage(url)) throw Error('Use a public Wikipedia article, MDN documentation page or example.com.');
  return {query:'',url:url.href};
}

export async function runBrowserAction(action:NonNullable<ReturnType<typeof browserAction>>, signal:AbortSignal) {
  signal.throwIfAborted();
  const {SystemRoot,TEMP,TMP,USERPROFILE,LOCALAPPDATA,APPDATA,ProgramFiles} = process.env;
  const browser = await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true,timeout:15000,
    env:{SystemRoot,TEMP,TMP,USERPROFILE,LOCALAPPDATA,APPDATA,ProgramFiles}});
  let closing:Promise<void>|undefined;
  const close = () => closing ??= browser.close();
  const cancel = () => { void close().catch(()=>undefined); };
  signal.addEventListener('abort',cancel,{once:true});
  try {
    signal.throwIfAborted();
    const context = await browser.newContext({acceptDownloads:false,javaScriptEnabled:false,serviceWorkers:'block'});
    const search = new URL('https://en.wikipedia.org/wiki/Special:Search');
    search.searchParams.set('search',action.query);
    await context.route('**/*', route=>{
      const req=route.request();
      try {
        const url = new URL(req.url());
        if (req.method()==='GET' && req.resourceType()==='document' &&
          (allowedPage(url) || (action.query && url.href===search.href))) return route.continue();
      } catch { /* fail closed */ }
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(18000);
    const steps:string[] = [];
    const navigate = async (url:string) => {
      const response = await page.goto(url,{waitUntil:'domcontentloaded'});
      if (!response?.ok()) throw Error('Navigation failed ('+response?.status()+').');
      steps.push(new URL(page.url()).pathname);
    };
    await navigate(action.url);
    let fallback = false;
    if (action.query) {
      if (!await page.locator('h1').count()) throw Error('Unexpected Wikipedia landing page.');
      try {
        await navigate(search.href);
        const first = page.locator('.mw-search-result-heading a').first();
        if (await first.count()) {
          const href=await first.getAttribute('href');
          if (!href) throw Error('Missing link');
          await navigate(new URL(href,page.url()).href);
        }
        if (!allowedPage(new URL(page.url()))) throw Error('Unexpected search results');
      } catch {
        signal.throwIfAborted();
        fallback = true;
        const title = action.query[0].toUpperCase()+action.query.slice(1);
        await navigate('https://en.wikipedia.org/wiki/'+encodeURIComponent(title.replaceAll(' ','_')));
      }
    }
    const final = new URL(page.url());
    if (!allowedPage(final)) throw Error('Unapproved destination.');
    const heading = (await page.locator('h1').first().innerText()).trim();
    const paragraphs = await page.locator('main p, article p, #mw-content-text p, body > div > p').allInnerTexts();
    const excerpt = paragraphs.map(p=>p.replace(/\s+/g,' ').trim()).find(p=>p.length>45)?.slice(0,420);
    if (!heading || !excerpt || /captcha|access denied|not found|just a moment/i.test(heading)) throw Error('No verifiable article found.');
    if (action.query && !action.query.toLowerCase().split(/\s+/).every(word=>(heading+' '+excerpt).toLowerCase().includes(word)))
      throw Error('The article does not match the search. Refine the query.');
    const frame = await page.screenshot();
    signal.throwIfAborted();
    return {width:frame.readUInt32BE(16),height:frame.readUInt32BE(20),
      evidence:{verified:true,url:final.href,heading:heading.slice(0,120),steps,fallback},
      observed:'Isolated Chrome • '+final.href+'\n'+heading.slice(0,120)+'\nPage excerpt (untrusted) “'+excerpt+'”'};
  } finally {
    signal.removeEventListener('abort',cancel);
    await close();
  }
}
