'use client';

import { useSyncExternalStore } from 'react';
import { browserSpeechAllowed, browserSpeechKey, subscribeBrowserSpeech } from '@/lib/ai/browser-speech';

export function BrowserSpeechSetting() {
  const allowed = useSyncExternalStore(subscribeBrowserSpeech, browserSpeechAllowed, () => false);
  return <label className="block text-xs">
    <input type="checkbox" checked={allowed} onChange={event => {
      localStorage.setItem(browserSpeechKey, String(event.target.checked));
      window.dispatchEvent(new Event(browserSpeechKey));
    }} /> Use cloud speech (browser/Google)
    <span className="block">Your browser may send microphone audio to its speech provider, including Google, for transcription. This setting applies to this browser.</span>
  </label>;
}
