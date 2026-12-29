import { OrbCommandQueue } from './orb-command-queue.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadArcRootEnv } from './env-loader.js';
import { DesktopOverlayController } from './desktop-overlay.js';
import type { FreefallMode } from './freefall-config.js';
import { FreefallManager } from './freefall-manager.js';
import { FreefallTaskRunner } from './freefall-task-runner.js';
import { MicrophoneManager } from './microphone-manager.js';
import { LocalPolicyEnforcer } from './policy-enforcer.js';
import { describeDesktopWithVision } from './vision-pipeline.js';
import { WakeWordManager } from './wake-word-manager.js';
import { runWindowAction } from './window-action.js';
import { OfflineSpeech } from './offline-speech.js';
import {execFile as runCatalog} from 'node:child_process';
import {fileURLToPath as catalogPath} from 'node:url';
import { NeuralSpeech } from './neural-speech.js';
import { LocalActivityTracker } from './activity-tracker.js';
import { CloudSyncWorker } from './cloud-sync-worker.js';

loadArcRootEnv();

const PORT = Number(process.env.ARC_LOCAL_AGENT_PORT) || 47821;
const PAIRING_CONFIGURED = Boolean(process.env.ARC_LOCAL_AGENT_TOKEN?.trim());
const PAIRING_SECRET =
  process.env.ARC_LOCAL_AGENT_TOKEN?.trim() || crypto.randomBytes(32).toString('hex');
const PAIRING_FINGERPRINT = crypto
  .createHash('sha256')
  .update(PAIRING_SECRET)
  .digest('hex')
  .slice(0, 12);

const policy = new LocalPolicyEnforcer({
  port: PORT,
  pairingSecret: PAIRING_SECRET,
  ownerUserId: process.env.ARC_LOCAL_AGENT_OWNER_ID?.trim() || undefined,
  deviceId: process.env.ARC_LOCAL_AGENT_DEVICE_ID?.trim() || undefined,
  allowedOrigins: (process.env.ARC_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
  allowedDirectories: (process.env.ARC_ALLOWED_DIRECTORIES || process.cwd())
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  emergencyStop: false,
});

const isMain =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

function resolveArcDataDir(): string {
  const configured = process.env.ARC_DATA_DIR?.trim();
  if (configured) return path.resolve(configured);
  const cwdStore = path.resolve(process.cwd(), '.arc-data');
  if (fs.existsSync(cwdStore)) return cwdStore;
  const parentStore = path.resolve(process.cwd(), '..', '.arc-data');
  if (path.basename(process.cwd()).toLowerCase() === 'local-agent' || fs.existsSync(parentStore)) {
    return parentStore;
  }
  return cwdStore;
}

const overlay = new DesktopOverlayController();
const stopMarker = path.join(resolveArcDataDir(), 'emergency-stop.active');
if (isMain && fs.existsSync(stopMarker)) policy.setEmergencyStop(true);
const freefall = new FreefallManager();
const taskRunner = new FreefallTaskRunner(freefall, freefall.getConfig(), {
  windowExecutor: runWindowAction,
  stateFilePath: isMain ? path.join(resolveArcDataDir(), 'local-agent-tasks.json') : null,
});
const mic = new MicrophoneManager();
const activityTracker = new LocalActivityTracker({
  storePath: isMain ? path.join(resolveArcDataDir(), 'local-activity-store.json') : null,
  isEmergencyStopped: () => policy.isEmergencyStopped(),
});
const cloudSyncWorker = new CloudSyncWorker({
  queueFilePath: isMain ? path.join(resolveArcDataDir(), 'cloud-sync-queue.json') : null,
  getActivityStats: () => activityTracker.getStatus(),
  getAggregatesForSync: (sinceIso) => activityTracker.getEntries({ sinceIso, aggregatesOnly: true }),
  isEmergencyStopped: () => policy.isEmergencyStopped(),
  getWakeEngine: () => wake.getStatus().engine,
  getFreefallAvailable: () => freefall.getCachedStatus().installed,
});
if (isMain) {
  activityTracker.start();
}
let recovering = isMain;
let disconnected = false;
let observing: AbortController | null = null;
async function observe(prompt?: string) {
  if (observing || taskRunner.isRunning()) throw new Error('Desktop is busy.');
  observing = new AbortController();
  try {
    return await describeDesktopWithVision({ freefall, config: freefall.getConfig(), prompt, signal: observing.signal });
  } finally {
    observing = null;
  }
}
const orbQueue = new OrbCommandQueue((state, detail) => overlay.setAmbientState(state, detail));
const synthesis = new NeuralSpeech(resolveArcDataDir());
const speech = new OfflineSpeech(event => {
  if (['stop','listening','confirm'].includes(event.kind)) synthesis.cancel();
  if (event.kind === 'stop') {
    observing?.abort();
    void taskRunner.stopActiveTask('ARC stop').then(result => {
      overlay.setState(result.stopped ? 'sleeping' : 'error', result.stopped ? 'Stopped' : 'Stop unconfirmed');
    }).catch(() => overlay.setState('error', 'Stop unconfirmed'));
  } else if (event.kind === 'listening') overlay.setAmbientState('listening', 'Listening locally…');
  else if (event.kind === 'command') overlay.setAmbientState('thinking', 'Sending to ARC chat…');
  else if (event.kind === 'error') overlay.setAmbientState('error', 'Windows speech unavailable');
  // A missed phrase must not hide the orb; tell the user instead of silently sleeping.
  else if (event.kind === 'missed') overlay.missedSpeech();
  else if (event.kind === 'wav') overlay.setAmbientState('thinking', 'Recognizing speech…');
}, new NeuralSpeech(resolveArcDataDir()));
const wake = new WakeWordManager((phrase, source) => {
  overlay.setAmbientState('waking', `Wake detected (${source}): ${phrase}`);
});
if (isMain) {
  cloudSyncWorker.start();
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    if (Buffer.concat(chunks).length > 1_000_000) {
      throw new Error('Request payload too large.');
    }
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

export function createLocalAgentServer() {
  return http.createServer(async (req, res) => {
    const loopbackCheck = policy.validateLoopbackRequest(req);
    if (!loopbackCheck.ok) {
      return sendJson(res, 403, { error: loopbackCheck.reason });
    }

    const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
    const pathname = url.pathname;

    // Public loopback health probe without leaking secrets
    if (pathname === '/health' && req.method === 'GET') {
      const fullProbe = url.searchParams.get('full') === '1';
      let ff = freefall.getCachedStatus();
      if (fullProbe) {
        ff = await Promise.race([
          freefall.getStatus(false),
          new Promise<ReturnType<typeof freefall.getCachedStatus>>((resolve) =>
            setTimeout(() => resolve(freefall.getCachedStatus()), 800)
          ),
        ]);
      }
      const wk = wake.getStatus();
      const mc = mic.getStatus();
      const ov = overlay.getState();
      const act = activityTracker.getStatus();
      return sendJson(res, 200, {
        ok: true,
        agentPid: process.pid,
        uptimeSeconds: Math.floor(process.uptime()),
        freefallInstalled: ff.installed,
        freefallConnected: ff.connected,
        freefallState: ff.state,
        freefallMode: ff.mode,
        wakeEngine: speech.active ? 'windows-speech' : wk.engine,
        wakeActive: speech.active || wk.active,
        wakeModelReady: wk.active,
        microphoneEnabled: speech.active || (mc.permissionGranted && (mc.monitoringStandby || mc.recordingCommand)),
        orbState: ov.state,
        activityTrackingEnabled: act.trackingEnabled,
        activityTrackingPaused: act.paused,
        activityCaptureState: act.captureState,
        activityWorkerMode: act.workerMode,
        activityWorkerRunning: act.workerRunning,
        activityLastSampleAt: act.lastSampleAt,
        activityLastSuccessfulSampleAt: act.lastSuccessfulSampleAt,
        activityLastError: act.lastError,
        cloudSync: cloudSyncWorker.getStatus(),
        emergencyStop: policy.isEmergencyStopped(),
        pairingConfigured: PAIRING_CONFIGURED,
        pairingFingerprint: PAIRING_FINGERPRINT,
        lastError: ff.lastError || wk.lastError,
      });
    }

    // Require bearer pairing credential for all mutating/control endpoints
    if (!policy.verifyAuthHeader(req.headers.authorization)) {
      return sendJson(res, 401, { error: 'Unauthorized local-agent request.' });
    }
    // Enforce per-user, per-device isolation when configured
    const ownerCheck = policy.verifyDeviceOwnerBinding(req);
    if (!ownerCheck.ok) {
      return sendJson(res, 403, { error: ownerCheck.reason });
    }

    if (pathname === '/cloud/status' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, cloudSync: cloudSyncWorker.getStatus() });
    }

    if (pathname === '/cloud/configure' && req.method === 'POST') {
      const body = await readBody(req).catch((): Record<string, unknown> => ({}));
      const next = cloudSyncWorker.configure({
        cloudApiUrl: typeof body.cloudApiUrl === 'string' ? body.cloudApiUrl : undefined,
        deviceToken: typeof body.deviceToken === 'string' ? body.deviceToken : undefined,
        heartbeatConsent: typeof body.heartbeatConsent === 'boolean' ? body.heartbeatConsent : undefined,
        cloudSyncEnabled: typeof body.cloudSyncEnabled === 'boolean' ? body.cloudSyncEnabled : undefined,
      });
      cloudSyncWorker.start();
      return sendJson(res, 200, { ok: true, cloudSync: next });
    }

    if (pathname === '/cloud/clear-queue' && req.method === 'POST') {
      const cleared = cloudSyncWorker.clearOutboundQueue();
      return sendJson(res, 200, { ok: true, cleared, cloudSync: cloudSyncWorker.getStatus() });
    }

    if (pathname === '/cloud/sync-now' && req.method === 'POST') {
      const hb = await cloudSyncWorker.sendHeartbeatNow();
      const sync = await cloudSyncWorker.syncNow();
      return sendJson(res, sync.ok ? 200 : 409, {
        ok: sync.ok,
        heartbeat: hb,
        sync,
        cloudSync: cloudSyncWorker.getStatus(),
      });
    }

    if (pathname === '/overlay/state' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, overlay: overlay.getState() });
    }

    if (pathname === '/activity/status' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, status: activityTracker.getStatus() });
    }

    if (pathname === '/activity/preview' && req.method === 'GET') {
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 25));
      const summary = activityTracker.getLocalSummary(limit);
      return sendJson(res, 200, {
        ok: true,
        localOnly: activityTracker.getStatus().localOnly,
        status: activityTracker.getStatus(),
        ...summary,
      });
    }

    if (pathname === '/desktop/health' && req.method === 'GET') {
      const status = await freefall.getStatus(true);
      return sendJson(res, 200, {
        ok: true,
        emergencyStop: policy.isEmergencyStopped(),
        taskRunning: taskRunner.isRunning() || Boolean(observing),
        recovering,
        cancelling: taskRunner.isCancelling(),
        activeTask: taskRunner.getActiveTaskSummary(),
        desktop: status,
        recentTasks: taskRunner.getHistory().slice(0, 10),
      });
    }

    if (pathname === '/desktop/tasks' && req.method === 'GET') {
      const remoteTasks = freefall.getConfig().mcpEnabled && (await freefall.getStatus(false)).connected
        ? await freefall.callTool('freefall_tasks', {}, 8000).catch(() => null)
        : null;
      return sendJson(res, 200, {
        ok: true,
        running: taskRunner.isRunning(),
        cancelling: taskRunner.isCancelling(),
        activeTask: taskRunner.getActiveTaskSummary(),
        history: taskRunner.getHistory(),
        remoteTasks,
      });
    }

    if (pathname === '/overlay/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(`data: ${JSON.stringify(overlay.getState())}\n\n`);
      const unsub = overlay.subscribe((payload) => {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      });
      req.on('close', unsub);
      return;
    }

    if (req.method !== 'POST') {
      return sendJson(res, 404, { error: 'Not found.' });
    }

    const body = await readBody(req).catch(() => null);
    if (!body) {
      return sendJson(res, 400, { error: 'Malformed JSON body.' });
    }

    if (['/emergency-stop', '/desktop/stop', '/desktop/disconnect'].includes(pathname)) observing?.abort();
    if (recovering && ['/execute/freefall', '/desktop/describe'].includes(pathname)) {
      return sendJson(res, 503, { error: 'Desktop startup reconciliation pending.' });
    }
    if (disconnected && ['/execute/freefall','/desktop/describe','/desktop/test','/desktop/mode'].includes(pathname)) {
      return sendJson(res, 409, {error: 'Desktop disconnected. Reconnect from the Desktop Agent panel.'});
    }
    if (pathname === '/overlay/state') {
      const next = overlay.setAmbientState(String(body.state || 'idle'), body.detail ? String(body.detail) : undefined);
      return sendJson(res, 200, { ok: true, overlay: next });
    }

    if (pathname === '/local-search') {
      const python=freefall.getConfig().pythonPath;
      if(policy.isEmergencyStopped()||!python)return sendJson(res,409,{error:'Local search unavailable'});
      if(!['apps','files'].includes(String(body.source))||typeof body.query!=='string'||body.query.length>240)
        return sendJson(res,400,{error:'Invalid search'});
      const {SystemRoot,USERPROFILE,LOCALAPPDATA,APPDATA,ProgramFiles,ProgramData,OneDrive,TEMP,TMP,ARC_SEARCH_ROOTS}=process.env;
      const child=runCatalog(python,['-I','-B',catalogPath(new URL('../python/catalog.py',import.meta.url))],
        {windowsHide:true,timeout:14000,env:{SystemRoot,USERPROFILE,LOCALAPPDATA,APPDATA,ProgramFiles,ProgramData,OneDrive,TEMP,TMP,ARC_SEARCH_ROOTS}},
        (err,stdout)=>{try{if(err)throw err;sendJson(res,200,{hits:JSON.parse(stdout)});}
        catch{sendJson(res,503,{error:'Search unavailable'});}});
      child.stdin?.on('error',()=>{});child.stdin?.end(JSON.stringify(body));return;
    }
    if (pathname === '/speech') {
      if (policy.isEmergencyStopped()) return sendJson(res, 403, {error: 'Emergency Stop is active.'});
      if (body.action === 'take') {
        return sendJson(res, 200, {command: orbQueue.take()});
      }
      try {
        if (body.action === 'synthesize') {
          if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 220)
            return sendJson(res,400,{error:'Invalid speech chunk.'});
          const speed = Math.max(.7,Math.min(1.5,Number(body.speed)||1));
          const cancel = () => { if (!res.writableEnded) synthesis.stop(); };
          res.once('close',cancel);
          try {
            return sendJson(res,200,await synthesis.infer({text:body.text,speed}));
          } finally { res.off('close',cancel); }
        }
        const events = speech.request(String(body.action), String(body.owner || ''), body.hindi === true);
        return sendJson(res, 200, {events});
      } catch (error) {
        return sendJson(res, 409, {error: error instanceof Error ? error.message : 'Speech unavailable.'});
      }
    }
    if (pathname === '/emergency-stop') {
      orbQueue.clear();
      speech.stop();
      synthesis.stop();
      cloudSyncWorker.stop();
      activityTracker.stop();
      policy.setEmergencyStop(true);
      if (isMain) {
        try {
          fs.mkdirSync(resolveArcDataDir(), {recursive: true});
          fs.writeFileSync(stopMarker, new Date().toISOString(), {flush:true});
        } catch { console.error('Emergency stop engaged but failed to persist.'); }
      }
      const stopRes = await taskRunner
        .stopActiveTask('Emergency stop activated.', 'interrupted')
        .catch((err) => ({
          stopped: false,
          stillRunning: true,
          taskId: null,
          error: err instanceof Error ? err.message : 'Emergency stop failed.',
        }));
      await wake.stop();
      await freefall.emergencyStop();
      mic.stopCommandCapture();
      const ov = overlay.setState(
        'error',
        stopRes.stopped
          ? 'Emergency Stop activated.'
          : stopRes.error || 'Emergency Stop engaged, but active task stop failed.'
      );
      return sendJson(res, stopRes.stopped ? 200 : 409, {
        ok: stopRes.stopped,
        emergencyStop: true,
        stopped: stopRes.stopped,
        stillRunning: Boolean(stopRes.stillRunning),
        taskId: stopRes.taskId ?? null,
        ...(stopRes.error ? { error: stopRes.error } : {}),
        overlay: ov,
      });
    }

    if (pathname === '/activity/configure') {
      try {
        const status = activityTracker.configure({
          trackingEnabled:
            typeof body.trackingEnabled === 'boolean' ? body.trackingEnabled : undefined,
          paused: typeof body.paused === 'boolean' ? body.paused : undefined,
          localOnly: typeof body.localOnly === 'boolean' ? body.localOnly : undefined,
          idleThresholdSeconds:
            typeof body.idleThresholdSeconds === 'number' ? body.idleThresholdSeconds : undefined,
          pollIntervalSeconds:
            typeof body.pollIntervalSeconds === 'number' ? body.pollIntervalSeconds : undefined,
          retentionDays: typeof body.retentionDays === 'number' ? body.retentionDays : undefined,
          excludedApps: Array.isArray(body.excludedApps)
            ? body.excludedApps.map(String)
            : undefined,
          allowedProjectDirs: Array.isArray(body.allowedProjectDirs)
            ? body.allowedProjectDirs.map(String)
            : undefined,
          categoryPermissions:
            body.categoryPermissions && typeof body.categoryPermissions === 'object'
              ? (body.categoryPermissions as Record<string, boolean>)
              : undefined,
          projectRules: Array.isArray(body.projectRules)
            ? (body.projectRules as Array<{
                id: string;
                project_id: string;
                label?: string;
                app_names: string[];
                path_keywords: string[];
                window_keywords: string[];
                category?: string;
                enabled: boolean;
              }>)
            : undefined,
          knownProjects: Array.isArray(body.knownProjects)
            ? (body.knownProjects as Array<{ id: string; name: string }>)
            : undefined,
        });
        return sendJson(res, 200, { ok: true, status });
      } catch (err) {
        return sendJson(res, 409, {
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to configure activity tracking.',
        });
      }
    }

    if (pathname === '/activity/sync') {
      const status = activityTracker.getStatus();
      if (status.localOnly && body.explicitExport !== true) {
        return sendJson(res, 200, {
          ok: true,
          localOnly: true,
          entries: [],
          aggregates: [],
          status,
        });
      }
      const data = activityTracker.getEntries({
        sinceIso: typeof body.sinceIso === 'string' ? body.sinceIso : undefined,
        aggregatesOnly: body.aggregatesOnly === true,
        limit: typeof body.limit === 'number' ? body.limit : 200,
      });
      return sendJson(res, 200, { ok: true, ...data, status });
    }

    if (pathname === '/activity/clear') {
      activityTracker.clearHistory();
      return sendJson(res, 200, { ok: true, status: activityTracker.getStatus() });
    }

    if (pathname === '/desktop/connect') {
      if (policy.isEmergencyStopped()) {
        return sendJson(res, 403, { ok: false, error: 'Emergency stop is active. Reset emergency stop before connecting.' });
      }
      try {
        overlay.setState('executing', 'Connecting Freefall desktop runtime...');
        await freefall.ensureConnected();
        if (!taskRunner.getActiveTaskSummary() && !observing && !taskRunner.isCancelling()) {
          recovering = true;
          await taskRunner.reconcileOnStartup();
          recovering = false;
        }
        disconnected = false;
        const status = await freefall.getStatus(true);
        overlay.setState('success', 'Freefall desktop runtime connected.');
        return sendJson(res, 200, { ok: true, desktop: status });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed connecting Freefall desktop runtime.';
        overlay.setState('error', msg);
        return sendJson(res, 422, { ok: false, error: msg, desktop: await freefall.getStatus(false) });
      }
    }

    if (pathname === '/desktop/disconnect') {
      disconnected = true;
      const stop = await taskRunner.stopActiveTask('Disconnected by user.').catch(() => null);
      if (!stop?.stopped && taskRunner.isRunning()) return sendJson(res, 409, {error:'Stop unconfirmed. Retry Stop before disconnecting.'});
      await freefall.disconnect();
      const status = await freefall.getStatus(false);
      overlay.setState('sleeping', 'Freefall desktop runtime disconnected.');
      return sendJson(res, 200, { ok: true, desktop: status });
    }

    if (pathname === '/desktop/test') {
      if (policy.isEmergencyStopped()) {
        return sendJson(res, 403, { ok: false, error: 'Emergency stop is active. Reset emergency stop before running connection tests.' });
      }
      const result = await freefall.testConnection();
      return sendJson(res, result.ok ? 200 : 422, result);
    }

    if (pathname === '/desktop/describe') {
      if (policy.isEmergencyStopped()) {
        return sendJson(res, 403, { ok: false, error: 'Emergency stop is active on Windows Local Agent.' });
      }
      try {
        overlay.setState('executing', 'Observing Windows desktop with local Qwen vision...');
        const vision = await observe(typeof body.prompt === 'string' ? body.prompt : undefined);
        overlay.setState('success', 'Desktop screen analysis complete.');
        return sendJson(res, 200, vision);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Desktop observation failed.';
        overlay.setState('error', msg);
        return sendJson(res, 422, { ok: false, error: msg });
      }
    }

    if (pathname === '/desktop/mode') {
      if (observing || taskRunner.isRunning() || policy.isEmergencyStopped()) return sendJson(res, 409, {error: 'Desktop busy or stopped.'});
      const requestedMode = String(body.mode || 'dry-run') as FreefallMode;
      try {
        const updated = await freefall.setMode(requestedMode, {
          confirmDrive: body.confirmDrive === true,
        });
        return sendJson(res, 200, { ok: true, mode: updated.mode, desktop: await freefall.getStatus(false) });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed updating Freefall mode.';
        return sendJson(res, 400, { ok: false, error: msg });
      }
    }

    if (pathname === '/desktop/stop') {
      const stopped = await taskRunner.stopActiveTask(
        typeof body.reason === 'string' ? body.reason : 'Stopped by user.',
        'cancelled'
      );
      if (!stopped.stopped) {
        overlay.setState('error', stopped.error || 'Unable to stop active desktop task.');
        return sendJson(res, 409, {
          ok: false,
          ...stopped,
          desktop: await freefall.getStatus(false),
        });
      }
      overlay.setState('sleeping', 'Desktop task stopped.');
      return sendJson(res, 200, { ok: true, ...stopped, desktop: await freefall.getStatus(false) });
    }

    if (pathname === '/emergency-stop/reset') {
      if (taskRunner.isRunning() || observing) return sendJson(res, 409, {error:'Wait for the current operation to stop.'});
      if (isMain && fs.existsSync(stopMarker)) {
        try { fs.unlinkSync(stopMarker); }
        catch { return sendJson(res, 500, {error: 'Cannot clear the emergency stop marker.'}); }
      }
      policy.setEmergencyStop(false);
      const ov = overlay.setState('sleeping', 'Emergency stop cleared.');
      return sendJson(res, 200, { ok: true, emergencyStop: false, overlay: ov });
    }

    if (pathname === '/wake/configure') {
      if (body.enabled && policy.isEmergencyStopped()) return sendJson(res, 409, { error: 'Emergency Stop is active.' });
      const next = await wake.configure({
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        engine: typeof body.engine === 'string' ? (body.engine as 'openwakeword' | 'porcupine' | 'hotkey' | 'disabled') : undefined,
        phrases: Array.isArray(body.phrases) ? body.phrases.map(String) : undefined,
        hotkey: typeof body.hotkey === 'string' ? body.hotkey : undefined,
      });
      if (next.lastError) overlay.setAmbientState('error', next.lastError);
      return sendJson(res, 200, { ok: true, wake: next });
    }

    if (pathname === '/wake/hotkey') {
      wake.triggerHotkey();
      return sendJson(res, 200, { ok: true, overlay: overlay.getState() });
    }

    if (pathname === '/companion/command') {
      const command = String(body.command || body.text || '').trim();
      if (!command) {
        return sendJson(res, 400, { ok: false, error: 'Command cannot be empty.' });
      }
      if (/^(?:arc\s+)?(?:go\s+to\s+sleep|sleep|stand\s+by)/i.test(command)) {
        mic.stopCommandCapture();
        const ov = overlay.setState('sleeping', 'Standing by');
        return sendJson(res, 200, { ok: true, action: 'sleep', overlay: ov });
      }
      if (/^(?:arc[ ,]+)?stop[.!]?$/i.test(command)) {
        orbQueue.clear();
        observing?.abort();
        const result = await taskRunner.stopActiveTask('Stop from orb');
        overlay.setState(result.stopped ? 'sleeping' : 'error', result.stopped ? 'Stopped' : 'Stop unconfirmed');
        return sendJson(res, result.stopped ? 200 : 409, {ok: result.stopped});
      }
      if (policy.isEmergencyStopped() || command.length > 4000) {
        return sendJson(res, 409, {error: 'Check Emergency Stop, command length or another pending command.'});
      }
      const error = orbQueue.submit(command);
      if (error) return sendJson(res, 409, {ok: false, error});
      return sendJson(res, 200, {
        ok: true,
        action: 'accepted',
        command,
        overlay: overlay.getState(),
      });
    }

    if (pathname === '/execute/freefall') {
      const actionType = String(body.actionType || '');
      if (actionType === 'freefall.stop') observing?.abort();
      else if (observing || taskRunner.isRunning()) return sendJson(res, 409, { error: 'Desktop is busy. Check task status or stop the current operation.' });
      if (!actionType.startsWith('messaging.') && !['freefall.run_task','freefall.describe','freefall.observe','freefall.set_mode','freefall.stop'].includes(actionType)) {
        return sendJson(res, 400, { error: 'Unsupported desktop action.' });
      }
      const approvalId = String(body.approvalId || '');
      const payload = (body.payload && typeof body.payload === 'object' ? body.payload : {}) as Record<string, unknown>;

      const gate = policy.assertActionPermitted({
        actionType,
        approvalId,
        targetPath: typeof payload.targetPath === 'string' ? payload.targetPath : undefined,
      });
      if (!gate.ok) {
        return sendJson(res, 403, { ok: false, error: gate.reason });
      }

      if (actionType.startsWith('messaging.')) {
        return sendJson(res, 403, {ok:false, error:'Use the official messaging API with recipient approval.'});
      }

      try {
        overlay.setState('executing', `Freefall executing: ${actionType}`);
        let output: unknown;
        if (actionType === 'freefall.observe') {
            observing = new AbortController();
            try { output = await freefall.callTool('freefall_observe', {}, 30000, observing.signal); }
            finally { observing = null; }
        } else if (actionType === 'freefall.describe') {
          output = await observe(typeof payload.prompt === 'string' ? payload.prompt : undefined);
        } else if (actionType === 'freefall.set_mode') {
          output = await freefall.setMode(String(payload.mode || 'dry-run') as FreefallMode, {
            confirmDrive: payload.confirmDrive === true,
          });
        } else if (actionType === 'freefall.stop') {
          output = await taskRunner.stopActiveTask('Stopped via ARC command.');
          await wake.stop();
      await freefall.emergencyStop();
        } else {
          const requestedMode = (
            typeof payload.mode === 'string' ? payload.mode : freefall.getMode()
          ) as FreefallMode;
          if (!['dry-run', 'guide', 'drive', 'background'].includes(requestedMode)) {
            overlay.setState('error', 'Invalid execution mode. Check the desktop settings.');
            return sendJson(res, 400, {error:'Invalid execution mode.'});
          }
          const runRes = await taskRunner.runTask({
            command: String(payload.command || payload.text || ''),
            mode: requestedMode,
            confirmDrive: payload.confirmDrive === true,
            // App launches skip the slow Ollama screenshot check unless ARC_VERIFY_LAUNCH_WITH_VISION=1.
            verifyAfterExecution:
              payload.skipVisionVerify === true && process.env.ARC_VERIFY_LAUNCH_WITH_VISION !== '1'
                ? false
                : true,
            expectedTarget:
              typeof payload.expectedTarget === 'string' ? payload.expectedTarget : undefined,
            taskId: typeof payload.taskId === 'string' ? payload.taskId : null,
            executionId: approvalId,
          });
          output = runRes;
          console.info(
            '[ARC Desktop Execution]',
            JSON.stringify({
              taskId: runRes.diagnostics?.taskId ?? runRes.taskId,
              executionId: runRes.diagnostics?.executionId ?? runRes.correlationId,
              mcpConnected: runRes.diagnostics?.freefallMcpConnected,
              modeBefore: runRes.diagnostics?.modeBeforeExecution,
              requestedMode: runRes.diagnostics?.requestedMode,
              modeSwitchOk: runRes.diagnostics?.modeSwitchResult?.ok,
              actionsDispatched: runRes.diagnostics?.actionsDispatched ?? runRes.actionsDispatchedCount ?? 0,
              status: runRes.state,
              verified: runRes.verified,
              postActionScreenshotAt: runRes.diagnostics?.postActionScreenshotAt ?? null,
            })
          );
          if (runRes.ok !== true || (requestedMode !== 'dry-run' && runRes.verified !== true)) {
            const taskErr = runRes.error || runRes.summary || 'Desktop task failed or could not be verified on screen.';
            overlay.setState('error', taskErr);
            return sendJson(res, 422, { ok: false, error: taskErr, output });
          }
        }
        overlay.setState('success', 'Freefall execution finished.');
        return sendJson(res, 200, { ok: true, output });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Freefall execution failed.';
        overlay.setState('error', msg);
        return sendJson(res, 422, { ok: false, error: msg });
      }
    }

    return sendJson(res, 404, { error: 'Unknown local-agent command.' });
  });
}

export type ExistingAgentProbeResult =
  | { status: 'absent' }
  | { status: 'compatible_same_pairing'; agentPid: number | null; captureState: string | null }
  | { status: 'compatible_different_pairing'; agentPid: number | null }
  | { status: 'unrelated' };

/**
 * Probes 127.0.0.1:<port>/health?fast=1 to distinguish between a free port,
 * a healthy compatible ARC local agent, a mismatched pairing, or an unrelated process.
 */
export async function probeExistingLocalAgent(
  port: number,
  expectedFingerprint: string | null
): Promise<ExistingAgentProbeResult> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health?fast=1`, {
      signal: AbortSignal.timeout(2000),
      redirect: 'manual',
    });
    if (!res.ok) return { status: 'unrelated' };
    const data = (await res.json()) as Record<string, unknown>;
    if (data?.ok === true && typeof data.pairingFingerprint === 'string') {
      const pid = typeof data.agentPid === 'number' ? data.agentPid : null;
      if (expectedFingerprint && data.pairingFingerprint !== expectedFingerprint) {
        return { status: 'compatible_different_pairing', agentPid: pid };
      }
      return {
        status: 'compatible_same_pairing',
        agentPid: pid,
        captureState: typeof data.activityCaptureState === 'string' ? data.activityCaptureState : null,
      };
    }
    return { status: 'unrelated' };
  } catch (err) {
    const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
    if (/ECONNREFUSED|fetch failed/i.test(msg)) return { status: 'absent' };
    return { status: 'unrelated' };
  }
}

async function handleBindConflict(port: number, expectedFingerprint: string | null): Promise<number> {
  const probe = await probeExistingLocalAgent(port, expectedFingerprint);
  if (probe.status === 'compatible_same_pairing') {
    console.log(
      `[ARC Local Agent] Healthy compatible instance already running on http://127.0.0.1:${port}` +
        `${probe.agentPid ? ` (PID ${probe.agentPid})` : ''}. Reusing existing agent.`
    );
    activityTracker.stop();
    return 0;
  }
  if (probe.status === 'compatible_different_pairing') {
    console.error(
      `[ARC Local Agent] Port 127.0.0.1:${port} is already used by an ARC Local Agent with a DIFFERENT pairing token.` +
        ` Stop the older agent via scripts\\stop-arc-beta.ps1 before starting a new one.`
    );
    activityTracker.stop();
    return 1;
  }
  console.error(
    `[ARC Local Agent] Port 127.0.0.1:${port} is already occupied by an unrelated or unresponsive process.` +
      ` ARC will NOT kill unrelated processes automatically.`
  );
  activityTracker.stop();
  return 1;
}

// Start server only when executed directly as entrypoint
if (isMain) {
  const startServer = async () => {
    const existing = await probeExistingLocalAgent(PORT, PAIRING_CONFIGURED ? PAIRING_FINGERPRINT : null);
    if (existing.status === 'compatible_same_pairing') {
      console.log(
        `[ARC Local Agent] Single-instance check: reusing healthy agent on http://127.0.0.1:${PORT}` +
          `${existing.agentPid ? ` (PID ${existing.agentPid})` : ''}.`
      );
      activityTracker.stop();
      process.exit(0);
    }
    if (existing.status === 'compatible_different_pairing') {
      console.error(
        `[ARC Local Agent] Single-instance check: port 127.0.0.1:${PORT} holds an ARC agent with a mismatched pairing token. Run scripts\\stop-arc-beta.ps1 and relaunch.`
      );
      activityTracker.stop();
      process.exit(1);
    }

    const server = createLocalAgentServer();
    server.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        void handleBindConflict(PORT, PAIRING_CONFIGURED ? PAIRING_FINGERPRINT : null).then((code) =>
          process.exit(code)
        );
        return;
      }
      console.error(`[ARC Local Agent] HTTP server error (${err.code || 'unknown'}): ${err.message}`);
      activityTracker.stop();
      process.exit(1);
    });

    server.listen(PORT, '127.0.0.1', () => {
      console.log(`[ARC Local Agent] Listening strictly on http://127.0.0.1:${PORT} (PID ${process.pid})`);
      if (PAIRING_CONFIGURED) {
        console.log(`[ARC Local Agent] Paired via ARC_LOCAL_AGENT_TOKEN (fingerprint: ${PAIRING_FINGERPRINT}).`);
      } else {
        console.log('[ARC Local Agent] Generated ephemeral session pairing credential (set ARC_LOCAL_AGENT_TOKEN in .env.local for paired web requests).');
      }
      if (freefall.getConfig().mcpEnabled) {
        void freefall
          .detect()
          .then(async (d) => {
            if (d.installed) {
              await freefall.ensureConnected().catch(() => null);
            }
            await taskRunner.reconcileOnStartup();
            recovering = false;
          })
          .catch(() => console.error('Desktop startup reconciliation failed. Execution blocked.'));
      } else {
        void taskRunner.reconcileOnStartup().then(() => { recovering = false; }).catch(() => console.error('Desktop reconciliation failed.'));
      }
    });

    const gracefulShutdown = async (signal: string) => {
      recovering = true;
      disconnected = true;
      console.log(`[ARC Local Agent] Received ${signal}, shutting down cleanly...`);
      observing?.abort();
      speech.stop();
      synthesis.stop();
      cloudSyncWorker.stop();
      activityTracker.stop();
      await wake.stop().catch(() => null);
      await taskRunner.stopActiveTask(`Shutdown (${signal})`).catch(() => null);
      await freefall.shutdown().catch(() => null);
      server.close(() => {
        process.exit(0);
      });
      setTimeout(() => process.exit(0), 2000).unref();
    };

    process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
    process.once('disconnect', () => void gracefulShutdown('launcher disconnected'));
    process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
  };

  void startServer();
}
