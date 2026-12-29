// Windows Desktop Companion Shell (Electron) — runs on 127.0.0.1 alongside local-agent
import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, screen, Tray } from 'electron';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
for (const envCandidate of [
  path.resolve(__dirname, '..', '.env.local'),
  path.resolve(__dirname, '..', '..', '.env.local'),
]) {
  try {
    const raw = fs.readFileSync(envCandidate, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      if (!['ARC_LOCAL_AGENT_PORT','ARC_LOCAL_AGENT_TOKEN','ARC_LOCAL_AGENT_OWNER_ID','ARC_LOCAL_AGENT_DEVICE_ID','ARC_WEB_URL','ARC_WAKE_HOTKEY'].includes(key) || process.env[key]) continue;
      const val = trimmed.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
      if (val) process.env[key] = val;
    }
  } catch {
    // ignore missing env file
  }
}

const AGENT_PORT = Number(process.env.ARC_LOCAL_AGENT_PORT) || 47821;
const ARC_WEB_URL = process.env.ARC_WEB_URL || 'http://127.0.0.1:3000';
const COMPACT_SIZE = { width: 320, height: 260 };
const EXPANDED_SIZE = { width: 420, height: 480 };

let win = null;
let tray = null;
let isExpanded = false;
let currentMonitorIndex = 0;
let currentPosition = 'bottom-right';
let currentState = 'sleeping';
let sseConnected = false;
let sseReq = null;
let sseRetryDelayMs = 1500;
let sseRetryTimer = null;

function scheduleSseReconnect() {
  if (sseRetryTimer) return;
  const wait = sseRetryDelayMs;
  sseRetryDelayMs = Math.min(30000, Math.round(sseRetryDelayMs * 1.8));
  updateTrayStatus();
  sseRetryTimer = setTimeout(() => {
    sseRetryTimer = null;
    connectOverlayStream();
  }, wait);
  sseRetryTimer.unref();
}

function agentAuthHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.ARC_LOCAL_AGENT_TOKEN) {
    headers.Authorization = `Bearer ${process.env.ARC_LOCAL_AGENT_TOKEN}`;
  }
  if (process.env.ARC_LOCAL_AGENT_OWNER_ID) {
    headers['X-ARC-User-Id'] = process.env.ARC_LOCAL_AGENT_OWNER_ID;
  }
  if (process.env.ARC_LOCAL_AGENT_DEVICE_ID) {
    headers['X-ARC-Device-Id'] = process.env.ARC_LOCAL_AGENT_DEVICE_ID;
  }
  return headers;
}

function getTargetDisplay(index = 0) {
  const displays = screen.getAllDisplays();
  if (displays.length === 0) return screen.getPrimaryDisplay();
  const safeIdx = Math.max(0, Math.min(index, displays.length - 1));
  return displays[safeIdx];
}

function positionWindow(position = currentPosition, monitorIndex = currentMonitorIndex) {
  if (!win || win.isDestroyed()) return;
  currentPosition = position;
  currentMonitorIndex = monitorIndex;
  const display = getTargetDisplay(monitorIndex);
  const { x, y, width, height } = display.workArea;
  const [w, h] = win.getSize();
  const margin = 20;

  let targetX = x + width - w - margin;
  let targetY = y + height - h - margin;

  if (position === 'bottom-left') {
    targetX = x + margin;
  } else if (position === 'top-right') {
    targetY = y + margin;
  } else if (position === 'top-left') {
    targetX = x + margin;
    targetY = y + margin;
  }

  win.setPosition(Math.round(targetX), Math.round(targetY));
}

function createOrbWindow() {
  win = new BrowserWindow({
    width: COMPACT_SIZE.width,
    height: COMPACT_SIZE.height,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.setAlwaysOnTop(true, 'floating');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, 'orb.html'));
  positionWindow(currentPosition, currentMonitorIndex);
  if (process.env.ARC_COMPANION_SHOW_ON_START !== '1') {
    win.hide();
  }
}

function applyOverlayPayload(payload) {
  const nextState = String(payload?.state || 'sleeping');
  const wasExecuting = currentState === 'executing';
  currentState = nextState;
  if (!win || win.isDestroyed()) return;

  // Keep Stop available without obscuring the target window during verification.
  if (nextState === 'executing' || wasExecuting) {
    const size = nextState === 'executing' ? {width: 222, height: 58} : isExpanded ? EXPANDED_SIZE : COMPACT_SIZE;
    win.setSize(size.width, size.height);
    positionWindow();
  }
  if (nextState === 'sleeping') {
    sleepOrbWindow(false);
    return;
  }

  if (!win.isVisible()) {
    positionWindow(currentPosition, currentMonitorIndex);
    win.showInactive();
  }
  if (nextState === 'awaiting_approval' && !isExpanded) {
    isExpanded = true;
    win.setSize(EXPANDED_SIZE.width, EXPANDED_SIZE.height);
    positionWindow(currentPosition, currentMonitorIndex);
  }
  win.webContents.send('arc:overlay-state', {
    state: nextState,
    detail: payload?.detail || '',
    greeting: nextState === 'waking' ? "I'm awake. What should I do?" : undefined,
  });
}

function wakeOrbWindow(state = 'waking', detail = "I'm awake. What should I do?") {
  if (!win || win.isDestroyed()) return;
  currentState = state;
  positionWindow(currentPosition, currentMonitorIndex);
  win.showInactive();
  win.focus();
  win.webContents.send('arc:overlay-state', {
    state,
    detail,
    greeting: "I'm awake. What should I do?",
  });
}

function sleepOrbWindow(notifyAgent = true) {
  if (!win || win.isDestroyed()) return;
  currentState = 'sleeping';
  isExpanded = false;
  win.setSize(COMPACT_SIZE.width, COMPACT_SIZE.height);
  win.webContents.send('arc:overlay-state', { state: 'sleeping', detail: 'Standing by' });
  win.hide();
  if (notifyAgent) {
    void postToLocalAgent('/overlay/state', { state: 'sleeping', detail: 'Standing by' });
  }
}

function postToLocalAgent(pathname, body = {}) {
  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: AGENT_PORT,
        path: pathname,
        method: 'POST',
        headers: agentAuthHeaders(),
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          try {
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, data: JSON.parse(raw) });
          } catch {
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, data: null });
          }
        });
      }
    );
    req.setTimeout(12000, () => req.destroy());
    req.on('error', () => resolve({ ok: false, data: null }));
    req.write(JSON.stringify(body));
    req.end();
  });
}

function connectOverlayStream() {
  if (!process.env.ARC_LOCAL_AGENT_TOKEN) return;
  if (sseReq) {
    sseReq.destroy();
    sseReq = null;
  }

  let buffer = '';
  sseReq = http.get(
    {
      hostname: '127.0.0.1',
      port: AGENT_PORT,
      path: '/overlay/events',
      headers: agentAuthHeaders(),
    },
    (res) => {
      if (res.statusCode !== 200) {
        sseConnected = false;
        scheduleSseReconnect();
        return;
      }
      sseConnected = true;
      sseRetryDelayMs = 1500;
      updateTrayStatus();
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        let idx;
        while ((idx = buffer.indexOf('\n\n')) !== -1) {
          const frame = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          for (const line of frame.split(/\r?\n/)) {
            if (!line.startsWith('data:')) continue;
            try {
              const payload = JSON.parse(line.slice(5).trim());
              applyOverlayPayload(payload);
            } catch {
              // ignore non-json
            }
          }
        }
      });
      res.on('end', () => {
        sseConnected = false;
        scheduleSseReconnect();
      });
    }
  );
  sseReq.on('error', () => {
    sseConnected = false;
    scheduleSseReconnect();
  });
}

function createArcTrayIcon() {
  // Windows Tray does not reliably rasterize SVG data URLs, so draw a crisp 32x32 RGBA bitmap.
  const size = 32;
  const buf = Buffer.alloc(size * size * 4);
  const cx = 15.5;
  const cy = 15.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dist = Math.hypot(x - cx, y - cy);
      if (dist <= 15 && dist >= 10.5) {
        // Left half ARC Orange (#FF6D1F), right half Cyan (#22D3EE)
        if (x < cx) {
          buf[idx] = 0xff;
          buf[idx + 1] = 0x6d;
          buf[idx + 2] = 0x1f;
          buf[idx + 3] = 0xff;
        } else {
          buf[idx] = 0x22;
          buf[idx + 1] = 0xd3;
          buf[idx + 2] = 0xee;
          buf[idx + 3] = 0xff;
        }
      } else if (dist < 10.5) {
        buf[idx] = 0x0a;
        buf[idx + 1] = 0x0a;
        buf[idx + 2] = 0x0b;
        buf[idx + 3] = 0xff;
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function updateTrayStatus() {
  if (!tray) return;
  const label = sseConnected ? 'Connected' : 'Reconnecting…';
  tray.setToolTip(`ARC Companion — ${label} (127.0.0.1:${AGENT_PORT})`);
  const menu = Menu.buildFromTemplate([
    { label: `Agent: ${label}`, enabled: false },
    { type: 'separator' },
    { label: 'Wake ARC Orb (Ctrl+Shift+A)', click: () => wakeOrbWindow('listening', 'Activated from tray') },
    { label: 'Sleep / Hide Orb', click: () => sleepOrbWindow() },
    { type: 'separator' },
    {
      label: 'Pause Activity Tracking',
      click: async () => {
        await postToLocalAgent('/activity/configure', { paused: true });
      },
    },
    {
      label: 'Resume Activity Tracking',
      click: async () => {
        await postToLocalAgent('/activity/configure', { paused: false });
      },
    },
    { type: 'separator' },
    {
      label: 'Emergency Stop',
      click: async () => {
        await postToLocalAgent('/emergency-stop', { reason: 'Tray emergency stop' });
        wakeOrbWindow('error', 'Emergency Stop activated.');
      },
    },
    { label: 'Open ARC Chat', click: () => import('electron').then((m) => m.shell.openExternal(new URL('/arc', ARC_WEB_URL).href)) },
    { type: 'separator' },
    { label: 'Quit Companion', click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  const image = createArcTrayIcon();
  tray = new Tray(image);
  updateTrayStatus();
  tray.on('click', () => {
    if (win?.isVisible()) sleepOrbWindow();
    else wakeOrbWindow('listening', 'Tray toggle');
  });
}

app.whenReady().then(() => {
  createOrbWindow();
  createTray();
  connectOverlayStream();

  const hotkey = process.env.ARC_WAKE_HOTKEY || 'CommandOrControl+Shift+A';
  globalShortcut.register(hotkey, () => {
    wakeOrbWindow('waking', 'Activated via global hotkey');
    void postToLocalAgent('/wake/hotkey');
  });

  ipcMain.on('arc:dismiss', () => sleepOrbWindow());
  ipcMain.on('arc:sleep', () => sleepOrbWindow());
  ipcMain.on('arc:toggle-expand', (_ev, next) => {
    isExpanded = Boolean(next);
    if (!win || win.isDestroyed()) return;
    const size = isExpanded ? EXPANDED_SIZE : COMPACT_SIZE;
    win.setSize(size.width, size.height);
    positionWindow(currentPosition, currentMonitorIndex);
  });
  ipcMain.on('arc:emergency-stop', () => {
    void postToLocalAgent('/emergency-stop', { reason: 'Orb Esc/Stop' });
  });
  ipcMain.on('arc:set-monitor', (_ev, idx) => {
    positionWindow(currentPosition, Number(idx) || 0);
  });
  ipcMain.on('arc:set-position', (_ev, pos) => {
    positionWindow(String(pos || 'bottom-right'), currentMonitorIndex);
  });
  ipcMain.handle('arc:submit-command', async (_ev, command) => {
    if (process.env.ARC_COMPANION_SELF_TEST === '1') return postToLocalAgent('/wake/hotkey');
    return postToLocalAgent('/companion/command', { command });
  });
  ipcMain.handle('arc:get-diagnostics', () => {
    const primary = screen.getPrimaryDisplay();
    return {
      ready: Boolean(win && !win.isDestroyed()),
      visible: Boolean(win && !win.isDestroyed() && win.isVisible()),
      alwaysOnTop: Boolean(win && !win.isDestroyed() && win.isAlwaysOnTop()),
      bounds: win && !win.isDestroyed() ? win.getBounds() : null,
      expanded: isExpanded,
      currentState,
      sseConnected,
      displaysCount: screen.getAllDisplays().length,
      scaleFactor: primary.scaleFactor,
    };
  });

  if (process.env.ARC_COMPANION_SELF_TEST === '1' && win) {
    win.webContents.once('did-finish-load', async () => {
      try {
        await new Promise((r) => setTimeout(r, 800));
        const compactBounds = win.getBounds();
        positionWindow('top-left', currentMonitorIndex);
        const topLeftBounds = win.getBounds();
        positionWindow('bottom-right', currentMonitorIndex);
        isExpanded = true;
        win.setSize(EXPANDED_SIZE.width, EXPANDED_SIZE.height);
        positionWindow('bottom-right', currentMonitorIndex);
        const expandedBounds = win.getBounds();
        const states = ['waking', 'listening', 'thinking', 'executing', 'awaiting_approval', 'success', 'error', 'muted', 'sleeping'];
        const renderedStates = [];
        for (const st of states) {
          applyOverlayPayload({ state: st, detail: `Self-test state: ${st}` });
          await new Promise((r) => setTimeout(r, 80));
          const domState = await win.webContents.executeJavaScript(
            `({ dataState: document.getElementById('shell')?.getAttribute('data-state'), hasBridge: Boolean(window.arcCompanion) })`
          );
          renderedStates.push({ state: st, domState: domState.dataState, hasBridge: domState.hasBridge, winVisible: win.isVisible() });
        }
        // Test live renderer -> IPC -> local-agent round-trip
        const ipcCommandRes = await win.webContents.executeJavaScript(
          `window.arcCompanion.submitCommand('ARC live orb roundtrip')`
        );
        const report = {
          ok: true,
          alwaysOnTop: win.isAlwaysOnTop(),
          compactBounds,
          topLeftBounds,
          expandedBounds,
          sseConnected,
          hotkeyRegistered: globalShortcut.isRegistered(hotkey),
          ipcCommandRes,
          renderedStates,
          displaysCount: screen.getAllDisplays().length,
        };
        console.log(`ARC_COMPANION_SELF_TEST=${JSON.stringify(report)}`);
        app.exit(0);
      } catch (err) {
        console.error('ARC_COMPANION_SELF_TEST_FAILED', err);
        app.exit(1);
      }
    });
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (sseRetryTimer) clearTimeout(sseRetryTimer);
  if (sseReq) sseReq.destroy();
});
