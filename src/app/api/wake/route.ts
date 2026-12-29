import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAgentPreferencesSafe } from '@/guard/guard-engine';
import { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { matchesConfiguredWakePhrase, matchesSleepPhrase } from '@/perception/wake-word/wake-word-service';

const wakeActionSchema = z.object({
  action: z.enum(['wake', 'sleep', 'test_phrase', 'sync_local']),
  transcript: z.string().max(400).optional(),
});

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const [prefState, localAgent] = await Promise.all([
    getAgentPreferencesSafe(repo, auth.user.id),
    new LocalAgentBridge({ ownerUserId: auth.user.id }).getStatus(),
  ]);
  const prefs = prefState.preferences;

  return NextResponse.json({
    wakeConfig: {
      enabled: prefs.wake_enabled,
      engine: prefs.wake_engine,
      phrases: prefs.wake_phrases,
      sensitivity: prefs.wake_sensitivity,
      hotkey: prefs.wake_hotkey,
      microphoneDeviceId: prefs.microphone_device_id,
      voiceLanguage: prefs.voice_language,
      standbyTimeoutSeconds: prefs.standby_timeout_seconds,
      launchOnStartup: prefs.launch_on_startup,
      orbPreferences: prefs.orb_preferences,
    },
    localAgent,
    migrationRequired: prefState.migrationRequired,
    migrationError: prefState.migrationError,
  });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = wakeActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid wake action.' }, { status: 400 });
  }

  const repo = getRepository();
  const prefState = await getAgentPreferencesSafe(repo, auth.user.id);
  const prefs = prefState.preferences;
  const bridge = new LocalAgentBridge({ ownerUserId: auth.user.id });

  if (parsed.data.action === 'test_phrase') {
    const transcript = parsed.data.transcript || '';
    const wakeMatch = matchesConfiguredWakePhrase(transcript, prefs.wake_phrases);
    const sleepMatch = matchesSleepPhrase(transcript);
    return NextResponse.json({
      wakeMatched: Boolean(wakeMatch),
      matchedWakePhrase: wakeMatch,
      sleepMatched: Boolean(sleepMatch),
      matchedSleepPhrase: sleepMatch,
    });
  }

  if (parsed.data.action === 'wake') {
    const synced = await bridge.sendOrbState('listening', "I'm awake. What should I do?");
    return NextResponse.json({ ok: true, orbState: 'listening', syncedToLocalAgent: synced });
  }

  if (parsed.data.action === 'sleep') {
    const synced = await bridge.sendOrbState('sleeping', 'Standing by');
    return NextResponse.json({ ok: true, orbState: 'sleeping', syncedToLocalAgent: synced });
  }

  try {
    await bridge.configureWake(prefs.wake_enabled, prefs.wake_engine, prefs.wake_phrases);
  } catch {
    return NextResponse.json({error: 'Wake configuration unavailable. Check the paired agent and Emergency Stop.'}, {status: 503});
  }
  const status = await bridge.getStatus();
  return NextResponse.json({ ok: true, localAgent: status });
}
