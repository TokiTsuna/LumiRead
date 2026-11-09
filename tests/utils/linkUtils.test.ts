import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getHrefScheme,
  isExternalHref,
  isBlockedEmbeddedHref,
  safeDecodeURIComponent,
} from '../../src/utils/linkUtils.ts';

test('getHrefScheme lowercases case-insensitive URI schemes', () => {
  assert.equal(getHrefScheme('DaTa:text/html,test'), 'data');
  assert.equal(getHrefScheme('BLOB:http://localhost/x'), 'blob');
  assert.equal(getHrefScheme('HTTPS://example.com'), 'https');
  assert.equal(getHrefScheme('mailto:test@example.com'), 'mailto');
});

test('getHrefScheme returns empty string for relative/no-scheme hrefs', () => {
  assert.equal(getHrefScheme('chapter.html#x'), '');
  assert.equal(getHrefScheme('#anchor'), '');
  assert.equal(getHrefScheme('../other.xhtml'), '');
});

test('isExternalHref recognizes uppercase external schemes', () => {
  assert.equal(isExternalHref('HTTP://example.com'), true);
  assert.equal(isExternalHref('MailTo:test@example.com'), true);
  assert.equal(isExternalHref('DaTa:text/html,test'), false);
});

test('isBlockedEmbeddedHref blocks mixed-case data/blob schemes', () => {
  assert.equal(isBlockedEmbeddedHref('DaTa:text/html,test'), true);
  assert.equal(isBlockedEmbeddedHref('BLOB:http://localhost/x'), true);
  assert.equal(isBlockedEmbeddedHref('https://example.com'), false);
});

test('C-70 safeDecodeURIComponent 容错解码：畸形编码原样返回、合法编码正常解码', () => {
  assert.equal(safeDecodeURIComponent(''), '', '空串原样返回');
  assert.equal(safeDecodeURIComponent('plain-name'), 'plain-name', '无编码串原样返回');
  assert.equal(safeDecodeURIComponent('heading-%E4%B8%AD%E6%96%87'), 'heading-中文');
  assert.equal(
    safeDecodeURIComponent('%E0%A4%A'),
    '%E0%A4%A',
    '畸形/截断的百分号编码不得抛 URIError，必须原样返回',
  );
  assert.equal(safeDecodeURIComponent('%ZZ'), '%ZZ', '非法转义序列原样返回');
});
