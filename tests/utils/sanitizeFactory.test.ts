import test from 'node:test';
import assert from 'node:assert/strict';

test('18. sanitizeFactory 跨环境 DOMPurify 单例与 fail-closed 净化防护 (提示词 A)', async () => {
  const { createPurifier, sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');

  // 1. Factory produces a valid DOMPurify instance
  const purifier = createPurifier();
  assert.equal(typeof purifier.sanitize, 'function');

  // 2. Strips javascript: XSS payload
  const dirty = '<a href="javascript:alert(1)">Click Me</a><script>evil()</script>';
  const clean = sanitizeSafe(dirty);
  assert.equal(clean.includes('javascript:'), false);
  assert.equal(clean.includes('<script>'), false);
  assert.equal(clean.includes('Click Me'), true);

  // 3. Handles empty input
  assert.equal(sanitizeSafe(''), '');
});

test('96. [L12] createPurifier 返回跨调用单例且环境解析路径可用', async () => {
  const { createPurifier } = await import('../../src/utils/sanitizeFactory.ts');

  const first = createPurifier();
  const second = createPurifier();
  assert.equal(first, second, 'createPurifier must cache and return the same singleton');
  assert.equal(typeof first.sanitize, 'function');
  assert.equal(typeof first.addHook, 'function', 'purifier instance must expose hook API');
});
