const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function formatSpokenDate(isoDate: string): string {
  const [yStr, mStr, dStr] = isoDate.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (!Number.isFinite(y) || m < 1 || m > 12 || d < 1 || d > 31) {
    return isoDate;
  }
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    return isoDate;
  }
  return `${MONTH_NAMES[m - 1]} ${d}, ${y}`;
}

function formatSpoken24HourTime(raw24: string): string {
  const match = raw24.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!match) return raw24;
  const h = Number(match[1]);
  const m = Number(match[2]);
  const period = h >= 12 ? 'PM' : 'AM';
  const displayHour = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${displayHour} ${period}` : `${displayHour}:${String(m).padStart(2, '0')} ${period}`;
}

/**
 * Cleans an assistant response into natural, human-friendly spoken prose for Web Speech TTS.
 * Never mutates display text; strips Markdown artifacts, code blocks, JSON payloads, IDs, and URLs.
 */
export function cleanTextForSpeech(
  rawText: string,
  options?: { maxLength?: number }
): string {
  if (!rawText || typeof rawText !== 'string') return '';

  const maxLength = options?.maxLength ?? 900;
  let text = rawText;

  // 1. Remove internal reasoning, fenced code blocks, and fenced arc-action blocks
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, ' ');
  text = text.replace(/```[\s\S]*?```/g, ' ');

  // 2. Remove raw JSON objects that look like action payloads or internal debug records
  text = text.replace(/\{\s*"(?:type|task_id|action|payload|summary|id)"[\s\S]*?\}/gi, ' ');

  // 3. Remove HTML / XML tags while preserving meaningful inner text
  text = text.replace(/<\/?[a-zA-Z][^>]*>/g, ' ');

  // 4. Remove internal metadata tags, approval IDs, and UUIDs
  text = text.replace(/\[ARC Source[^\]]*\]/gi, ' ');
  text = text.replace(/\[(?:DONE\s+)?id:[^\]]+\]/gi, ' ');
  text = text.replace(
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    ''
  );
  text = text.replace(/\b(?:approval|message|task|conversation)[_\s-]?id\s*[:=]\s*[\w-]+/gi, '');

  // 5. Handle Markdown links & raw URLs cleanly (never spell URLs character by character)
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+|\/[^)]*)\)/g, '$1');
  text = text.replace(/https?:\/\/(?:www\.)?([a-zA-Z0-9.-]+)(?:\/[^\s)]*)?/g, (_, host: string) => {
    return `${host.replace(/\./g, ' dot ')} link`;
  });

  // 6. Strip Markdown table dividers & convert table rows into fluent clauses
  text = text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      // Decorative separators / table rules (---, ===, ***, |---|---|)
      if (/^[-=*_|\s:]{3,}$/.test(trimmed)) return '';
      if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
        const cells = trimmed
          .slice(1, -1)
          .split('|')
          .map((c) => c.trim())
          .filter(Boolean);
        return cells.length > 0 ? `${cells.join(', ')}.` : '';
      }
      return line;
    })
    .join('\n');

  // 7. Convert headings into clear spoken sentences
  text = text.replace(/^\s{0,3}#{1,6}\s+(.+)$/gm, (_, heading: string) => {
    const cleanH = heading.trim().replace(/[.!?:;]+$/, '');
    return cleanH ? `${cleanH}.` : '';
  });

  // 8. Convert bullet & numbered lists into natural flowing sentences
  text = text
    .split(/\r?\n/)
    .map((line) => {
      const bulletMatch = line.match(/^\s*(?:[-*+•]|\d+[.)])\s+(.+)$/);
      if (!bulletMatch) return line;
      const item = bulletMatch[1].trim();
      if (!item) return '';
      return /[.!?;:]$/.test(item) ? item : `${item}.`;
    })
    .join(' ');

  // 9. Strip blockquotes and inline formatting markers without losing words
  text = text.replace(/^\s*>\s?/gm, '');
  text = text.replace(/\*\*\*([^*]+)\*\*\*/g, '$1');
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
  text = text.replace(/\*([^*]+)\*/g, '$1');
  text = text.replace(/___([^_]+)___/g, '$1');
  text = text.replace(/__([^_]+)__/g, '$1');
  text = text.replace(/_([^_\n]+)_/g, '$1');
  text = text.replace(/~~([^~]+)~~/g, '$1');
  text = text.replace(/`([^`]+)`/g, '$1');

  // 10. Expand dates, times, currency, and common abbreviations naturally
  text = text.replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (_, iso: string) => formatSpokenDate(iso));
  text = text.replace(
    /\b(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*(?:am|pm))/gi,
    (full, hh: string, mm: string) => {
      const prefix = full.toLowerCase().startsWith('at') ? 'at ' : '';
      return `${prefix}${formatSpoken24HourTime(`${hh}:${mm}`)}`;
    }
  );
  text = text.replace(/₹\s*([0-9][0-9,]*(?:\.\d+)?)/g, '$1 rupees');
  text = text.replace(/\bINR\s*([0-9][0-9,]*(?:\.\d+)?)/gi, '$1 rupees');
  text = text.replace(/\$\s*([0-9][0-9,]*(?:\.\d+)?)/g, '$1 dollars');
  text = text.replace(/\be\.g\.\s*/gi, 'for example ');
  text = text.replace(/\bi\.e\.\s*/gi, 'that is ');
  text = text.replace(/\betc\./gi, 'and so on');
  text = text.replace(/\bvs\.\s*/gi, 'versus ');
  text = text.replace(/\bapprox\.\s*/gi, 'approximately ');
  text = text.replace(/\bPYQs\b/g, 'previous year questions');
  text = text.replace(/\bPYQ\b/g, 'previous year question');
  text = text.replace(/(\d+)\s*mins?\b/gi, '$1 minutes');
  text = text.replace(/(\d+)\s*hrs?\b/gi, '$1 hours');
  text = text.replace(/\s&\s/g, ' and ');

  // 11. Strip any remaining Markdown/code noise characters while preserving sentence punctuation
  text = text.replace(/[*#`~|{}[\]<>^\\]/g, ' ');
  text = text.replace(/\s+/g, ' ').trim();

  // Remove empty punctuation artifacts like ". ." or ",."
  text = text.replace(/([.!?])\s*[.,;]+/g, '$1').replace(/^[,.;:\s]+/, '').trim();

  if (!text || !/[a-zA-Z0-9]/.test(text)) {
    return '';
  }

  if (text.length > maxLength) {
    const truncated = text.slice(0, maxLength);
    const lastSentenceEnd = Math.max(
      truncated.lastIndexOf('. '),
      truncated.lastIndexOf('! '),
      truncated.lastIndexOf('? ')
    );
    if (lastSentenceEnd > maxLength * 0.45) {
      return truncated.slice(0, lastSentenceEnd + 1).trim();
    }
    return `${truncated.trim()}...`;
  }

  return text;
}
