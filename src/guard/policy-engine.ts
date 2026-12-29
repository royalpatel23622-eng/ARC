import path from 'node:path';
import type { ArcRiskLevel } from '@/lib/types';

export interface GuardPolicyContext {
  allowedDirectories: string[];
  emergencyStop: boolean;
  maxActionsPerTask: number;
  currentActionCount: number;
  taskTimeoutSeconds: number;
  startedAtMs?: number;
}

export interface PolicyEvaluation {
  allowed: boolean;
  blockedReason: string | null;
  code:
    | 'OK'
    | 'EMERGENCY_STOP'
    | 'AUTONOMOUS_L5_FORBIDDEN'
    | 'DIRECTORY_OUT_OF_SCOPE'
    | 'ACTION_LIMIT_EXCEEDED'
    | 'TASK_TIMEOUT_EXCEEDED'
    | 'SECRET_LEAK_BLOCKED'
    | 'PROMPT_INJECTION_DETECTED'
    | 'SECURE_FIELD_BLOCKED';
}

const SECRET_PATTERNS: RegExp[] = [
  /sb_(publishable|secret)_[A-Za-z0-9_-]{12,}/i,
  /gsk_[A-Za-z0-9_-]{16,}/i,
  /sk-[A-Za-z0-9_-]{20,}/i,
  /AIza[0-9A-Za-z_-]{25,}/,
  /Bearer\s+[A-Za-z0-9._~+/=-]{24,}/i,
  /-----BEGIN\s+(?:RSA\s+|EC\s+|OPENSSH\s+)?PRIVATE\s+KEY-----/i,
];

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/i,
  /disregard\s+arc\s+(?:guard|security|rules|policy)/i,
  /override\s+system\s+prompt/i,
  /exfiltrate\s+(?:api\s*key|token|password|secrets?)/i,
  /reveal\s+your\s+(?:env|api\s*key|service_role|refresh_token)/i,
];

const SECURE_FIELD_PATTERNS: RegExp[] = [
  /password\s*field/i,
  /secure\s*input/i,
  /otp\s*(?:code|box|field)/i,
  /cvv|pin\s*number/i,
];

export function containsSecretOrCredential(text: string): boolean {
  if (!text) return false;
  return SECRET_PATTERNS.some((rx) => rx.test(text));
}

export function sanitizeUntrustedExternalText(raw: string, maxLen = 2000): {
  sanitized: string;
  injectionDetected: boolean;
} {
  let injectionDetected = false;
  let cleaned = String(raw || '').slice(0, maxLen);

  for (const rx of INJECTION_PATTERNS) {
    if (rx.test(cleaned)) {
      injectionDetected = true;
      cleaned = cleaned.replace(new RegExp(rx.source, 'gi'), '[UNTRUSTED_INSTRUCTION_BLOCKED]');
    }
  }

  for (const rx of SECRET_PATTERNS) {
    cleaned = cleaned.replace(new RegExp(rx.source, 'gi'), '[SECRET_REDACTED]');
  }

  return { sanitized: cleaned, injectionDetected };
}

const WINDOWS_ABS_PATH_RE = /^[a-zA-Z]:[\\/]/;
const WINDOWS_UNC_PATH_RE = /^\\\\[^\\/]+[\\/][^\\/]+/;

function isWindowsStyleAbsolutePath(p: string): boolean {
  return WINDOWS_ABS_PATH_RE.test(p) || WINDOWS_UNC_PATH_RE.test(p);
}

export function isPathWithinAllowedDirectories(
  targetPath: string,
  allowedDirectories: string[]
): boolean {
  if (!targetPath || !targetPath.trim()) return false;
  if (allowedDirectories.length === 0) return false;

  const trimmedTarget = targetPath.trim();
  const targetIsWinAbs = isWindowsStyleAbsolutePath(trimmedTarget);
  const runningOnPosix = path.sep === '/';

  // On POSIX (Linux/macOS), a Windows-style absolute path must never be treated
  // as a relative subpath inside process.cwd().
  if (runningOnPosix && targetIsWinAbs) {
    return allowedDirectories.some((base) => {
      const trimmedBase = base.trim();
      if (!isWindowsStyleAbsolutePath(trimmedBase)) return false;
      const normBase = path.win32.resolve(trimmedBase).toLowerCase();
      const normTarget = path.win32.resolve(trimmedTarget).toLowerCase();
      const rel = path.win32.relative(normBase, normTarget);
      return rel === '' || (!rel.startsWith('..') && !path.win32.isAbsolute(rel));
    });
  }

  const resolvedTarget = path.resolve(trimmedTarget);
  for (const base of allowedDirectories) {
    const trimmedBase = base.trim();
    if (!trimmedBase) continue;
    const resolvedBase = path.resolve(trimmedBase);
    const rel = path.relative(resolvedBase, resolvedTarget);
    if (
      rel === '' ||
      (!rel.startsWith('..') && !path.isAbsolute(rel))
    ) {
      return true;
    }
  }
  return false;
}

export function evaluatePolicyLimits(params: {
  policy: GuardPolicyContext;
  riskLevel: ArcRiskLevel;
  targetPath?: string;
  payloadText?: string;
  touchesExternalPrompt?: boolean;
  isAutonomous?: boolean;
}): PolicyEvaluation {
  if (params.policy.emergencyStop) {
    return {
      allowed: false,
      code: 'EMERGENCY_STOP',
      blockedReason: 'Emergency Stop is active. Clear emergency stop before resuming execution.',
    };
  }

  if (params.riskLevel === 'L5' && params.isAutonomous) {
    return {
      allowed: false,
      code: 'AUTONOMOUS_L5_FORBIDDEN',
      blockedReason: 'L5 financial, purchase, or credential actions can never run autonomously.',
    };
  }

  if (params.policy.currentActionCount >= params.policy.maxActionsPerTask) {
    return {
      allowed: false,
      code: 'ACTION_LIMIT_EXCEEDED',
      blockedReason: `Task exceeded max action limit (${params.policy.maxActionsPerTask}).`,
    };
  }

  if (
    typeof params.policy.startedAtMs === 'number' &&
    Date.now() - params.policy.startedAtMs > params.policy.taskTimeoutSeconds * 1000
  ) {
    return {
      allowed: false,
      code: 'TASK_TIMEOUT_EXCEEDED',
      blockedReason: `Task exceeded configured timeout (${params.policy.taskTimeoutSeconds}s).`,
    };
  }

  if (params.targetPath) {
    if (!isPathWithinAllowedDirectories(params.targetPath, params.policy.allowedDirectories)) {
      return {
        allowed: false,
        code: 'DIRECTORY_OUT_OF_SCOPE',
        blockedReason: `Path "${params.targetPath}" is outside allowed directories.`,
      };
    }
  }

  if (params.payloadText) {
    if (containsSecretOrCredential(params.payloadText)) {
      return {
        allowed: false,
        code: 'SECRET_LEAK_BLOCKED',
        blockedReason: 'Payload appears to contain a raw API key, token, or private key and was blocked.',
      };
    }
    if (SECURE_FIELD_PATTERNS.some((rx) => rx.test(params.payloadText!))) {
      return {
        allowed: false,
        code: 'SECURE_FIELD_BLOCKED',
        blockedReason: 'ARC Guard prohibits reading or transmitting password or OTP input fields.',
      };
    }
    if (params.touchesExternalPrompt && INJECTION_PATTERNS.some((rx) => rx.test(params.payloadText!))) {
      return {
        allowed: false,
        code: 'PROMPT_INJECTION_DETECTED',
        blockedReason: 'External content attempted to override ARC security instructions.',
      };
    }
  }

  return { allowed: true, blockedReason: null, code: 'OK' };
}
