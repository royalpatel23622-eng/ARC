export interface OverlaySyncPayload {
  state: string;
  detail?: string;
  updatedAt: string;
}

export class DesktopOverlayController {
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
