export interface OverlaySyncPayload {
  state: string;
  detail?: string;
  updatedAt: string;
}

const states = new Set(['idle', 'sleeping', 'waking', 'listening', 'thinking', 'executing',
  'success', 'error', 'awaiting_approval', 'speaking', 'muted', 'paused']);

export class DesktopOverlayController {
  private missedUntil = 0;

  missedSpeech() {
    if (this.current.state === 'executing' || this.settle) return this.getState();
    this.missedUntil = Date.now() + 4000;
    return this.setState('listening', "Didn't catch that. Say it again.");
  }

  private settle?: ReturnType<typeof setTimeout>;

  // Speech and browser status are advisory. An executing operation owns the
  // display until it finishes, and a result stays readable for four seconds.
  setAmbientState(state: string, detail?: string): OverlaySyncPayload {
    if (this.current.state === 'executing' || this.settle) return this.getState();
    if (state === 'sleeping' && Date.now() < this.missedUntil) return this.getState();
    return this.setState(state, detail);
  }

  private current: OverlaySyncPayload = {
    state: 'sleeping',
    detail: 'Standing by',
    updatedAt: new Date().toISOString(),
  };
  private listeners = new Set<(payload: OverlaySyncPayload) => void>();

  getState(): OverlaySyncPayload {
    return { ...this.current };
  }

  setState(state: string, detail?: string): OverlaySyncPayload {
    if (!states.has(state)) return this.getState();
    clearTimeout(this.settle);
    this.settle = undefined;
    if (state === 'error' && (!detail?.trim() || detail.trim().toLowerCase() === 'error')) {
      detail = 'The operation failed. Check ARC chat for details.';
    }
    if (state === 'error' || state === 'success') {
      this.settle = setTimeout(() => this.setState('sleeping', 'Standing by'), 4000);
      this.settle.unref?.();
    }
    this.current = {
      state,
      detail,
      updatedAt: new Date().toISOString(),
    };
    for (const listener of this.listeners) {
      try {
        listener(this.current);
      } catch {
        // ignore
      }
    }
    return this.getState();
  }

  subscribe(listener: (payload: OverlaySyncPayload) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
