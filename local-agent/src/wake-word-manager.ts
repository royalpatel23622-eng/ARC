import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const wakeRoot = new URL('../python/', import.meta.url);
const fallback = 'Use Ctrl+Shift+A or the tray. Run npm run wake:doctor.';

export type LocalWakeEngine = 'openwakeword' | 'porcupine' | 'hotkey' | 'disabled';

export interface WakeDetectionStatus {
  enabled: boolean;
  engine: LocalWakeEngine;
  active: boolean;
  phrases: string[];
  hotkey: string;
  customModelsConfigured: boolean;
  sessionLocked: boolean;
  lastError: string | null;
}

export class WakeWordManager {
  private generation = 0;
  private worker: ChildProcessWithoutNullStreams | null = null;
  private status: WakeDetectionStatus = {
    enabled: false,
    engine: 'hotkey',
    active: false,
    phrases: ['ARC arise', 'Wake up ARC', 'ARC wake up'],
    hotkey: 'CommandOrControl+Shift+A',
    customModelsConfigured: false,
    sessionLocked: false,
    lastError: null,
  };

  constructor(private readonly onWakeDetected: (phrase: string, source: string) => void) {}

  getStatus(): WakeDetectionStatus {
    return { ...this.status };
  }

  async configure(patch: Partial<{
    enabled: boolean;
    engine: LocalWakeEngine;
    phrases: string[];
    hotkey: string;
    modelPaths: Record<string, string>;
  }>): Promise<WakeDetectionStatus> {
    if (patch.phrases) this.status.phrases = patch.phrases;
    if (patch.hotkey) this.status.hotkey = patch.hotkey;
    if (patch.engine) this.status.engine = patch.engine;
    if (typeof patch.enabled === 'boolean') this.status.enabled = patch.enabled;

    const stopped = this.stop();
    const generation = this.generation;
    await stopped;
    const fallbackModel = fileURLToPath(new URL('.venv/Lib/site-packages/openwakeword/resources/models/hey_jarvis_v0.1.onnx', wakeRoot));
    const modelPaths = patch.modelPaths || {wake: process.env.ARC_WAKE_MODEL_PATH || fallbackModel};
    const validPaths: string[] = [];
    for (const p of Object.values(modelPaths)) {
      if (!p || !p.toLowerCase().endsWith('.onnx')) continue;
      try {
        await fs.access(p);
        validPaths.push(p);
      } catch {
        // missing model file
      }
    }
    if (generation !== this.generation) return this.getStatus();
    this.status.lastError = null;
    this.status.customModelsConfigured = validPaths.some(p => p !== fallbackModel);

    if (!this.status.enabled || this.status.engine === 'disabled') {
      await this.stop();
      return this.getStatus();
    }

    if (this.status.engine === 'openwakeword') {
      if (!validPaths.length) {
        this.status.active = false;
        this.status.lastError =
          'Wake model (.onnx) unavailable. ' + fallback;
        return this.getStatus();
      }
      await this.startOpenWakeWordWorker(validPaths);
    } else if (this.status.engine === 'porcupine') {
      this.status.lastError = 'Porcupine microphone detection is unavailable. ' + fallback;
    } else {
      this.status.lastError = null;
    }

    return this.getStatus();
  }

  private async startOpenWakeWordWorker(modelPaths: string[]): Promise<void> {
    const scriptPath = fileURLToPath(new URL('wake_worker.py', wakeRoot));
    const python = fileURLToPath(new URL(process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python', wakeRoot));
    const child = spawn(python, ['-I', '-B', scriptPath, ...modelPaths], { stdio: 'pipe', windowsHide: true });
    this.worker = child;
    this.status.lastError = null;
    const failed = () => {
      if (this.worker !== child) return;
      this.status.active = false;
      this.status.lastError ||= 'Wake worker unavailable. ' + fallback;
      this.worker = null;
    };
    child.once('error', failed);
    child.once('exit', failed);
    child.stderr.resume();
    createInterface({input: child.stdout}).on('line', line => {
      if (this.worker !== child) return;
      try {
        const ev = JSON.parse(line);
        if (ev.type === 'ready') this.status.active = true;
        else if (ev.type === 'wake' && this.status.active && !this.status.sessionLocked) {
          this.onWakeDetected(String(ev.phrase), 'openwakeword');
        } else if (ev.type === 'error') {
          this.status.lastError = String(ev.error) + ' ' + fallback;
          this.status.active = false;
        }
      } catch { /* Ignore library diagnostics. */ }
    });
  }

  setSessionLocked(locked: boolean): WakeDetectionStatus {
    this.status.sessionLocked = locked;
    return this.getStatus();
  }

  triggerHotkey(): void {
    if (!this.status.sessionLocked) {
      this.onWakeDetected(this.status.hotkey, 'hotkey');
    }
  }

  async stop(): Promise<void> {
    this.generation++;
    if (this.worker && !this.worker.killed) {
      this.worker.kill();
    }
    this.worker = null;
    this.status.active = false;
  }
}
