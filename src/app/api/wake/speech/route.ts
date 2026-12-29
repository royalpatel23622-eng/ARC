import { requireApiAuth } from '@/lib/auth/session';
import { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';
import { z } from 'zod';

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;
  if (request.headers.get('sec-fetch-site') !== 'same-origin') return Response.json({}, {status: 403});
  const data = z.object({ action: z.enum(['start','start-cloud','poll','stop','take','state','synthesize']), owner: z.string().uuid().optional(),
    text:z.string().min(1).max(220).optional(),speed:z.number().min(.7).max(1.5).optional(),hindi:z.boolean().optional(),
    detail: z.string().max(400).optional(),
    state: z.enum(['speaking','thinking','awaiting_approval','sleeping','error','paused']).optional() })
    .safeParse(await request.json().catch(() => null));
  if (!data.success) return Response.json({}, {status: 400});
  if (data.data.owner && data.data.owner !== auth.user.id) {
    return Response.json({ error: 'Forbidden: speech owner does not match authenticated user.' }, { status: 403 });
  }
  const effectiveOwner = data.data.owner ?? auth.user.id;
  try {
    const bridge = new LocalAgentBridge({ ownerUserId: auth.user.id });
    if (data.data.action === 'state' && data.data.state) {
      const state = data.data.state;
      return Response.json({ok: await bridge.sendOrbState(state, state === 'error' ? data.data.detail || 'Check ARC chat for the error and retry.' : state === 'awaiting_approval' ? 'Review in ARC chat' : state)});
    }
    return Response.json(await bridge.speech(data.data.action, effectiveOwner, data.data, request.signal));
  } catch (error) {
    return Response.json({error: error instanceof Error ? error.message : 'Speech unavailable.'}, {status: 503});
  }
}
