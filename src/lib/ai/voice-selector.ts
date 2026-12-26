export interface VoiceCandidate {
  name: string;
  lang: string;
  voiceURI: string;
  default?: boolean;
  localService?: boolean;
}

const NEURAL_TIER_RE =
  /online\s*\(natural\)|\bnatural\b|\bneural\b|\bstudio\b|\bwavenet\b/i;

const ENHANCED_TIER_RE = /\benhanced\b|\bpremium\b|\bsiri\b/i;

const WARM_VOICE_NAME_RE =
  /\b(ava|aria|andrew|emma|brian|jenny|guy|neerja|prabhat|libby|sonia|natasha|ryan|clara|davis|nancy|sara)\b/i;

const GOOGLE_TOP_RE =
  /^google\s+(uk english female|us english|uk english male|हिन्दी)/i;

const APPLE_HIGH_RE =
  /\b(samantha|daniel|karen|moira|tessa|serena|rishi|veena|zoe|allison|nicky|kate|oliver)\b/i;

const NOVELTY_OR_ROBOTIC_RE =
  /\b(espeak|festival|flite|pico|fred|albert|bells|boing|bubbles|cellos|deranged|good news|hysterical|pipe organ|trinoids|whisper|zarvox|bad news|bahh|jester|organ|superstar|wobble|ralph|junior|kathy|princess|grandpa|grandma|eddy|flo|reed|rocko|sandy|shelley)\b/i;

const LEGACY_DESKTOP_RE =
  /\b(desktop|legacy|microsoft david|microsoft zira|microsoft mark|microsoft hazel|microsoft george|microsoft susan|microsoft heera|microsoft ravi)\b/i;

export function isNaturalVoice(voice: VoiceCandidate): boolean {
  if (NOVELTY_OR_ROBOTIC_RE.test(voice.name) || LEGACY_DESKTOP_RE.test(voice.name)) {
    return false;
  }
  return (
    NEURAL_TIER_RE.test(voice.name) ||
    ENHANCED_TIER_RE.test(voice.name) ||
    GOOGLE_TOP_RE.test(voice.name) ||
    APPLE_HIGH_RE.test(voice.name)
  );
}

/**
 * Scores a browser SpeechSynthesisVoice for natural, human-sounding briefing playback.
 * Higher is better. Prefers free neural/online/enhanced voices over legacy OS voices.
 */
export function scoreNaturalVoice(
  voice: VoiceCandidate,
  preferredLangPrefix = 'en'
): number {
  const name = voice.name || '';
  const lang = (voice.lang || '').toLowerCase().replace('_', '-');
  const prefix = preferredLangPrefix.toLowerCase();

  let score = 0;

  if (lang.startsWith(prefix)) {
    if (prefix === 'en') {
      if (lang === 'en-in') score += 28;
      else if (lang === 'en-us' || lang === 'en-gb') score += 25;
      else score += 18;
    } else {
      score += 25;
    }
  } else {
    score -= 120;
  }

  if (NEURAL_TIER_RE.test(name)) {
    score += 100;
  } else if (ENHANCED_TIER_RE.test(name)) {
    score += 90;
  } else if (GOOGLE_TOP_RE.test(name)) {
    score += 60;
    if (/uk english female/i.test(name)) score += 6;
    else if (/us english/i.test(name)) score += 4;
  } else if (APPLE_HIGH_RE.test(name)) {
    score += 45;
  } else if (/^google\s+/i.test(name)) {
    score += 35;
  } else if (/^microsoft\s+/i.test(name) && !LEGACY_DESKTOP_RE.test(name)) {
    score += 10;
  }

  if (WARM_VOICE_NAME_RE.test(name) && !LEGACY_DESKTOP_RE.test(name)) {
    score += 15;
  }

  const penalized =
    NOVELTY_OR_ROBOTIC_RE.test(name) || LEGACY_DESKTOP_RE.test(name);

  if (NOVELTY_OR_ROBOTIC_RE.test(name)) {
    score -= 80;
  } else if (LEGACY_DESKTOP_RE.test(name)) {
    score -= 40;
  }

  if (voice.localService === false && !penalized) {
    score += 5;
  }

  return score;
}

export function rankNaturalVoices<T extends VoiceCandidate>(
  voices: readonly T[],
  preferredLangPrefix = 'en'
): T[] {
  if (!voices || voices.length === 0) return [];
  return [...voices].sort((a, b) => {
    const scoreDiff =
      scoreNaturalVoice(b, preferredLangPrefix) -
      scoreNaturalVoice(a, preferredLangPrefix);
    if (scoreDiff !== 0) return scoreDiff;
    return a.name.localeCompare(b.name);
  });
}

export function pickNaturalVoice<T extends VoiceCandidate>(
  voices: readonly T[],
  preferredUri?: string | null,
  preferredLangPrefix = 'en'
): T | null {
  if (!voices || voices.length === 0) return null;

  if (preferredUri) {
    const matched = voices.find((v) => v.voiceURI === preferredUri);
    if (matched) return matched;
  }

  const ranked = rankNaturalVoices(voices, preferredLangPrefix);
  return ranked[0] ?? null;
}

/**
 * Formats verbose browser voice names into concise dropdown labels.
 */
export function formatVoiceLabel(voice: VoiceCandidate): string {
  const rawName = (voice.name || voice.voiceURI || 'Voice').trim();
  const lang = (voice.lang || '').replace('_', '-');

  let shortName = rawName
    .replace(/^Microsoft\s+/i, '')
    .replace(/\s*Online\s*\(Natural\)\s*/i, ' ')
    .replace(/\s*-\s*English\s*\([^)]+\)\s*/i, '')
    .replace(/\s*\(Natural\)\s*/i, ' ')
    .replace(/\s*\(Enhanced\)\s*/i, ' ')
    .replace(/\s*\(Premium\)\s*/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!shortName) shortName = rawName;

  const tag = NEURAL_TIER_RE.test(rawName)
    ? 'Natural'
    : ENHANCED_TIER_RE.test(rawName)
    ? 'Enhanced'
    : GOOGLE_TOP_RE.test(rawName)
    ? 'HD'
    : '';

  const suffix = [tag, lang].filter(Boolean).join(' · ');
  return suffix ? `${shortName} (${suffix})` : shortName;
}

/**
 * Splits text into sentence/clause chunks so long briefings avoid Chrome's
 * ~15-second SpeechSynthesis cutoff bug while keeping natural pauses.
 */
export function chunkSpeechText(text: string, maxChunkLen = 220): string[] {
  const normalized = (text || '').replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const safeMax = Math.max(40, Math.floor(maxChunkLen));
  if (normalized.length <= safeMax) return [normalized];

  // Split on sentence boundaries while keeping terminal punctuation attached
  const sentences = normalized.match(/[^.!?]+(?:[.!?]+|$)/g) || [normalized];
  const chunks: string[] = [];
  let current = '';

  const pushWordWrapped = (segment: string) => {
    const words = segment.split(/\s+/).filter(Boolean);
    let buf = '';
    for (const word of words) {
      if (!buf) {
        buf = word;
      } else if (buf.length + 1 + word.length <= safeMax) {
        buf = `${buf} ${word}`;
      } else {
        chunks.push(buf);
        buf = word;
      }
    }
    if (buf) chunks.push(buf);
  };

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;

    if (sentence.length > safeMax) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      // Try splitting oversized sentence on clause punctuation first
      const clauses = sentence.split(/(?<=[,;:])\s+/);
      let clauseBuf = '';
      for (const rawClause of clauses) {
        const clause = rawClause.trim();
        if (!clause) continue;
        if (clause.length > safeMax) {
          if (clauseBuf) {
            chunks.push(clauseBuf);
            clauseBuf = '';
          }
          pushWordWrapped(clause);
        } else if (!clauseBuf) {
          clauseBuf = clause;
        } else if (clauseBuf.length + 1 + clause.length <= safeMax) {
          clauseBuf = `${clauseBuf} ${clause}`;
        } else {
          chunks.push(clauseBuf);
          clauseBuf = clause;
        }
      }
      if (clauseBuf) chunks.push(clauseBuf);
      continue;
    }

    if (!current) {
      current = sentence;
    } else if (current.length + 1 + sentence.length <= safeMax) {
      current = `${current} ${sentence}`;
    } else {
      chunks.push(current);
      current = sentence;
    }
  }

  if (current) chunks.push(current);
  return chunks;
}
