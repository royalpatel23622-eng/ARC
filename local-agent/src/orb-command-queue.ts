export class OrbCommandQueue {
  private lastPoll = -Infinity;
  private pending?: { command: string; expires: number };
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly notify: (state: 'thinking' | 'error', detail: string) => void) {}

  clear() {
    clearInterval(this.timer);
    this.pending = undefined;
  }

  take() {
    this.lastPoll = Date.now();
    const item = this.pending;
    this.clear();
    if (item && item.expires <= this.lastPoll) {
      this.notify('error', 'Command expired. Open ARC in your browser and sign in.');
      return null;
    }
    return item?.command ?? null;
  }

  submit(command: string): string | undefined {
    if (this.pending) return 'Another orb command is waiting for ARC.';
    if (Date.now() - this.lastPoll > 10_000) {
      const detail = 'Open ARC in your browser and sign in.';
      this.notify('error', detail);
      return detail;
    }
    const expires = Date.now() + 30_000;
    this.pending = { command, expires };
    const update = () => {
      const seconds = Math.ceil((expires - Date.now()) / 1000);
      if (seconds > 0) this.notify('thinking', 'Waiting for ARC chat · ' + seconds + 's');
      else {
        this.clear();
        this.notify('error', 'Command expired. Open ARC in your browser and sign in.');
      }
    };
    update();
    this.timer = setInterval(update, 1000);
    this.timer.unref?.();
  }
}
