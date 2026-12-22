import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const BASE_URL = (process.env['TEST_BASE_URL'] ?? 'http://127.0.0.1:3000').replace(/\/$/, '');

async function fetchWithTimeout(pathOrUrl: string, init: RequestInit = {}, timeoutMs = 15_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${BASE_URL}${pathOrUrl}`;
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

describe('Live HTTP integration checks', () => {
  it('GET /api/health returns 200 ok', async () => {
    const res = await fetchWithTimeout('/api/health');
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok?: boolean };
    assert.equal(body.ok, true);
  });

  it('unknown /api/* route returns JSON 404 instead of HTML', async () => {
    const res = await fetchWithTimeout('/api/does-not-exist-phase2');
    assert.equal(res.status, 404);
    assert.match(res.headers.get('content-type') ?? '', /application\/json/i);
    const body = (await res.json()) as { error?: string };
    assert.ok(body.error);
  });

  it('enforces 401 authentication on protected backend routes', async () => {
    const checks: Array<{ method: string; path: string; body?: string }> = [
      { method: 'GET', path: '/api/system/health' },
      { method: 'POST', path: '/api/system/health/test' },
      { method: 'GET', path: '/api/security/status' },
      { method: 'GET', path: '/api/orgs/bootstrap' },
      { method: 'GET', path: '/api/storage/files' },
      { method: 'GET', path: '/api/storage/health' },
      {
        method: 'POST',
        path: '/api/docs/analyze',
        body: JSON.stringify({ fileName: 'test.pdf', base64Data: 'JVBERi0xLjQK' }),
      },
      {
        method: 'POST',
        path: '/api/search/semantic',
        body: JSON.stringify({ query: 'hello', items: [] }),
      },
      {
        method: 'POST',
        path: '/api/search/ai-answer',
        body: JSON.stringify({ query: 'hello' }),
      },
    ];

    for (const check of checks) {
      const res = await fetchWithTimeout(check.path, {
        method: check.method,
        headers: check.body ? { 'Content-Type': 'application/json' } : undefined,
        body: check.body,
      });
      assert.equal(res.status, 401, `${check.method} ${check.path} should require auth`);
    }
  });

  it('detects embeddable vs frame-blocked websites and blocks SSRF targets', async () => {
    const okRes = await fetchWithTimeout(
      `/api/browser/check-embed?url=${encodeURIComponent('https://example.com/')}`,
    );
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as { embeddable?: boolean };
    assert.equal(okBody.embeddable, true);

    const googleRes = await fetchWithTimeout(
      `/api/browser/check-embed?url=${encodeURIComponent('https://www.google.com/')}`,
    );
    assert.equal(googleRes.status, 200);
    const googleBody = (await googleRes.json()) as { embeddable?: boolean; reason?: string };
    assert.equal(googleBody.embeddable, false);
    assert.ok(googleBody.reason);

    for (const blockedUrl of ['http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data/']) {
      const res = await fetchWithTimeout(
        `/api/browser/check-embed?url=${encodeURIComponent(blockedUrl)}`,
      );
      assert.equal(res.status, 403, `${blockedUrl} must be blocked`);
    }

    const badScheme = await fetchWithTimeout(
      `/api/browser/check-embed?url=${encodeURIComponent('javascript:alert(1)')}`,
    );
    assert.ok(badScheme.status === 400 || badScheme.status === 403);
  });

  it('fetches a real PDF through download proxy and blocks executables/loopback', async () => {
    const pdfUrl = 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf';
    const pdfRes = await fetchWithTimeout(
      `/api/browser/fetch-download?url=${encodeURIComponent(pdfUrl)}`,
    );
    assert.equal(pdfRes.status, 200);
    assert.match(pdfRes.headers.get('content-type') ?? '', /pdf/i);
    assert.equal(pdfRes.headers.get('accept-ranges'), 'bytes');
    const bytes = new Uint8Array(await pdfRes.arrayBuffer());
    assert.ok(bytes.byteLength > 1000, 'Downloaded PDF should contain real bytes');
    // Verify %PDF- magic bytes
    assert.equal(bytes[0], 0x25);
    assert.equal(bytes[1], 0x50);
    assert.equal(bytes[2], 0x44);
    assert.equal(bytes[3], 0x46);
    assert.equal(bytes[4], 0x2d);

    const exeRes = await fetchWithTimeout(
      `/api/browser/fetch-download?url=${encodeURIComponent('https://example.com/payload.exe')}`,
    );
    assert.equal(exeRes.status, 403);

    const ssrfRes = await fetchWithTimeout(
      `/api/browser/fetch-download?url=${encodeURIComponent('http://127.0.0.1:3000/api/health')}`,
    );
    assert.equal(ssrfRes.status, 403);

    const invalidRes = await fetchWithTimeout(
      `/api/browser/fetch-download?url=${encodeURIComponent('not-a-valid-url')}`,
    );
    assert.equal(invalidRes.status, 400);
  });

  it('GET /api/search/status returns honest provider status without leaking secrets', async () => {
    const res = await fetchWithTimeout('/api/search/status?validate=true');
    assert.equal(res.status, 200);
    const text = await res.text();
    const json = JSON.parse(text) as {
      configured?: boolean;
      validated?: boolean | null;
      envPresence?: Record<string, boolean>;
    };
    assert.equal(typeof json.configured, 'boolean');
    assert.ok(json.envPresence && typeof json.envPresence === 'object');
    // Ensure no raw API key values or bearer tokens appear in status payload
    assert.equal(/AIza[0-9A-Za-z\-_]{20,}/.test(text), false);
    assert.equal(/BSA[0-9A-Za-z\-_]{20,}/.test(text), false);
  });
});
