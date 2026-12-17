import {
  DEFAULT_SLEEP_PHRASES,
  DEFAULT_WAKE_PHRASES,
  type WakeWordConfig,
  type WakeWordEngineId,
  type WakeWordEvent,
  type WakeWordProvider,
  type WakeWordService,
  type WakeWordState,
} from '@/perception/wake-word/types';

export function normalizeWakeTranscript(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesConfiguredWakePhrase(
  transcript: string,
  phrases: readonly string[] = DEFAULT_WAKE_PHRASES
): string | null {
  const norm = normalizeWakeTranscript(transcript);
  if (!norm) return null;
  for (const phrase of phrases) {
    const target = normalizeWakeTranscript(phrase);
    if (!target) continue;
    if (norm === target || norm.startsWith(`${target} `) || norm.includes(` ${target}`)) {
      return phrase;
    }
  }
  return null;
}

export function matchesSleepPhrase(
  transcript: string,
  phrases: readonly string[] = DEFAULT_SLEEP_PHRASES
): string | null {
  const norm = normalizeWakeTranscript(transcript);
  if (!norm) return null;
  for (const phrase of phrases) {
    const target = normalizeWakeTranscript(phrase);
    if (!target) continue;
    if (norm === target || norm.includes(target)) {
      return phrase;
    }
  }
  return null;
}

export function assertWakePrivacyInvariants(config: WakeWordConfig): void {
  if (config.cloudAudioStreamingAllowed !== false) {
    throw new Error('ARC Privacy Violation: Standby audio must never stream continuously to cloud.');
  }
  if (config.persistRawAudio !== false) {
    throw new Error('ARC Privacy Violation: Raw microphone recordings must not be stored by default.');
  }
}

export class HotkeyWakeProvider implements WakeWordProvider {
  readonly id = 'hotkey' as const;
  readonly displayName = 'Global Hotkey Fallback';
  private state: WakeWordState = 'disabled';

  async checkAvailability() {
    return {
      available: true,
      customPhrasesReady: false,
      reason: 'Global hotkey activation works offline without acoustic wake models.',
    };
  }

  async start(config: WakeWordConfig) {
    assertWakePrivacyInvariants(config);
    this.state = config.enabled ? 'standby' : 'disabled';
  }

  async stop() {
    this.state = 'disabled';
  }

  getState(): WakeWordState {
    return this.state;
  }
}

export class ArcWakeWordServiceImpl implements WakeWordService {
  private state: WakeWordState = 'disabled';
  private listeners = new Set<(event: WakeWordEvent) => void>();
  private readonly providers = new Map<WakeWordEngineId, WakeWordProvider>();
  private config: WakeWordConfig = {
    enabled: false,
    engine: 'hotkey',
    phrases: [...DEFAULT_WAKE_PHRASES],
    sensitivity: 0.6,
    hotkey: 'CommandOrControl+Shift+A',
    microphoneDeviceId: 'default',
    modelPaths: {},
    cloudAudioStreamingAllowed: false,
    persistRawAudio: false,
    pauseOnSessionLock: true,
  };

  constructor(providers?: WakeWordProvider[]) {
    this.providers.set('hotkey', new HotkeyWakeProvider());
    if (providers) {
      for (const p of providers) {
        this.providers.set(p.id, p);
      }
    }
  }

  registerProvider(provider: WakeWordProvider) {
    this.providers.set(provider.id, provider);
  }

  getState(): WakeWordState {
    return this.state;
  }

  getConfig(): WakeWordConfig {
    return { ...this.config, phrases: [...this.config.phrases], modelPaths: { ...this.config.modelPaths } };
  }

  configure(patch: Partial<WakeWordConfig>): WakeWordConfig {
    const next: WakeWordConfig = {
      ...this.config,
      ...patch,
      cloudAudioStreamingAllowed: false,
      persistRawAudio: false,
      pauseOnSessionLock: true,
    };
    assertWakePrivacyInvariants(next);
    this.config = next;
    return this.getConfig();
  }

  private emit(ev: WakeWordEvent) {
    for (const listener of this.listeners) {
      try {
        listener(ev);
      } catch {
        // isolate listener error
      }
    }
  }

  onEvent(listener: (event: WakeWordEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async start(): Promise<void> {
    assertWakePrivacyInvariants(this.config);
    if (!this.config.enabled || this.config.engine === 'disabled') {
      this.state = 'disabled';
      return;
    }
    const provider = this.providers.get(this.config.engine) || this.providers.get('hotkey')!;
    const check = await provider.checkAvailability(this.config);
    if (!check.available) {
      this.state = 'error';
      this.emit({
        type: 'error',
        engine: provider.id,
        timestamp: new Date().toISOString(),
        detail: check.reason,
      });
      return;
    }
    await provider.start(this.config, (ev) => {
      if (ev.type === 'wake_detected') this.state = 'detected';
      if (ev.type === 'error') this.state = 'error';
      this.emit(ev);
    });
    this.state = 'standby';
    this.emit({
      type: 'state_changed',
      engine: provider.id,
      timestamp: new Date().toISOString(),
      detail: 'Wake detector standing by locally.',
    });
  }

  async stop(): Promise<void> {
    for (const p of this.providers.values()) {
      await p.stop().catch(() => null);
    }
    this.state = 'disabled';
    this.emit({
      type: 'state_changed',
      engine: this.config.engine,
      timestamp: new Date().toISOString(),
      detail: 'Wake detector stopped.',
    });
  }

  triggerHotkeyFallback(): WakeWordEvent {
    const ev: WakeWordEvent = {
      type: 'hotkey_triggered',
      phrase: this.config.hotkey,
      confidence: 1,
      engine: 'hotkey',
      timestamp: new Date().toISOString(),
      detail: 'Activated via manual global hotkey fallback.',
    };
    this.state = 'detected';
    this.emit(ev);
    return ev;
  }

  handleWindowsSessionLock(locked: boolean): void {
    if (locked && this.config.pauseOnSessionLock) {
      this.state = 'session_locked';
      this.emit({
        type: 'state_changed',
        engine: this.config.engine,
        timestamp: new Date().toISOString(),
        detail: 'Windows session locked — wake detection paused.',
      });
    } else if (!locked && this.config.enabled) {
      this.state = 'standby';
    }
  }
}
