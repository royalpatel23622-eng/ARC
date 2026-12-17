export const DEFAULT_WAKE_PHRASES = [
  'ARC arise',
  'Wake up ARC',
  'ARC wake up',
] as const;

export const DEFAULT_SLEEP_PHRASES = [
  'ARC sleep',
  'Go to sleep ARC',
  'Stand by ARC',
  'ARC go to sleep',
] as const;

export type WakeWordEngineId = 'openwakeword' | 'porcupine' | 'hotkey' | 'disabled';

export type WakeWordState =
  | 'disabled'
  | 'standby'
  | 'detected'
  | 'session_locked'
  | 'mic_denied'
  | 'error';

export interface WakeWordConfig {
  enabled: boolean;
  engine: WakeWordEngineId;
  phrases: string[];
  sensitivity: number;
  hotkey: string;
  microphoneDeviceId: string;
  modelPaths: Record<string, string>; // phrase -> .onnx or .ppn path
  cloudAudioStreamingAllowed: false;
  persistRawAudio: false;
  pauseOnSessionLock: true;
}

export interface WakeWordEvent {
  type: 'wake_detected' | 'hotkey_triggered' | 'state_changed' | 'error';
  phrase?: string;
  confidence?: number;
  engine: WakeWordEngineId;
  timestamp: string;
  detail?: string;
}

export interface WakeWordProvider {
  readonly id: WakeWordEngineId;
  readonly displayName: string;
  checkAvailability(config: WakeWordConfig): Promise<{
    available: boolean;
    customPhrasesReady: boolean;
    reason: string;
  }>;
  start(
    config: WakeWordConfig,
    onEvent: (event: WakeWordEvent) => void
  ): Promise<void>;
  stop(): Promise<void>;
  getState(): WakeWordState;
}

export interface WakeWordService {
  getState(): WakeWordState;
  getConfig(): WakeWordConfig;
  configure(config: Partial<WakeWordConfig>): WakeWordConfig;
  start(): Promise<void>;
  stop(): Promise<void>;
  triggerHotkeyFallback(): WakeWordEvent;
  onEvent(listener: (event: WakeWordEvent) => void): () => void;
}
