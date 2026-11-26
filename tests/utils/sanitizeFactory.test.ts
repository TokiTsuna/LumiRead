import test from 'node:test';
import assert from 'node:assert/strict';

test('EPUB保留原生 MathML 命名空间并移除脚本 URI 与 HTML annotation-xml', async () => {
  const { JSDOM } = await import('jsdom');
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory');
  const { EPUB_DOMPURIFY_CONFIG } = await import('../../src/utils/sanitizeConfig');
  const clean = sanitizeSafe(
    '<math><semantics><mfrac href="javascript:void(0)"><mi>x</mi><mn>2</mn></mfrac>' +
      '<annotation-xml encoding="text/html"><p>Excluded annotation</p></annotation-xml>' +
      '</semantics></math>',
    EPUB_DOMPURIFY_CONFIG,
  );
  const fragment = JSDOM.fragment(clean);
  assert.equal(fragment.querySelector('mfrac')?.namespaceURI, 'http://www.w3.org/1998/Math/MathML');
  assert.equal(fragment.querySelector('mfrac')?.hasAttribute('href'), false);
  assert.equal(fragment.querySelector('annotation-xml'), null);
  assert.doesNotMatch(clean, /Excluded annotation/);
});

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

test('KaTeX 布局兼容仅放行公式 span 的 em 偏移和相对定位，伪造类名不能绕过净化', async () => {
  const { JSDOM } = await import('jsdom');
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');
  const { MARKDOWN_DOMPURIFY_CONFIG, EPUB_DOMPURIFY_CONFIG } =
    await import('../../src/utils/sanitizeConfig.ts');
  const dirty =
    '<span class="katex">' +
    '<span data-case="math" style="top:-3.113em;left:-0.2222em;position:relative;color:red">math</span>' +
    '<span data-case="forged" style="position:fixed;top:0px;left:calc(-100em);inset:0;z-index:99999;' +
    'transform:scale(10);display:block;background:url(https://evil.example/x);color:blue" onclick="evil()">forged</span>' +
    '<span data-case="invalid" style="top:1em!important;left:var(--offset);position:absolute">invalid</span>' +
    '<svg><g data-case="svg" style="top:-3em;left:1em;position:relative"></g></svg>' +
    '</span>' +
    '<span data-case="body" style="top:-3em;left:1em;position:relative;color:green">body</span>' +
    '<span class="katex-overlay" data-case="lookalike" style="top:-3em;position:relative">lookalike</span>' +
    '<script>evil()</script>';

  for (const config of [MARKDOWN_DOMPURIFY_CONFIG, EPUB_DOMPURIFY_CONFIG]) {
    const clean = sanitizeSafe(dirty, config);
    const fragment = JSDOM.fragment(clean);
    const mathStyle = fragment.querySelector<HTMLElement>('[data-case="math"]')?.style;
    assert.equal(mathStyle?.top, '-3.113em');
    assert.equal(mathStyle?.left, '-0.2222em');
    assert.equal(mathStyle?.position, 'relative');
    assert.equal(
      fragment.querySelector<HTMLElement>('[data-case="forged"]')?.style.cssText,
      'color: blue;',
    );
    for (const name of ['invalid', 'svg', 'lookalike']) {
      assert.equal(fragment.querySelector(`[data-case="${name}"]`)?.getAttribute('style'), null);
    }
    assert.equal(
      fragment.querySelector<HTMLElement>('[data-case="body"]')?.style.cssText,
      'color: green;',
    );
    assert.ok(!clean.includes('onclick'));
    assert.ok(!clean.includes('<script'));
    assert.ok(!clean.includes('evil.example'));
  }
});
