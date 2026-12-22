import dns from 'dns/promises';
import http from 'http';
import https from 'https';
import net from 'net';
import type { Request, Response } from 'express';
import { logStructured } from '../middleware/security.ts';
import {
  isDangerousFileExtension,
  isDownloadableUrl,
  parseEmbedPolicy,
  sanitizeDownloadFilename,
} from './browserHelpers.ts';

export function isPrivateIp(address: string): boolean {
  if (net.isIPv4(address)) {
    const parts = address.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    if (parts[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(address)) {
    const norm = address.toLowerCase();
    if (norm === '::1' || norm === '::') return true;
    if (
      norm.startsWith('fc') ||
      norm.startsWith('fd') ||
      norm.startsWith('fe80') ||
      norm.startsWith('ff')
    ) {
      return true;
    }
    if (norm.startsWith('::ffff:')) {
      return isPrivateIp(norm.slice('::ffff:'.length));
    }
    return false;
  }
  return true;
}

const ALLOWED_PROXY_PORTS = new Set([80, 443, 8080, 8443]);
const MAX_REDIRECT_HOPS = 3;
const HARD_CAP_BYTES = 25 * 1024 * 1024;
const DEFAULT_MAX_BYTES = 15 * 1024 * 1024;

export function isAllowedProxyPort(port: number): boolean {
  return Number.isInteger(port) && ALLOWED_PROXY_PORTS.has(port);
}

export function getConfiguredMaxDownloadBytes(): number {
  const raw = Number(process.env['BROWSER_MAX_DOWNLOAD_BYTES'] ?? DEFAULT_MAX_BYTES);
  if (!Number.isFinite(raw) || raw < 1024 * 1024) return DEFAULT_MAX_BYTES;
  return Math.min(HARD_CAP_BYTES, Math.floor(raw));
}

export function parseSafeRangeHeader(raw: string | undefined): string | null {
  if (!raw) return null;
  const match = /^bytes=(\d+)-(\d*)$/.exec(raw.trim());
  if (!match) return null;
  const start = Number(match[1]);
  if (!Number.isFinite(start) || start < 0) return null;
  if (match[2]) {
    const end = Number(match[2]);
    if (!Number.isFinite(end) || end < start) return null;
    return `bytes=${start}-${end}`;
  }
  return `bytes=${start}-`;
}

export function extractFilenameFromHeaders(
  contentDisposition: string | undefined,
  parsedUrl: URL,
): string {
  if (contentDisposition) {
    const utf8Match = /filename\*\s*=\s*UTF-8''([^;\r\n]+)/i.exec(contentDisposition);
    if (utf8Match?.[1]) {
      try {
        return sanitizeDownloadFilename(decodeURIComponent(utf8Match[1]));
      } catch {
        // fall through
      }
    }
    const plainMatch = /filename\s*=\s*"?([^";\r\n]+)"?/i.exec(contentDisposition);
    if (plainMatch?.[1]) {
      return sanitizeDownloadFilename(plainMatch[1]);
    }
  }
  const leaf = parsedUrl.pathname.split('/').filter(Boolean).pop() ?? '';
  if (leaf) {
    try {
      return sanitizeDownloadFilename(decodeURIComponent(leaf));
    } catch {
      return sanitizeDownloadFilename(leaf);
    }
  }
  const safeHost = parsedUrl.hostname.replace(/^www\./i, '').replace(/\./g, '_');
  return sanitizeDownloadFilename(`${safeHost}_download`, 'download');
}

interface ValidatedTarget {
  parsed: URL;
  hostname: string;
  resolvedIp: string;
  resolvedFamily: number;
  isHttps: boolean;
  port: number;
}

async function validateAndResolveTarget(
  rawUrl: string,
): Promise<{ ok: true; target: ValidatedTarget } | { ok: false; status: number; error: string }> {
  if (!rawUrl || rawUrl.length > 2048) {
    return { ok: false, status: 400, error: 'Missing or invalid download URL.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, status: 400, error: 'Invalid URL format.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, status: 400, error: 'Only http and https URLs are supported.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, status: 400, error: 'URLs with embedded credentials are blocked.' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal'
  ) {
    return { ok: false, status: 403, error: 'Local and internal network URLs are blocked.' };
  }

  const isHttps = parsed.protocol === 'https:';
  const port = parsed.port ? Number(parsed.port) : isHttps ? 443 : 80;
  if (!isAllowedProxyPort(port)) {
    return {
      ok: false,
      status: 403,
      error: 'Only standard web ports (80, 443, 8080, 8443) are allowed.',
    };
  }

  const leafName = parsed.pathname.split('/').pop() ?? '';
  if (isDangerousFileExtension(leafName)) {
    return { ok: false, status: 403, error: 'Executable file downloads are blocked.' };
  }

  try {
    if (net.isIP(hostname)) {
      if (isPrivateIp(hostname)) {
        return { ok: false, status: 403, error: 'Restricted IP address blocked.' };
      }
      return {
        ok: true,
        target: {
          parsed,
          hostname,
          resolvedIp: hostname,
          resolvedFamily: net.isIP(hostname),
          isHttps,
          port,
        },
      };
    }
    const lookup = await dns.lookup(hostname, { all: true });
    if (!lookup.length || lookup.some((entry) => isPrivateIp(entry.address))) {
      return {
        ok: false,
        status: 403,
        error: 'Target host resolved to a restricted network address.',
      };
    }
    return {
      ok: true,
      target: {
        parsed,
        hostname,
        resolvedIp: lookup[0].address,
        resolvedFamily: lookup[0].family,
        isHttps,
        port,
      },
    };
  } catch {
    return { ok: false, status: 400, error: 'Could not resolve target hostname.' };
  }
}

/**
 * Hardened download proxy pinned to validated resolved IP addresses
 * to prevent DNS rebinding, SSRF, and requests to private or non-web endpoints.
 * Safely follows up to 3 redirects (re-validating every hop) and supports Range resume.
 */
export async function handleHardenedDownloadProxy(
  req: Request,
  res: Response,
): Promise<void> {
  const rawUrl = String(req.query['url'] ?? '').trim();
  const maxBytes = getConfiguredMaxDownloadBytes();
  const maxMbLabel = Math.round(maxBytes / (1024 * 1024));
  const safeRange = parseSafeRangeHeader(
    typeof req.headers['range'] === 'string' ? req.headers['range'] : undefined,
  );

  let clientClosed = false;
  let activeProxyReq: http.ClientRequest | null = null;

  req.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
      activeProxyReq?.destroy();
    }
  });

  const executeHop = async (urlToFetch: string, hopsLeft: number): Promise<void> => {
    const validated = await validateAndResolveTarget(urlToFetch);
    if (!validated.ok) {
      if (!res.headersSent) {
        res.status(validated.status).json({ error: validated.error });
      }
      return;
    }

    const { parsed, hostname, resolvedIp, resolvedFamily, isHttps, port } = validated.target;
    const client = isHttps ? https : http;
    const reqHeaders: Record<string, string> = {
      Host: parsed.host,
      'User-Agent': 'SHADOW-LEGION-OS-Downloader/3.0',
      Accept: '*/*',
    };
    if (safeRange) {
      reqHeaders['Range'] = safeRange;
    }

    const proxyReq = client.request(
      {
        host: resolvedIp,
        family: resolvedFamily,
        port,
        method: 'GET',
        path: `${parsed.pathname}${parsed.search}`,
        servername: isHttps ? hostname : undefined,
        agent: false,
        timeout: 18_000,
        headers: reqHeaders,
      },
      (upstream) => {
        const status = upstream.statusCode ?? 502;
        if (status >= 300 && status < 400) {
          const location = upstream.headers['location'];
          upstream.resume();
          if (!location || hopsLeft <= 0) {
            if (!res.headersSent) {
              res.status(400).json({
                error: 'Too many redirects or missing redirect target. Open the link directly in your external browser.',
              });
            }
            return;
          }
          let nextUrl: string;
          try {
            nextUrl = new URL(location, parsed).toString();
          } catch {
            if (!res.headersSent) {
              res.status(400).json({ error: 'Invalid redirect URL from remote server.' });
            }
            return;
          }
          void executeHop(nextUrl, hopsLeft - 1);
          return;
        }

        if (status < 200 || status >= 300) {
          upstream.resume();
          if (!res.headersSent) {
            const msg =
              status === 401 || status === 403
                ? `Remote server denied access (HTTP ${status}). This file may require login or restrict automated downloads.`
                : status === 404
                  ? 'File not found on remote server (HTTP 404).'
                  : `Remote server returned status ${status}.`;
            res.status(status).json({ error: msg });
          }
          return;
        }

        const contentLength = Number(upstream.headers['content-length'] ?? 0);
        if (contentLength > maxBytes) {
          upstream.destroy();
          if (!res.headersSent) {
            res.status(413).json({
              error: `File exceeds the ${maxMbLabel} MB in-app download limit. Use your external browser.`,
            });
          }
          return;
        }

        const rawContentType = String(upstream.headers['content-type'] || 'application/octet-stream')
          .replace(/[\r\n]/g, '')
          .slice(0, 120);
        const filename = extractFilenameFromHeaders(
          typeof upstream.headers['content-disposition'] === 'string'
            ? upstream.headers['content-disposition']
            : undefined,
          parsed,
        );
        const hasExplicitName =
          Boolean(upstream.headers['content-disposition']) ||
          parsed.pathname.split('/').filter(Boolean).length > 0;
        if (hasExplicitName && isDangerousFileExtension(filename)) {
          upstream.destroy();
          if (!res.headersSent) {
            res.status(403).json({ error: 'Executable file downloads are blocked.' });
          }
          return;
        }

        const acceptRanges = String(upstream.headers['accept-ranges'] ?? '').toLowerCase();
        const contentRange = upstream.headers['content-range'];

        if (status === 206) {
          res.status(206);
        }
        res.setHeader('Content-Type', rawContentType);
        if (contentLength > 0) {
          res.setHeader('Content-Length', String(contentLength));
        }
        if (acceptRanges === 'bytes') {
          res.setHeader('Accept-Ranges', 'bytes');
        }
        if (typeof contentRange === 'string' && /^bytes \d+-\d+\/(\d+|\*)$/.test(contentRange)) {
          res.setHeader('Content-Range', contentRange);
        }
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Download-Filename', encodeURIComponent(filename));
        res.setHeader('X-Download-Max-Bytes', String(maxBytes));
        res.setHeader(
          'Access-Control-Expose-Headers',
          'Content-Length, Content-Range, Accept-Ranges, X-Download-Filename, X-Download-Max-Bytes',
        );
        res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/"/g, '_')}"`);

        let total = 0;
        upstream.on('data', (chunk: Buffer) => {
          total += chunk.byteLength;
          if (total > maxBytes) {
            upstream.destroy();
            res.destroy();
            return;
          }
          res.write(chunk);
        });
        upstream.on('end', () => res.end());
        upstream.on('error', (err) => {
          logStructured('warn', 'download_proxy_stream_error', {
            host: hostname,
            error: err.message,
          });
          if (!res.headersSent) {
            res.status(502).json({ error: 'Upstream download stream failed.' });
          } else {
            res.end();
          }
        });
      },
    );

    activeProxyReq = proxyReq;
    proxyReq.on('timeout', () => {
      proxyReq.destroy(new Error('Upstream timeout'));
    });
    proxyReq.on('error', (err) => {
      if (clientClosed) return;
      logStructured('warn', 'download_proxy_error', {
        host: hostname,
        error: err.message,
      });
      if (!res.headersSent) {
        res.status(502).json({
          error: 'Could not download from that URL (network blocked or timed out).',
        });
      }
    });
    proxyReq.end();
  };

  await executeHop(rawUrl, MAX_REDIRECT_HOPS);
}

/**
 * Hardened server-side embeddability probe.
 * Sends a lightweight HEAD request (fallback to aborted GET on 405) using the
 * same IP-pinned SSRF protections as the download proxy and inspects the actual
 * X-Frame-Options and Content-Security-Policy frame-ancestors headers.
 */
export async function handleCheckEmbed(req: Request, res: Response): Promise<void> {
  const rawUrl = String(req.query['url'] ?? '').trim();
  const checked = new Set<string>();

  const probe = async (
    urlToCheck: string,
    method: 'HEAD' | 'GET',
    hopsLeft: number,
  ): Promise<void> => {
    const validated = await validateAndResolveTarget(urlToCheck);
    if (!validated.ok) {
      res.status(validated.status).json({
        url: rawUrl,
        embeddable: false,
        reason: validated.error,
      });
      return;
    }

    const { parsed, hostname, resolvedIp, resolvedFamily, isHttps, port } = validated.target;
    const key = parsed.toString();
    if (checked.has(key) && method === 'HEAD') {
      res.json({ url: rawUrl, finalUrl: key, embeddable: true, isDownloadable: isDownloadableUrl(key) });
      return;
    }
    checked.add(key);

    const client = isHttps ? https : http;
    const probeReq = client.request(
      {
        host: resolvedIp,
        family: resolvedFamily,
        port,
        method,
        path: `${parsed.pathname}${parsed.search}`,
        servername: isHttps ? hostname : undefined,
        agent: false,
        timeout: 6_000,
        headers: {
          Host: parsed.host,
          'User-Agent': 'SHADOW-LEGION-OS-EmbedCheck/1.0',
          Accept: 'text/html,*/*;q=0.5',
        },
      },
      (upstream) => {
        const status = upstream.statusCode ?? 0;
        const location = upstream.headers['location'];
        upstream.destroy();

        if (status >= 300 && status < 400 && location && hopsLeft > 0) {
          let nextUrl: string;
          try {
            nextUrl = new URL(location, parsed).toString();
          } catch {
            res.json({
              url: rawUrl,
              finalUrl: key,
              embeddable: false,
              reason: 'Invalid redirect target returned by remote server.',
            });
            return;
          }
          void probe(nextUrl, 'HEAD', hopsLeft - 1);
          return;
        }

        if (method === 'HEAD' && (status === 405 || status === 403 || status === 501)) {
          void probe(key, 'GET', hopsLeft);
          return;
        }

        const policy = parseEmbedPolicy({
          xFrameOptions: upstream.headers['x-frame-options'],
          csp: upstream.headers['content-security-policy'],
        });
        const contentType = String(upstream.headers['content-type'] ?? '').slice(0, 120);
        res.json({
          url: rawUrl,
          finalUrl: key,
          statusCode: status || undefined,
          contentType: contentType || undefined,
          xFrameOptions: upstream.headers['x-frame-options'] || undefined,
          embeddable: policy.embeddable,
          reason: policy.reason,
          isDownloadable: isDownloadableUrl(key),
        });
      },
    );

    probeReq.on('timeout', () => {
      probeReq.destroy(new Error('Embed probe timed out'));
    });
    probeReq.on('error', () => {
      if (!res.headersSent) {
        res.json({
          url: rawUrl,
          finalUrl: key,
          embeddable: true,
          reason: 'Could not verify framing headers; site may still block embedding.',
          isDownloadable: isDownloadableUrl(key),
        });
      }
    });
    probeReq.end();
  };

  await probe(rawUrl, 'HEAD', MAX_REDIRECT_HOPS);
}
