import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildExternalSearchUrls,
  buildInternalSearchUrl,
  detectBrowserInput,
  detectDuplicateDownload,
  filterVerifiedCitations,
  isDangerousFileExtension,
  isDownloadableUrl,
  isHinglishLikely,
  isLikelyBlockedEmbed,
  isSafeHttpUrl,
  normalizeSearchQuery,
  parseEmbedPolicy,
  parseInternalSearchUrl,
  sanitizeDownloadFilename,
  SEARCH_CATEGORIES,
} from '../src/lib/browserHelpers.ts';
import {
  extractFilenameFromHeaders,
  isAllowedProxyPort,
  isPrivateIp,
  parseSafeRangeHeader,
} from '../src/lib/downloadProxy.ts';
import {
  cleanEnvSecret,
  getSearchProviderStatus,
  parseSmartSearchAiResponse,
  resetSearchValidationCache,
  runWebSearch,
} from '../src/lib/searchProvider.ts';

test('detectBrowserInput handles home, URLs, domains, searches, and blocks unsafe schemes', () => {
  assert.equal(detectBrowserInput('').kind, 'home');
  assert.equal(detectBrowserInput('shadow://home').kind, 'home');

  const domain = detectBrowserInput('wikipedia.org');
  assert.equal(domain.kind, 'url');
  assert.equal(domain.url, 'https://wikipedia.org/');

  const fullUrl = detectBrowserInput('https://developer.mozilla.org/en-US/docs/Web');
  assert.equal(fullUrl.kind, 'url');
  assert.equal(fullUrl.title, 'developer.mozilla.org');

  const query = detectBrowserInput('react server components tutorial');
  assert.equal(query.kind, 'search');
  assert.equal(query.query, 'react server components tutorial');
  assert.ok(query.url.startsWith('shadow://search?'));

  for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'vbscript:msgbox(1)']) {
    const res = detectBrowserInput(bad);
    assert.equal(res.kind, 'blocked', `Expected ${bad} to be blocked`);
  }
});

test('internal search URL round-trips query, category, and mode accurately', () => {
  const url = buildInternalSearchUrl('UPI autopay kaise kaam karta hai', 'documents', 'ai');
  const parsed = parseInternalSearchUrl(url);
  assert.deepEqual(parsed, {
    query: 'UPI autopay kaise kaam karta hai',
    category: 'documents',
    mode: 'ai',
  });
});

test('isHinglishLikely identifies Hinglish vs pure English queries', () => {
  assert.equal(isHinglishLikely('UPI autopay kaise kaam karta hai'), true);
  assert.equal(isHinglishLikely('best laptop kya hai coding ke liye'), true);
  assert.equal(isHinglishLikely('typescript generics tutorial'), false);
  assert.equal(isHinglishLikely('quarterly revenue forecast template'), false);
});

test('isLikelyBlockedEmbed flags known X-Frame-Options sites honestly', () => {
  assert.equal(isLikelyBlockedEmbed('https://www.google.com/search?q=test'), true);
  assert.equal(isLikelyBlockedEmbed('https://github.com/facebook/react'), true);
  assert.equal(isLikelyBlockedEmbed('https://www.youtube.com/watch?v=abc'), true);
  assert.equal(isLikelyBlockedEmbed('https://x.com/home'), true);
  assert.equal(isLikelyBlockedEmbed('https://example.org/docs/guide.html'), false);
});

test('downloadable URL and executable extension filtering works safely', () => {
  assert.equal(isDownloadableUrl('https://example.org/files/report.pdf'), true);
  assert.equal(isDownloadableUrl('https://example.org/assets/photo.png'), true);
  assert.equal(isDownloadableUrl('https://example.org/archive/bundle.zip'), true);
  assert.equal(isDownloadableUrl('https://example.org/bin/setup.exe'), false);
  assert.equal(isDownloadableUrl('https://example.org/bin/run.sh'), false);
  assert.equal(isDangerousFileExtension('payload.msi'), true);
  assert.equal(isDangerousFileExtension('invoice.pdf'), false);
  assert.equal(isSafeHttpUrl('javascript:void(0)'), false);
  assert.equal(isSafeHttpUrl('https://example.org/a.pdf'), true);
});

test('sanitizeDownloadFilename strips traversal, CRLF, and reserved chars', () => {
  assert.equal(sanitizeDownloadFilename('../../etc/passwd\r\n.txt'), 'etc_passwd.txt');
  assert.equal(sanitizeDownloadFilename('Q4:Report*2026?.pdf'), 'Q4_Report_2026_.pdf');
  const veryLong = `${'a'.repeat(180)}.pdf`;
  const sanitized = sanitizeDownloadFilename(veryLong);
  assert.ok(sanitized.length <= 140);
  assert.ok(sanitized.endsWith('.pdf'));
});

test('buildExternalSearchUrls generates real verified URLs for every category', () => {
  for (const cat of SEARCH_CATEGORIES) {
    const links = buildExternalSearchUrls('TypeScript guide', cat.id);
    assert.ok(links.length >= 2, `Category ${cat.id} should provide real fallback links`);
    for (const link of links) {
      assert.equal(isSafeHttpUrl(link.url), true, `Invalid fallback URL for ${cat.id}: ${link.url}`);
    }
  }
  const pdfLinks = buildExternalSearchUrls('neural networks', 'documents');
  assert.ok(pdfLinks.some((l) => l.url.includes('filetype%3Apdf')));
});

test('unconfigured search provider returns honest fallback with zero fake results', async () => {
  const prevGoogleKey = process.env['GOOGLE_SEARCH_API_KEY'];
  const prevGoogleCx = process.env['GOOGLE_SEARCH_CX'];
  const prevBrave = process.env['BRAVE_SEARCH_API_KEY'];
  delete process.env['GOOGLE_SEARCH_API_KEY'];
  delete process.env['GOOGLE_SEARCH_CX'];
  delete process.env['BRAVE_SEARCH_API_KEY'];

  try {
    const status = getSearchProviderStatus();
    assert.equal(status.configured, false);
    assert.equal(status.provider, 'none');

    const res = await runWebSearch({
      query: 'TypeScript documentation',
      category: 'all',
      page: 1,
      limit: 10,
    });
    assert.equal(res.configured, false);
    assert.equal(res.results.length, 0);
    assert.ok(res.fallbackUrls.length >= 2);
    assert.ok(res.notice && res.notice.length > 20);
  } finally {
    if (prevGoogleKey !== undefined) process.env['GOOGLE_SEARCH_API_KEY'] = prevGoogleKey;
    if (prevGoogleCx !== undefined) process.env['GOOGLE_SEARCH_CX'] = prevGoogleCx;
    if (prevBrave !== undefined) process.env['BRAVE_SEARCH_API_KEY'] = prevBrave;
  }
});

test('filterVerifiedCitations strips fake/unsafe URLs and deduplicates', () => {
  const filtered = filterVerifiedCitations([
    { url: 'javascript:alert(1)', title: 'Bad' },
    { url: 'https://developer.mozilla.org/en-US/docs', title: 'MDN' },
    { url: 'https://developer.mozilla.org/en-US/docs#section', title: 'MDN Dup' },
    { url: 'https://unverified.example.com/fake', title: 'Unverified' },
  ], new Set(['https://developer.mozilla.org/en-US/docs']));

  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].title, 'MDN');
  assert.equal(filtered[0].siteName, 'developer.mozilla.org');
});

test('parseSmartSearchAiResponse separates facts, explanation, and queries cleanly', () => {
  const parsed = parseSmartSearchAiResponse({
    query: 'UPI autopay kaise kaam karta hai',
    rawText: [
      '## Direct Answer',
      'UPI AutoPay recurring payments ko automatically process karta hai.',
      '## Verified Source Facts',
      '- Supported by NPCI across major Indian banks.',
      '- Mandates can be paused or revoked inside your UPI app.',
      '## AI Explanation',
      'Ye OTT subscriptions aur utility bills ke liye convenient hai.',
      '## Suggested Queries',
      '- NPCI UPI AutoPay limit 2026',
      '- how to cancel UPI mandate',
    ].join('\n'),
    rawCitations: [{ url: 'https://www.npci.org.in/', title: 'NPCI' }],
    sourceMode: 'google_search_grounding',
  });

  assert.equal(parsed.detectedLanguage, 'hinglish');
  assert.equal(parsed.grounded, true);
  assert.equal(parsed.verifiedFacts.length, 2);
  assert.ok(parsed.explanation.includes('OTT'));
  assert.equal(parsed.suggestedQueries.length, 2);
  assert.equal(parsed.citations.length, 1);
});

test('detectDuplicateDownload distinguishes in-progress, completed, and new URLs', () => {
  const list = [
    { url: 'https://example.org/active.pdf', status: 'in_progress', filename: 'active.pdf' },
    { url: 'https://example.org/done.pdf', status: 'completed', filename: 'done.pdf' },
  ];
  assert.deepEqual(detectDuplicateDownload(list, 'https://example.org/active.pdf'), {
    duplicate: true,
    existingFilename: 'active.pdf',
    inProgress: true,
  });
  assert.deepEqual(detectDuplicateDownload(list, 'https://example.org/done.pdf'), {
    duplicate: true,
    existingFilename: 'done.pdf',
    inProgress: false,
  });
  assert.deepEqual(detectDuplicateDownload(list, 'https://example.org/new.pdf'), {
    duplicate: false,
  });
});

test('downloadProxy SSRF, port allowlist, Range header, and filename extraction checks', () => {
  assert.equal(isPrivateIp('127.0.0.1'), true);
  assert.equal(isPrivateIp('10.0.0.5'), true);
  assert.equal(isPrivateIp('169.254.169.254'), true);
  assert.equal(isPrivateIp('172.16.0.10'), true);
  assert.equal(isPrivateIp('192.168.1.25'), true);
  assert.equal(isPrivateIp('::1'), true);
  assert.equal(isPrivateIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateIp('93.184.216.34'), false);

  assert.equal(isAllowedProxyPort(443), true);
  assert.equal(isAllowedProxyPort(80), true);
  assert.equal(isAllowedProxyPort(22), false);
  assert.equal(isAllowedProxyPort(5432), false);

  assert.equal(parseSafeRangeHeader('bytes=1024-'), 'bytes=1024-');
  assert.equal(parseSafeRangeHeader('bytes=0-2048'), 'bytes=0-2048');
  assert.equal(parseSafeRangeHeader('bytes=500-100'), null);
  assert.equal(parseSafeRangeHeader('invalid'), null);

  assert.equal(
    extractFilenameFromHeaders(
      `attachment; filename*=UTF-8''Quarterly%20Report.pdf`,
      new URL('https://example.org/dl?id=4'),
    ),
    'Quarterly Report.pdf',
  );
  assert.equal(
    extractFilenameFromHeaders(
      'attachment; filename="../secret.pdf"',
      new URL('https://example.org/dl'),
    ),
    'secret.pdf',
  );
  // Root .com URLs must NOT produce a filename ending in .com (false executable block)
  const rootName = extractFilenameFromHeaders(undefined, new URL('https://example.com/'));
  assert.equal(isDangerousFileExtension(rootName), false);
  assert.equal(rootName, 'example_com_download');
  assert.equal(normalizeSearchQuery('  hello\n\tworld  '), 'hello world');
});

test('cleanEnvSecret strips wrapping quotes and rejects placeholders', () => {
  assert.equal(cleanEnvSecret('  "abc123"  '), 'abc123');
  assert.equal(cleanEnvSecret("'xyz789'"), 'xyz789');
  assert.equal(cleanEnvSecret('MY_GOOGLE_SEARCH_API_KEY'), '');
  assert.equal(cleanEnvSecret('YOUR_KEY_HERE'), '');
  assert.equal(cleanEnvSecret('REPLACE_ME'), '');
  assert.equal(cleanEnvSecret('   '), '');
});

test('parseEmbedPolicy accurately identifies X-Frame-Options and CSP frame-ancestors blocks', () => {
  assert.equal(parseEmbedPolicy({ xFrameOptions: 'DENY' }).embeddable, false);
  assert.equal(parseEmbedPolicy({ xFrameOptions: 'SAMEORIGIN' }).embeddable, false);
  assert.equal(parseEmbedPolicy({ csp: "default-src 'self'; frame-ancestors 'none'" }).embeddable, false);
  assert.equal(parseEmbedPolicy({ csp: "frame-ancestors 'self' https://trusted.example" }).embeddable, false);
  assert.equal(parseEmbedPolicy({ csp: 'frame-ancestors *' }).embeddable, true);
  assert.equal(parseEmbedPolicy({}).embeddable, true);
});

test('getSearchProviderStatus reports missing GOOGLE_SEARCH_CX and detects Serper cleanly', () => {
  const prevG = process.env['GOOGLE_SEARCH_API_KEY'];
  const prevCx = process.env['GOOGLE_SEARCH_CX'];
  const prevB = process.env['BRAVE_SEARCH_API_KEY'];
  const prevS = process.env['SERPER_API_KEY'];
  const prevP = process.env['SEARCH_PROVIDER'];
  try {
    resetSearchValidationCache();
    delete process.env['BRAVE_SEARCH_API_KEY'];
    delete process.env['SERPER_API_KEY'];
    delete process.env['SEARCH_PROVIDER'];
    process.env['GOOGLE_SEARCH_API_KEY'] = 'AIzaTestFakeKeyOnly';
    delete process.env['GOOGLE_SEARCH_CX'];

    const missingCx = getSearchProviderStatus();
    assert.equal(missingCx.configured, false);
    assert.deepEqual(missingCx.missingEnvVars, ['GOOGLE_SEARCH_CX']);

    delete process.env['GOOGLE_SEARCH_API_KEY'];
    process.env['SERPER_API_KEY'] = 'serper-test-key';
    const serper = getSearchProviderStatus();
    assert.equal(serper.configured, true);
    assert.equal(serper.provider, 'serper');
  } finally {
    if (prevG !== undefined) process.env['GOOGLE_SEARCH_API_KEY'] = prevG;
    else delete process.env['GOOGLE_SEARCH_API_KEY'];
    if (prevCx !== undefined) process.env['GOOGLE_SEARCH_CX'] = prevCx;
    else delete process.env['GOOGLE_SEARCH_CX'];
    if (prevB !== undefined) process.env['BRAVE_SEARCH_API_KEY'] = prevB;
    else delete process.env['BRAVE_SEARCH_API_KEY'];
    if (prevS !== undefined) process.env['SERPER_API_KEY'] = prevS;
    else delete process.env['SERPER_API_KEY'];
    if (prevP !== undefined) process.env['SEARCH_PROVIDER'] = prevP;
    else delete process.env['SEARCH_PROVIDER'];
  }
});
