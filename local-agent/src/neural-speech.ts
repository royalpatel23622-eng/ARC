import { fork, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

type Reply = { audio?: string; transcript?: string; error?: boolean };
export class NeuralSpeech {
  private worker?: ChildProcess;
  private busy = false;
  private idle?: NodeJS.Timeout;
  private responses = new Map<string,Reply>();
  cancel() { if (this.busy) this.stop(); }
  constructor(private dataDir: string) {}
  stop() {
    clearTimeout(this.idle);
    this.worker?.kill();
    this.worker = undefined;
  }
  async infer(input: {text:string; speed:number} | {pcm:string; sampleRate:number}) {
    // Only memoize fixed application feedback, never a user transcript or general chat.
    const key = 'text' in input && /^(?:Google Chrome|Calculator|Notepad) is (?:visible|in the foreground)\.$/.test(input.text)
      ? JSON.stringify(input) : '';
    if (key && this.responses.has(key)) return this.responses.get(key)!;
    if (this.busy) throw Error('Local speech engine is busy.');
    const root = join(this.dataDir,'voice');
    const model = 'text' in input ? 'kokoro-int8-multi-lang-v1_0/model.int8.onnx'
      : existsSync(join(root,'sherpa-onnx-whisper-base/base-decoder.int8.onnx'))
        ? 'sherpa-onnx-whisper-base/base-encoder.int8.onnx' : 'sherpa-onnx-whisper-tiny/tiny-encoder.int8.onnx';
    if (!existsSync(join(root,model))) throw Error('Offline voice model unavailable.');
    clearTimeout(this.idle);
    const { SystemRoot, TEMP, TMP, USERPROFILE, LOCALAPPDATA } = process.env;
    const child = this.worker ??= fork(new URL('../speech-worker.cjs',import.meta.url),[root],{
      execArgv: [], stdio:['ignore','ignore','ignore','ipc'], env:{ SystemRoot,TEMP,TMP,USERPROFILE,LOCALAPPDATA }
    });
    this.busy = true;
    try {
      return await new Promise<Reply>((resolve,reject) => {
        const fail = () => { clean(); this.stop(); reject(Error('Offline inference stopped.')); };
        const done = (value: Reply) => {
          if (value.error) return fail();
          clean();
          if (key && value.audio && this.responses.size < 12) this.responses.set(key,value);
          this.idle = setTimeout(()=>this.stop(),90000);
          resolve(value);
        };
        const timer = setTimeout(fail,30000);
        function clean() {
          clearTimeout(timer);
          child.off('error',fail).off('exit',fail).off('message',done);
        }
        child.once('error',fail).once('exit',fail).once('message',done);
        child.send(input);
      });
    } finally { this.busy = false; }
  }
}
