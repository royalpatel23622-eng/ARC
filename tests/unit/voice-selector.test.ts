import { describe, expect, it } from 'vitest';
import {
  chunkSpeechText,
  formatVoiceLabel,
  isNaturalVoice,
  pickNaturalVoice,
  rankNaturalVoices,
  scoreNaturalVoice,
  type VoiceCandidate,
} from '@/lib/ai/voice-selector';

const SAMPLE_VOICES: VoiceCandidate[] = [
  {
    name: 'Microsoft David Desktop - English (United States)',
    lang: 'en-US',
    voiceURI: 'david-desktop',
    localService: true,
  },
  {
    name: 'eSpeak English',
    lang: 'en-GB',
    voiceURI: 'espeak-en',
    localService: true,
  },
  {
    name: 'Google UK English Female',
    lang: 'en-GB',
    voiceURI: 'google-uk-f',
    localService: false,
  },
  {
    name: 'Microsoft Aria Online (Natural) - English (United States)',
    lang: 'en-US',
    voiceURI: 'ms-aria-natural',
    localService: false,
  },
  {
    name: 'Ava (Enhanced)',
    lang: 'en-US',
    voiceURI: 'apple-ava-enhanced',
    localService: true,
  },
  {
    name: 'Microsoft Neerja Online (Natural) - English (India)',
    lang: 'en-IN',
    voiceURI: 'ms-neerja-natural',
    localService: false,
  },
  {
    name: 'Google Deutsch',
    lang: 'de-DE',
    voiceURI: 'google-de',
    localService: false,
  },
];

describe('voice-selector', () => {
  it('ranks free neural and enhanced English voices far above legacy desktop and eSpeak voices', () => {
    const ranked = rankNaturalVoices(SAMPLE_VOICES);

    expect(ranked[0].voiceURI).toBe('ms-neerja-natural');
    expect(ranked[1].voiceURI).toBe('ms-aria-natural');
    expect(ranked[2].voiceURI).toBe('apple-ava-enhanced');
    expect(ranked[3].voiceURI).toBe('google-uk-f');

    expect(scoreNaturalVoice(SAMPLE_VOICES[3])).toBeGreaterThan(
      scoreNaturalVoice(SAMPLE_VOICES[0])
    );
    expect(scoreNaturalVoice(SAMPLE_VOICES[4])).toBeGreaterThan(
      scoreNaturalVoice(SAMPLE_VOICES[0])
    );
    expect(scoreNaturalVoice(SAMPLE_VOICES[2])).toBeGreaterThan(
      scoreNaturalVoice(SAMPLE_VOICES[1])
    );
    expect(ranked[ranked.length - 1].voiceURI).toBe('google-de');
  });

  it('respects preferredUri when available and falls back to best natural voice', () => {
    expect(pickNaturalVoice(SAMPLE_VOICES, 'google-uk-f')?.voiceURI).toBe(
      'google-uk-f'
    );
    expect(pickNaturalVoice(SAMPLE_VOICES, 'missing-uri')?.voiceURI).toBe(
      'ms-neerja-natural'
    );
    expect(pickNaturalVoice([], 'google-uk-f')).toBeNull();
  });

  it('identifies natural voices accurately', () => {
    expect(isNaturalVoice(SAMPLE_VOICES[3])).toBe(true);
    expect(isNaturalVoice(SAMPLE_VOICES[4])).toBe(true);
    expect(isNaturalVoice(SAMPLE_VOICES[2])).toBe(true);
    expect(isNaturalVoice(SAMPLE_VOICES[0])).toBe(false);
    expect(isNaturalVoice(SAMPLE_VOICES[1])).toBe(false);
  });

  it('formats verbose browser voice names cleanly', () => {
    expect(formatVoiceLabel(SAMPLE_VOICES[3])).toBe('Aria (Natural · en-US)');
    expect(formatVoiceLabel(SAMPLE_VOICES[4])).toBe('Ava (Enhanced · en-US)');
    expect(formatVoiceLabel(SAMPLE_VOICES[2])).toBe('Google UK English Female (HD · en-GB)');
  });

  it('chunks long briefings on sentence/clause boundaries without losing text or splitting words', () => {
    const text = [
      'Good morning, Boss. Your top priority today is Physics EMI and AC practice for ninety minutes.',
      'You have two overdue revisions: Alcohols and Phenols, and Definite Integration.',
      'Your next open focus block starts at 9:30 AM and runs uninterrupted until 11:00 AM, giving you a clean stretch to finish mock analysis, review mistakes, and update your formula sheet carefully before lunch.',
    ].join(' ');

    const chunks = chunkSpeechText(text, 140);
    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(140);
    }
    expect(chunks.join(' ')).toBe(text);
    expect(chunkSpeechText('')).toEqual([]);
    expect(chunkSpeechText('Short line.', 140)).toEqual(['Short line.']);
  });
});
