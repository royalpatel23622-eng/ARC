import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const { loadArcRootEnv } = await import('./local-agent/dist/env-loader.js');
loadArcRootEnv();
const agent = 'http://127.0.0.1:' + (Number(process.env.ARC_LOCAL_AGENT_PORT) || 47821);
const web = 'http://127.0.0.1:3000';
const children = new Set();
let closing = false;
function close(code) {
  if (closing) return;
  closing = true;
  process.exitCode = code;
  for (const child of children) {
    if (child.connected) child.disconnect();
    else child.kill();
  }
}
function start(binary, args) {
  const agentChild = args[0] === 'local-agent/dist/index.js';
  const env = { ...process.env };
  if (agentChild || binary.endsWith('electron.exe')) {
    for (const key of Object.keys(env)) {
      if (/PASSWORD|SECRET|TOKEN|API_KEY|SUPABASE|GOOGLE_|META_/i.test(key) && key !== 'ARC_LOCAL_AGENT_TOKEN') delete env[key];
    }
  }
  const child = spawn(binary, args, {env, stdio:agentChild ? ['inherit','inherit','inherit','ipc'] : 'inherit', windowsHide:true});
  children.add(child);
  child.once('error', () => close(1));
  child.once('exit', code => {
    children.delete(child);
    if (!closing) close(code ?? 1);
  });
}
async function ready(url) {
  try {
    const res = await fetch(url, {signal: AbortSignal.timeout(3000),redirect:'manual'});
    await res.body?.cancel();
    return res.status < 400;
  } catch { return false; }
}
async function ensure(url, args) {
  if (await ready(url)) return;
  start(process.execPath,args);
  for (let attempt = 0; attempt < 45 && !closing; attempt++) {
    await delay(600);
    if (await ready(url)) return;
  }
  throw new Error('Service unavailable at ' + url);
}
process.on('SIGINT', () => close(0));
process.on('SIGTERM', () => close(0));
try {
  await ensure(agent + '/health', ['local-agent/dist/index.js']);
  await ensure(web + '/login', ['node_modules/next/dist/bin/next', existsSync('.next/BUILD_ID') ? 'start' : 'dev', '--hostname','127.0.0.1']);
  console.log('ARC chat at ' + web + '/arc');
  const electron = 'local-agent/node_modules/electron/dist/electron.exe';
  if (existsSync(electron)) start(electron,['local-agent/companion/main.js']);
  else console.warn('Electron unavailable. Use the web console.');
} catch (err) {
  console.error(err.message);
  close(1);
}
