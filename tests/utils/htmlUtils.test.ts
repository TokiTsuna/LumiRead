import { installDomGlobals } from '../helpers/jsdom.ts';
import test from 'node:test';
import assert from 'node:assert/strict';

test('长正文实体偏移映射使用有界连续内存并保留 UTF-16 边界', () => {
  const { decoded, map } = buildEntityMap('x'.repeat(100000) + '&#x1F600;&amp;');
  assert.equal(decoded.slice(-3), '😀&');
  assert.ok(map.starts.byteLength + map.ends.byteLength <= decoded.length * 8);
  assert.equal(map.starts[100000], 100000);
  assert.equal(map.ends[100001], 100009);
  assert.equal(map.ends[100002], 100014);
});

import {
  decodeHtmlEntities,
  buildEntityMap,
  getEpubPlainText,
  buildEpubChapterCacheKey,
  getEpubChapterPlainText,
  getEpubChapterWeight,
  getEpubPlainTextCacheStats,
  clearEpubPlainTextCache,
  pruneEpubPlainTextCache,
  escapeHtml,
  sanitizeFilename,
} from '../../src/utils/htmlUtils.ts';

test('2. HTML 实体解码与单字符映射 (decodeHtmlEntities & buildEntityMap)', () => {
  // Standard & Typography named entities
  assert.equal(decodeHtmlEntities('Hello &amp; World'), 'Hello & World');
  assert.equal(
    decodeHtmlEntities('It&rsquo;s &ldquo;Quote&rdquo; &mdash; Dash &hellip;'),
    'It’s “Quote” — Dash …',
  );
  assert.equal(
    decodeHtmlEntities('&lt;div&gt;&nbsp;&copy; 2026&lt;/div&gt;'),
    '<div>\u00A0© 2026</div>',
  );

  // Decimal & Hex entities
  assert.equal(decodeHtmlEntities('&#65;&#66;&#67;'), 'ABC');
  assert.equal(decodeHtmlEntities('&#x41;&#x42;&#x43;'), 'ABC');
  assert.equal(decodeHtmlEntities('&#x1F600;'), '😀');

  // buildEntityMap accuracy for character offset reconstruction
  const raw = 'A&amp;B&rsquo;C';
  const { decoded, map } = buildEntityMap(raw);
  assert.equal(decoded, 'A&B’C');
  assert.equal(map.length, 5);
  // 'A' at index 0
  assert.deepEqual([map.starts[0], map.ends[0]], [0, 1]);
  // '&' from '&amp;' (span 1 to 6)
  assert.deepEqual([map.starts[1], map.ends[1]], [1, 6]);
  // 'B' at index 6
  assert.deepEqual([map.starts[2], map.ends[2]], [6, 7]);
  // '’' from '&rsquo;' (span 7 to 14)
  assert.deepEqual([map.starts[3], map.ends[3]], [7, 14]);
  // 'C' at index 14
  assert.deepEqual([map.starts[4], map.ends[4]], [14, 15]);

  // PROMPT-3: Emoji surrogate pair support (&#x1F600; -> 😀)
  const rawEmoji = 'Hi &#x1F600;!';
  const emojiResult = buildEntityMap(rawEmoji);
  assert.equal(emojiResult.decoded.includes('😀'), true);
  assert.equal(emojiResult.map.length, emojiResult.decoded.length);
  assert.deepEqual([emojiResult.map.starts[3], emojiResult.map.ends[3]], [3, 12]);
  assert.deepEqual([emojiResult.map.starts[4], emojiResult.map.ends[4]], [3, 12]);
});

test('3. EPUB 纯文本提取与 XSS 转义 (getEpubPlainText & escapeHtml)', () => {
  const chapterHtml = `
    <div>
      <style>.hidden { display: none; }</style>
      <h1>Chapter 1: &ldquo;Beginnings&rdquo;</h1>
      <p>This is standard text with &amp; symbols.</p>
      <script>console.log("secret");</script>
      <pre><code>const a = 1;</code></pre>
      <svg><path d="M0 0" /></svg>
      <p>End paragraph &mdash; enjoy!</p>
    </div>
  `;

  const plain = getEpubPlainText(chapterHtml);
  assert.equal(plain.includes('console.log'), false);
  assert.equal(plain.includes('.hidden'), false);
  assert.equal(plain.includes('const a = 1'), false);
  assert.equal(plain.includes('Chapter 1: “Beginnings”'), true);
  assert.equal(plain.includes('This is standard text with & symbols.'), true);
  assert.equal(plain.includes('End paragraph — enjoy!'), true);

  // escapeHtml
  assert.equal(
    escapeHtml('<script>alert("xss") & \'foo\'</script>'),
    '&lt;script&gt;alert(&quot;xss&quot;) &amp; &#39;foo&#39;&lt;/script&gt;',
  );
});

test('5. 文件名净化与 Windows 安全字符 (sanitizeFilename)', () => {
  assert.equal(sanitizeFilename('《孙子兵法》:精读版/珍藏*|?'), '《孙子兵法》_精读版_珍藏_');
  assert.equal(sanitizeFilename('my<doc>name:v1?.md'), 'my_doc_name_v1_.md');
  assert.equal(sanitizeFilename(''), '未命名文档');
  assert.equal(sanitizeFilename('   '), '未命名文档');
});

test('10. Windows 保留文件名与末尾空格/点净化 (sanitizeFilename Windows Reserved Names)', () => {
  assert.equal(sanitizeFilename('CON.txt'), '_CON.txt');
  assert.equal(sanitizeFilename('prn.md'), '_prn.md');
  assert.equal(sanitizeFilename('aux'), '_aux');
  assert.equal(sanitizeFilename('NUL.doc'), '_NUL.doc');
  assert.equal(sanitizeFilename('com1.epub'), '_com1.epub');
  assert.equal(sanitizeFilename('lpt9'), '_lpt9');
  assert.equal(sanitizeFilename('normal_file.txt...'), 'normal_file.txt');
  assert.equal(sanitizeFilename('spaced_name.md   '), 'spaced_name.md');
});

test('35. [M5] HTML 实体大小写区分与缓存隔离 (decodeSingleEntity)', async () => {
  const domEnvironment = await installDomGlobals({ globals: false, html: undefined });
  const dom = domEnvironment.dom;
  try {
    const origDOMParser = (globalThis as any).DOMParser;
    (globalThis as any).DOMParser = dom.window.DOMParser;

    try {
      const { decodeSingleEntity } = await import('../../src/utils/htmlUtils.ts');

      // &Aacute; (Á, U+00C1) vs &aacute; (á, U+00E1)
      const upper = decodeSingleEntity('&Aacute;');
      const lower = decodeSingleEntity('&aacute;');
      assert.equal(upper, 'Á');
      assert.equal(lower, 'á');
      assert.notEqual(upper, lower);

      // Re-verify caching maintains distinction
      assert.equal(decodeSingleEntity('&Aacute;'), 'Á');
      assert.equal(decodeSingleEntity('&aacute;'), 'á');

      // Numeric entities case insensitive
      assert.equal(decodeSingleEntity('&#X41;'), 'A');
      assert.equal(decodeSingleEntity('&#x41;'), 'A');
    } finally {
      (globalThis as any).DOMParser = origDOMParser;
    }
  } finally {
    domEnvironment.restore();
  }
});

test('52. HTML 大写十六进制实体 &#X...; 完美解码与高亮对齐 (New Bug 3.6)', async () => {
  const { decodeHtmlEntities, decodeSingleEntity, buildEntityMap } =
    await import('../../src/utils/htmlUtils.ts');

  assert.equal(decodeSingleEntity('&#X1F600;'), '😀');
  assert.equal(decodeSingleEntity('&#X41;'), 'A');
  assert.equal(decodeHtmlEntities('测试 &#X1F600; 表情与 &#X41; 字母'), '测试 😀 表情与 A 字母');

  const raw = '<b>&#X1F600;</b>';
  const { decoded, map } = buildEntityMap(raw);
  assert.ok(decoded.includes('😀'));
  assert.equal(map.length, raw.length - '&#X1F600;'.length + '😀'.length);
});

test('72. 导出文件名超长时截断并保留扩展名', async () => {
  const { sanitizeFilename } = await import('../../src/utils/htmlUtils.ts');

  const longName =
    '这是一个非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常长的书名.md';
  const safe = sanitizeFilename(longName);
  assert.ok(safe.length <= 80, 'sanitized filename must not exceed 80 chars');
  assert.ok(safe.endsWith('.md'), 'extension must be preserved');
});

test('84. getEpubPlainText 内联标签不应产生幽灵空格，块级标签保留分隔', () => {
  assert.equal(getEpubPlainText('<p>Hello<em>World</em></p>'), 'HelloWorld');
  assert.equal(getEpubPlainText('<p>Hello</p><p>World</p>'), 'Hello World');
  assert.equal(getEpubPlainText('<span>foo</span><pre>code</pre><span>bar</span>'), 'foobar');
});

test('85. sanitizeFilename 对超长伪扩展名/无点/多书名应用 80 码点硬上限', () => {
  const inputs = [
    'A.' + 'b'.repeat(200),
    'doc.' + 'x'.repeat(100),
    '文'.repeat(250),
    '第.一.章.' + '长'.repeat(250),
  ];

  for (const input of inputs) {
    const out = sanitizeFilename(input);
    const outCodePoints = Array.from(out).length;
    assert.ok(
      outCodePoints <= 80,
      `输出必须不超过 80 个码点，实际 ${outCodePoints}：${JSON.stringify(input.slice(0, 20))}…`,
    );
  }
});

test('86. sanitizeFilename 保留真实 .md 扩展名且不切断 emoji 代理对', () => {
  const longRealExt = '长'.repeat(250) + '.md';
  const safeRealExt = sanitizeFilename(longRealExt);
  assert.ok(Array.from(safeRealExt).length <= 80, '截断后不得超过 80 个码点');
  assert.ok(safeRealExt.endsWith('.md'), '真实扩展名 .md 必须保留');

  const emojiName = '😀'.repeat(50);
  const safeEmoji = sanitizeFilename(emojiName);
  assert.equal(Array.from(safeEmoji).length <= 80, true);
  assert.equal(safeEmoji, emojiName, '50 个 emoji 码点应原样返回，不得切断代理对');
  assert.equal(safeEmoji.includes('\uFFFD'), false, '不得产生替换字符');
  for (const char of safeEmoji) {
    const codePoint = char.codePointAt(0);
    assert.ok(
      codePoint !== undefined && (codePoint < 0xd800 || codePoint > 0xdfff),
      '输出不得包含孤立代理项',
    );
  }
});

test('EPUB 章节纯文本缓存键隔离同 ID 不同书，权重剥离内联 SVG 且支持按书修剪', () => {
  clearEpubPlainTextCache();
  const svgChapter = {
    id: 'chapter-1',
    href: 'chapter-1.xhtml',
    htmlContent: `<svg viewBox="0 0 100 100">${'<path d="M0 0"/>'.repeat(3500)}</svg><p>十个正文字符内容测试</p>`,
  };
  assert.ok(svgChapter.htmlContent.length > 50 * 1024, '夹具应包含超过 50KB 的内联 SVG');
  assert.equal(getEpubChapterWeight(svgChapter, 'book-a'), 10);
  assert.equal(getEpubChapterPlainText(svgChapter, 'book-a'), '十个正文字符内容测试');

  // 无 bookId 时即使同 id、同 href、同 HTML 长度也不发生缓存碰撞
  const anonA = { id: 'chapter-1', href: 'chapter-1.xhtml', htmlContent: '<p>abcdefghij</p>' };
  const anonB = { id: 'chapter-1', href: 'chapter-1.xhtml', htmlContent: '<svg>12</svg><p/>' };
  assert.equal(anonA.htmlContent.length, anonB.htmlContent.length);
  assert.notEqual(buildEpubChapterCacheKey(anonA), buildEpubChapterCacheKey(anonB));
  assert.equal(getEpubChapterWeight(anonA), 10);
  assert.equal(getEpubChapterWeight(anonB), 1);

  // 同 bookId + chapterId 命中缓存，且 pruneEpubPlainTextCache 保留活跃书籍并清理旧书
  assert.equal(getEpubChapterWeight({ ...svgChapter, htmlContent: '<p>已变更</p>' }, 'book-a'), 10);
  assert.equal(
    getEpubChapterWeight({ ...svgChapter, htmlContent: '<p>另一本书</p>' }, 'book-b'),
    4,
  );
  pruneEpubPlainTextCache('book-a');
  assert.equal(getEpubPlainTextCacheStats().entries, 1);
  assert.equal(getEpubChapterWeight({ ...svgChapter, htmlContent: '<p>已变更</p>' }, 'book-a'), 10);

  clearEpubPlainTextCache();
  assert.deepEqual(getEpubPlainTextCacheStats(), { entries: 0, chars: 0 });
  assert.equal(getEpubChapterWeight({ ...svgChapter, htmlContent: '<p>已变更</p>' }, 'book-a'), 3);
});
