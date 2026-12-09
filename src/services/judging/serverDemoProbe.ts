import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';

export interface ServerDemoProbeResponse {
  ok: boolean;
  demoUrl: string;
  checkedAt: string;
  reachable: boolean;
  httpStatus: number | null;
  finalUrl: string | null;
  contentType: string | null;
  title: string | null;
  hasCrashBanner: boolean;
  requiresAuth: boolean;
  blockedReason: string | null;
  ssrfBlocked: boolean;
  redirectCount: number;
  probeMethod: 'server_http_probe';
  manualVerificationRequired: true;
  checkedAspects: string[];
  blockedAspects: string[];
  status: 'UNVERIFIED' | 'BLOCKED' | 'CONTRADICTED';
  summary: string;
}

export interface ServerProbeDependencies {
  dnsLookup?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  maxRedirects?: number;
  maxBodyBytes?: number;
}

interface ProbeHttpTransportResult {
  status: number;
  headers: Record<string, string | undefined>;
  url: string;
  bodyText: string;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  '169.254.169.254',
  '0.0.0.0',
  '::',
  '::1'
]);

const ALLOWED_PORTS = new Set(['', '80', '443']);

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const val = Number(part);
    if (val < 0 || val > 255) return null;
    num = (num << 8) + val;
  }
  return num >>> 0;
}

function inCidr4(ipInt: number, baseInt: number, prefix: number): boolean {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

function expandIpv6ToBytes(ip: string): Uint8Array | null {
  let working = ip;
  if (working.includes('.')) {
    const lastColon = working.lastIndexOf(':');
    if (lastColon === -1) return null;
    const v4Part = working.slice(lastColon + 1);
    const v4Int = ipv4ToInt(v4Part);
    if (v4Int === null) return null;
    const hi = ((v4Int >>> 16) & 0xffff).toString(16);
    const lo = (v4Int & 0xffff).toString(16);
    working = `${working.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const sides = working.split('::');
  if (sides.length > 2) return null;
  const left = sides[0] ? sides[0].split(':') : [];
  const right = sides.length === 2 && sides[1] ? sides[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (sides.length === 1 && missing !== 0) return null;
  if (sides.length === 2 && missing < 0) return null;

  const hextets = [
    ...left,
    ...Array.from({ length: Math.max(0, missing) }, () => '0'),
    ...right
  ];
  if (hextets.length !== 8) return null;

  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    const h = hextets[i];
    if (!/^[0-9a-f]{1,4}$/i.test(h)) return null;
    const val = parseInt(h, 16);
    bytes[i * 2] = (val >> 8) & 0xff;
    bytes[i * 2 + 1] = val & 0xff;
  }
  return bytes;
}

export function isPublicIpAddress(rawIp: string): boolean {
  const normalized = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const zoneRemoved = normalized.split('%')[0];
  const ipVersion = isIP(zoneRemoved);
  if (ipVersion === 4) {
    const ipInt = ipv4ToInt(zoneRemoved);
    if (ipInt === null) return false;
    // Block 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10 (CGNAT), 127.0.0.0/8,
    // 169.254.0.0/16 (link-local/cloud metadata), 172.16.0.0/12, 192.0.0.0/24,
    // 192.0.2.0/24, 192.168.0.0/16, 198.18.0.0/15, 198.51.100.0/24,
    // 203.0.113.0/24, 224.0.0.0/4 (multicast), 240.0.0.0/4 (reserved/broadcast)
    const blockedRanges: Array<[string, number]> = [
      ['0.0.0.0', 8],
      ['10.0.0.0', 8],
      ['100.64.0.0', 10],
      ['127.0.0.0', 8],
      ['169.254.0.0', 16],
      ['172.16.0.0', 12],
      ['192.0.0.0', 24],
      ['192.0.2.0', 24],
      ['192.168.0.0', 16],
      ['198.18.0.0', 15],
      ['198.51.100.0', 24],
      ['203.0.113.0', 24],
      ['224.0.0.0', 4],
      ['240.0.0.0', 4]
    ];
    for (const [base, prefix] of blockedRanges) {
      const baseInt = ipv4ToInt(base);
      if (baseInt !== null && inCidr4(ipInt, baseInt, prefix)) {
        return false;
      }
    }
    return true;
  }

  if (ipVersion === 6) {
    const bytes = expandIpv6ToBytes(zoneRemoved);
    if (!bytes) return false;

    const allZeroPrefix10 = bytes.slice(0, 10).every((b) => b === 0);
    // ::/128 Unspecified & ::1/128 Loopback
    if (allZeroPrefix10 && bytes[10] === 0 && bytes[11] === 0) {
      if (bytes[12] === 0 && bytes[13] === 0 && bytes[14] === 0 && (bytes[15] === 0 || bytes[15] === 1)) {
        return false;
      }
      // Deprecated ::/96 IPv4-compatible IPv6
      const embeddedV4 = `${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`;
      return isPublicIpAddress(embeddedV4);
    }

    // ::ffff:0:0/96 IPv4-mapped IPv6
    if (allZeroPrefix10 && bytes[10] === 0xff && bytes[11] === 0xff) {
      const embeddedV4 = `${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`;
      return isPublicIpAddress(embeddedV4);
    }

    // 64:ff9b::/96 & 64:ff9b:1::/48 NAT64 prefixes
    if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b) {
      return false;
    }
    // 100::/64 Discard-Only prefix
    if (bytes[0] === 0x01 && bytes[1] === 0x00 && bytes.slice(2, 8).every((b) => b === 0)) {
      return false;
    }
    // 2001::/32 Teredo, 2001:2::/48 Benchmarking, 2001:db8::/32 Documentation
    if (bytes[0] === 0x20 && bytes[1] === 0x01) {
      if (bytes[2] === 0x00 && bytes[3] === 0x00) return false;
      if (bytes[2] === 0x00 && bytes[3] === 0x02 && bytes[4] === 0x00 && bytes[5] === 0x00) return false;
      if (bytes[2] === 0x0d && bytes[3] === 0xb8) return false;
    }
    // 2002::/16 Deprecated 6to4 tunnel addresses (can encapsulate internal IPv4 targets)
    if (bytes[0] === 0x20 && bytes[1] === 0x02) {
      return false;
    }
    // fc00::/7 Unique Local Addresses
    if ((bytes[0] & 0xfe) === 0xfc) return false;
    // fe80::/10 Link-Local
    if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return false;
    // fec0::/10 Deprecated Site-Local
    if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0xc0) return false;
    // ff00::/8 Multicast
    if (bytes[0] === 0xff) return false;

    return true;
  }

  return false;
}

async function validateExternalHttpTarget(
  rawUrl: string,
  dnsLookup: (hostname: string) => Promise<Array<{ address: string; family: number }>>
): Promise<
  | { valid: true; url: URL; resolvedIp: string; family: 4 | 6 }
  | { valid: false; reason: string; ssrfBlocked: boolean }
> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: 'Invalid URL syntax.', ssrfBlocked: false };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      reason: `Unsupported URL protocol "${parsed.protocol}"; only http and https are permitted.`,
      ssrfBlocked: true
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      reason: 'Embedded credentials in demo URLs are rejected for security.',
      ssrfBlocked: true
    };
  }

  if (!ALLOWED_PORTS.has(parsed.port)) {
    return {
      valid: false,
      reason: `Non-standard port "${parsed.port}" is blocked by demo probe SSRF policy.`,
      ssrfBlocked: true
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa')
  ) {
    return {
      valid: false,
      reason: `Target host "${host || 'empty'}" is blocked by SSRF policy.`,
      ssrfBlocked: true
    };
  }

  const literalFamily = isIP(host);
  if (literalFamily === 4 || literalFamily === 6) {
    if (!isPublicIpAddress(host)) {
      return {
        valid: false,
        reason: `Private, loopback, or link-local IP "${host}" is blocked by SSRF policy.`,
        ssrfBlocked: true
      };
    }
    return { valid: true, url: parsed, resolvedIp: host, family: literalFamily };
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dnsLookup(host);
  } catch {
    return {
      valid: false,
      reason: `DNS resolution failed for "${host}".`,
      ssrfBlocked: false
    };
  }

  if (!resolved || resolved.length === 0) {
    return {
      valid: false,
      reason: `No DNS records found for "${host}".`,
      ssrfBlocked: false
    };
  }

  for (const record of resolved) {
    if (!isPublicIpAddress(record.address)) {
      return {
        valid: false,
        reason: `Host "${host}" resolved to non-public IP "${record.address}" and was blocked by SSRF policy.`,
        ssrfBlocked: true
      };
    }
  }

  const primary = resolved[0];
  const family: 4 | 6 = primary.family === 6 || isIP(primary.address) === 6 ? 6 : 4;
  return { valid: true, url: parsed, resolvedIp: primary.address, family };
}

function defaultDnsLookup(hostname: string): Promise<Array<{ address: string; family: number }>> {
  return lookup(hostname, { all: true });
}

function scrubControlAndTokens(text: string): string {
  return text
    .replace(/\b(?:AIza|AKIA|ASIA|ghp_|github_pat_|sk-)[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_SECRET]')
    .replace(/\s+/g, ' ')
    .trim();
}

async function readStreamWithByteLimit(res: Response, maxBodyBytes: number): Promise<string> {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text();
    return Buffer.from(text, 'utf8').subarray(0, maxBodyBytes).toString('utf8');
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (totalBytes < maxBodyBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const remaining = maxBodyBytes - totalBytes;
      if (value.byteLength >= remaining) {
        chunks.push(value.subarray(0, remaining));
        totalBytes += remaining;
        await reader.cancel().catch(() => {});
        break;
      }

      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, totalBytes).toString('utf8');
}

function executePinnedNativeHttpRequest(params: {
  url: URL;
  resolvedIp: string;
  family: 4 | 6;
  maxBodyBytes: number;
  signal: AbortSignal;
}): Promise<ProbeHttpTransportResult> {
  const { url, resolvedIp, family, maxBodyBytes, signal } = params;
  const isHttps = url.protocol === 'https:';
  const targetHost = url.hostname.replace(/^\[|\]$/g, '');

  return new Promise((resolve, reject) => {
    let settled = false;
    const finishResolve = (val: ProbeHttpTransportResult) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      resolve(val);
    };
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      reject(err);
    };

    const transport = isHttps ? https : http;
    const defaultPort = isHttps ? 443 : 80;
    const requestOptions: https.RequestOptions = {
      protocol: url.protocol,
      hostname: targetHost,
      port: url.port ? Number(url.port) : defaultPort,
      path: `${url.pathname || '/'}${url.search || ''}`,
      method: 'GET',
      headers: {
        Host: url.host,
        'User-Agent': 'HackMind-AI-DemoProbe/1.0 (read-only)',
        Accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.1'
      },
      // Pin socket IP directly while preserving real hostname + SNI for TLS certificate validation
      lookup: ((_hostname, opts, cb) => {
        if (opts && typeof opts === 'object' && opts.all) {
          cb(null, [{ address: resolvedIp, family }]);
          return;
        }
        cb(null, resolvedIp, family);
      }) as http.RequestOptions['lookup'],
      ...(isHttps
        ? {
            servername: isIP(targetHost) === 0 ? targetHost : undefined,
            rejectUnauthorized: true
          }
        : {})
    };

    const req = transport.request(requestOptions, (res) => {
      const normalizedHeaders: Record<string, string | undefined> = {};
      for (const [k, v] of Object.entries(res.headers)) {
        if (typeof v === 'string') {
          normalizedHeaders[k.toLowerCase()] = v;
        } else if (Array.isArray(v) && v.length > 0) {
          normalizedHeaders[k.toLowerCase()] = v.join(', ');
        }
      }

      const status = res.statusCode ?? 0;
      const chunks: Buffer[] = [];
      let receivedBytes = 0;
      let truncated = false;

      if (status >= 300 && status < 400) {
        res.destroy();
        finishResolve({
          status,
          headers: normalizedHeaders,
          url: url.toString(),
          bodyText: ''
        });
        return;
      }

      res.on('data', (chunk: Buffer) => {
        if (truncated) return;
        const remaining = maxBodyBytes - receivedBytes;
        if (chunk.length >= remaining) {
          chunks.push(chunk.subarray(0, remaining));
          receivedBytes += remaining;
          truncated = true;
          res.destroy();
          req.destroy();
          finishResolve({
            status,
            headers: normalizedHeaders,
            url: url.toString(),
            bodyText: Buffer.concat(chunks, receivedBytes).toString('utf8')
          });
          return;
        }
        chunks.push(chunk);
        receivedBytes += chunk.length;
      });

      res.on('end', () => {
        finishResolve({
          status,
          headers: normalizedHeaders,
          url: url.toString(),
          bodyText: Buffer.concat(chunks, receivedBytes).toString('utf8')
        });
      });

      res.on('error', (err) => {
        if (truncated) {
          finishResolve({
            status,
            headers: normalizedHeaders,
            url: url.toString(),
            bodyText: Buffer.concat(chunks, receivedBytes).toString('utf8')
          });
          return;
        }
        finishReject(err);
      });
    });

    const onAbort = () => {
      const abortErr = new Error('Server probe request aborted due to timeout.');
      abortErr.name = 'AbortError';
      req.destroy(abortErr);
      finishReject(abortErr);
    };

    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });

    req.on('error', (err) => {
      finishReject(err);
    });
    req.end();
  });
}

export async function probePublicDemoFromServer(
  rawUrl: string,
  deps?: ServerProbeDependencies
): Promise<ServerDemoProbeResponse> {
  const checkedAt = new Date().toISOString();
  const trimmed = (rawUrl || '').trim();
  const dnsLookup = deps?.dnsLookup ?? defaultDnsLookup;
  const customFetch = deps?.fetchFn;
  const timeoutMs = deps?.timeoutMs ?? 5_500;
  const maxRedirects = deps?.maxRedirects ?? 3;
  const maxBodyBytes = deps?.maxBodyBytes ?? 65_536;

  const baseBlocked = (
    reason: string,
    opts?: { ssrfBlocked?: boolean; status?: 'BLOCKED' | 'CONTRADICTED'; httpStatus?: number | null }
  ): ServerDemoProbeResponse => ({
    ok: false,
    demoUrl: trimmed,
    checkedAt,
    reachable: false,
    httpStatus: opts?.httpStatus ?? null,
    finalUrl: null,
    contentType: null,
    title: null,
    hasCrashBanner: false,
    requiresAuth: false,
    blockedReason: reason,
    ssrfBlocked: Boolean(opts?.ssrfBlocked),
    redirectCount: 0,
    probeMethod: 'server_http_probe',
    manualVerificationRequired: true,
    checkedAspects: ['Server-side read-only HTTP probe URL validation'],
    blockedAspects: [
      reason,
      'Interactive UI flows, JavaScript rendering, and authentication flows require manual judge verification.'
    ],
    status: opts?.status ?? 'BLOCKED',
    summary: reason
  });

  if (!trimmed) {
    return baseBlocked('No demo URL provided.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let currentUrl = trimmed;
    let redirectCount = 0;

    while (redirectCount <= maxRedirects) {
      const check = await validateExternalHttpTarget(currentUrl, dnsLookup);
      if (!check.valid) {
        return baseBlocked(check.reason, {
          ssrfBlocked: check.ssrfBlocked,
          status: 'BLOCKED'
        });
      }

      let httpResult: ProbeHttpTransportResult;
      if (customFetch) {
        const res = await customFetch(check.url.toString(), {
          method: 'GET',
          redirect: 'manual',
          credentials: 'omit',
          headers: {
            Host: check.url.host,
            'x-hackmind-pinned-ip': check.resolvedIp,
            'user-agent': 'HackMind-AI-DemoProbe/1.0 (read-only)',
            accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.1'
          },
          signal: controller.signal
        });
        const hdrs: Record<string, string | undefined> = {
          location: res.headers.get('location') ?? undefined,
          'content-type': res.headers.get('content-type') ?? undefined
        };
        const isRedirect = res.status >= 300 && res.status < 400;
        const bodyText =
          !isRedirect && res.ok ? await readStreamWithByteLimit(res, maxBodyBytes) : '';
        httpResult = {
          status: res.status,
          headers: hdrs,
          url: res.url || check.url.toString(),
          bodyText
        };
      } else {
        httpResult = await executePinnedNativeHttpRequest({
          url: check.url,
          resolvedIp: check.resolvedIp,
          family: check.family,
          maxBodyBytes,
          signal: controller.signal
        });
      }

      if (httpResult.status >= 300 && httpResult.status < 400) {
        const location = httpResult.headers.location;
        if (!location) {
          return {
            ...baseBlocked(`HTTP ${httpResult.status} redirect without Location header.`, {
              httpStatus: httpResult.status
            }),
            redirectCount
          };
        }
        if (redirectCount >= maxRedirects) {
          return {
            ...baseBlocked(`Exceeded maximum redirect limit (${maxRedirects}).`, {
              httpStatus: httpResult.status
            }),
            redirectCount
          };
        }

        let nextUrlObj: URL;
        try {
          nextUrlObj = new URL(location, check.url);
        } catch {
          return {
            ...baseBlocked('Malformed redirect Location header.', { httpStatus: httpResult.status }),
            redirectCount
          };
        }

        // Re-validate redirect target BEFORE inspecting auth/login heuristics
        const redirectTargetCheck = await validateExternalHttpTarget(nextUrlObj.toString(), dnsLookup);
        if (!redirectTargetCheck.valid) {
          return {
            ...baseBlocked(redirectTargetCheck.reason, {
              ssrfBlocked: redirectTargetCheck.ssrfBlocked,
              httpStatus: httpResult.status
            }),
            redirectCount
          };
        }

        // Detect login/OAuth gate redirects cleanly without bypassing authentication
        const lowerRedirect = nextUrlObj.pathname.toLowerCase();
        if (
          /(\/login|\/signin|\/sign-in|\/auth\/|\/oauth|accounts\.google\.com)/.test(lowerRedirect) ||
          /accounts\.google\.com|login\.microsoftonline\.com|auth0\.com/.test(
            nextUrlObj.hostname.toLowerCase()
          )
        ) {
          return {
            ok: true,
            demoUrl: trimmed,
            checkedAt,
            reachable: true,
            httpStatus: httpResult.status,
            finalUrl: nextUrlObj.toString(),
            contentType: httpResult.headers['content-type'] ?? null,
            title: null,
            hasCrashBanner: false,
            requiresAuth: true,
            blockedReason: 'Live demo redirects to an authentication/login wall.',
            ssrfBlocked: false,
            redirectCount: redirectCount + 1,
            probeMethod: 'server_http_probe',
            manualVerificationRequired: true,
            checkedAspects: [
              `Server HTTP GET returned redirect (${httpResult.status}) toward ${nextUrlObj.hostname}`
            ],
            blockedAspects: [
              'Demo requires user login; unauthenticated server probe never bypasses authentication. Judge must verify authenticated flows manually.'
            ],
            status: 'BLOCKED',
            summary: `Server HTTP probe observed redirect (${httpResult.status}) to a login/auth endpoint (${nextUrlObj.hostname}); manual judge verification is required.`
          };
        }

        currentUrl = nextUrlObj.toString();
        redirectCount += 1;
        continue;
      }

      const contentType = httpResult.headers['content-type'] ?? null;
      const finalUrl = httpResult.url || check.url.toString();

      if (httpResult.status === 401 || httpResult.status === 403) {
        return {
          ok: true,
          demoUrl: trimmed,
          checkedAt,
          reachable: true,
          httpStatus: httpResult.status,
          finalUrl,
          contentType,
          title: null,
          hasCrashBanner: false,
          requiresAuth: true,
          blockedReason: `HTTP ${httpResult.status} authentication or access restriction.`,
          ssrfBlocked: false,
          redirectCount,
          probeMethod: 'server_http_probe',
          manualVerificationRequired: true,
          checkedAspects: [`Server HTTP GET returned ${httpResult.status}`],
          blockedAspects: [
            'Protected demo endpoint requires authentication or authorization; manual judge verification is required.'
          ],
          status: 'BLOCKED',
          summary: `Server HTTP probe returned HTTP ${httpResult.status} (access/auth restricted); interactive flows remain BLOCKED without manual verification.`
        };
      }

      if (httpResult.status < 200 || httpResult.status >= 300) {
        return {
          ok: true,
          demoUrl: trimmed,
          checkedAt,
          reachable: false,
          httpStatus: httpResult.status,
          finalUrl,
          contentType,
          title: null,
          hasCrashBanner: false,
          requiresAuth: false,
          blockedReason: `Demo endpoint returned non-2xx HTTP ${httpResult.status}.`,
          ssrfBlocked: false,
          redirectCount,
          probeMethod: 'server_http_probe',
          manualVerificationRequired: true,
          checkedAspects: [`Server HTTP GET returned ${httpResult.status}`],
          blockedAspects: [
            `Demo endpoint returned HTTP ${httpResult.status}; availability claim contradicted by server probe.`
          ],
          status: 'CONTRADICTED',
          summary: `Server HTTP probe returned HTTP ${httpResult.status} for ${finalUrl}; availability contradicted.`
        };
      }

      const rawBody = httpResult.bodyText;
      const titleMatch = rawBody.match(/<title[^>]*>([^<]{1,140})<\/title>/i);
      const title = titleMatch?.[1] ? scrubControlAndTokens(titleMatch[1]) : null;
      const hasCrashBanner =
        /(Application error|500 Internal Server Error|__next_error__|Module not found)/i.test(
          rawBody
        );

      if (hasCrashBanner) {
        return {
          ok: true,
          demoUrl: trimmed,
          checkedAt,
          reachable: true,
          httpStatus: httpResult.status,
          finalUrl,
          contentType,
          title,
          hasCrashBanner: true,
          requiresAuth: false,
          blockedReason: 'HTML response contains an application error banner.',
          ssrfBlocked: false,
          redirectCount,
          probeMethod: 'server_http_probe',
          manualVerificationRequired: true,
          checkedAspects: [
            `Server HTTP GET returned ${httpResult.status} (${contentType || 'unknown content-type'})`,
            'Scanned HTML body for runtime error signatures'
          ],
          blockedAspects: [
            'Initial HTML shows an application crash banner; manual browser inspection required.'
          ],
          status: 'CONTRADICTED',
          summary: `Server HTTP probe returned HTTP ${httpResult.status} but detected an application error banner in HTML.`
        };
      }

      return {
        ok: true,
        demoUrl: trimmed,
        checkedAt,
        reachable: true,
        httpStatus: httpResult.status,
        finalUrl,
        contentType,
        title,
        hasCrashBanner: false,
        requiresAuth: false,
        blockedReason: null,
        ssrfBlocked: false,
        redirectCount,
        probeMethod: 'server_http_probe',
        manualVerificationRequired: true,
        checkedAspects: [
          `Server-side read-only HTTP GET returned ${httpResult.status} (${contentType || 'unknown content-type'})`,
          ...(redirectCount > 0 ? [`Followed ${redirectCount} validated HTTP redirect(s) to ${finalUrl}`] : []),
          ...(title ? [`HTML <title>: "${title}"`] : [])
        ],
        blockedAspects: [
          'Server HTTP probe verified network reachability only (not browser JS execution, auth flows, or end-to-end features). Manual judge verification in a browser is still required.'
        ],
        // Strictly never mark PRODUCTION_CONFIRMED from HTTP GET reachability
        status: 'UNVERIFIED',
        summary: `Server HTTP probe succeeded with HTTP ${httpResult.status} (reachability only${title ? `, title="${title}"` : ''}). Interactive flows remain UNVERIFIED and require manual browser verification.`
      };
    }

    return baseBlocked('Exceeded redirect limit.');
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      demoUrl: trimmed,
      checkedAt,
      reachable: false,
      httpStatus: null,
      finalUrl: null,
      contentType: null,
      title: null,
      hasCrashBanner: false,
      requiresAuth: false,
      blockedReason: isTimeout
        ? `Server HTTP probe timed out after ${Math.round(timeoutMs / 1000)}s.`
        : `Server HTTP probe network error (${msg}).`,
      ssrfBlocked: false,
      redirectCount: 0,
      probeMethod: 'server_http_probe',
      manualVerificationRequired: true,
      checkedAspects: ['Attempted server-side read-only HTTP GET probe'],
      blockedAspects: [
        isTimeout
          ? `Server probe timed out after ${Math.round(timeoutMs / 1000)}s; open demo URL manually in browser.`
          : `Network failure while probing demo URL (${msg}); open demo URL manually in browser.`
      ],
      status: 'BLOCKED',
      summary: isTimeout
        ? `Server HTTP probe timed out after ${Math.round(timeoutMs / 1000)}s (BLOCKED); manual judge verification required.`
        : `Server HTTP probe failed (${msg}); manual judge verification required.`
    };
  } finally {
    clearTimeout(timer);
  }
}
