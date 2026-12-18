import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { NeuralSpeech } from './neural-speech.js';

type VoiceEvent = { kind: string; value?: string };
export class OfflineSpeech {
  private child?: ChildProcess;
  private lease?: NodeJS.Timeout;
  private pending: VoiceEvent[] = [];
  private owner = '';
  private sequence = 0;
  constructor(private notify: (event: VoiceEvent) => void, private recognizer: NeuralSpeech) {}

  get active() { return Boolean(this.child); }

  stop() {
    this.sequence++;
    this.recognizer.stop();
    clearTimeout(this.lease);
    this.owner = '';
    this.pending = [];
    this.child?.kill();
    this.child = undefined;
  }

  request(action: string, owner: string, hindi = false) {
    if (!owner || (this.owner && this.owner !== owner)) throw new Error('Another ARC tab owns the microphone.');
    if (action === 'stop') {
      this.stop();
      return [];
    }
    if (action === 'start' && !this.child) {
      this.stop();
      const script = '$agentProcessId = ' + process.pid + '\n$hindi = $' + hindi + '\n' + readFileSync(new URL('../windows-speech.ps1', import.meta.url), 'utf8');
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
          const event = JSON.parse(line) as VoiceEvent & {rate:number};
          const seq = ++this.sequence;
          const publish = (result:VoiceEvent) => {
            if (this.child !== child || seq !== this.sequence) return;
            this.notify(result);
            this.pending = [...this.pending.slice(-7), result];
          };
          if (event.kind === 'stop' || event.kind === 'listening') {
            this.recognizer.cancel();
            this.pending = [];
          }
          if (event.kind !== 'pcm') return publish(event);
          if (!event.value || event.value.length > 1500000) return publish({kind:'missed'});
          void this.recognizer.infer({pcm:event.value,sampleRate:event.rate}).then(({transcript}) => {
            const value = transcript?.replace(/[।.!?]+$/u,'').trim()
              .replace(/^(?:गूगल |google )?(?:क्रोम|chrome) (?:खोलो|खोलिए|kholo)$/iu,'Open Chrome')
              .replace(/^(?:कैलकुलेटर|calculator) (?:खोलो|खोलिए|kholo)$/iu,'Open Calculator')
              .replace(/^(?:नोट ?पैड|notepad) (?:खोलो|खोलिए|kholo)$/iu,'Open Notepad');
            publish(value ? {kind:'command',value} : {kind:'missed'});
          }).catch(()=>publish({kind:'missed'}));
        } catch { failed(); }
      });
    }
    if (!this.child) throw new Error('Offline recognition stopped. Check Windows microphone access and English (US) Speech.');
    clearTimeout(this.lease);
    this.lease = setTimeout(() => this.stop(), 12000);
    return this.pending.splice(0);
  }
}
