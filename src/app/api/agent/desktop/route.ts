import { NextResponse } from 'next/server';
import { z } from 'zod';
import { resolveFreefallConfig } from '@/integrations/freefall/config';
import { FREEFALL_MODES } from '@/integrations/freefall/types';
import { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';
import { requireApiAuth } from '@/lib/auth/session';

const desktopActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('connect') }),
  z.object({ action: z.literal('disconnect') }),
  z.object({ action: z.literal('test') }),
  z.object({ action: z.literal('describe'), prompt: z.string().max(600).optional() }),
  z.object({ action: z.literal('stop'), reason: z.string().max(300).optional() }),
  z.object({
    action: z.literal('set_mode'),
    mode: z.enum(FREEFALL_MODES),
    confirmDrive: z.boolean().optional().default(false),
  }),
]);

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const config = resolveFreefallConfig();
  const bridge = new LocalAgentBridge({ ownerUserId: auth.user.id });
  const health = await bridge.getDesktopHealth();

  return NextResponse.json({
    ...health,
    config: {
      provider: config.provider,
      decider: config.decider,
      ollamaModel: config.ollamaModel,
      defaultMode: config.defaultMode,
      brainHost: config.brainHost,
      brainPort: config.brainPort,
      mcpEnabled: config.mcpEnabled,
      visionTimeoutMs: config.visionTimeoutMs,
      taskTimeoutMs: config.taskTimeoutMs,
      validationErrors: config.validationErrors,
    },
  });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = desktopActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || 'Invalid desktop action payload.' },
      { status: 400 }
    );
  }

  const bridge = new LocalAgentBridge({ ownerUserId: auth.user.id });
  const data = parsed.data;

  if (data.action === 'connect') {
    const res = await bridge.connectDesktop();
    return NextResponse.json(res, { status: res.ok ? 200 : 422 });
  }

  if (data.action === 'disconnect') {
    const res = await bridge.disconnectDesktop();
    return NextResponse.json(res, { status: res.ok ? 200 : 422 });
  }

  if (data.action === 'test') {
    const res = await bridge.testDesktopConnection();
    return NextResponse.json(res, { status: res.ok ? 200 : 422 });
  }

  if (data.action === 'describe') {
    const res = await bridge.describeDesktop(data.prompt);
    return NextResponse.json(res, { status: res.ok ? 200 : 422 });
  }

  if (data.action === 'stop') {
    const res = await bridge.stopDesktopTask(data.reason);
    return NextResponse.json(res, { status: res.ok ? 200 : 422 });
  }

  if (data.action === 'set_mode') {
    if (data.mode === 'drive' && !data.confirmDrive) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Switching Freefall to "drive" mode requires explicit user confirmation (confirmDrive: true).',
        },
        { status: 400 }
      );
    }
    const res = await bridge.setDesktopMode(data.mode, data.confirmDrive);
    return NextResponse.json(res, { status: res.ok ? 200 : 422 });
  }

  return NextResponse.json({ ok: false, error: 'Unsupported action.' }, { status: 400 });
}
