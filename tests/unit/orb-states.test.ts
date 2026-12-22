import { afterEach, expect, it, vi } from 'vitest';
import { DesktopOverlayController } from '../../local-agent/src/desktop-overlay';

afterEach(() => vi.useRealTimers());

it('preserves running work and result messages through ambient state updates', () => {
  vi.useFakeTimers();
  const orb = new DesktopOverlayController();
  orb.setState('executing', 'Starting Notepad');
  expect(orb.setAmbientState('sleeping').state).toBe('executing');
  orb.setState('error', 'No visible window');
  expect(orb.setAmbientState('sleeping').detail).toBe('No visible window');
  vi.advanceTimersByTime(3999);
  expect(orb.getState().state).toBe('error');
  vi.advanceTimersByTime(1);
  expect(orb.getState().state).toBe('sleeping');
  orb.setState('success');
  orb.setState('executing');
  vi.advanceTimersByTime(4000);
  expect(orb.getState().state).toBe('executing');
});

it('keeps a missed phrase visible and supplies actionable error text', () => {
  const orb = new DesktopOverlayController();
  orb.setAmbientState('listening', 'Listening');
  expect(orb.missedSpeech().detail).toContain('Say it again');
  expect(orb.setAmbientState('sleeping').state).toBe('listening');
  expect(orb.setAmbientState('unknown').state).toBe('listening');
  expect(orb.setState('error', 'error').detail).toContain('Check ARC chat');
});
