import { afterEach, expect, it, vi } from 'vitest';
import { browserSpeechKey, startBrowserSpeech } from '@/lib/ai/browser-speech';

afterEach(() => vi.unstubAllGlobals());
it('requires explicit consent for each start and aborts capture on revocation', () => {
  let value: string | null = null;
  const window = Object.assign(new EventTarget(), {localStorage:{getItem: () => value}});
  vi.stubGlobal('window', window);
  const rec = {start: vi.fn(), stop: vi.fn(), abort: vi.fn(), onend: vi.fn()};
  expect(() => startBrowserSpeech(rec)).toThrow(/off/);
  expect(rec.start).not.toHaveBeenCalled();
  value = 'true';
  startBrowserSpeech(rec);
  expect(rec.start).toHaveBeenCalledOnce();
  value = 'false';
  window.dispatchEvent(new Event(browserSpeechKey));
  expect(rec.abort).toHaveBeenCalledOnce();
  rec.onend();
  expect(() => startBrowserSpeech(rec)).toThrow(/off/);
});
