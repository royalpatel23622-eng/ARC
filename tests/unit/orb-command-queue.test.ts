import { afterEach, expect, it, vi } from 'vitest';
import { OrbCommandQueue } from '../../local-agent/src/orb-command-queue';

afterEach(() => vi.useRealTimers());
it('requires a recent signed-in poll and hands off the command once', () => {
  vi.useFakeTimers();
  const queue = new OrbCommandQueue(vi.fn());
  expect(queue.submit('Open Notepad')).toBe('Open ARC in your browser and sign in.');
  queue.take();
  expect(queue.submit('Open Notepad')).toBeUndefined();
  expect(queue.submit('Second')).toContain('Another');
  expect(queue.take()).toBe('Open Notepad');
  expect(queue.take()).toBeNull();
  vi.advanceTimersByTime(10001);
  expect(queue.submit('Again')).toContain('sign in');
});

it('shows a countdown and discards an unclaimed request after thirty seconds', () => {
  vi.useFakeTimers();
  const notify = vi.fn();
  const queue = new OrbCommandQueue(notify);
  queue.take();
  queue.submit('Open Notepad');
  vi.advanceTimersByTime(29000);
  expect(notify).toHaveBeenLastCalledWith('thinking', expect.stringContaining('1s'));
  vi.advanceTimersByTime(1000);
  expect(notify).toHaveBeenLastCalledWith('error', expect.stringContaining('expired'));
  expect(queue.take()).toBeNull();
});
