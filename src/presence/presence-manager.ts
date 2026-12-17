import { ActivationManager } from '@/presence/activation-manager';
import { OverlayController } from '@/presence/overlay-controller';

export class PresenceManager {
  readonly overlay = new OverlayController();
  readonly activation = new ActivationManager(this.overlay);
}

export { ActivationManager, OverlayController };
