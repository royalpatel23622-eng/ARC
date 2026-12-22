export const browserSpeechKey = 'arc.browserSpeechAllowed';
export const browserSpeechNotice = 'Browser speech is off. Enable Use cloud speech (browser/Google) in AI Privacy to use the microphone.';

export function browserSpeechAllowed() {
  try { return window.localStorage.getItem(browserSpeechKey) === 'true'; }
  catch { return false; }
}

export function subscribeBrowserSpeech(callback: () => void) {
  window.addEventListener('storage', callback);
  window.addEventListener(browserSpeechKey, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(browserSpeechKey, callback);
  };
}

export function startBrowserSpeech(rec: {start(): void; stop(): void; abort?(): void; onend: (() => void) | null}) {
  if (!browserSpeechAllowed()) throw new Error(browserSpeechNotice);
  const unsubscribe = subscribeBrowserSpeech(() => {
    if (!browserSpeechAllowed()) {
      if (rec.abort) rec.abort();
      else rec.stop();
    }
  });
  const ended = rec.onend;
  rec.onend = () => { unsubscribe(); ended?.(); };
  try { rec.start(); }
  catch (error) { unsubscribe(); throw error; }
}
