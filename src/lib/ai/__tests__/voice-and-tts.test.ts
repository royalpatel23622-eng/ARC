import { describe, expect, it } from 'vitest';
import { cleanTextForSpeech } from '@/lib/ai/speech-cleaner';
import {
  APPROVAL_WINDOW_MS,
  buildApprovalPromptSpeech,
  canSubmitVoiceTranscript,
  classifySpokenApproval,
  createBoundApprovalSession,
  evaluateSpokenApprovalAttempt,
  extractSpeechTranscripts,
} from '@/lib/ai/voice-workflow';

describe('Natural Text-to-Speech (TTS) Cleaner', () => {
  it('removes Markdown syntax and symbols while preserving sentence meaning', () => {
    const raw = `### Daily Summary
**Important:** Review \`Electrostatics\` and *Optics* formulas today.
---
Check [Study Lab](https://arc.local/study) for details.`;

    const spoken = cleanTextForSpeech(raw);
    expect(spoken).not.toContain('#');
    expect(spoken).not.toContain('*');
    expect(spoken).not.toContain('`');
    expect(spoken).not.toContain('---');
    expect(spoken).toContain('Daily Summary.');
    expect(spoken).toContain('Important: Review Electrostatics and Optics formulas today.');
    expect(spoken).toContain('Check Study Lab for details.');
  });

  it('suppresses fenced code blocks, raw JSON, HTML/XML tags, and internal IDs', () => {
    const raw = `<think>hidden thought</think>
Here is your priority update [id:123e4567-e89b-12d3-a456-426614174000].
<arc-meta>debug=true</arc-meta>
\`\`\`arc-action
{"type":"create_task","summary":"Create task","payload":{"title":"Test"}}
\`\`\`
{"type":"create_task","payload":{"id":"abc"}}
[ARC Source · Business · command: "Contact LeadSense"]`;

    const spoken = cleanTextForSpeech(raw);
    expect(spoken).not.toContain('hidden thought');
    expect(spoken).not.toContain('create_task');
    expect(spoken).not.toContain('123e4567');
    expect(spoken).not.toContain('ARC Source');
    expect(spoken).not.toContain('<arc-meta>');
    expect(spoken).toContain('Here is your priority update');
  });

  it('converts bullet and numbered lists into natural sentences and formats dates, times, and currency', () => {
    const raw = `1. Finish 3 Physics chapters by 2026-12-15
- Solve 25 PYQs (approx. 45 mins)
- Review ₹45,000 LeadSense invoice at 16:00`;

    const spoken = cleanTextForSpeech(raw);
    expect(spoken).toContain('Finish 3 Physics chapters by December 15, 2026.');
    expect(spoken).toContain('Solve 25 previous year questions (approximately 45 minutes).');
    expect(spoken).toContain('Review 45,000 rupees LeadSense invoice at 4 PM.');
    expect(spoken).not.toMatch(/https?:\/\//);
  });

  it('replaces bare URLs cleanly without character-by-character reading and handles empty inputs', () => {
    expect(cleanTextForSpeech('')).toBe('');
    expect(cleanTextForSpeech('```ts\nconst x = 1;\n```')).toBe('');
    expect(cleanTextForSpeech('--- *** ###')).toBe('');

    const urlText = cleanTextForSpeech('Open https://app.example.com/path/to/doc?id=1 now.');
    expect(urlText).toContain('app dot example dot com link');
    expect(urlText).not.toContain('https://');
  });
});

describe('Automatic Voice Command Submission Guards', () => {
  it('never submits interim/partial transcripts and submits only when a final transcript exists', () => {
    const interimOnly = extractSpeechTranscripts([
      { isFinal: false, 0: { transcript: 'Contact the Lead' } },
    ]);
    expect(interimOnly.hasFinal).toBe(false);
    expect(interimOnly.interimText).toBe('Contact the Lead');
    expect(
      canSubmitVoiceTranscript({
        transcript: interimOnly.interimText,
        isFinal: interimOnly.hasFinal,
        inFlight: false,
        lastSubmittedText: '',
        lastSubmittedAtMs: 0,
      })
    ).toBe(false);

    const finalized = extractSpeechTranscripts([
      { isFinal: true, 0: { transcript: 'Contact the LeadSense prospect on Monday' } },
    ]);
    expect(finalized.hasFinal).toBe(true);
    expect(
      canSubmitVoiceTranscript({
        transcript: finalized.finalText,
        isFinal: true,
        inFlight: false,
        lastSubmittedText: '',
        lastSubmittedAtMs: 0,
        nowMs: 10_000,
      })
    ).toBe(true);
  });

  it('prevents duplicate submissions within the debounce window and while requests are in flight', () => {
    expect(
      canSubmitVoiceTranscript({
        transcript: 'What are my top priorities',
        isFinal: true,
        inFlight: true,
        lastSubmittedText: '',
        lastSubmittedAtMs: 0,
        nowMs: 10_000,
      })
    ).toBe(false);

    expect(
      canSubmitVoiceTranscript({
        transcript: 'What are my top priorities',
        isFinal: true,
        inFlight: false,
        lastSubmittedText: 'what are my top priorities',
        lastSubmittedAtMs: 9_000,
        nowMs: 10_000,
      })
    ).toBe(false);

    expect(
      canSubmitVoiceTranscript({
        transcript: '   ',
        isFinal: true,
        inFlight: false,
        lastSubmittedText: '',
        lastSubmittedAtMs: 0,
      })
    ).toBe(false);
  });
});

describe('Bound Spoken Approval Security Workflow', () => {
  it('classifies spoken confirm, reject, and ambiguous phrases strictly', () => {
    expect(classifySpokenApproval('Yes')).toBe('confirm');
    expect(classifySpokenApproval('Yes, approve')).toBe('confirm');
    expect(classifySpokenApproval('Confirm')).toBe('confirm');

    expect(classifySpokenApproval('No')).toBe('reject');
    expect(classifySpokenApproval('No, cancel')).toBe('reject');
    expect(classifySpokenApproval('Reject')).toBe('reject');

    expect(classifySpokenApproval('Maybe later')).toBe('ambiguous');
    expect(classifySpokenApproval('Yes no wait')).toBe('ambiguous');
    expect(classifySpokenApproval('Change the date to Friday')).toBe('ambiguous');
    expect(classifySpokenApproval('')).toBe('ambiguous');
  });

  it('enforces final-only, non-expired, single-use, message-bound approvals', () => {
    const now = 1_000_000;
    const session = createBoundApprovalSession(
      'msg-42',
      'Create task Contact LeadSense prospect',
      now,
      APPROVAL_WINDOW_MS
    );

    // Partial transcript even containing "yes" must NEVER execute
    expect(
      evaluateSpokenApprovalAttempt({
        session,
        isFinalTranscript: false,
        transcript: 'yes',
        nowMs: now + 500,
      }).status
    ).toBe('partial_ignored');

    // Wrong message binding fails cleanly
    expect(
      evaluateSpokenApprovalAttempt({
        session,
        targetMessageId: 'msg-999',
        isFinalTranscript: true,
        transcript: 'Yes',
        nowMs: now + 500,
      }).status
    ).toBe('no_session');

    // Ambiguous speech asks again without executing
    const amb = evaluateSpokenApprovalAttempt({
      session,
      isFinalTranscript: true,
      transcript: 'Wait maybe tomorrow',
      nowMs: now + 1000,
    });
    expect(amb.status).toBe('ask_again');

    // Expired session fails safely without executing
    const expired = evaluateSpokenApprovalAttempt({
      session,
      isFinalTranscript: true,
      transcript: 'Yes',
      nowMs: now + APPROVAL_WINDOW_MS + 10,
    });
    expect(expired.status).toBe('expired');

    // Valid final confirmation executes cleanly and locking prevents duplicate confirmation
    const confirm = evaluateSpokenApprovalAttempt({
      session,
      isFinalTranscript: true,
      transcript: 'Yes, approve',
      nowMs: now + 2000,
    });
    expect(confirm).toEqual({ status: 'execute_confirm', messageId: 'msg-42' });

    session.locked = true;
    expect(
      evaluateSpokenApprovalAttempt({
        session,
        isFinalTranscript: true,
        transcript: 'Yes',
        nowMs: now + 2500,
      }).status
    ).toBe('already_processed');

    // Valid rejection test
    const rejectSession = createBoundApprovalSession('msg-43', 'Delete draft', now);
    expect(
      evaluateSpokenApprovalAttempt({
        session: rejectSession,
        isFinalTranscript: true,
        transcript: 'No, cancel',
        nowMs: now + 1000,
      })
    ).toEqual({ status: 'execute_reject', messageId: 'msg-43' });

    // No execution without explicit session
    expect(
      evaluateSpokenApprovalAttempt({
        session: null,
        isFinalTranscript: true,
        transcript: 'Yes',
        nowMs: now,
      }).status
    ).toBe('no_session');
  });

  it('speaks concise confirmation prompt without markdown or internal IDs', () => {
    const promptSpeech = buildApprovalPromptSpeech({
      type: 'create_task',
      summary: '**Contact LeadSense prospect** [id:abc-123] on 2026-12-14',
      payload: { title: 'Contact LeadSense prospect' },
    });
    expect(promptSpeech).not.toContain('**');
    expect(promptSpeech).not.toContain('abc-123');
    expect(promptSpeech).toContain('Contact LeadSense prospect on December 14, 2026');
    expect(promptSpeech).toContain('Please say yes to confirm, or no to cancel.');
  });
});
