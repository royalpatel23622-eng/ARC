import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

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

    const modelPaths = patch.modelPaths || {};
    const validPaths: string[] = [];
    for (const p of Object.values(modelPaths)) {
      if (!p) continue;
      try {
        await fs.access(p);
        validPaths.push(p);
      } catch {
        // missing model file
      }
    }
    this.status.customModelsConfigured = validPaths.length > 0;

    if (!this.status.enabled || this.status.engine === 'disabled') {
      await this.stop();
      return this.getStatus();
    }

    if (this.status.engine === 'openwakeword') {
      if (!this.status.customModelsConfigured) {
        this.status.active = false;
        this.status.lastError =
          'openWakeWord selected, but custom .onnx model files for "ARC arise" / "Wake up ARC" are not installed. Using global hotkey fallback.';
        return this.getStatus();
      }
      await this.startOpenWakeWordWorker(validPaths);
    } else if (this.status.engine === 'porcupine') {
      const hasKey = Boolean(process.env.PICOVOICE_ACCESS_KEY?.trim());
      if (!hasKey || !this.status.customModelsConfigured) {
        this.status.active = false;
        this.status.lastError =
          'Porcupine requires PICOVOICE_ACCESS_KEY and custom .ppn wake-phrase files. Using global hotkey fallback.';
        return this.getStatus();
      }
      this.status.active = true;
      this.status.lastError = null;
    } else {
      this.status.active = true;
      this.status.lastError = null;
    }

    return this.getStatus();
  }

  private async startOpenWakeWordWorker(modelPaths: string[]): Promise<void> {
    await this.stop();
    const scriptPath = path.resolve(process.cwd(), 'python', 'wake_worker.py');
    const child = spawn('python', [scriptPath, ...modelPaths], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.worker = child;

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) {
        const clean = line.trim();
        if (!clean) continue;
        try {
          const ev = JSON.parse(clean) as { type?: string; phrase?: string; error?: string };
          if (ev.type === 'wake' && ev.phrase && !this.status.sessionLocked) {
            this.onWakeDetected(ev.phrase, 'openwakeword');
          } else if (ev.type === 'error' && ev.error) {
            this.status.lastError = ev.error;
            this.status.active = false;
          }
        } catch {
          // ignore non-json
        }
      }
    });

    child.on('exit', () => {
      this.status.active = false;
    });

    this.status.active = true;
    this.status.lastError = null;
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
    if (this.worker && !this.worker.killed) {
      this.worker.kill();
    }
    this.worker = null;
    this.status.active = false;
  }
}
