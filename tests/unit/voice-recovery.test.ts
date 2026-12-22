import { expect, it } from 'vitest';
import { recognitionRecovery, MAX_SILENT_RESTARTS_WITHIN_WINDOW } from '@/lib/ai/voice-workflow';

it.each(['no-speech','network','aborted','ended'])('backs off for %s and explains when retries stop', reason => {
  expect(recognitionRecovery(reason, true, 0).retryMs).toBe(500);
  expect(recognitionRecovery(reason, true, 1).retryMs).toBe(1000);
  expect(recognitionRecovery(reason, true, MAX_SILENT_RESTARTS_WITHIN_WINDOW)).toMatchObject({retryMs:null, message:expect.stringContaining('retry')});
  expect(recognitionRecovery(reason, false, 0).retryMs).toBeNull();
});
it.each(['not-allowed','audio-capture','service-not-allowed','unrecognized'])('requires a manual restart for %s', reason => {
  expect(recognitionRecovery(reason, true, 0)).toMatchObject({retryMs:null, message:expect.stringContaining('retry')});
});
