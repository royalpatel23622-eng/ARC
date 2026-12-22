import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function windowAction(command: string) {
  if (/^open youtube(?: in chrome)?[.!?]?$/i.test(command.trim())) {
    return {target: 'Google Chrome', verb: 'youtube'};
  }
  const search=command.match(/^Open Chrome and search for ([\p{L}\p{M}\p{N} ,'+().-]{1,180})$/iu);
  if(search)return {target:'Google Chrome',verb:'search',query:search[1]};
  const check = command.match(/^Type ARC verification sentence (10|[1-9]) in (ARC-check-[0-9a-f]{12,32}\.txt)$/);
  if (check) return { target: 'Notepad', verb: 'type', document: check[2], index: check[1] };
  const match = command.trim()
    .replace(/^(?:(?:hey|ok|okay|hi)\s+)?arc[\s,.:;-]+/i, '')
    .replace(/^(?:please|can you|could you|would you)\s+/i, '')
    .match(/^(open|launch|start|switch to|focus|return to)\s+(?:(?:the|my)\s+)?((?:windows\s+)?calculator|calc|notepad|(?:google\s+)?chrome)(?:\s+app)?[.!?]*$/i);
  if (!match) {
    const dynamic=command.trim().replace(/^(?:arc[, ]+|please )/i,'').match(/^(open|launch|start|switch to|focus|return to)\s+(?:the |my )?([\p{L}\p{N}][\p{L}\p{N} .+()_-]{0,70}?)\s*[.!?]*$/iu);
    if (!dynamic || /\b(?:it|that|and|then|with|from|to|for|in|exe|bat|cmd|ps1)\b/i.test(dynamic[2])) return null;
    return {target:dynamic[2],verb:/^(open|launch|start)$/i.test(dynamic[1])?'launch':'focus'};
  }
  const target = /chrome/i.test(match[2]) ? 'Google Chrome' : /notepad/i.test(match[2]) ? 'Notepad' : 'Calculator';
  return { target, verb: /^(open|launch|start)$/i.test(match[1]) ? 'launch' : 'focus' };
}

export function runWindowAction(python: string, action: NonNullable<ReturnType<typeof windowAction>>, signal: AbortSignal) {
  signal.throwIfAborted();
  const script = fileURLToPath(new URL('../python/window_action.py', import.meta.url));
  return new Promise<{width: number; height: number; evidence?: Record<string, unknown>}>((resolve, reject) => {
    const { SystemRoot, ProgramFiles, LOCALAPPDATA, USERPROFILE, TEMP, TMP, APPDATA } = process.env;
    const args = ['-I', '-B', script, action.target, action.verb];
    if (action.query) args.push(action.query);
    if (action.document && action.index) args.push(action.document, action.index);
    const child = spawn(python, args, {
      windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
      env: { NODE_ENV:process.env.NODE_ENV,ARC_VERIFY_LAUNCH_WITH_VISION:process.env.ARC_VERIFY_LAUNCH_WITH_VISION,SystemRoot, ProgramFiles, 'ProgramFiles(x86)':process.env['ProgramFiles(x86)'],ProgramData:process.env.ProgramData,LOCALAPPDATA, USERPROFILE, TEMP, TMP, APPDATA },
    });
    let data = '';
    child.stdout.on('data', chunk => { data += chunk; });
    const stop = () => child.kill();
    signal.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, 22000);
    child.on('error', reject);
    child.once('close', code => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      if (signal.aborted) return reject(signal.reason);
      try {
        const result = JSON.parse(data);
        if (code === 0 && result.verified && result.visible && result.width > 0 && result.height > 0 &&
          (action.verb === 'launch' || result.focused) && (action.verb !== 'type' || result.textVerified)) {
          return resolve({width: result.width, height: result.height, evidence: result});
        }
        return reject(Object.assign(new Error(result.error || 'Window evidence incomplete.'), {evidence: result}));
      } catch { /* require positive evidence */ }
      reject(new Error('Could not verify window visibility for ' + action.target + ' (adapter exit ' + code + ').'));
    });
  });
}
