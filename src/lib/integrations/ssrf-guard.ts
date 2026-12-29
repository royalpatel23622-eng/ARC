import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

export interface SsrfValidationResult {
  ok: boolean;
  normalizedUrl: string | null;
  reason?: string;
}

const BLOCKED_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'metadata.azure.internal',
  '169.254.169.254',
  '0.0.0.0',
]);

function isPrivateOrLinkLocalIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10) return true;
  if (a === 169 && b === 254) return true; // Cloud metadata & link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (lower === 'localhost' || lower === '::1') return true;
  if (net.isIPv4(lower) && lower.startsWith('127.')) return true;
  if (lower.startsWith('::ffff:127.')) return true;
  return false;
}

function parseMappedIpv4FromIpv6(rawIp: string): string | null {
  const lower = rawIp.toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower.startsWith('::ffff:')) return null;
  const tail = lower.slice(7);
  if (net.isIPv4(tail)) return tail;
  // Hex form: ::ffff:7f00:0001
  const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
  if (hexMatch) {
    const hi = Number.parseInt(hexMatch[1], 16);
    const lo = Number.parseInt(hexMatch[2], 16);
    return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
  }
  return null;
}

function isPrivateOrLinkLocalIpv6(rawIp: string): boolean {
  const lower = rawIp.toLowerCase().replace(/^\[|\]$/g, '');
  if (lower === '::' || lower === '0:0:0:0:0:0:0:0') return true;
  if (lower.startsWith('fe80:') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return true; // Link-local fe80::/10
  }
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // Unique local fc00::/7
  if (lower.startsWith('ff')) return true; // Multicast ff00::/8
  if (lower.startsWith('64:ff9b:')) return true; // NAT64 well-known prefix
  if (lower.startsWith('2001:0:') || lower.startsWith('2001:0000:')) return true; // Teredo
  const mappedV4 = parseMappedIpv4FromIpv6(lower);
  if (mappedV4) {
    return isPrivateOrLinkLocalIpv4(mappedV4) || mappedV4.startsWith('127.');
  }
  return false;
}

export function isBlockedIpAddress(ip: string, allowLoopback = false): boolean {
  const clean = ip.trim().replace(/^\[|\]$/g, '');
  const version = net.isIP(clean);
  if (version === 4) {
    if (clean.startsWith('127.')) return !allowLoopback;
    return isPrivateOrLinkLocalIpv4(clean);
  }
  if (version === 6) {
    const mapped = parseMappedIpv4FromIpv6(clean);
    if (mapped) {
      if (mapped.startsWith('127.')) return !allowLoopback;
      return isPrivateOrLinkLocalIpv4(mapped);
    }
    if (isLoopbackHost(clean)) return !allowLoopback;
    return isPrivateOrLinkLocalIpv6(clean);
  }
  return true;
}

/**
 * Validates user-configured integration endpoints against SSRF risks.
 * Blocks cloud metadata IPs, private RFC1918 networks, link-local/ULA/NAT64/Teredo IPv6,
 * IPv4-mapped IPv6 bypasses, embedded credentials, and non-HTTP(S) schemes.
 */
export function validateIntegrationUrl(
  rawUrl: string,
  options?: { allowLoopback?: boolean; requireHttps?: boolean; allowedHosts?: string[] }
): SsrfValidationResult {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, normalizedUrl: null, reason: 'URL is required.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, normalizedUrl: null, reason: 'Invalid URL format.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, normalizedUrl: null, reason: 'URLs with embedded credentials are blocked.' };
  }

  const isHttps = parsed.protocol === 'https:';
  const isHttp = parsed.protocol === 'http:';
  if (!isHttps && !isHttp) {
    return { ok: false, normalizedUrl: null, reason: 'Only http:// and https:// URLs are allowed.' };
  }

  const host = parsed.hostname.toLowerCase();
  const bareHost = host.replace(/^\[|\]$/g, '');
  const loopback = isLoopbackHost(bareHost);

  if (BLOCKED_HOSTNAMES.has(bareHost)) {
    return { ok: false, normalizedUrl: null, reason: `Blocked host (${bareHost}) due to SSRF protection.` };
  }

  if (options?.allowedHosts && options.allowedHosts.length > 0) {
    const allowedSet = new Set(options.allowedHosts.map((h) => h.toLowerCase()));
    if (!allowedSet.has(bareHost)) {
      return {
        ok: false,
        normalizedUrl: null,
        reason: `Host "${bareHost}" is not in the allowed host list.`,
      };
    }
  }

  if (options?.requireHttps && !isHttps && !(options.allowLoopback && loopback)) {
    return { ok: false, normalizedUrl: null, reason: 'HTTPS is required for external integration URLs.' };
  }

  const ipType = net.isIP(bareHost);
  if (ipType === 4 || ipType === 6) {
    if (isBlockedIpAddress(bareHost, Boolean(options?.allowLoopback))) {
      return {
        ok: false,
        normalizedUrl: null,
        reason: `Blocked IP address (${bareHost}) due to SSRF protection.`,
      };
    }
  } else if (loopback && !options?.allowLoopback) {
    return { ok: false, normalizedUrl: null, reason: 'localhost is blocked for this integration.' };
  } else if (/\.(local|internal|localhost)$/i.test(bareHost) && !(options?.allowLoopback && loopback)) {
    return { ok: false, normalizedUrl: null, reason: `Internal hostname (${bareHost}) is blocked.` };
  }

  return { ok: true, normalizedUrl: parsed.toString().replace(/\/$/, '') };
}

/**
 * Resolves DNS records for a URL and rejects DNS rebinding attacks where a public
 * hostname resolves to a private, link-local, metadata, or disallowed loopback IP.
 */
export async function resolveAndValidateIntegrationUrl(
  rawUrl: string,
  options?: { allowLoopback?: boolean; requireHttps?: boolean; allowedHosts?: string[] }
): Promise<SsrfValidationResult> {
  const staticCheck = validateIntegrationUrl(rawUrl, options);
  if (!staticCheck.ok || !staticCheck.normalizedUrl) return staticCheck;

  const parsed = new URL(staticCheck.normalizedUrl);
  const bareHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(bareHost) !== 0) {
    return staticCheck;
  }
  if (isLoopbackHost(bareHost) && options?.allowLoopback) {
    return staticCheck;
  }

  try {
    const records = await dns.lookup(bareHost, { all: true, verbatim: true });
    if (records.length === 0) {
      return { ok: false, normalizedUrl: null, reason: `Hostname "${bareHost}" did not resolve.` };
    }
    for (const rec of records) {
      if (isBlockedIpAddress(rec.address, Boolean(options?.allowLoopback))) {
        return {
          ok: false,
          normalizedUrl: null,
          reason: `DNS rebinding protection blocked "${bareHost}" (resolved to ${rec.address}).`,
        };
      }
    }
    return staticCheck;
  } catch (err) {
    return {
      ok: false,
      normalizedUrl: null,
      reason: `DNS validation failed for "${bareHost}": ${err instanceof Error ? err.message : 'lookup error'}`,
    };
  }
}

const SENSITIVE_REDIRECT_HEADERS = new Set([
  'authorization',
  'cookie',
  'apikey',
  'x-api-key',
  'proxy-authorization',
]);

function normalizeHeadersRecord(raw?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  const h = new Headers(raw);
  h.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function stripCrossOriginCredentials(headers: Record<string, string>): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (SENSITIVE_REDIRECT_HEADERS.has(k.toLowerCase())) continue;
    clean[k] = v;
  }
  return clean;
}

function pinnedNodeRequest(
  targetUrl: string,
  pinnedAddress: string,
  init: RequestInit,
  headers: Record<string, string>
): Promise<Response> {
  const parsed = new URL(targetUrl);
  const family = net.isIPv6(pinnedAddress) ? 6 : 4;
  const transport = parsed.protocol === 'https:' ? https : http;
  const method = (init.method || 'GET').toUpperCase();

  return new Promise<Response>((resolve, reject) => {
    const req = transport.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: {
          ...headers,
          host: parsed.host,
        },
        lookup: (_hostname, opts, cb) => {
          if (opts && typeof opts === 'object' && 'all' in opts && opts.all) {
            (cb as (err: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void)(
              null,
              [{ address: pinnedAddress, family }]
            );
            return;
          }
          cb(null, pinnedAddress, family);
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          const responseHeaders = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (Array.isArray(v)) {
              for (const item of v) responseHeaders.append(k, item);
            } else if (typeof v === 'string') {
              responseHeaders.set(k, v);
            }
          }
          const bodyBuf = Buffer.concat(chunks);
          const status = res.statusCode ?? 500;
          const nullBodyStatus = status === 204 || status === 205 || status === 304;
          resolve(
            new Response(nullBodyStatus ? null : bodyBuf, {
              status,
              statusText: res.statusMessage || '',
              headers: responseHeaders,
            })
          );
        });
        res.on('error', reject);
      }
    );

    const onAbort = () => {
      req.destroy(new Error('Request aborted or timed out.'));
    };
    if (init.signal) {
      if (init.signal.aborted) {
        onAbort();
        return;
      }
      init.signal.addEventListener('abort', onAbort, { once: true });
      req.once('close', () => init.signal?.removeEventListener('abort', onAbort));
    }

    req.on('error', reject);

    if (init.body !== undefined && init.body !== null) {
      if (typeof init.body === 'string' || Buffer.isBuffer(init.body) || init.body instanceof Uint8Array) {
        req.write(init.body);
      }
    }
    req.end();
  });
}

/**
 * Performs HTTP(S) fetch with:
 * - Pre-connection DNS validation & connection-time IP pinning (prevents DNS rebinding TOCTOU)
 * - Manual redirect handling re-validating every hop
 * - Cross-origin credential header stripping on redirects (Authorization, Cookie, apikey, etc.)
 * - HTTPS-to-HTTP downgrade blocking
 */
export async function safeIntegrationFetch(
  url: string,
  init: RequestInit = {},
  options?: { allowLoopback?: boolean; requireHttps?: boolean; allowedHosts?: string[]; maxRedirects?: number }
): Promise<Response> {
  const maxRedirects = options?.maxRedirects ?? 3;
  let currentUrl = url;
  let currentParsed = new URL(url);
  let currentProto = currentParsed.protocol;
  let currentOrigin = currentParsed.origin;
  let activeHeaders = normalizeHeadersRecord(init.headers);
  let activeMethod = (init.method || 'GET').toUpperCase();
  let activeBody = init.body;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = await resolveValidatedDestination(currentUrl, options);
    if (!check.ok || !check.normalizedUrl || check.validatedAddresses.length === 0) {
      throw new Error(check.reason || 'Blocked integration URL.');
    }

    const pinnedIp = check.validatedAddresses[0];
    const res = await pinnedNodeRequest(
      check.normalizedUrl,
      pinnedIp,
      { ...init, method: activeMethod, body: activeBody },
      activeHeaders
    );

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return res;
      if (hop === maxRedirects) {
        throw new Error(`Exceeded maximum redirect hops (${maxRedirects}).`);
      }
      const nextUrl = new URL(location, check.normalizedUrl);
      if (
        currentProto === 'https:' &&
        nextUrl.protocol === 'http:' &&
        !(options?.allowLoopback && isLoopbackHost(nextUrl.hostname))
      ) {
        throw new Error('Blocked unsafe HTTPS-to-HTTP redirect downgrade.');
      }
      if (nextUrl.origin !== currentOrigin) {
        activeHeaders = stripCrossOriginCredentials(activeHeaders);
      }
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && activeMethod !== 'GET' && activeMethod !== 'HEAD')) {
        activeMethod = 'GET';
        activeBody = undefined;
      }
      currentUrl = nextUrl.toString();
      currentParsed = nextUrl;
      currentProto = nextUrl.protocol;
      currentOrigin = nextUrl.origin;
      continue;
    }
    return res;
  }
  throw new Error('Redirect handling terminated unexpectedly.');
}

export interface ValidatedDestination extends SsrfValidationResult {
  hostname: string | null;
  validatedAddresses: string[];
}

/**
 * Resolves and pins validated public IP destinations for SSRF/DNS-rebinding defense.
 * Rejects any hostname that resolves to a private, link-local, metadata, or disallowed IP.
 */
export async function resolveValidatedDestination(
  rawUrl: string,
  options?: { allowLoopback?: boolean; requireHttps?: boolean; allowedHosts?: string[] }
): Promise<ValidatedDestination> {
  const staticCheck = validateIntegrationUrl(rawUrl, options);
  if (!staticCheck.ok || !staticCheck.normalizedUrl) {
    return { ...staticCheck, hostname: null, validatedAddresses: [] };
  }
  const parsed = new URL(staticCheck.normalizedUrl);
  const bareHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(bareHost) !== 0) {
    return { ...staticCheck, hostname: bareHost, validatedAddresses: [bareHost] };
  }
  if (isLoopbackHost(bareHost) && options?.allowLoopback) {
    return { ...staticCheck, hostname: bareHost, validatedAddresses: ['127.0.0.1'] };
  }
  try {
    const records = await dns.lookup(bareHost, { all: true, verbatim: true });
    if (records.length === 0) {
      return {
        ok: false,
        normalizedUrl: null,
        hostname: bareHost,
        validatedAddresses: [],
        reason: `Hostname "${bareHost}" did not resolve.`,
      };
    }
    const addrs: string[] = [];
    for (const rec of records) {
      if (isBlockedIpAddress(rec.address, Boolean(options?.allowLoopback))) {
        return {
          ok: false,
          normalizedUrl: null,
          hostname: bareHost,
          validatedAddresses: [],
          reason: `DNS rebinding protection blocked "${bareHost}" (resolved to ${rec.address}).`,
        };
      }
      addrs.push(rec.address);
    }
    return { ...staticCheck, hostname: bareHost, validatedAddresses: addrs };
  } catch (err) {
    return {
      ok: false,
      normalizedUrl: null,
      hostname: bareHost,
      validatedAddresses: [],
      reason: `DNS validation failed for "${bareHost}": ${err instanceof Error ? err.message : 'lookup error'}`,
    };
  }
}

export function isValidGitHubRepoSlug(slug: string): boolean {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test((slug || '').trim());
}
