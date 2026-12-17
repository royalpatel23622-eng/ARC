import { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';
import type { ArcOrbState } from '@/presence/orb-state';
import type { OverlayController } from '@/presence/overlay-controller';

export class ActivationManager {
  constructor(
    private readonly overlay: OverlayController,
    private readonly localAgent = new LocalAgentBridge()
  ) {}

  async activateFromWake(source: 'wake_phrase' | 'hotkey' | 'manual'): Promise<void> {
    this.overlay.wake("I'm awake. What should I do?");
    await this.localAgent.sendOrbState('waking', `Activated via ${source}`);
    this.overlay.setOrbState('listening', 'Listening · Speak naturally');
    await this.localAgent.sendOrbState('listening', 'Listening · Speak naturally');
  }

  async transition(state: ArcOrbState, detail?: string): Promise<void> {
    this.overlay.setOrbState(state, detail);
    await this.localAgent.sendOrbState(state, detail);
  }

  async sleep(): Promise<void> {
    this.overlay.dismissEscape();
    await this.localAgent.sendOrbState('sleeping', 'Standing by');
  }
}
