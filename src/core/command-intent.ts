import type { LocalAgentStatusDto } from '@/integrations/local-agent/local-agent-bridge';
import type { ProviderHealthStatus } from '@/models/types';

export function isCapabilityQuery(command: string): boolean {
  const clean = command.trim().toLowerCase();
  return /^(?:arc\s*,?\s*)?(?:what\s+can\s+you\s+do|what\s+are\s+your\s+(?:skills|capabilities)|list\s+(?:your\s+)?(?:skills|capabilities)|show\s+(?:me\s+)?(?:your\s+)?skills|help(?:\s+me)?)\b[?.!]*$/i.test(
    clean
  );
}

export function isDesktopObservationIntent(command: string): boolean {
  const clean = command.trim().toLowerCase();
  if (!/^(?:describe|what|take|observe|check)\b/i.test(stripArcWakePrefix(clean))) return false;
  const hasObservationPhrase =
    /\b(?:describe\s+(?:my\s+)?(?:desktop|screen|display)|what(?:'s|\s+is)\s+(?:currently\s+)?(?:displayed\s+on|visible\s+on|shown\s+on|on)\s+(?:my\s+)?(?:desktop|screen|display)|what\s+do\s+you\s+see\s+(?:on\s+)?(?:my\s+)?(?:desktop|screen|display)|take\s+(?:a\s+)?screenshot|observe\s+(?:the\s+|my\s+)?(?:screen|desktop)|check\s+(?:my\s+)?(?:screen|desktop))\b/i.test(
      clean
    );
  const hasMutatingAction =
    /\b(?:open\s+|click\s+|type\s+|search\s+for|visit\s+|close\s+|delete\s+|find\s+(?:my\s+)?(?:downloads|folder|file)|move\s+|drag\s+)\b/i.test(
      clean
    );
  return hasObservationPhrase && !hasMutatingAction;
}

export function isStopCommandIntent(command: string): boolean {
  const clean = command.trim().toLowerCase();
  return /^(?:arc\s*,?\s*)?(?:stop|abort|halt|cancel\s+(?:desktop\s+)?task|stop\s+(?:desktop|freefall|automation)|emergency\s+stop)[.!]?$/i.test(
    clean
  );
}

const KNOWN_DESKTOP_APP_PATTERN =
  '(?:windows\\s+calculator|calculator|calc|notepad|chrome|google\\s+chrome|edge|microsoft\\s+edge|browser|explorer|file\\s+explorer|downloads|desktop|terminal|powershell|cmd|command\\s+prompt|task\\s+manager|paint|ms\\s+paint|mspaint|settings|control\\s+panel|spotify|vscode|vs\\s*code|visual\\s+studio\\s+code|word|excel|powerpoint|whatsapp|discord|obsidian|vlc|snipping\\s+tool)';

const NON_DESKTOP_ARC_NAV_PATTERN =
  /^(?:tasks?|to-?do|notes?|goals?|study|calendar|briefings?|finance|memory|vault|messaging|approvals|agent|settings\s+in\s+arc|arc\b|new\s+chat|chat|discussion|conversation|project)\b/i;

export function stripArcWakePrefix(command: string): string {
  return command
    .trim()
    .replace(/^(?:(?:hey|ok|okay|hi)\s+)?arc[\s,.:;-]+/i, '')
    .replace(/^(?:please|can\s+you|could\s+you|would\s+you)\s+/i, '')
    .trim();
}

export function extractDesktopOpenTarget(command: string): string | null {
  const clean = stripArcWakePrefix(command).replace(/[.!?]+$/, '').trim();
  if (!clean) return null;

  // Do not misclassify explanatory questions ("How do I open Windows Calculator?")
  if (/^(?:how\s+(?:do|to|can|would)|why|what\s+is\s+(?:a|an|the)|explain|tell\s+me\s+how)\b/i.test(clean)) {
    return null;
  }

  const m = clean.match(/^(?:open|launch|start|run)\s+(?:the\s+|my\s+)?(.+)$/i);
  if (!m) return null;
  const target = m[1].trim();
  if (!target || NON_DESKTOP_ARC_NAV_PATTERN.test(target)) {
    return null;
  }

  const knownRegex = new RegExp(`^${KNOWN_DESKTOP_APP_PATTERN}$`, 'i');
  const explicitAppSuffix = /\b(?:app|application|program|exe|window|folder)$/i;
  if (knownRegex.test(target) || explicitAppSuffix.test(target)) {
    return target;
  }

  if (!/[,;]|\b(?:and|then|about|with|for|to|from|it|that|this|something)\b/i.test(target)) {
    return target;
  }
  return null;
}

/**
 * Plain "open/launch/start <known app>" commands. These only bring a known app to the
 * foreground, so they run immediately without an approval card. Anything that clicks,
 * types, closes, deletes, sends, or targets a path/URL/credential still needs approval.
 */
export function isAutoRunDesktopLaunch(command: string): boolean {
  const stripped = stripArcWakePrefix(command).replace(/[.!?]+$/, '').trim();
  if (/^open youtube(?: in chrome)?$/i.test(stripped)) return true;
  const m = stripped.match(/^(?:open|launch|start)\s+(?:the\s+|my\s+)?(.+)$/i);
  if (!m) return false;
  const target = m[1].trim();
  if (extractDesktopOpenTarget(command) === null) return false;
  if (!/^[\w .+-]{1,40}$/.test(target)) return false; // no paths, URLs, quotes, shell characters
  if (/\b(?:password|passwords|bank|banking|payment|paypal|stripe|upi|wallet|crypto|credential|credentials|token|secret)\b/i.test(target)) {
    return false;
  }
  const known = new RegExp(`^${KNOWN_DESKTOP_APP_PATTERN}$`, 'i');
  return known.test(target);
}

export function isComputerCommandIntent(command: string): boolean {
  const clean = command.trim().toLowerCase();
  if (!clean) return false;
  const stripped = stripArcWakePrefix(command).toLowerCase();
  if (/^(?:how\s+(?:do|to|can|would)|why|what\s+is\s+(?:a|an|the)|explain|tell\s+me\s+how)\b/i.test(stripped)) {
    return false;
  }

  if (isDesktopObservationIntent(clean) || extractDesktopOpenTarget(command) !== null) return true;
  if (/^search wikipedia for\s/i.test(stripped)) return true;
  if (/^(?:click|type|switch to|return to|focus|close|visit|navigate to)\s+\S/i.test(stripped)) return true;

  const knownAppOpen = new RegExp(`\\b(?:open|launch|start|close|focus|switch\\s+to)\\s+(?:the\\s+|my\\s+)?${KNOWN_DESKTOP_APP_PATTERN}\\b`, 'i');
  if (knownAppOpen.test(stripped)) return true;

  return /\b(?:find\s+(?:my\s+)?downloads(?:\s+folder)?|click\s+(?:on|at)|double[\s-]?click|right[\s-]?click|scroll\s+(?:up|down)|press\s+[a-z0-9+]+|take\s+(?:a\s+)?screenshot|observe\s+(?:the\s+)?screen|use freefall)\b/i.test(
    stripped
  );
}

const ACTIONABLE_TASK_PATTERNS =
  /\b(?:remind\s+me|create\s+(?:a\s+)?task|add\s+(?:a\s+)?task|finish|complete|prepare\s+for|schedule|reschedule|deadline|exam|chapter|chapters|revision|revise|top\s*3|priorities|delete|remove|book\s+|calendar|meeting|appointment)\b/i;

export function isConversationalOrGeneralQuery(command: string): boolean {
  const clean = command.trim();
  if (!clean || isCapabilityQuery(clean) || isComputerCommandIntent(clean) || isStopCommandIntent(clean)) {
    return false;
  }
  if (ACTIONABLE_TASK_PATTERNS.test(clean)) {
    return false;
  }

  // Never swallow imperative desktop verbs into fallback short-phrase chat
  const stripped = stripArcWakePrefix(clean);
  if (/^(?:open|launch|click|double[\s-]?click|right[\s-]?click|press|type\s+["'])\b/i.test(stripped)) {
    return false;
  }

  const greetingMatch =
    /^(?:hello|hi|hey|yo|good\s+(?:morning|afternoon|evening)|greetings|who\s+are\s+you|how\s+are\s+you|thank\s+you|thanks)(?:\s+arc)?\b[?.!,\s]*$/i.test(
      clean
    );
  if (greetingMatch) return true;

  // General open-ended conversation/questions without task verbs
  const generalQuestionMatch =
    /^(?:what|why|how|who|where|when|explain|tell\s+me|summarize|draft|write)\b/i.test(clean);
  if (generalQuestionMatch) return true;

  return !/^(?:send|research|investigate|compare|find|create|save|remember|forget|reply|email|run|start|schedule|add|move|rename)\b/i.test(stripped);
}

export function buildCapabilitiesSummary(params: {
  skills: Array<{
    id: string;
    name: string;
    description: string;
    defaultRiskLevel: string;
  }>;
  localAgent: LocalAgentStatusDto;
  providers: ProviderHealthStatus[];
}): string {
  const configuredProviders = params.providers
    .filter((p) => p.configured)
    .map((p) => `${p.displayName} (${p.defaultModel})`);

  const lines: string[] = [
    `ARC has ${params.skills.length} registered skills protected by ARC Guard:`,
    ...params.skills.map(
      (s) => `- **${s.name}** (\`${s.id}\`, Risk ${s.defaultRiskLevel}): ${s.description}`
    ),
    '',
    `**Configured AI Models:** ${configuredProviders.length > 0 ? configuredProviders.join(', ') : 'None configured'}`,
    `**Windows Local Agent:** ${
      params.localAgent.reachable
        ? params.localAgent.paired
          ? `Connected & Paired on ${params.localAgent.baseUrl} (Freefall: ${params.localAgent.freefallInstalled ? 'Installed' : 'Not installed'})`
          : `Reachable on ${params.localAgent.baseUrl}, but pairing token mismatch (${params.localAgent.lastError || 'check ARC_LOCAL_AGENT_TOKEN'})`
        : 'Offline on 127.0.0.1'
    }`,
  ];

  return lines.join('\n');
}
