import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function windowAction(command: string) {
  const match = command.trim()
    .replace(/^(?:(?:hey|ok|okay|hi)\s+)?arc[\s,.:;-]+/i, '')
    .replace(/^(?:please|can you|could you|would you)\s+/i, '')
    .match(/^(open|launch|start|switch to|focus|return to)\s+(?:(?:the|my)\s+)?((?:windows\s+)?calculator|calc|notepad|(?:google\s+)?chrome)(?:\s+app)?[.!?]*$/i);
  if (!match) return null;
  const target = /chrome/i.test(match[2]) ? 'Google Chrome' : /notepad/i.test(match[2]) ? 'Notepad' : 'Calculator';
  return { target, verb: /^(open|launch|start)$/i.test(match[1]) ? 'launch' : 'focus' };
}

export function runWindowAction(python: string, action: NonNullable<ReturnType<typeof windowAction>>, signal: AbortSignal) {
  signal.throwIfAborted();
  const script = fileURLToPath(new URL('../python/window_action.py', import.meta.url));
  return new Promise<{width: number; height: number}>((resolve, reject) => {
    const { SystemRoot, ProgramFiles, LOCALAPPDATA, USERPROFILE, TEMP, TMP, APPDATA } = process.env;
    const child = spawn(python, ['-I', '-B', script, action.target, action.verb], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
      env: { NODE_ENV: process.env.NODE_ENV, SystemRoot, ProgramFiles, LOCALAPPDATA, USERPROFILE, TEMP, TMP, APPDATA },
    });
    let data = '';
    child.stdout.on('data', chunk => { data += chunk; });
    const stop = () => child.kill();
    signal.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, 16000);
    child.on('error', reject);
    child.once('close', code => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      if (signal.aborted) return reject(signal.reason);
      if (code === 0) {
        try {
          const result = JSON.parse(data);
          if (result.width > 0 && result.height > 0) return resolve(result);
        } catch { /* require positive evidence */ }
      }
      reject(new Error('Could not verify window visibility for ' + action.target + ' (adapter exit ' + code + ').'));
    });
  });
}
