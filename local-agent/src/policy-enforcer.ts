import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';

export interface LocalPolicyConfig {
  port: number;
  pairingSecret: string;
  ownerUserId?: string;
  deviceId?: string;
  allowedOrigins: string[];
  allowedDirectories: string[];
  emergencyStop: boolean;
}

export interface IssuedSessionToken {
  token: string;
  expiresAtMs: number;
}

const DEFAULT_ORIGINS = [
  'http://127.0.0.1:3000',
  'http://localhost:3000',
  'https://arc-sigma-wheat.vercel.app',
];

export class LocalPolicyEnforcer {
  private readonly tokens = new Map<string, number>();
  private emergencyStop = false;

  constructor(private readonly config: LocalPolicyConfig) {
    this.emergencyStop = config.emergencyStop;
  }

  isEmergencyStopped(): boolean {
    return this.emergencyStop;
  }

  setEmergencyStop(active: boolean): void {
    this.emergencyStop = active;
  }

  issueShortLivedToken(ttlSeconds = 900): IssuedSessionToken {
    const expiresAtMs = Date.now() + ttlSeconds * 1000;
    const raw = crypto.randomBytes(32).toString('hex');
    const sig = crypto
      .createHmac('sha256', this.config.pairingSecret)
      .update(`${raw}:${expiresAtMs}`)
      .digest('hex');
    const token = `${raw}.${expiresAtMs}.${sig}`;
    this.tokens.set(token, expiresAtMs);
    return { token, expiresAtMs };
  }

  verifyAuthHeader(authHeader: string | undefined): boolean {
    if (!authHeader) return false;
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const supplied = match?.[1]?.trim() || '';
    if (!supplied) return false;

    // Allow static local agent pairing secret when explicitly configured via env
    if (this.config.pairingSecret && supplied.length === this.config.pairingSecret.length) {
      const a = Buffer.from(supplied, 'utf8');
      const b = Buffer.from(this.config.pairingSecret, 'utf8');
      if (crypto.timingSafeEqual(a, b)) return true;
    }

    const parts = supplied.split('.');
    if (parts.length !== 3) return false;
    const [raw, expStr, sig] = parts;
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || Date.now() > exp) {
      this.tokens.delete(supplied);
      return false;
    }

    const expectedSig = crypto
      .createHmac('sha256', this.config.pairingSecret)
      .update(`${raw}:${exp}`)
      .digest('hex');
    if (sig.length !== expectedSig.length) return false;
    return crypto.timingSafeEqual(Buffer.from(sig, 'utf8'), Buffer.from(expectedSig, 'utf8'));
  }

  /**
   * Enforces per-user, per-device isolation when ARC_LOCAL_AGENT_OWNER_ID / ARC_LOCAL_AGENT_DEVICE_ID
   * are configured. Prevents unrelated users from accessing a shared desktop agent.
   */
  verifyDeviceOwnerBinding(req: IncomingMessage): { ok: boolean; reason?: string } {
    if (this.config.ownerUserId) {
      const suppliedUser = String(req.headers['x-arc-user-id'] || '').trim();
      if (!suppliedUser || suppliedUser !== this.config.ownerUserId) {
        return {
          ok: false,
          reason: 'Rejected request: desktop agent is paired exclusively to a different ARC user.',
        };
      }
    }
    if (this.config.deviceId) {
      const suppliedDevice = String(req.headers['x-arc-device-id'] || '').trim();
      if (!suppliedDevice || suppliedDevice !== this.config.deviceId) {
        return {
          ok: false,
          reason: 'Rejected request: unrecognized X-ARC-Device-Id for this desktop agent.',
        };
      }
    }
    return { ok: true };
  }

  validateLoopbackRequest(req: IncomingMessage): { ok: boolean; reason?: string } {
    // Reject DNS rebinding via Host header check
    const hostHeader = (req.headers.host || '').toLowerCase();
    const validHosts = new Set([
      `127.0.0.1:${this.config.port}`,
      `localhost:${this.config.port}`,
    ]);
    if (!validHosts.has(hostHeader)) {
      return { ok: false, reason: `Rejected non-loopback Host header: ${hostHeader || 'missing'}` };
    }

    // Reject unauthorized browser origins
    const origin = req.headers.origin;
    if (origin) {
      const allowed = new Set([...DEFAULT_ORIGINS, ...this.config.allowedOrigins]);
      if (!allowed.has(origin)) {
        return { ok: false, reason: `Rejected disallowed Origin: ${origin}` };
      }
    }

    return { ok: true };
  }

  assertActionPermitted(params: {
    actionType: string;
    approvalId?: string;
    targetPath?: string;
  }): { ok: boolean; reason?: string } {
    if (this.emergencyStop) {
      return { ok: false, reason: 'Emergency stop is active on Windows Local Agent.' };
    }

    // Mutating or messaging actions must carry a bound approvalId from ARC Core
    if (!params.approvalId || !params.approvalId.trim()) {
      return { ok: false, reason: 'Local execution rejected: missing bound ARC Guard approvalId.' };
    }

    // Reject arbitrary unrestricted shell execution
    if (
      params.actionType === 'shell.exec' ||
      params.actionType === 'cmd.run' ||
      params.actionType === 'powershell.arbitrary'
    ) {
      return { ok: false, reason: 'Unrestricted command execution endpoints are prohibited.' };
    }

    if (params.targetPath) {
      const trimmedTarget = params.targetPath.trim();
      const targetIsWinAbs = /^[a-zA-Z]:[\\/]/.test(trimmedTarget) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(trimmedTarget);
      const runningOnPosix = path.sep === '/';
      const inside = this.config.allowedDirectories.some((dir) => {
        const trimmedDir = dir.trim();
        if (!trimmedDir) return false;
        const dirIsWinAbs = /^[a-zA-Z]:[\\/]/.test(trimmedDir) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(trimmedDir);
        if (runningOnPosix && targetIsWinAbs) {
          if (!dirIsWinAbs) return false;
          const relWin = path.win32.relative(
            path.win32.resolve(trimmedDir).toLowerCase(),
            path.win32.resolve(trimmedTarget).toLowerCase()
          );
          return relWin === '' || (!relWin.startsWith('..') && !path.win32.isAbsolute(relWin));
        }
        const rel = path.relative(path.resolve(trimmedDir), path.resolve(trimmedTarget));
        return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
      });
      if (!inside) {
        return { ok: false, reason: `Target path "${params.targetPath}" is outside allowedDirectories.` };
      }
    }

    return { ok: true };
  }
}
