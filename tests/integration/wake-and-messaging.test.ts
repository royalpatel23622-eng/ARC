import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluatePolicyLimits } from '@/guard/policy-engine';
import { LocalRepository } from '@/lib/db/local-repository';
import {
  createVoiceInteractionSession,
  evaluateVoiceUtterance,
} from '@/perception/voice-session/session-manager';
import {
  ArcWakeWordServiceImpl,
  matchesConfiguredWakePhrase,
  matchesSleepPhrase,
} from '@/perception/wake-word/wake-word-service';
import { ARC_ORB_STATES } from '@/presence/orb-state';
import { OverlayController } from '@/presence/overlay-controller';
import { MessagingOrchestrator } from '@/skills/communication/messaging-orchestrator';
import { MessagingRegistry } from '@/skills/communication/messaging-registry';
import { InstagramAdapter } from '@/skills/communication/providers/instagram/instagram-adapter';
import { WhatsAppAdapter } from '@/skills/communication/providers/whatsapp/whatsapp-adapter';
import { MicrophoneManager } from '../../local-agent/src/microphone-manager';
import { WakeWordManager } from '../../local-agent/src/wake-word-manager';

describe('Features 1 & 2: Wake Word, Orb Overlay, and WhatsApp/Instagram Messaging', () => {
  it('detects wake and sleep phrases, ignores standby chatter, supports hotkey & session lock', async () => {
    expect(matchesConfiguredWakePhrase('ARC arise')).toBe('ARC arise');
    expect(matchesConfiguredWakePhrase('Wake up ARC please')).toBe('Wake up ARC');
    expect(matchesConfiguredWakePhrase('Random conversation about dinner')).toBeNull();
    expect(matchesSleepPhrase('ARC go to sleep')).toBe('ARC go to sleep');

    const svc = new ArcWakeWordServiceImpl();
    const cfg = svc.configure({ enabled: true, engine: 'hotkey' });
    expect(cfg.cloudAudioStreamingAllowed).toBe(false);
    expect(cfg.persistRawAudio).toBe(false);

    await svc.start();
    expect(svc.getState()).toBe('standby');

    const events: string[] = [];
    svc.onEvent((ev) => events.push(ev.type));
    svc.triggerHotkeyFallback();
    expect(events).toContain('hotkey_triggered');

    svc.handleWindowsSessionLock(true);
    expect(svc.getState()).toBe('session_locked');
    await svc.stop();

    // Mic manager denies standby without permission
    const mic = new MicrophoneManager();
    expect(() => mic.setStandbyMonitoring(true)).toThrow(/permission/i);
    mic.setPermission(true);
    expect(mic.setStandbyMonitoring(true).monitoringStandby).toBe(true);

    // Local WakeWordManager reports honest limitation when custom ONNX model is missing
    const wkMgr = new WakeWordManager(() => undefined);
    const st = await wkMgr.configure({ enabled: true, engine: 'openwakeword', modelPaths: {} });
    expect(st.active).toBe(false);
    expect(st.lastError).toContain('.onnx');
    expect(st.lastError).toContain('Ctrl+Shift+A');
    expect((await wkMgr.configure({engine: 'hotkey'})).active).toBe(false);

    // Follow-up conversation without repeating wake word & sleep shutdown
    let session = createVoiceInteractionSession(30);
    const standby = evaluateVoiceUtterance(session, 'check weather');
    expect(standby.action).toBe('ignore_standby');

    const wake = evaluateVoiceUtterance(session, 'ARC arise');
    expect(wake.action).toBe('wake');
    expect(wake.spokenReply).toBe("I'm awake. What should I do?");
    session = wake.nextState;

    const followUp = evaluateVoiceUtterance(session, 'Open LeadSense');
    expect(followUp.action).toBe('command');
    expect(followUp.cleanedCommand).toBe('Open LeadSense');

    const sleep = evaluateVoiceUtterance(followUp.nextState, 'Stand by ARC');
    expect(sleep.action).toBe('sleep');
    expect(sleep.nextState.awake).toBe(false);
  });

  it('supports all 9 orb overlay visual states and Escape dismissal', () => {
    expect(ARC_ORB_STATES).toHaveLength(9);
    const overlay = new OverlayController();
    expect(overlay.getState().visible).toBe(false);

    overlay.wake();
    expect(overlay.getState().visible).toBe(true);
    expect(overlay.getState().orbState).toBe('waking');

    for (const st of ARC_ORB_STATES) {
      if (st === 'sleeping') continue;
      overlay.setOrbState(st, `Testing ${st}`);
      expect(overlay.getState().orbState).toBe(st);
    }

    overlay.showError('Microphone failure');
    expect(overlay.getState().orbState).toBe('error');

    overlay.dismissEscape();
    expect(overlay.getState().visible).toBe(false);
    expect(overlay.getState().orbState).toBe('sleeping');
  });

  it('handles WhatsApp & Instagram recipient resolution, ambiguity, preview/edit/cancel, idempotency, and API sends', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-msg-'));
    const repo = new LocalRepository(path.join(tmpDir, 'store.json'));
    const userId = 'msg-user-1';

    await repo.insert('contact_aliases', userId, {
      alias_name: 'Rahul',
      display_name: 'Rahul Sharma',
      whatsapp_phone: '+919811111111',
      instagram_handle: '',
      instagram_user_id: '',
      verified: true,
      notes: '',
    });
    await repo.insert('contact_aliases', userId, {
      alias_name: 'Rahul',
      display_name: 'Rahul Verma',
      whatsapp_phone: '+919822222222',
      instagram_handle: '',
      instagram_user_id: '',
      verified: true,
      notes: '',
    });
    await repo.insert('contact_aliases', userId, {
      alias_name: 'Vivek',
      display_name: 'Vivek Mehta',
      whatsapp_phone: '',
      instagram_handle: 'vivek_dev',
      instagram_user_id: 'igsid-777',
      verified: true,
      notes: '',
    });

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('graph.facebook.com')) {
        return new Response(JSON.stringify({ messages: [{ id: 'wamid.TEST123' }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ message_id: 'igmid.TEST456' }), { status: 200 });
    };

    const registry = new MessagingRegistry([
      new WhatsAppAdapter(repo, {
        fetchFn: mockFetch,
        accessToken: 'test-wa-token',
        phoneNumberId: '123456',
      }),
      new InstagramAdapter(repo, {
        fetchFn: mockFetch,
        accessToken: 'test-ig-token',
        igUserId: '987654',
      }),
    ]);

    const orchestrator = new MessagingOrchestrator(repo, registry);

    // Ambiguous recipient must NEVER auto-pick
    const ambiguous = await orchestrator.prepareOutgoingMessage({
      userId,
      rawCommand: 'Send a WhatsApp message to Rahul saying Hello',
    });
    expect(ambiguous.stage).toBe('ambiguous_recipient');
    expect(ambiguous.resolution?.candidates).toHaveLength(2);

    // Exact Instagram message preview -> edit -> send -> idempotency check
    const prepared = await orchestrator.prepareOutgoingMessage({
      userId,
      rawCommand: 'Message Vivek on Instagram saying check your email.',
      idempotencyKey: 'idem-vivek-1',
    });
    expect(prepared.stage).toBe('awaiting_approval');
    expect(prepared.preview?.recipientLabel).toBe('Vivek Mehta');
    expect(prepared.preview?.exactBody).toBe('check your email.');

    const edited = await orchestrator.editPendingMessage({
      userId,
      approvalId: prepared.approval!.id,
      newContent: 'Please check the document I shared.',
    });
    expect(edited.stage).toBe('awaiting_approval');
    expect(edited.preview?.exactBody).toBe('Please check the document I shared.');
    const oldHistory = await repo.list('messaging_history', userId, {
      eq: { approval_id: prepared.approval!.id },
    });
    expect(oldHistory[0]?.status).toBe('cancelled');

    const sent = await orchestrator.confirmAndSend({
      userId,
      approvalId: edited.approval!.id,
      channel: 'voice',
    });
    expect(sent.ok).toBe(true);
    expect(sent.status).toBe('sent');
    expect(sent.externalMessageId).toBe('igmid.TEST456');
    expect(sent).toMatchObject({submissionAccepted:true,deliveryConfirmed:false,verified:false});

    // Duplicate send prevented with same idempotency key
    const dup = await orchestrator.prepareOutgoingMessage({
      userId,
      platform: 'whatsapp',
      recipientQuery: 'Rahul Sharma',
      content: 'Hi',
      idempotencyKey: 'idem-vivek-1',
    });
    expect(dup.stage).toBe('blocked');

    // Cancellation path
    const toCancel = await orchestrator.prepareOutgoingMessage({
      userId,
      platform: 'whatsapp',
      recipientQuery: 'Rahul Sharma',
      content: 'Testing cancel',
    });
    await orchestrator.cancelPendingMessage(userId, toCancel.approval!.id);
    const history = await repo.list('messaging_history', userId, {
      eq: { approval_id: toCancel.approval!.id },
    });
    expect(history[0]?.status).toBe('cancelled');
  });

  it('fails honestly when WhatsApp/Instagram have no official API and Freefall Local Agent is offline', async () => {
    const oldPort = process.env.ARC_LOCAL_AGENT_PORT;
    process.env.ARC_LOCAL_AGENT_PORT = '59999';
    try {
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-msg-offline-'));
      const repo = new LocalRepository(path.join(tmpDir, 'store.json'));
      const wa = new WhatsAppAdapter(repo, { accessToken: '', phoneNumberId: '' });
      const res = await wa.sendTextMessage({
        approvalId: 'app-offline',
        draft: {
          id: 'd1',
          platform: 'whatsapp',
          recipient: {
            id: 'c1',
            displayName: 'Mom',
            platform: 'whatsapp',
            handle: '+919900000000',
            verified: true,
            source: 'contact_aliases',
          },
          content: 'Coming home',
          messageType: 'text',
          idempotencyKey: 'k1',
        },
      });
      expect(res.ok).toBe(false);
      expect(res.deliveryMode).toBe('unavailable');
      expect(evaluatePolicyLimits({
        policy: {
          allowedDirectories: [],
          emergencyStop: false,
          maxActionsPerTask: 5,
          currentActionCount: 0,
          taskTimeoutSeconds: 30,
        },
        riskLevel: 'L4',
      }).allowed).toBe(true);
    } finally {
      if (oldPort !== undefined) process.env.ARC_LOCAL_AGENT_PORT = oldPort;
      else delete process.env.ARC_LOCAL_AGENT_PORT;
    }
  });
});
