import test from 'node:test';
import assert from 'node:assert/strict';

import { getHrefScheme, isExternalHref, isBlockedEmbeddedHref } from '../../src/utils/linkUtils.ts';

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
