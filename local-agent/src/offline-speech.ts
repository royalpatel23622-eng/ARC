import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import path from 'node:path';

type VoiceEvent = { kind: string; value?: string };
export class OfflineSpeech {
  private child?: ChildProcess;
  private lease?: NodeJS.Timeout;
  private pending: VoiceEvent[] = [];
  private owner = '';
  constructor(private notify: (event: VoiceEvent) => void) {}

  get active() { return Boolean(this.child); }

  stop() {
    clearTimeout(this.lease);
    this.owner = '';
    this.pending = [];
    this.child?.kill();
    this.child = undefined;
  }

  request(action: string, owner: string) {
    if (!owner || (this.owner && this.owner !== owner)) throw new Error('Another ARC tab owns the microphone.');
    if (action === 'stop') {
      this.stop();
      return [];
    }
    if (action === 'start' && !this.child) {
      this.stop();
      const script = '$agentProcessId = ' + process.pid + '\n' + readFileSync(new URL('../windows-speech.ps1', import.meta.url), 'utf8');
      const binary = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
      const child = spawn(binary, ['-NoProfile', '-NonInteractive', '-Command', script], {
        windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
        env: { NODE_ENV: process.env.NODE_ENV, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, USERPROFILE: process.env.USERPROFILE, APPDATA: process.env.APPDATA },
      });
      this.owner = owner;
      this.child = child;
      const failed = () => {
        if (this.child !== child) return;
        this.stop();
        this.notify({ kind: 'error' });
      };
      child.once('error', failed);
      child.once('exit', failed);
      createInterface({ input: child.stdout }).on('line', line => {
        if (this.child !== child) return;
        try {
          const event = JSON.parse(line) as VoiceEvent;
          this.notify(event);
          this.pending = [...this.pending.slice(-7), event];
        } catch { failed(); }
      });
    }
    if (!this.child) throw new Error('Offline recognition stopped. Check Windows microphone access and English (US) Speech.');
    clearTimeout(this.lease);
    this.lease = setTimeout(() => this.stop(), 12000);
    return this.pending.splice(0);
  }
}
