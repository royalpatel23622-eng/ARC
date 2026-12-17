import type { FreefallManager } from './freefall-manager.js';

export class LocalMessagingExecutor {
  constructor(private readonly freefall: FreefallManager) {}

  async executeDesktopSend(params: {
    actionType: string;
    payload: Record<string, unknown>;
    approvalId: string;
  }): Promise<{ ok: boolean; output?: unknown; error?: string }> {
    const status = await this.freefall.getStatus();
    if (!status.installed) {
      return {
        ok: false,
        error: 'Freefall desktop runtime is not installed; cannot drive local WhatsApp/Instagram window.',
      };
    }

    const platform = params.actionType.includes('whatsapp') ? 'WhatsApp' : 'Instagram';
    const recipient = String(params.payload.recipientHandle || params.payload.recipientName || '').trim();
    const content = String(params.payload.content || '').trim();
    if (!recipient || !content) {
      return { ok: false, error: 'Missing recipient or message content.' };
    }

    const instruction = `In already-authenticated ${platform}, locate "${recipient}", prepare message "${content}", verify the recipient matches "${recipient}", and send once (approval: ${params.approvalId}).`;

    try {
      const output = await this.freefall.callTool('freefall_run_task', {
        text: instruction,
        mode: 'background',
      });
      return { ok: true, output };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Freefall desktop messaging execution failed.',
      };
    }
  }
}
