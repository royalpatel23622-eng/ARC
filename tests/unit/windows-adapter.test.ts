import { expect, it, vi } from 'vitest';
import { windowAction } from '../../local-agent/src/window-action';
import { FreefallTaskRunner } from '../../local-agent/src/freefall-task-runner';
import type { FreefallManager } from '../../local-agent/src/freefall-manager';
import { resolveLocalFreefallConfig } from '../../local-agent/src/freefall-config';
import { isAutoRunDesktopLaunch, isComputerCommandIntent, isConversationalOrGeneralQuery, isStopCommandIntent } from '@/core/command-intent';

it('only maps complete supported commands to a native action', () => {
  expect(windowAction('ARC, open Windows Calculator.')).toEqual({ target: 'Calculator', verb: 'launch' });
  expect(windowAction('Switch to Chrome.')).toEqual({ target: 'Google Chrome', verb: 'focus' });
  for (const text of ['open chrome and search', 'open notepad; whoami', 'open it', 'explain how to open Chrome']) {
    expect(windowAction(text)).toBeNull();
  }
  expect(isComputerCommandIntent('Explain how a desktop operates')).toBe(false);
  expect(isConversationalOrGeneralQuery('Research AI startups')).toBe(false);
  expect(isConversationalOrGeneralQuery('Send a message to Rahul')).toBe(false);
  expect(isStopCommandIntent('ARC stop.')).toBe(true);
});

it('keeps MCP mode, refuses replay and releases the lock after native verification fails', async () => {
  const config = { ...resolveLocalFreefallConfig(), pythonPath: 'fixture' };
  const manager = { setTaskRunning: vi.fn(), setMode: vi.fn(), ensureConnected: vi.fn(async () => {}) };
  const windowExecutor = vi.fn(async () => ({width: 800, height: 600}))
    .mockRejectedValueOnce(new Error('No window'));
  const runner = new FreefallTaskRunner(manager as unknown as FreefallManager, config, {windowExecutor});
  const first = {command:'Open Calculator', mode:'background' as const, executionId:'one'};
  expect(await runner.runTask(first)).toMatchObject({verified:false, actionsDispatched:true});
  expect(runner.isRunning()).toBe(false);
  await expect(runner.runTask(first)).rejects.toThrow(/already used/);
  expect(await runner.runTask({...first, command:'open Chrome', executionId:'two'})).toMatchObject({verified:true});
  expect(manager.setMode).not.toHaveBeenCalled();
  expect(windowExecutor).toHaveBeenCalledTimes(2);
});

it('opens only the fixed YouTube destination through the Chrome adapter', () => {
  for (const command of ['open youtube', 'Open YouTube in Chrome.']) {
    expect(isAutoRunDesktopLaunch(command)).toBe(true);
    expect(windowAction(command)).toEqual({target: 'Google Chrome', verb: 'youtube'});
  }
  for (const command of ['open youtube.example in chrome', 'open youtube in chrome and click Play', 'open https://youtube.com']) {
    expect(isAutoRunDesktopLaunch(command)).toBe(false);
    expect(windowAction(command)?.verb).not.toBe('youtube');
  }
});
