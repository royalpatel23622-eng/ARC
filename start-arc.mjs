import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const { loadArcRootEnv } = await import('./local-agent/dist/env-loader.js');
loadArcRootEnv();

const argsSet = new Set(process.argv.slice(2));
const MODE_DEV = argsSet.has('--dev');
const FORCE_REBUILD = argsSet.has('--rebuild');
const SKIP_COMPANION = argsSet.has('--no-companion');
const CHECK_ONLY = argsSet.has('--check');

const WEB_PORT = 3000;
const AGENT_PORT = Number(process.env.ARC_LOCAL_AGENT_PORT) || 47821;
const WEB_URL = `http://127.0.0.1:${WEB_PORT}`;
const AGENT_URL = `http://127.0.0.1:${AGENT_PORT}`;
const PAIRING_TOKEN = (process.env.ARC_LOCAL_AGENT_TOKEN || '').trim();
const EXPECTED_FINGERPRINT = PAIRING_TOKEN
  ? crypto.createHash('sha256').update(PAIRING_TOKEN).digest('hex').slice(0, 12)
  : null;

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

function isPortListening(port, host = '127.0.0.1', timeoutMs = 800) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let done = false;
    const finish = (val) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(val);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

async function probeArcWeb() {
  try {
    const res = await fetch(`${WEB_URL}/api/health`, {
      signal: AbortSignal.timeout(4000),
      redirect: 'manual',
    });
    if (!res.ok) return { state: 'incompatible', status: res.status };
    const data = await res.json();
    if (data && data.ok === true && typeof data.supabaseConfigured === 'boolean') {
      return { state: 'compatible', data };
    }
    return { state: 'incompatible', status: res.status };
  } catch {
    return { state: 'unreachable' };
  }
}

async function probeArcAgent() {
  try {
    const res = await fetch(`${AGENT_URL}/health?fast=1`, {
      signal: AbortSignal.timeout(3000),
      redirect: 'manual',
    });
    if (!res.ok) return { state: 'incompatible', status: res.status };
    const data = await res.json();
    if (data && data.ok === true && typeof data.pairingFingerprint === 'string') {
      const fingerprintMatches =
        !EXPECTED_FINGERPRINT || data.pairingFingerprint === EXPECTED_FINGERPRINT;
      return { state: 'compatible', fingerprintMatches, data };
    }
    return { state: 'incompatible', status: res.status };
  } catch {
    return { state: 'unreachable' };
  }
}

function newestMtimeMs(targetPath, depth = 0) {
  let latest = 0;
  if (!existsSync(targetPath) || depth > 4) return latest;
  try {
    const st = statSync(targetPath);
    latest = Math.max(latest, st.mtimeMs);
    if (st.isDirectory()) {
      for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.next' || entry.name.startsWith('.')) continue;
        latest = Math.max(latest, newestMtimeMs(path.join(targetPath, entry.name), depth + 1));
      }
    }
  } catch {
    return latest;
  }
  return latest;
}

function isWebBuildStale() {
  const buildIdPath = path.join('.next', 'BUILD_ID');
  if (!existsSync(buildIdPath)) return { missing: true, stale: true };
  const buildMtime = statSync(buildIdPath).mtimeMs;
  const sourceMtime = Math.max(
    newestMtimeMs('package.json'),
    newestMtimeMs('next.config.ts'),
    newestMtimeMs('next.config.mjs'),
    newestMtimeMs('src')
  );
  return { missing: false, stale: sourceMtime > buildMtime + 2000 };
}

function isAgentBuildStale() {
  const distPath = path.join('local-agent', 'dist', 'index.js');
  if (!existsSync(distPath)) return { missing: true, stale: true };
  const distMtime = statSync(distPath).mtimeMs;
  const srcMtime = newestMtimeMs(path.join('local-agent', 'src'));
  return { missing: false, stale: srcMtime > distMtime + 2000 };
}

function runSyncNpm(args) {
  return new Promise((resolve, reject) => {
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const child = spawn(npmCmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Command "npm ${args.join(' ')}" exited with code ${code ?? 'unknown'}`));
    });
  });
}

function start(binary, args, { exitOnChildExit = true } = {}) {
  const agentChild = args[0] === 'local-agent/dist/index.js';
  const env = { ...process.env };
  if (agentChild || binary.toLowerCase().endsWith('electron.exe')) {
    for (const key of Object.keys(env)) {
      if (
        /PASSWORD|SECRET|TOKEN|API_KEY|SUPABASE|GOOGLE_|META_/i.test(key) &&
        key !== 'ARC_LOCAL_AGENT_TOKEN' &&
        key !== 'ARC_CLOUD_DEVICE_TOKEN'
      ) {
        delete env[key];
      }
    }
  }
  const child = spawn(binary, args, {
    env,
    stdio: agentChild ? ['inherit', 'inherit', 'inherit', 'ipc'] : 'inherit',
    windowsHide: true,
  });
  children.add(child);
  child.once('error', (err) => {
    console.error(`[ARC Launcher] Failed starting ${binary}:`, err.message);
    if (exitOnChildExit) close(1);
  });
  child.once('exit', (code) => {
    children.delete(child);
    if (!closing && exitOnChildExit) close(code ?? 1);
  });
  return child;
}

async function ensureAgent() {
  const listening = await isPortListening(AGENT_PORT);
  if (listening) {
    const probe = await probeArcAgent();
    if (probe.state === 'compatible') {
      if (!probe.fingerprintMatches) {
        console.warn(
          `[ARC Launcher] WARNING: Running Local Agent on 127.0.0.1:${AGENT_PORT} uses a different ARC_LOCAL_AGENT_TOKEN fingerprint.`
        );
        console.warn(
          '  Stop the older agent with scripts\\stop-arc-beta.ps1 and relaunch so pairing stays in sync.'
        );
        throw new Error(`Port ${AGENT_PORT} holds an ARC Local Agent with a mismatched pairing token.`);
      }
      console.log(
        `[ARC Launcher] Reusing healthy Windows Local Agent on ${AGENT_URL} (capture=${probe.data.activityCaptureState ?? 'unknown'}).`
      );
      return;
    }
    throw new Error(
      `Port ${AGENT_PORT} is already in use by an unrelated or unresponsive process.\n` +
        `  ARC will NOT terminate unrelated processes automatically.\n` +
        `  Inspect with: Get-NetTCPConnection -LocalPort ${AGENT_PORT} -State Listen | Select-Object OwningProcess`
    );
  }

  start(process.execPath, ['local-agent/dist/index.js']);
  for (let attempt = 0; attempt < 35 && !closing; attempt++) {
    await delay(500);
    const probe = await probeArcAgent();
    if (probe.state === 'compatible') {
      console.log(`[ARC Launcher] Windows Local Agent ready on ${AGENT_URL}.`);
      return;
    }
  }
  throw new Error(`Windows Local Agent did not become healthy at ${AGENT_URL}/health.`);
}

async function ensureWeb() {
  const listening = await isPortListening(WEB_PORT);
  if (listening) {
    const probe = await probeArcWeb();
    if (probe.state === 'compatible') {
      console.log(`[ARC Launcher] Reusing running ARC web server on ${WEB_URL} (canonical port ${WEB_PORT}).`);
      return;
    }
    throw new Error(
      `Canonical ARC port ${WEB_PORT} is already occupied by an unrelated application.\n` +
        `  ARC will NOT silently fall back to port 3001 or terminate unrelated processes.\n` +
        `  Free port ${WEB_PORT} or check its owner with:\n` +
        `    Get-NetTCPConnection -LocalPort ${WEB_PORT} -State Listen | ForEach-Object { Get-Process -Id $_.OwningProcess }`
    );
  }

  const subcommand = MODE_DEV ? 'dev' : existsSync('.next/BUILD_ID') ? 'start' : 'dev';
  start(process.execPath, [
    'node_modules/next/dist/bin/next',
    subcommand,
    '-p',
    String(WEB_PORT),
    '--hostname',
    '127.0.0.1',
  ]);
  for (let attempt = 0; attempt < 60 && !closing; attempt++) {
    await delay(600);
    const probe = await probeArcWeb();
    if (probe.state === 'compatible') {
      console.log(`[ARC Launcher] ARC web server ready on ${WEB_URL} (mode=${subcommand}).`);
      return;
    }
  }
  throw new Error(`ARC web server did not become healthy at ${WEB_URL}/api/health.`);
}

process.on('SIGINT', () => close(0));
process.on('SIGTERM', () => close(0));

try {
  const agentBuild = isAgentBuildStale();
  if (FORCE_REBUILD || agentBuild.missing) {
    console.log('[ARC Launcher] Building local-agent...');
    await runSyncNpm(['--prefix', 'local-agent', 'run', 'build']);
  } else if (agentBuild.stale) {
    console.warn('[ARC Launcher] Notice: local-agent/src is newer than local-agent/dist. Run with --rebuild to update.');
  }

  const webBuild = isWebBuildStale();
  if (!MODE_DEV && FORCE_REBUILD) {
    console.log('[ARC Launcher] Building ARC web app...');
    await runSyncNpm(['run', 'build']);
  } else if (!MODE_DEV && webBuild.missing) {
    console.warn('[ARC Launcher] Production build (.next/BUILD_ID) missing — starting in dev mode on canonical port 3000.');
  } else if (!MODE_DEV && webBuild.stale) {
    console.warn('[ARC Launcher] Notice: src/ has newer edits than .next/BUILD_ID. Run scripts\\start-arc-beta.ps1 -Rebuild to refresh.');
  }

  if (CHECK_ONLY) {
    const [webListen, webProbe, agentListen, agentProbe] = await Promise.all([
      isPortListening(WEB_PORT),
      probeArcWeb(),
      isPortListening(AGENT_PORT),
      probeArcAgent(),
    ]);
    console.log(
      JSON.stringify(
        {
          webPort: WEB_PORT,
          webListening: webListen,
          webState: webProbe.state,
          agentPort: AGENT_PORT,
          agentListening: agentListen,
          agentState: agentProbe.state,
          agentFingerprintMatches: agentProbe.fingerprintMatches ?? null,
          webBuildStale: webBuild.stale,
          agentBuildStale: agentBuild.stale,
        },
        null,
        2
      )
    );
    process.exit(0);
  }

  await ensureAgent();
  await ensureWeb();
  console.log(`[ARC Launcher] Ready -> ${WEB_URL}  (Chat: ${WEB_URL}/arc)`);

  if (children.size === 0) {
    // Both services were already healthy and reused — do not spawn duplicates or exit loudly.
    console.log('[ARC Launcher] All ARC services were already running cleanly on canonical ports.');
    process.exit(0);
  }

  if (!SKIP_COMPANION) {
    const electron = path.join('local-agent', 'node_modules', 'electron', 'dist', 'electron.exe');
    if (existsSync(electron)) {
      start(electron, ['local-agent/companion/main.js'], { exitOnChildExit: false });
    } else {
      console.warn('[ARC Launcher] Electron companion unavailable. Use the web console.');
    }
  }
} catch (err) {
  console.error(`[ARC Launcher] ERROR: ${err instanceof Error ? err.message : String(err)}`);
  close(1);
}
