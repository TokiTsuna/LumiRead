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

test('[B-02] style 声明白名单 hook 仅在 SANITIZE_STYLE_ATTRS 配置下启用，调用后必须移除', async () => {
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');
  const { MARKDOWN_DOMPURIFY_CONFIG } = await import('../../src/utils/sanitizeConfig.ts');
  const dirty = '<div style="position:fixed;inset:0;color:red">x</div>';

  // 1. 显式开启的配置：覆盖属性被剥离
  const filtered = sanitizeSafe(dirty, MARKDOWN_DOMPURIFY_CONFIG);
  assert.ok(!filtered.includes('position:fixed'), 'flagged config must filter overlay styles');
  assert.ok(!filtered.includes('inset'), 'flagged config must filter inset');
  assert.match(filtered, /color:\s*red/);

  // 2. finally 中移除 hook：随后不带 flag 的调用不得继续过滤（Mermaid 等配置不受影响）
  const untouched = sanitizeSafe(dirty);
  assert.ok(
    untouched.includes('position:fixed'),
    'style hook must be removed after the flagged sanitize call',
  );
  const plainConfig = sanitizeSafe(dirty, {});
  assert.ok(
    plainConfig.includes('position:fixed'),
    'config without SANITIZE_STYLE_ATTRS must keep style attributes untouched',
  );
});
