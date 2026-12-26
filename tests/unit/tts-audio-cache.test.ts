import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildPersistentAudioKey,
  getPersistentBriefingAudio,
  savePersistentBriefingAudio,
} from '@/lib/ai/tts-audio-cache';

describe('tts-audio-cache (persistent MP3 storage)', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-tts-cache-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('persists MP3 bytes across reads and isolates users strictly', async () => {
    const key = buildPersistentAudioKey({
      provider: 'cartesia',
      voiceKey: 'sonic-3.6:voice-1',
      transcript: 'Good morning Boss.',
    });
    const sample = new Uint8Array([73, 68, 51, 3, 1, 2, 3]);

    expect(
      await getPersistentBriefingAudio('user-a', key, { localCacheDir: tmpDir })
    ).toBeNull();

    const saved = await savePersistentBriefingAudio('user-a', key, sample, {
      localCacheDir: tmpDir,
    });
    expect(saved).toBe(true);

    const hitA = await getPersistentBriefingAudio('user-a', key, {
      localCacheDir: tmpDir,
    });
    expect(hitA).not.toBeNull();
    expect(hitA?.source).toBe('local_disk');
    expect(Array.from(hitA!.audioBytes)).toEqual(Array.from(sample));

    // User B cannot read User A's cached audio
    expect(
      await getPersistentBriefingAudio('user-b', key, { localCacheDir: tmpDir })
    ).toBeNull();

    // Rejects non-hash traversal attempts
    expect(
      await getPersistentBriefingAudio('user-a', '../secret', {
        localCacheDir: tmpDir,
      })
    ).toBeNull();
  });
});
