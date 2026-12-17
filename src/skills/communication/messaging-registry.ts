import type { ArcRepository } from '@/lib/db/repository';
import type { MessagingPlatform } from '@/lib/types';
import { InstagramAdapter } from '@/skills/communication/providers/instagram/instagram-adapter';
import { WhatsAppAdapter } from '@/skills/communication/providers/whatsapp/whatsapp-adapter';
import type { MessagingAccount, MessagingProvider } from '@/skills/communication/types';

export class MessagingRegistry {
  private readonly providers = new Map<MessagingPlatform, MessagingProvider>();

  constructor(providers?: MessagingProvider[]) {
    if (providers) {
      for (const p of providers) {
        this.providers.set(p.platform, p);
      }
    }
  }

  register(provider: MessagingProvider) {
    this.providers.set(provider.platform, provider);
  }

  get(platform: MessagingPlatform): MessagingProvider | null {
    return this.providers.get(platform) || null;
  }

  async listAccountStatuses(userId: string): Promise<MessagingAccount[]> {
    return Promise.all(
      Array.from(this.providers.values()).map((p) => p.getAccountStatus(userId))
    );
  }
}

export function createDefaultMessagingRegistry(repo: ArcRepository): MessagingRegistry {
  return new MessagingRegistry([
    new WhatsAppAdapter(repo),
    new InstagramAdapter(repo),
  ]);
}
