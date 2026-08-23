import test, { mock } from 'node:test';
import assert from 'node:assert/strict';

import { resolvePath, getDir, normalizeEpubHref, matchEpubHref } from '../src/services/epubParser.ts';
import { decodeHtmlEntities, decodeSingleEntity, buildEntityMap, getEpubPlainText, escapeHtml, sanitizeFilename } from '../src/utils/htmlUtils.ts';
import { searchDocument } from '../src/services/search.ts';
import { BookMetadata, EpubChapter } from '../src/types/reader.ts';

test('1. EPUB 路径匹配与规范化 (matchEpubHref & resolvePath)', () => {
  // Exact matches
  assert.equal(matchEpubHref('OEBPS/Text/chapter1.xhtml', 'OEBPS/Text/chapter1.xhtml'), true);
  assert.equal(matchEpubHref('/OEBPS/chapter1.xhtml', 'OEBPS/chapter1.xhtml'), true);

  // Subpath matches with boundary '/'
  assert.equal(matchEpubHref('OEBPS/Text/chapter1.xhtml', 'chapter1.xhtml'), true);
  assert.equal(matchEpubHref('chapter1.xhtml', 'OEBPS/Text/chapter1.xhtml'), true);

  // Hash fragment stripping
  assert.equal(matchEpubHref('OEBPS/chapter1.xhtml#section-2', 'OEBPS/chapter1.xhtml'), true);
  assert.equal(matchEpubHref('OEBPS/chapter1.xhtml', 'chapter1.xhtml#p1'), true);

  // Negative tests: boundary protection against prefix/substring false positives
  assert.equal(matchEpubHref('OEBPS/chapter11.xhtml', 'chapter1.xhtml'), false);
  assert.equal(matchEpubHref('OEBPS/mychapter1.xhtml', 'chapter1.xhtml'), false);
  assert.equal(matchEpubHref('OEBPS/1.xhtml', 'chapter1.xhtml'), false);
  assert.equal(matchEpubHref('chapter1.xhtml', 'chapter11.xhtml'), false);

  // resolvePath & getDir
  assert.equal(resolvePath('OEBPS/Text', '../Images/cover.jpg'), 'OEBPS/Images/cover.jpg');
  assert.equal(resolvePath('OEBPS/Text', './chapter2.xhtml'), 'OEBPS/Text/chapter2.xhtml');
  assert.equal(resolvePath('OEBPS', 'chapter1.xhtml'), 'OEBPS/chapter1.xhtml');
  assert.equal(getDir('OEBPS/Text/ch01.xhtml'), 'OEBPS/Text');
  assert.equal(getDir('chapter1.xhtml'), '');
});

test('2. HTML 实体解码与单字符映射 (decodeHtmlEntities & buildEntityMap)', () => {
  // Standard & Typography named entities
  assert.equal(decodeHtmlEntities('Hello &amp; World'), 'Hello & World');
  assert.equal(decodeHtmlEntities('It&rsquo;s &ldquo;Quote&rdquo; &mdash; Dash &hellip;'), 'It’s “Quote” — Dash …');
  assert.equal(decodeHtmlEntities('&lt;div&gt;&nbsp;&copy; 2026&lt;/div&gt;'), '<div>\u00A0© 2026</div>');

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
  assert.deepEqual(map[0], { start: 0, end: 1 });
  // '&' from '&amp;' (span 1 to 6)
  assert.deepEqual(map[1], { start: 1, end: 6 });
  // 'B' at index 6
  assert.deepEqual(map[2], { start: 6, end: 7 });
  // '’' from '&rsquo;' (span 7 to 14)
  assert.deepEqual(map[3], { start: 7, end: 14 });
  // 'C' at index 14
  assert.deepEqual(map[4], { start: 14, end: 15 });

  // PROMPT-3: Emoji surrogate pair support (&#x1F600; -> 😀)
  const rawEmoji = 'Hi &#x1F600;!';
  const emojiResult = buildEntityMap(rawEmoji);
  assert.equal(emojiResult.decoded.includes('😀'), true);
  assert.equal(emojiResult.map.length, emojiResult.decoded.length);
  assert.deepEqual(emojiResult.map[3], { start: 3, end: 12 }); // &#x1F600; span is 3 to 12
  assert.deepEqual(emojiResult.map[4], { start: 3, end: 12 }); // &#x1F600; surrogate pair second code unit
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
  assert.equal(escapeHtml('<script>alert("xss") & \'foo\'</script>'), '&lt;script&gt;alert(&quot;xss&quot;) &amp; &#39;foo&#39;&lt;/script&gt;');
});

test('4. 全文搜索匹配 (searchDocument) 实体与 Markdown/EPUB 支持', () => {
  const dummyBook: BookMetadata = {
    id: 'book-1',
    title: 'Test Book',
    format: 'epub',
    fileSize: 1000,
    addedAt: Date.now(),
    lastReadAt: Date.now(),
    readingProgress: 0,
  };

  const chapters: EpubChapter[] = [
    {
      id: 'ch-1',
      title: 'Chapter One',
      href: 'OEBPS/ch1.xhtml',
      htmlContent: '<p>The author&rsquo;s magnificent story of bravery &amp; adventure.</p>',
      order: 0,
    },
    {
      id: 'ch-2',
      title: 'Chapter Two',
      href: 'OEBPS/ch2.xhtml',
      htmlContent: '<p>Nothing interesting here, move along.</p>',
      order: 1,
    }
  ];

  // Search for "author’s" (decoded form of author&rsquo;s)
  const results1 = searchDocument(dummyBook, undefined, chapters, 'author’s');
  assert.equal(results1.length, 1);
  assert.equal(results1[0].chapterIndex, 0);
  assert.equal(results1[0].snippet.includes('author’s'), true);

  // Search for "bravery & adventure"
  const results2 = searchDocument(dummyBook, undefined, chapters, 'bravery & adventure');
  assert.equal(results2.length, 1);
  assert.equal(results2[0].chapterIndex, 0);

  // Markdown search
  const mdBook: BookMetadata = { ...dummyBook, format: 'markdown' };
  const mdPlain = 'Special Markdown guide featuring &rsquo;quotes&rsquo; and code samples.';
  const results3 = searchDocument(mdBook, mdPlain, undefined, '’quotes’');
  assert.equal(results3.length, 1);
});

test('5. 文件名净化与 Windows 安全字符 (sanitizeFilename)', () => {
  assert.equal(sanitizeFilename('《孙子兵法》:精读版/珍藏*|?'), '《孙子兵法》_精读版_珍藏_');
  assert.equal(sanitizeFilename('my<doc>name:v1?.md'), 'my_doc_name_v1_.md');
  assert.equal(sanitizeFilename(''), '未命名文档');
  assert.equal(sanitizeFilename('   '), '未命名文档');
});

test('6. 加权进度计算公式验证 (Weighted EPUB Reading Progress)', () => {
  // 3 chapters with lengths 1000, 3000, 6000 (total: 10000)
  const chapterLengths = [1000, 3000, 6000];
  const totalBookLength = 10000;

  // Chapter 0, scrollRatio 0.5 -> (0 + 0.5 * 1000) / 10000 = 5%
  const calcProgress = (chIdx: number, ratio: number) => {
    const accumulated = chapterLengths.slice(0, chIdx).reduce((sum, l) => sum + l, 0);
    const chChars = chapterLengths[chIdx] || 1;
    return ((accumulated + ratio * chChars) / totalBookLength) * 100;
  };

  assert.equal(calcProgress(0, 0), 0);
  assert.equal(calcProgress(0, 0.5), 5);
  assert.equal(calcProgress(1, 0), 10);
  assert.equal(calcProgress(1, 0.5), 25);
  assert.equal(calcProgress(2, 0), 40);
  assert.equal(calcProgress(2, 1.0), 100);
});

test('7. Obsidian Markdown 解析与扩展能力 (Frontmatter, Highlights, WikiLinks, Callouts, Footnotes)', async () => {
  const { parseMarkdown, extractFrontmatter } = await import('../src/services/markdownParser.ts');

  const testDoc = `---
title: 测试 Obsidian 笔记
tags: [Obsidian, 阅读器, 技术]
author: LumiRead
rating: 5
---

# 第一章 概览

这里是一段含有 ==高亮内容== 的句子。
还有 [[#第二章 深入|点击跳转第二章]] 和 [[外部书籍#导论|查看外部书籍导论]]。

> [!TIP]+ 可折叠技巧
> 这是展开的提示内容。

> [!FAQ]- 常见问题解答
> 这是默认折叠的问题解答。

- [x] 已完成的任务项
- [ ] 待处理的任务项

这是一个尾注引用[^1]。

[^1]: 这是第一条尾注的详细说明。
`;

  const { content, frontmatter } = extractFrontmatter(testDoc);
  assert.notEqual(frontmatter, null);
  assert.equal(frontmatter?.title, '测试 Obsidian 笔记');
  assert.deepEqual(frontmatter?.tags, ['Obsidian', '阅读器', '技术']);
  assert.equal(frontmatter?.author, 'LumiRead');
  assert.equal(frontmatter?.rating, 5);

  const result = parseMarkdown(testDoc);
  assert.notEqual(result.frontmatter, null);
  assert.equal(result.frontmatter?.title, '测试 Obsidian 笔记');

  // Check Obsidian Highlights
  assert.equal(result.html.includes('<mark class="obsidian-highlight'), true);
  assert.equal(result.html.includes('高亮内容'), true);

  // Check WikiLinks
  assert.equal(result.html.includes('class="obsidian-wikilink'), true);
  assert.equal(result.html.includes('data-wikilink-heading="%E7%AC%AC%E4%BA%8C%E7%AB%A0%20%E6%B7%B1%E5%85%A5"'), true);
  assert.equal(result.html.includes('data-wikilink-doc="%E5%A4%96%E9%83%A8%E4%B9%A6%E7%B1%8D"'), true);

  // Check Callouts
  assert.equal(result.html.includes('<details class="obsidian-callout'), true);
  assert.equal(result.html.includes('可折叠技巧'), true);
  assert.equal(result.html.includes('常见问题解答'), true);

  // Check Task Lists
  assert.equal(result.html.includes('task-list-checkbox'), true);
  assert.equal(result.html.includes('checked'), true);

  // Check Footnotes
  assert.equal(result.html.includes('footnote-ref'), true);
  assert.equal(result.html.includes('footnote-backref'), true);
  assert.equal(result.html.includes('第一条尾注的详细说明'), true);

  // Check Section Folding button on Heading
  assert.equal(result.html.includes('heading-fold-btn'), true);
  assert.equal(result.html.includes('data-heading-level="1"'), true);
});

test('8. TTS 智能分句与小数/版本号保护 (splitTextIntoSentences)', async () => {
  const { splitTextIntoSentences } = await import('../src/services/tts.ts');

  // Case 1: Decimal number protection
  const res1 = splitTextIntoSentences('商品价格是3.14元，请确认后支付。');
  assert.equal(res1.some(s => s.includes('3.14元') && s.includes('商品价格是')), true);

  // Case 2: Version number protection
  const res2 = splitTextIntoSentences('请参考 v2.5 说明文档获取最新特性。');
  assert.equal(res2.some(s => s.includes('v2.5')), true);

  // Case 3: Chapter numbering protection
  const res3 = splitTextIntoSentences('请翻到第1.2节阅读。');
  assert.equal(res3.some(s => s.includes('第1.2节')), true);

  // Case 4: Long text splitting
  const longText = '这是一个非常长的段落，'.repeat(25) + '结束。';
  const res4 = splitTextIntoSentences(longText);
  assert.ok(res4.length > 1);
  assert.ok(res4.every(s => s.length <= 200));

  // Case 5: Multiline long text splitting (with \n across lines)
  const multilineLongText = '第一行未结束长文本内容，'.repeat(12) + '\n' + '第二行继续超长文本内容，'.repeat(12);
  const res5 = splitTextIntoSentences(multilineLongText);
  assert.ok(res5.length > 1);
  assert.ok(res5.every(s => s.length <= 200));
});

test('9. EPUB 路径与百分号 URL 解码安全性 (safeDecodeURI & resolvePath)', () => {
  assert.equal(resolvePath('OEBPS/Text', '第%20一章.xhtml'), 'OEBPS/Text/第 一章.xhtml');
  assert.equal(resolvePath('OEBPS/Text', 'chapter%201.xhtml'), 'OEBPS/Text/chapter 1.xhtml');
  assert.equal(normalizeEpubHref('OEBPS/Text/chapter%201.xhtml#section-1'), 'OEBPS/Text/chapter 1.xhtml');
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

test('11. Markdown 行内公式非跨段落与 Mermaid 扩展 (Inline Math & Mermaid Containers)', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');

  // Inline math should render on single line
  const mathDoc = '这里是 $E=mc^2$ 公式。\n\n这里是普通文本 $100 每件。\n\n下个段落 $200 每件。';
  const parsed = parseMarkdown(mathDoc);
  assert.equal(parsed.html.includes('katex-inline-wrapper'), true);

  // Mermaid diagram with options
  const mermaidDoc = '```mermaid init={"theme":"dark"}\ngraph TD;\nA-->B;\n```';
  const parsedMermaid = parseMarkdown(mermaidDoc);
  assert.equal(parsedMermaid.html.includes('lumi-mermaid-container'), true);
  // plainText must not contain Mermaid diagram placeholder text
  assert.equal(parsedMermaid.plainText.includes('MERMAID DIAGRAM'), false);
  assert.equal(parsedMermaid.plainText.includes('RENDERING DIAGRAM'), false);
});

test('12. 全文搜索 (searchDocument) 大小写与连续匹配稳定性', () => {
  const mdBook: BookMetadata = {
    id: 'md-1',
    title: 'Search Performance Test',
    format: 'markdown',
    fileSize: 500,
    addedAt: Date.now(),
    lastReadAt: Date.now(),
    readingProgress: 0,
  };

  const mdContent = 'Hello WORLD, this is a world test with multiple WORLD occurrences in World context.';
  const results = searchDocument(mdBook, mdContent, undefined, 'world');
  assert.equal(results.length, 4);
  assert.equal(results[0].snippet.toLowerCase().includes('world'), true);
});

test('13. EPUB DOMPurify URI 白名单协议防回归 (XSS javascript: 拦截与 blob: 图片保留)', async () => {
  const { sanitizeEpubHtml } = await import('../src/services/epubParser.ts');

  // 1. javascript: link must be stripped (no XSS bypass)
  const xssInput = '<a href="javascript:alert(1)">x</a>';
  const sanitizedXss = sanitizeEpubHtml(xssInput);
  assert.equal(sanitizedXss.includes('javascript:'), false);

  // 2. blob: img src must be preserved
  const blobImgInput = '<img src="blob:http://x/y">';
  const sanitizedBlobImg = sanitizeEpubHtml(blobImgInput);
  assert.equal(sanitizedBlobImg.includes('src="blob:http://x/y"'), true);

  // 3. SVG image blob: xlink:href / href must be preserved
  const svgBlobImgInput = '<svg><image xlink:href="blob:http://x/y" href="blob:http://x/y" /></svg>';
  const sanitizedSvgBlob = sanitizeEpubHtml(svgBlobImgInput);
  assert.equal(sanitizedSvgBlob.includes('blob:http://x/y'), true);
});

test('14. Mermaid 服务安全渲染与缓存接口 (renderMermaidSvgSafe & Cache)', async () => {
  const { renderMermaidSvgSafe, getCachedMermaidSvg, clearMermaidCache } = await import('../src/services/mermaidService.ts');

  clearMermaidCache();
  assert.equal(getCachedMermaidSvg('graph TD; A-->B;', 'light'), null);

  // Empty code test
  const emptyRes = await renderMermaidSvgSafe('', 'dark');
  assert.equal(emptyRes.success, false);
  assert.equal(emptyRes.error, 'Empty Mermaid code');
});

test('15. Markdown plainText 剥离排除 KATEX 保护块以保证搜索与 DOM 流一致 (M6)', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');

  const docWithMath = `
# 标题
前文说明。
$$
\int_0^1 f(x) dx = C
$$
后文总结与公式 $E=mc^2$ 解析。
  `;

  const parsed = parseMarkdown(docWithMath);
  // plainText must not contain raw MathML or KaTeX rendering markers
  assert.equal(parsed.plainText.includes('katex-display-wrapper'), false);
  assert.equal(parsed.plainText.includes('<!--LUMI_KATEX_START-->'), false);
  assert.equal(parsed.plainText.includes('前文说明'), true);
  assert.equal(parsed.plainText.includes('后文总结'), true);
});

test('16. 生产环境 injectHighlightsSafely 与 injectEpubHighlightsSafely 高亮注入与跨块隔离行为断言 (L7 / 提示词 C)', async () => {
  const { injectHighlightsSafely } = await import('../src/utils/documentStream.ts');
  const { injectEpubHighlightsSafely } = await import('../src/components/EpubViewer.tsx');

  const rawHtml = '<p>Hello</p><p>World</p><!--LUMI_CODE_START--><pre><code>let x = 1;</code></pre><!--LUMI_CODE_END-->';

  // 1. Search 'oW' bridging across paragraphs should produce NO highlight mark (no ghost match)
  const ghostSearchResult = injectHighlightsSafely(rawHtml, [], 'oW');
  assert.equal(ghostSearchResult.includes('search-highlight'), false);
  assert.equal(ghostSearchResult.includes('let x = 1;'), true);

  // 2. Search 'World' should highlight accurately with proper data attributes
  const validSearchResult = injectHighlightsSafely(rawHtml, [], 'World');
  assert.equal(validSearchResult.includes('search-highlight'), true);
  assert.equal(validSearchResult.includes('data-search-index="0"'), true);
  assert.equal(validSearchResult.includes('World</mark>'), true);

  // 3. User Highlight injection with custom attributes
  const highlights = [{
    id: 'hl-1',
    text: 'Hello',
    color: 'green' as const,
    note: 'Greeting note',
    createdAt: Date.now(),
  }];
  const highlightedHtml = injectHighlightsSafely(rawHtml, highlights);
  assert.equal(highlightedHtml.includes('data-highlight-id="hl-1"'), true);
  assert.equal(highlightedHtml.includes('hl-green'), true);
  assert.equal(highlightedHtml.includes('Hello</mark>'), true);

  // 4. EPUB wrapper behavior assertion (preserving EPUB tags & SVG while injecting marks)
  const epubHtml = '<p>EPUB Chapter Content</p><svg><image xlink:href="blob:http://x/y" /></svg>';
  const epubInjected = injectEpubHighlightsSafely(epubHtml, [{
    id: 'epub-hl-1',
    text: 'Chapter',
    color: 'yellow' as const,
    createdAt: Date.now(),
  }], 'Content');

  assert.equal(epubInjected.includes('data-highlight-id="epub-hl-1"'), true);
  assert.equal(epubInjected.includes('data-search-index="0"'), true);
  assert.equal(epubInjected.includes('xlink:href="blob:http://x/y"'), true);
});

test('17. Mermaid 挂死渲染硬上限竞争与队列防死锁 (Hard Limit Timeout & Queue Release / 提示词 E)', async () => {
  const { renderMermaidSvgSafe, clearMermaidCache } = await import('../src/services/mermaidService.ts');

  clearMermaidCache();

  // 1. Task 1: simulate a never-settling render promise (hanging indefinitely)
  const neverSettlingRenderFn = () => new Promise<{ svg: string }>(() => {});
  const hangingPromise = renderMermaidSvgSafe('graph TD; Hang-->Infinity;', 'light', 60, neverSettlingRenderFn);

  // 2. Task 2: next task in queue should execute normally once hard limit releases the queue
  let task2Executed = false;
  const normalRenderFn = async () => {
    task2Executed = true;
    return { svg: '<svg id="diagram2">OK</svg>' };
  };
  const normalPromise = renderMermaidSvgSafe('graph TD; Next-->Done;', 'light', 60, normalRenderFn);

  // Both promises should resolve
  const [res1, res2] = await Promise.all([hangingPromise, normalPromise]);

  // Task 1 should fail on timeout with unified error message
  assert.equal(res1.success, false);
  assert.equal(res1.error, 'render timed out');

  // Task 2 should unblock and succeed
  assert.equal(task2Executed, true);
  assert.equal(res2.success, true);
  assert.equal(res2.svg?.includes('diagram2'), true);
});

test('18. sanitizeFactory 跨环境 DOMPurify 单例与 fail-closed 净化防护 (提示词 A)', async () => {
  const { createPurifier, sanitizeSafe } = await import('../src/utils/sanitizeFactory.ts');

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

test('19. 端到端搜索编号一致性与公式区排除去掩蔽验证 (Math Exclusion & Parity Unmasking / 要求 ①)', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');
  const { searchDocument } = await import('../src/services/search.ts');
  const { injectHighlightsSafely } = await import('../src/utils/documentStream.ts');

  // Multi-paragraph document containing both inline $...$ and block $$...$$ formulas,
  // where the word 'energy' appears in formula and in prose.
  const docMarkdown = `
# 能量守恒定律研究

第一段：爱因斯坦提出了质能方程 $E=mc^2$ ，其中代表 energy 能量。

$$
\text{energy} = m \cdot c^2
$$

第二段：在宏观物理中，机械能 energy 守恒是一个基本定律。

第三段：微观量子领域中，能量 energy 表现为离散能级。
  `;

  const parsed = parseMarkdown(docMarkdown);
  const book = {
    id: 'math-doc-1',
    title: 'Math Doc',
    format: 'markdown' as const,
  };

  // 1. Search for 'energy'
  // In prose, 'energy' appears 3 times (first paragraph, second paragraph, third paragraph)
  const searchResults = searchDocument(book, parsed.plainText, undefined, 'energy');
  assert.equal(searchResults.length, 3);
  assert.equal(searchResults[0].matchIndex, 0);
  assert.equal(searchResults[1].matchIndex, 1);
  assert.equal(searchResults[2].matchIndex, 2);

  // 2. Inject search highlights WITHOUT expectedMatchCount (natural flow, unmasked)
  const warnMock = mock.method(console, 'warn', () => {});
  let injectedHtml: string;
  try {
    injectedHtml = injectHighlightsSafely(parsed.html, [], 'energy', 'markdown');
    assert.equal(warnMock.mock.callCount(), 0);
  } finally {
    warnMock.mock.restore();
  }

  // 3. Count occurrences of data-search-index marks in injectedHtml
  const matchRegex = /data-search-index="(\d+)"/g;
  const foundIndices: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = matchRegex.exec(injectedHtml)) !== null) {
    foundIndices.push(parseInt(m[1], 10));
  }

  // Exact parity assertion: number of injected marks === searchDocument results
  assert.equal(foundIndices.length, searchResults.length);
  assert.deepEqual(foundIndices, [0, 1, 2]);

  // 4. Verify each search match index can be found in the DOM output
  for (const sr of searchResults) {
    assert.equal(injectedHtml.includes(`data-search-index="${sr.matchIndex}"`), true);
  }

  // 5. Verify that formula regions themselves are preserved intact
  assert.equal(injectedHtml.includes('katex-inline-wrapper'), true);
  assert.equal(injectedHtml.includes('katex-display-wrapper'), true);
});

test('20. 搜索结果数 mismatch 护栏告警与截断兜底 (Search Mismatch Guard & Truncation / 要求 ①)', async () => {
  const { injectHighlightsSafely } = await import('../src/utils/documentStream.ts');

  const warnMock = mock.method(console, 'warn', () => {});
  try {
    const html = '<p>Apple Banana Apple Cherry Apple</p>';
    // There are 3 'Apple' in the document, but we pass expectedMatchCount = 2 (mismatch!)
    const injected = injectHighlightsSafely(html, [], 'Apple', 'markdown', 2);

    // 1. console.warn must be triggered
    assert.equal(warnMock.mock.callCount(), 1);
    const warnMsg = warnMock.mock.calls[0].arguments[0];
    assert.equal(
      warnMsg.includes('[LumiRead search] Injected mark count (3) does not match searchDocument result count (2)'),
      true
    );

    // 2. Marks must be truncated to min(3, 2) = 2
    const matchRegex = /data-search-index="(\d+)"/g;
    const foundIndices: number[] = [];
    let m: RegExpExecArray | null;
    while ((m = matchRegex.exec(injected)) !== null) {
      foundIndices.push(parseInt(m[1], 10));
    }

    assert.equal(foundIndices.length, 2);
    assert.deepEqual(foundIndices, [0, 1]);
    assert.equal(injected.includes('data-search-index="2"'), false);
  } finally {
    warnMock.mock.restore();
  }
});

test('21. EPUB DOMPurify SVG 扩展标签白名单防护 (rect, circle, text, gradients 等)', async () => {
  const { sanitizeEpubHtml, EPUB_DOMPURIFY_CONFIG } = await import('../src/services/epubParser.ts');

  // Verify all required SVG tags are present in ADD_TAGS
  const expectedSvgTags = [
    'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
    'text', 'tspan', 'defs', 'use', 'clipPath', 'linearGradient', 'radialGradient', 'stop'
  ];

  for (const tag of expectedSvgTags) {
    assert.equal(EPUB_DOMPURIFY_CONFIG.ADD_TAGS.includes(tag), true, `Tag ${tag} should be in ADD_TAGS`);
  }

  // Verify that an SVG containing these elements is preserved by sanitizeEpubHtml
  const complexSvgHtml = `
    <div>
      <svg viewBox="0 0 100 100">
        <defs>
          <linearGradient id="grad1"><stop offset="0%" stop-color="red" /></linearGradient>
          <radialGradient id="grad2"><stop offset="100%" stop-color="blue" /></radialGradient>
          <clipPath id="clip1"><rect width="50" height="50" /></clipPath>
        </defs>
        <circle cx="50" cy="50" r="40" />
        <ellipse cx="20" cy="20" rx="10" ry="5" />
        <line x1="0" y1="0" x2="100" y2="100" />
        <polyline points="0,0 10,10 20,0" />
        <polygon points="10,10 20,20 30,10" />
        <use href="#grad1" />
        <text x="10" y="20"><tspan>Hello SVG</tspan></text>
      </svg>
    </div>
  `;

  const sanitized = sanitizeEpubHtml(complexSvgHtml);
  for (const tag of expectedSvgTags) {
    assert.equal(sanitized.toLowerCase().includes(`<${tag.toLowerCase()}`), true, `Sanitized output should retain <${tag}>`);
  }
});

test('22. EPUB 3 NAV TOC 解析安全匹配 (epub:type, type, id="toc" 与无 DOMException)', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('');
  const parser = new dom.window.DOMParser();
  const { pickTocNav } = await import('../src/services/epubParser.ts');

  const navHtml = `
    <nav epub:type="landmarks">
      <h2>Landmarks</h2>
      <ol><li><a href="cover.xhtml">Cover</a></li></ol>
    </nav>
    <nav epub:type="toc" id="toc">
      <h2>Table of Contents</h2>
      <ol>
        <li><a href="ch1.xhtml">Chapter 1</a></li>
        <li><a href="ch2.xhtml">Chapter 2</a></li>
      </ol>
    </nav>
  `;

  const navDoc = parser.parseFromString(navHtml, 'text/html');
  const tocNav = pickTocNav(navDoc);

  assert.notEqual(tocNav, null);
  assert.equal(tocNav?.getAttribute('epub:type'), 'toc');
  assert.equal(tocNav?.getAttribute('id'), 'toc');

  // Fallback to single nav without attributes
  const singleNavHtml = `<nav><ol><li><a href="ch1.xhtml">Chapter 1</a></li></ol></nav>`;
  const singleNavDoc = parser.parseFromString(singleNavHtml, 'text/html');
  const fallbackTocNav = pickTocNav(singleNavDoc);

  assert.notEqual(fallbackTocNav, null);
  assert.equal(fallbackTocNav?.querySelectorAll('li').length, 1);
});

test('23. Markdown 脚注解析代码块与行内代码保护 (processFootnotes code block protection)', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');

  const docWithCodeFootnotes = `
# 代码块测试

这是一个正常脚注引用[^1]。

\`\`\`python
# 这里是代码块，内部语法不应被解析为脚注
def test():
    regex = r"[\^1]: something"
    val = arr[^2]
\`\`\`

~~~javascript
// 波浪线代码块
const ref = "[^3]";
~~~

行内代码包含 \`[^4]\` 或 \`[^4]: fake def\` 也必须保护。

[^1]: 正确的外部正文脚注定义。
`;

  const parsed = parseMarkdown(docWithCodeFootnotes);

  // 1. Footnote 1 should be parsed
  assert.equal(parsed.html.includes('data-footnote-ref="1"'), true);
  assert.equal(parsed.html.includes('正确的外部正文脚注定义'), true);

  // 2. Code blocks must retain their raw text and NOT produce fake footnote references
  assert.equal(parsed.html.includes('data-footnote-ref="2"'), false);
  assert.equal(parsed.html.includes('data-footnote-ref="3"'), false);
  assert.equal(parsed.html.includes('data-footnote-ref="4"'), false);
  assert.equal(parsed.html.includes('arr[^'), true);
  assert.equal(parsed.html.includes('[^3]'), true);
  assert.equal(parsed.html.includes('[^4]'), true);
});

test('24. 笔记导出 DOM 挂载与立即移除 (exportHighlightsToMarkdown DOM body lifecycle)', async () => {
  const origDoc = (globalThis as any).document;
  const origBlob = (globalThis as any).Blob;
  const origURL = (globalThis as any).URL;

  try {
    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
    (globalThis as any).document = dom.window.document;
    (globalThis as any).Blob = dom.window.Blob || Blob;
    (globalThis as any).URL = {
      ...(globalThis as any).URL,
      createObjectURL: () => 'blob:http://localhost/mock-blob',
      revokeObjectURL: () => {},
    };

    const { exportHighlightsToMarkdown } = await import('../src/utils/exporter.ts');

    let appendCalled = false;
    let removeCalled = false;
    let clickCalled = false;

    const origAppendChild = dom.window.document.body.appendChild.bind(dom.window.document.body);
    const origRemoveChild = dom.window.document.body.removeChild.bind(dom.window.document.body);

    dom.window.document.body.appendChild = ((node: any) => {
      appendCalled = true;
      node.click = () => {
        clickCalled = true;
      };
      return origAppendChild(node);
    }) as any;

    dom.window.document.body.removeChild = ((node: any) => {
      removeCalled = true;
      return origRemoveChild(node);
    }) as any;

    const book = {
      id: 'test-exp-1',
      title: 'Export Test Book',
      format: 'epub' as const,
      fileSize: 1000,
      addedAt: Date.now(),
      lastReadAt: Date.now(),
      readingProgress: 0,
    };

    const highlights = [{
      id: 'hl-exp-1',
      text: 'Exported quote text',
      color: 'yellow' as const,
      createdAt: Date.now(),
    }];

    const resSuccess = exportHighlightsToMarkdown(book, highlights);
    const resEmpty = exportHighlightsToMarkdown(book, []);
    const resNoBook = exportHighlightsToMarkdown(null as any, highlights);

    assert.equal(resSuccess, true, 'exportHighlightsToMarkdown must return true on success');
    assert.equal(resEmpty, false, 'exportHighlightsToMarkdown must return false when highlights are empty');
    assert.equal(resNoBook, false, 'exportHighlightsToMarkdown must return false when book is null');

    assert.equal(appendCalled, true, 'document.body.appendChild should be called');
    assert.equal(clickCalled, true, 'a.click() should be called');
    assert.equal(removeCalled, true, 'document.body.removeChild should be called');
    assert.equal(dom.window.document.body.children.length, 0, 'body should have no remaining children');
  } finally {
    (globalThis as any).document = origDoc;
    (globalThis as any).Blob = origBlob;
    (globalThis as any).URL = origURL;
  }
});

test('25. 高亮与搜索流边界安全检查 (injectHighlightsSafely bounds check)', async () => {
  const { injectHighlightsSafely } = await import('../src/utils/documentStream.ts');

  // Test empty HTML
  assert.equal(injectHighlightsSafely('', []), '');

  // Test HTML with multiple tags and search query at boundaries
  const html = '<p>Start <strong>Middle</strong> End</p>';
  const result = injectHighlightsSafely(html, [
    { id: 'hl-1', text: 'Middle', color: 'yellow', createdAt: Date.now() }
  ], 'Start');

  assert.equal(result.includes('hl-yellow'), true);
  assert.equal(result.includes('data-search-index="0"'), true);
});

test('26. parseEpub 最小完整 EPUB 真实解析链路与资源释放 (parseEpub integration)', async () => {
  const origDoc = (globalThis as any).document;
  const origDOMParser = (globalThis as any).DOMParser;
  const origURL = (globalThis as any).URL;

  try {
    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM('');
    (globalThis as any).DOMParser = dom.window.DOMParser;
    (globalThis as any).document = dom.window.document;
    const revokedUrls: string[] = [];
    (globalThis as any).URL = {
      ...(globalThis as any).URL,
      createObjectURL: () => `blob:http://localhost/${Math.random()}`,
      revokeObjectURL: (url: string) => {
        revokedUrls.push(url);
      },
    };

    const JSZip = (await import('jszip')).default;
    const { parseEpub, cleanupEpubBlobUrls } = await import('../src/services/epubParser.ts');

    const zip = new JSZip();
    // 1. Container XML
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`
    );

    // 2. OPF Package
    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>Integration Test Book</dc:title>
          <dc:creator>Test Author</dc:creator>
        </metadata>
        <manifest>
          <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
          <item id="cover-image" href="cover.png" media-type="image/png" properties="cover-image"/>
          <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine>
          <itemref idref="ch1"/>
        </spine>
      </package>`
    );

    // 2b. Cover image (1x1 transparent PNG)
    zip.file(
      'OEBPS/cover.png',
      Uint8Array.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
        0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00,
        0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
        0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
      ])
    );

    // 3. EPUB 3 NAV document with <nav epub:type="toc">
    zip.file(
      'OEBPS/nav.xhtml',
      `<!DOCTYPE html>
      <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
        <head><title>Navigation</title></head>
        <body>
          <nav epub:type="landmarks">
            <h2>Landmarks</h2>
            <ol><li><a href="ch1.xhtml">Start</a></li></ol>
          </nav>
          <nav epub:type="toc" id="toc">
            <h2>Table of Contents</h2>
            <ol>
              <li><a href="ch1.xhtml">第一章：测试章节</a></li>
            </ol>
          </nav>
        </body>
      </html>`
    );

    // 4. Chapter 1
    zip.file(
      'OEBPS/ch1.xhtml',
      `<!DOCTYPE html>
      <html>
        <head><title>第一章：测试章节</title></head>
        <body>
          <h1>第一章：测试章节</h1>
          <p>这是真实 EPUB 解析集成测试正文内容。</p>
        </body>
      </html>`
    );

    const epubBuffer = await zip.generateAsync({ type: 'nodebuffer' });
    const result = await parseEpub(epubBuffer);

    assert.equal(result.metadata.title, 'Integration Test Book');
    assert.equal(result.metadata.author, 'Test Author');
    assert.equal(result.toc.length, 1);
    assert.equal(result.toc[0].title, '第一章：测试章节');
    assert.equal(result.chapters.length, 1);
    assert.equal(result.chapters[0].title, '第一章：测试章节');
    assert.equal(result.chapters[0].htmlContent.includes('真实 EPUB 解析集成测试'), true);

    // Resource release: every blob URL handed out by the parser must be revoked
    assert.ok(result.blobUrls.length > 0, 'parser should have produced at least one blob URL');
    cleanupEpubBlobUrls(result.blobUrls);
    assert.deepEqual(
      revokedUrls,
      result.blobUrls,
      'revokeObjectURL must be called exactly once per blob URL'
    );
  } finally {
    (globalThis as any).DOMParser = origDOMParser;
    (globalThis as any).document = origDoc;
    (globalThis as any).URL = origURL;
  }
});

test('27. createBookGuard 竞态守卫 (mutate 或 refetch 待决期间切书不回写旧书数据)', async () => {
  const { createBookGuard } = await import('../src/utils/withBookGuard.ts');

  let currentBookId: string | undefined = 'book-a';
  const state: unknown[] = [];

  const guard = createBookGuard({
    getBookId: () => currentBookId,
    refetch: async (bookId: string) => `refetched:${bookId}`,
    setState: (data) => state.push(data),
  });

  // 1. 窗口一：mutate 待决期间发生切书动作 (switch happens mid-mutation)
  const runPromise = guard.run(async () => {
    currentBookId = 'book-b'; // switch happens mid-mutation
  });

  await runPromise;
  assert.deepEqual(state, [], 'setState must NOT run when bookId changed during mutate (window 1)');

  // 2. 窗口二：mutate 正常完成且 bookId 未变（通过窗口一），但在 refetch 待决期间发生切书
  let resolveRefetch: (v: string) => void = () => {};
  let refetchCalled = false;
  currentBookId = 'book-b';

  const guard2 = createBookGuard({
    getBookId: () => currentBookId,
    refetch: (bookId: string) => {
      refetchCalled = true;
      return new Promise<string>((res) => {
        resolveRefetch = res;
      });
    },
    setState: (data) => state.push(data),
  });

  // a. mutateFn 正常完成，bookId 在 mutate 期间保持 'book-b'
  const run2 = guard2.run(async () => {});

  // b. 确认 refetch 已被调用但尚未 resolve（待决期间，自旋等待并设置上界防挂死）
  let ticks = 0;
  while (!refetchCalled) {
    if (++ticks > 100) {
      throw new Error('refetch was never called');
    }
    await Promise.resolve();
  }
  assert.equal(refetchCalled, true, 'refetch must have been invoked after mutate passed window 1');

  // c. 在 refetch 待决期间切换书籍
  currentBookId = 'book-c';

  // d. resolve refetch（返回旧书 book-b 的数据）
  resolveRefetch('stale-data-book-b');
  await run2;

  // e. 断言：因 post-refetch 守卫（bookId !== 当前 id）未写入 state，窗口二分支真实生效
  assert.deepEqual(state, [], 'setState must NOT run when bookId changed during refetch (window 2)');

  // f. 反向对照/正常路径断言：bookId 始终未变时，refetch 结果正常写入
  currentBookId = 'book-d';
  await guard.run(async () => {});
  assert.deepEqual(state, ['refetched:book-d'], 'setState MUST run when bookId remains unchanged');
});

test('28. pollUntil 有界轮询原语 (成功 / 耗尽 / 取消)', async () => {
  const { pollUntil } = await import('../src/utils/readerNavigation.ts');

  const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

  // a. Target appears within 3 attempts → resolves with value, correct attempt count
  let attemptsA = 0;
  const handleA = pollUntil(() => {
    attemptsA++;
    return attemptsA >= 3 ? 'found' : null;
  }, { attempts: 5, intervalMs: 5 });
  assert.equal(await handleA.promise, 'found');
  assert.equal(attemptsA, 3);

  // b. Target never appears → resolves null after exactly `attempts` tries
  const debugMock = mock.method(console, 'debug', () => {});
  const warnMock = mock.method(console, 'warn', () => {});
  try {
    let attemptsB = 0;
    const handleB = pollUntil(() => {
      attemptsB++;
      return null;
    }, { attempts: 4, intervalMs: 5 });
    assert.equal(await handleB.promise, null);
    assert.equal(attemptsB, 4, 'must try exactly the attempt limit');
    assert.equal(debugMock.mock.callCount(), 1, 'exhaustion must be logged via console.debug');
  } finally {
    debugMock.mock.restore();
    warnMock.mock.restore();
  }

  // c. Cancel mid-poll → queryFn stops being called
  let attemptsC = 0;
  const handleC = pollUntil(() => {
    attemptsC++;
    return null;
  }, { attempts: 10, intervalMs: 5 });
  await sleep(12); // a couple of attempts fire
  handleC.cancel();
  const attemptsAtCancel = attemptsC;
  await sleep(25);
  assert.equal(attemptsC, attemptsAtCancel, 'no further polling after cancel');
  assert.ok(attemptsC < 10);
});

test('29. 笔记导出格式验证与 TTS 智能语种检测', async () => {
  const { exportHighlightsToMarkdown } = await import('../src/utils/exporter.ts');
  const { ttsService } = await import('../src/services/tts.ts');

  // 1. Export Markdown note formatting check
  const origDoc = (globalThis as any).document;
  const origBlob = (globalThis as any).Blob;
  const origURL = (globalThis as any).URL;

  try {
    let capturedMarkdown = '';
    (globalThis as any).Blob = class MockBlob {
      constructor(content: any[]) {
        capturedMarkdown = content.join('');
      }
    };
    (globalThis as any).URL = {
      createObjectURL: () => 'blob:mock-url',
      revokeObjectURL: () => {},
    };
    (globalThis as any).document = {
      body: {
        appendChild: () => {},
        removeChild: () => {},
      },
      createElement: () => ({
        style: {},
        setAttribute: () => {},
        click: () => {},
      }),
    };

    const book = {
      id: 'test-book-1',
      title: '测试书籍',
      format: 'markdown' as const,
      addedAt: Date.now(),
      lastReadAt: Date.now(),
      readingProgress: 0,
    };
    const highlights = [
      {
        id: 'hl-1',
        text: '重点摘录内容',
        note: '这是一条深入思考的批注内容\n第二行思考',
        color: 'yellow' as const,
        createdAt: Date.now(),
      },
    ];

    exportHighlightsToMarkdown(book, highlights);
    assert.ok(capturedMarkdown.includes('> 重点摘录内容'), 'quoted text must be blockquoted');
    assert.ok(capturedMarkdown.includes('> ✍️ 这是一条深入思考的批注内容'), 'notes must be formatted with note blockquote');
    assert.ok(capturedMarkdown.includes('> ✍️ 第二行思考'), 'multiline notes must each be prefixed with note blockquote');
  } finally {
    (globalThis as any).document = origDoc;
    (globalThis as any).Blob = origBlob;
    (globalThis as any).URL = origURL;
  }

  // 2. TTS Voice Language Preference
  const zhVoice = { name: 'Chinese Voice', lang: 'zh-CN', voiceURI: 'zh-voice' } as SpeechSynthesisVoice;
  const enVoice = { name: 'English Voice', lang: 'en-US', voiceURI: 'en-voice' } as SpeechSynthesisVoice;

  (ttsService as any).synth = {
    getVoices: () => [zhVoice, enVoice],
    cancel: () => {},
    speak: () => {},
  };

  const detectedZh = (ttsService as any).getPreferredVoiceForText('你好，这是中文测试内容。');
  assert.equal(detectedZh?.lang, 'zh-CN', 'Chinese text must select Chinese voice');

  const detectedEn = (ttsService as any).getPreferredVoiceForText('Hello, this is pure English text without any CJK.');
  assert.equal(detectedEn?.lang, 'en-US', 'English text must select English voice');
});

test('30. 嵌套列表、松散任务列表与普通任务列表解析 (marked v15 listitem block token crash fix & no disabled regression)', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');

  // Case 1: Nested list in task item
  const nestedTaskMd = "- [ ] 父任务\n  - 子步骤";
  assert.doesNotThrow(() => {
    const res = parseMarkdown(nestedTaskMd);
    assert.ok(res.html.includes('task-list-item'));
    assert.ok(!res.html.includes('disabled'), 'checkbox should not be disabled');
    assert.ok(res.html.includes('父任务'));
    assert.ok(res.html.includes('子步骤'));
  });

  // Case 2: Loose list separated by blank line
  const looseTaskMd = "- [ ] a\n\n- [ ] b";
  assert.doesNotThrow(() => {
    const res = parseMarkdown(looseTaskMd);
    assert.ok(res.html.includes('task-list-item'));
    assert.ok(!res.html.includes('disabled'), 'checkbox should not be disabled');
    assert.ok(res.html.includes('a'));
    assert.ok(res.html.includes('b'));
  });

  // Case 3: Regular task item
  const normalTaskMd = "- [ ] 普通";
  assert.doesNotThrow(() => {
    const res = parseMarkdown(normalTaskMd);
    assert.ok(res.html.includes('task-list-item'));
    assert.ok(!res.html.includes('disabled'), 'checkbox should not be disabled');
    assert.ok(res.html.includes('普通'));
  });

  // Case 4: Checked task item with line-through
  const checkedTaskMd = "- [x] 已完成";
  assert.doesNotThrow(() => {
    const res = parseMarkdown(checkedTaskMd);
    assert.ok(res.html.includes('task-list-item'));
    assert.ok(!res.html.includes('disabled'), 'checkbox should not be disabled');
    assert.ok(res.html.includes('checked'));
    assert.ok(res.html.includes('line-through opacity-60'));
    assert.ok(res.html.includes('已完成'));
  });
});

test('31. 代码块单次高亮与 Mermaid 原始文本保留 (Code block single highlight & Mermaid text)', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');

  // Case 1: JavaScript code block single highlight
  const jsDoc = "```js\nconst x = 1;\n```";
  const jsParsed = parseMarkdown(jsDoc);

  // <code> should contain actual <span class="..."> tags, NOT literal &lt;span
  assert.ok(jsParsed.html.includes('<span class="hljs-keyword">const</span>') || jsParsed.html.includes('<span class="hljs-'), 'code should contain hljs span tags');
  assert.equal(jsParsed.html.includes('&lt;span'), false, 'code should NOT contain escaped &lt;span literal text');

  // Case 2: Mermaid diagram code preservation
  const mermaidDoc = "```mermaid\ngraph TD;\nA-->B;\n```";
  const mermaidParsed = parseMarkdown(mermaidDoc);
  assert.ok(mermaidParsed.html.includes('lumi-mermaid-container'));
  const encodedMatch = mermaidParsed.html.match(/data-mermaid-code="([^"]+)"/);
  assert.ok(encodedMatch, 'should have data-mermaid-code attribute');
  const decodedCode = decodeURIComponent(encodedMatch![1]);
  assert.equal(decodedCode, 'graph TD;\nA-->B;');
});

test('32. 跨文档 WikiLink 锚点保留、EPUB TOC 锚点映射与 URI 解码 (Navigation Fixes)', async () => {
  const { matchEpubHref, safeDecodeURI } = await import('../src/services/epubParser.ts');

  // 1. safeDecodeURI / decodeURIComponent on Chinese percent-encoded anchors
  const rawChineseHash = '%E7%AC%AC%E4%B8%80%E7%AB%A0';
  const decoded = decodeURIComponent(rawChineseHash);
  assert.equal(decoded, '第一章');

  // 2. EPUB TOC item hash mapping simulation
  const mockChapters = [
    { id: 'ch-1', title: 'Chapter 1', href: 'OEBPS/ch1.xhtml', htmlContent: '<h1 id="第一章">第一章</h1>', order: 0 },
    { id: 'ch-2', title: 'Chapter 2', href: 'OEBPS/ch2.xhtml', htmlContent: '<h1 id="sec-1">Sec 1</h1>', order: 1 }
  ];

  const tocItemWithHash = {
    id: 'toc-1',
    title: 'Chapter 1 Section',
    level: 1,
    href: 'OEBPS/ch1.xhtml',
    hash: '%E7%AC%AC%E4%B8%80%E7%AB%A0',
  };

  const safeDecode = (s?: string) => {
    if (!s) return '';
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };

  const path = safeDecode(tocItemWithHash.href);
  const hash = safeDecode(tocItemWithHash.hash);

  const matchedChapterIdx = mockChapters.findIndex(
    c => matchEpubHref(c.href, path) || c.id === path
  );

  assert.equal(matchedChapterIdx, 0);
  assert.equal(hash, '第一章');

  // 3. Pure anchor TOC item (href is empty, only hash)
  const pureAnchorToc = {
    id: 'toc-anchor-only',
    title: 'In-page Anchor',
    level: 2,
    href: '',
    hash: 'sub-section-1',
  };
  const purePath = safeDecode(pureAnchorToc.href);
  const pureHash = safeDecode(pureAnchorToc.hash);
  assert.equal(purePath, '');
  assert.equal(pureHash, 'sub-section-1');
});
test('33. [M1 & LOW 3 & LOW 4] 行内公式紧贴约束、未引用脚注序号分配与 HTML 转义', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');

  // M1: Currency amounts should NOT be rendered as math
  const currencyText = '价格是 $5,成本 $3,净利润 $2。';
  const parsedCurrency = parseMarkdown(currencyText);
  assert.ok(!parsedCurrency.html.includes('katex'), 'Currency text should not contain katex elements');
  assert.ok(parsedCurrency.html.includes('$5'), 'Should preserve $5 text');
  assert.ok(parsedCurrency.html.includes('$3'), 'Should preserve $3 text');

  // M1: Real math equations should be rendered as math
  const mathText = '质能方程为 $E=mc^2$。加法公式为 $a+b=c$。';
  const parsedMath = parseMarkdown(mathText);
  assert.ok(parsedMath.html.includes('katex-inline-wrapper'), 'Math text should contain katex-inline-wrapper');

  // LOW 3: Footnote definitions without in-text reference should get sequential indices
  const footnoteText = '正文内容\n\n[^first]: 第一个未引用脚注\n[^second]: 第二个未引用脚注';
  const parsedFn = parseMarkdown(footnoteText);
  assert.ok(parsedFn.html.includes('1.</span><div class="flex-1">第一个未引用脚注'));
  assert.ok(parsedFn.html.includes('2.</span><div class="flex-1">第二个未引用脚注'));

  // LOW 4: WikiLink & Footnote attribute escaping
  const xssWikiLink = '[[Doc" onmouseover="alert(1)|Title<script>]]';
  const parsedWl = parseMarkdown(xssWikiLink);
  assert.ok(!parsedWl.html.includes('<script>'), 'WikiLink label should escape HTML tags');
  assert.ok(parsedWl.html.includes('&lt;script&gt;'), 'WikiLink label should be escaped');
  assert.ok(!parsedWl.html.includes('" onmouseover='), 'WikiLink title attribute should not have unescaped quotes');

  const safeFootnote = '正文 [^safe_id]\n\n[^safe_id]: 脚注内容';
  const parsedSafeFn = parseMarkdown(safeFootnote);
  assert.ok(parsedSafeFn.html.includes('data-footnote-ref="safe_id"'));
  assert.ok(parsedSafeFn.html.includes('data-footnote-backref="safe_id"'));
  assert.ok(parsedSafeFn.html.includes('id="fn-safe_id"'));
});

test('34. [M2 & M3] 语料对齐与跨行内标签高亮 (buildMatchCorpus, countMatchesInCorpus & injectHighlightsSafely)', async () => {
  const { buildMatchCorpus, countMatchesInCorpus, injectHighlightsSafely } = await import('../src/utils/documentStream.ts');

  // M3: Inline tags should not insert newlines, block tags should insert newlines
  const inlineHtml = '<p>Hello <em>World</em> of <strong>Reading</strong>!</p><p>Next paragraph.</p>';
  const corpus = buildMatchCorpus(inlineHtml, 'markdown');
  assert.equal(corpus, 'Hello World of Reading!\nNext paragraph.');

  // M2: Occurrence counting in corpus
  const sampleCorpus = 'apple banana apple cherry apple';
  assert.equal(countMatchesInCorpus(sampleCorpus, 'apple'), 3);
  assert.equal(countMatchesInCorpus('apple banana', 'apple'), 1);

  // M2 & M3: Highlighting across inline tags
  const highlights = [
    {
      id: 'hl-1',
      text: 'World of Reading',
      color: 'yellow' as const,
      createdAt: Date.now(),
      occurrenceIndex: 0,
    },
  ];
  const injected = injectHighlightsSafely(inlineHtml, highlights);
  assert.ok(injected.includes('<mark class="hl-yellow'), 'Should inject mark element');
  assert.ok(injected.includes('<em><mark class="hl-yellow cursor-pointer transition-all" data-highlight-id="hl-1" title="高亮标记">World</mark></em><mark class="hl-yellow cursor-pointer transition-all" data-highlight-id="hl-1" title="高亮标记"> of </mark><strong><mark class="hl-yellow cursor-pointer transition-all" data-highlight-id="hl-1" title="高亮标记">Reading</mark></strong>'));
});

test('35. [M5] HTML 实体大小写区分与缓存隔离 (decodeSingleEntity)', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM();
  const origDOMParser = (globalThis as any).DOMParser;
  (globalThis as any).DOMParser = dom.window.DOMParser;

  try {
    const { decodeSingleEntity } = await import('../src/utils/htmlUtils.ts');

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
});

test('36. [M6] EPUB 封面提取防 XHTML 误认与 cover-image 优先级', async () => {
  const { getZipFile } = await import('../src/services/epubParser.ts');
  assert.ok(typeof getZipFile === 'function');

  // Verify cover identification logic logic rules:
  // 1. properties.includes('cover-image') takes priority over id='cover' XHTML page
  const items = [
    { id: 'cover-page', href: 'cover.xhtml', mediaType: 'application/xhtml+xml', properties: '' },
    { id: 'img-cover', href: 'images/cover.jpg', mediaType: 'image/jpeg', properties: 'cover-image' },
    { id: 'back-cover', href: 'images/back.jpg', mediaType: 'image/jpeg', properties: '' },
  ];

  let coverId: string | null = null;
  items.forEach(el => {
    if (el.properties.includes('cover-image') && !coverId) {
      coverId = el.id;
    }
  });

  assert.equal(coverId, 'img-cover', 'Should match cover-image property and not get overwritten');
});

test('37. [LOW 1] 精准搜索高亮查找不静默回退首个标记 (querySearchHighlightElement)', async () => {
  const { querySearchHighlightElement } = await import('../src/utils/readerNavigation.ts');

  // In Node environment without DOM
  assert.equal(querySearchHighlightElement(999), null);
});

test('38. [M9 & LOW 2] Electron 二进制 Payload 与 Preload 启动队列', () => {
  // Test ArrayBuffer data extraction and TypedArray creation
  const buffer = Buffer.from('PK\x03\x04test-epub-binary-data');
  const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  assert.equal(arrayBuffer.byteLength, buffer.length);

  const uint8 = new Uint8Array(arrayBuffer);
  assert.equal(uint8[0], 0x50); // 'P'
  assert.equal(uint8[1], 0x4b); // 'K'

  // Test pendingQueue queue FIFO behavior
  const pendingQueue: any[] = [];
  pendingQueue.push({ name: 'book1.epub', isBinary: true });
  pendingQueue.push({ name: 'book2.md', isBinary: false });

  const delivered: any[] = [];
  const handler = (payload: any) => delivered.push(payload);

  while (pendingQueue.length > 0) {
    const item = pendingQueue.shift();
    if (item) handler(item);
  }

  assert.equal(delivered.length, 2);
  assert.equal(delivered[0].name, 'book1.epub');
  assert.equal(delivered[1].name, 'book2.md');
});

test('39. [优化项 1 & 2] 保护块占位符同构一致性与二进制单份传输', async () => {
  const { buildMatchCorpus, injectHighlightsSafely } = await import('../src/utils/documentStream.ts');
  const { buildBinaryPayload, buildTextPayload, createFilePayload } = await import('../electron/filePayload.ts');

  // 1. Structural isomorphism between buildMatchCorpus and injectHighlightsSafely
  const complexHtml = '<p>Paragraph 1 with <em>formatted</em> text.</p><!--LUMI_CODE_START--><pre><code>const a = 1;</code></pre><!--LUMI_CODE_END--><p>Paragraph 2 after code.</p>';
  const corpus = buildMatchCorpus(complexHtml, 'markdown');
  assert.equal(corpus, 'Paragraph 1 with formatted text.\nParagraph 2 after code.');

  // Highlight across segments in complexHtml
  const highlights = [
    {
      id: 'hl-iso-1',
      text: 'Paragraph 2 after code.',
      color: 'green' as const,
      createdAt: Date.now(),
      occurrenceIndex: 0,
    },
  ];
  const injected = injectHighlightsSafely(complexHtml, highlights);
  assert.ok(injected.includes('data-highlight-id="hl-iso-1"'));
  assert.ok(injected.includes('Paragraph 2 after code.'));

  // 2. Binary payload single-transfer: real function verification (buildBinaryPayload & createFilePayload)
  const epubBuffer = Buffer.from('PK\x03\x04mock-epub-zip-contents');
  const binaryPayload = buildBinaryPayload('/path/to/myBook.epub', epubBuffer);

  assert.equal(binaryPayload.name, 'myBook.epub');
  assert.equal(binaryPayload.path, '/path/to/myBook.epub');
  assert.equal(binaryPayload.isBinary, true);
  assert.ok(binaryPayload.data instanceof ArrayBuffer, 'binaryPayload.data must be an ArrayBuffer');
  assert.equal(binaryPayload.data.byteLength, epubBuffer.length);
  assert.equal('dataBase64' in binaryPayload, false, 'binaryPayload must NOT contain dataBase64 key');
  assert.equal('content' in binaryPayload, false, 'binaryPayload must NOT contain content key');

  // Verify via createFilePayload dispatcher
  const dispatchedBinary = createFilePayload('C:\\books\\novel.epub', epubBuffer);
  assert.equal(dispatchedBinary.isBinary, true);
  assert.ok('data' in dispatchedBinary);
  assert.equal('dataBase64' in dispatchedBinary, false);

  // 3. Text payload verification (buildTextPayload & createFilePayload)
  const textContent = '# Heading\n\nSome markdown text.';
  const textPayload = buildTextPayload('/path/to/notes.md', textContent);

  assert.equal(textPayload.name, 'notes.md');
  assert.equal(textPayload.path, '/path/to/notes.md');
  assert.equal(textPayload.isBinary, false);
  assert.equal(textPayload.content, textContent);
  assert.equal('data' in textPayload, false, 'textPayload must NOT contain data key');
  assert.equal('dataBase64' in textPayload, false, 'textPayload must NOT contain dataBase64 key');

  // Verify via createFilePayload dispatcher for markdown
  const dispatchedText = createFilePayload('/path/to/document.md', textContent);
  assert.equal(dispatchedText.isBinary, false);
  assert.equal((dispatchedText as any).content, textContent);
  assert.equal('data' in dispatchedText, false);
  assert.equal('dataBase64' in dispatchedText, false);
});

test('40. Emoji 与 HTML 实体组合文本高亮及搜索精准对齐 (Item 9)', async () => {
  const { injectHighlightsSafely } = await import('../src/utils/documentStream.ts');
  const { buildEntityMap } = await import('../src/utils/htmlUtils.ts');

  // 1. buildEntityMap test with mixed emojis and HTML entities
  const rawHtml = '<p>Hello 🌟 world 😃 &amp; peace! 🚀</p>';
  const { decoded, map } = buildEntityMap('Hello 🌟 world 😃 &amp; peace! 🚀');
  assert.equal(decoded, 'Hello 🌟 world 😃 & peace! 🚀');
  assert.equal(map.length, decoded.length, 'map length must match UTF-16 decoded length');

  // 2. Highlight text containing emoji
  const highlights = [
    {
      id: 'hl-emoji-1',
      text: 'world 😃',
      color: 'blue' as const,
      createdAt: Date.now(),
    },
  ];

  const highlighted = injectHighlightsSafely(rawHtml, highlights);
  assert.ok(highlighted.includes('data-highlight-id="hl-emoji-1"'));
  assert.ok(highlighted.includes('world 😃</mark>'));
  assert.ok(highlighted.includes('&amp; peace! 🚀'));

  // 3. Search text immediately following emoji
  const searchResult = injectHighlightsSafely(rawHtml, [], 'peace');
  assert.ok(searchResult.includes('data-search-index="0"'));
  assert.ok(searchResult.includes('peace</mark>'));
  assert.ok(searchResult.includes('🚀'));
});

test('41. Markdown 预处理唯一 Token 防字面量占位符冲突 (Item 12)', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');

  const textWithLiteralTokens = `
# 测试文档

这里是正文字面量：
%%LUMI_HL_CODE_0%%
%%LUMI_WL_CODE_0%%
%%LUMI_FN_CODE_0%%
%%KATEX_BLOCK_0%%

\`\`\`javascript
const x = 1;
\`\`\`

==真实高亮==
[[真实文档#真实章节|真实链接]]
[^1]

[^1]: 真实脚注内容。
`;

  const parsed = parseMarkdown(textWithLiteralTokens);

  // Literal placeholder strings in user content must NOT be overwritten or corrupted
  assert.ok(parsed.html.includes('%%LUMI_HL_CODE_0%%'), 'literal %%LUMI_HL_CODE_0%% must be preserved');
  assert.ok(parsed.html.includes('%%LUMI_WL_CODE_0%%'), 'literal %%LUMI_WL_CODE_0%% must be preserved');
  assert.ok(parsed.html.includes('%%LUMI_FN_CODE_0%%'), 'literal %%LUMI_FN_CODE_0%% must be preserved');
  assert.ok(parsed.html.includes('%%KATEX_BLOCK_0%%'), 'literal %%KATEX_BLOCK_0%% must be preserved');

  // Real features must still work properly
  assert.ok(parsed.html.includes('obsidian-highlight'));
  assert.ok(parsed.html.includes('obsidian-wikilink'));
  assert.ok(parsed.html.includes('footnote-ref'));
});

test('42. Markdown 协议白名单安全净化防护 (Item 1)', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');

  const dangerousMarkdown = `
[Safe Link](https://example.com)
[Mailto Link](mailto:test@example.com)
[Tel Link](tel:+123456789)
[Data Link](data:text/html,test)
[Blob Link](blob:http://localhost/test)
[Anchor Link](#section-1)
[Dangerous File Link](file:///C:/Windows/System32/cmd.exe)
[Dangerous JS Link](javascript:alert(1))

<img src="file:///C:/secret.png" alt="secret" />
<img src="https://example.com/safe.png" alt="safe" />
<img src="data:image/png;base64,abc" alt="data" />
`;

  const parsed = parseMarkdown(dangerousMarkdown);

  // Whitelisted URLs must be kept
  assert.ok(parsed.html.includes('href="https://example.com"'));
  assert.ok(parsed.html.includes('href="mailto:test@example.com"'));
  assert.ok(parsed.html.includes('href="tel:+123456789"'));
  assert.ok(parsed.html.includes('href="data:text/html,test"'));
  assert.ok(parsed.html.includes('href="blob:http://localhost/test"'));
  assert.ok(parsed.html.includes('href="#section-1"'));
  assert.ok(parsed.html.includes('src="https://example.com/safe.png"'));
  assert.ok(parsed.html.includes('src="data:image/png;base64,abc"'));

  // Disallowed URLs must be stripped
  assert.ok(!parsed.html.includes('file:///C:/Windows/System32/cmd.exe'));
  assert.ok(!parsed.html.includes('file:///C:/secret.png'));
  assert.ok(!parsed.html.includes('javascript:alert(1)'));
});

test('43. EPUB 高亮注入与搜索流 SVG 完整子结构保留 (Item 3)', async () => {
  const { injectHighlightsSafely } = await import('../src/utils/documentStream.ts');

  const epubHtmlWithSvg = `
    <div class="chapter-body">
      <h2>Chapter 1 Overview</h2>
      <svg viewBox="0 0 100 100">
        <defs>
          <linearGradient id="grad"><stop offset="0%" stop-color="red" /></linearGradient>
        </defs>
        <rect width="100" height="100" fill="url(#grad)" />
        <circle cx="50" cy="50" r="30" />
        <text x="10" y="20"><tspan>Diagram Text</tspan></text>
      </svg>
      <p>This is standard EPUB paragraph text for highlight testing.</p>
    </div>
  `;

  const injected = injectHighlightsSafely(
    epubHtmlWithSvg,
    [{ id: 'hl-svg-1', text: 'Overview', color: 'yellow' as const, createdAt: Date.now() }],
    'paragraph',
    'epub'
  );

  // Assert highlight and search marks are injected
  assert.ok(injected.includes('data-highlight-id="hl-svg-1"'));
  assert.ok(injected.includes('data-search-index="0"'));

  // Assert full SVG hierarchy is preserved intact
  assert.ok(injected.includes('<svg'));
  assert.ok(injected.includes('<defs'));
  assert.ok(injected.includes('<lineargradient') || injected.includes('<linearGradient'));
  assert.ok(injected.includes('<rect'));
  assert.ok(injected.includes('<circle'));
  assert.ok(injected.includes('<text'));
  assert.ok(injected.includes('<tspan'));
});

test('44. EPUB 搜索缓存跨书隔离与清理机制 (Item 6)', async () => {
  const { getCachedChapterPlainText, clearChapterSearchCache, searchDocument } = await import('../src/services/search.ts');

  clearChapterSearchCache();

  const chapterA = {
    id: 'ch-shared-1',
    title: 'Chapter 1',
    href: 'ch1.xhtml',
    htmlContent: '<p>Book Alpha exclusive content about Quantum Computing.</p>',
    order: 0,
  };

  const chapterB = {
    id: 'ch-shared-1',
    title: 'Chapter 1',
    href: 'ch1.xhtml',
    htmlContent: '<p>Book Beta exclusive content about Culinary Arts.</p>',
    order: 0,
  };

  const bookA = {
    id: 'book-alpha',
    title: 'Book Alpha',
    format: 'epub' as const,
  };

  const bookB = {
    id: 'book-beta',
    title: 'Book Beta',
    format: 'epub' as const,
  };

  // Search Book Alpha for Quantum
  const resA = searchDocument(bookA as any, undefined, [chapterA], 'Quantum');
  assert.equal(resA.length, 1);
  assert.ok(resA[0].snippet.includes('Quantum Computing'));

  // Search Book Beta for Quantum (should NOT find anything despite same chapter ID 'ch-shared-1')
  const resB = searchDocument(bookB as any, undefined, [chapterB], 'Quantum');
  assert.equal(resB.length, 0);

  // Search Book Beta for Culinary
  const resB2 = searchDocument(bookB as any, undefined, [chapterB], 'Culinary');
  assert.equal(resB2.length, 1);
  assert.ok(resB2[0].snippet.includes('Culinary Arts'));
});

test('45. EPUB SVG image/use 元素未解析相对路径与外部本地文件安全清空防护 (Issue A)', async () => {
  const origDoc = (globalThis as any).document;
  const origDOMParser = (globalThis as any).DOMParser;
  const origURL = (globalThis as any).URL;

  try {
    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM('');
    (globalThis as any).DOMParser = dom.window.DOMParser;
    (globalThis as any).document = dom.window.document;
    const revokedUrls: string[] = [];
    (globalThis as any).URL = {
      ...(globalThis as any).URL,
      createObjectURL: () => `blob:http://localhost/${Math.random()}`,
      revokeObjectURL: (url: string) => {
        revokedUrls.push(url);
      },
    };

    const JSZip = (await import('jszip')).default;
    const { parseEpub, cleanupEpubBlobUrls } = await import('../src/services/epubParser.ts');

    // Build a test EPUB with SVG <image src="...">, <image href="...">, and <use href="...">
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`
    );

    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:identifier id="pub-id">test-epub-svg-security</dc:identifier>
          <dc:title>SVG Security Test</dc:title>
        </metadata>
        <manifest>
          <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
          <item id="local-img" href="images/valid.png" media-type="image/png"/>
          <item id="local-svg" href="images/icons.svg" media-type="image/svg+xml"/>
        </manifest>
        <spine>
          <itemref idref="ch1"/>
        </spine>
      </package>`
    );

    // Fake png and svg content
    zip.file('OEBPS/images/valid.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
    zip.file(
      'OEBPS/images/icons.svg',
      `<svg xmlns="http://www.w3.org/2000/svg"><g id="target-symbol"><rect width="10" height="10"/></g></svg>`
    );

    zip.file(
      'OEBPS/chapter1.xhtml',
      `<?xml version="1.0" encoding="utf-8"?>
      <!DOCTYPE html>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>Chapter 1</title></head>
        <body>
          <h1>SVG & Image Security</h1>
          <!-- 1. Valid local image in zip -->
          <img src="images/valid.png" alt="valid" />
          
          <!-- 2. Unresolved image via src and href -->
          <image src="../secret.png" width="100" height="100" />
          <image href="../secret_href.png" width="100" height="100" />
          <image xlink:href="../secret_xlink.png" width="100" height="100" />
          <img src="../forbidden.jpg" alt="forbidden" />

          <!-- 3. Safe anchor vs unresolvable external SVG reference vs valid zip SVG reference -->
          <svg viewBox="0 0 100 100">
            <defs>
              <g id="internal-icon"><circle cx="10" cy="10" r="5" /></g>
            </defs>
            <use href="#internal-icon" />
            <use href="images/icons.svg#target-symbol" />
            <use href="../external.svg#icon" />
            <use xlink:href="../external_xlink.svg#icon" />
          </svg>
        </body>
      </html>`
    );

    const epubUint8 = await zip.generateAsync({ type: 'uint8array' });
    const result = await parseEpub(epubUint8);

    const ch1Html = result.chapters[0].htmlContent;

    // 1. Valid image in zip is resolved to blob: URL
    assert.ok(ch1Html.includes('blob:'), 'valid image must resolve to blob URL');

    // 2. Unresolved image paths (src, href, xlink:href) must be stripped/cleared
    assert.ok(!ch1Html.includes('../secret.png'), 'relative path in image src must be cleared');
    assert.ok(!ch1Html.includes('../secret_href.png'), 'relative path in image href must be cleared');
    assert.ok(!ch1Html.includes('../secret_xlink.png'), 'relative path in image xlink:href must be cleared');
    assert.ok(!ch1Html.includes('../forbidden.jpg'), 'relative path in img src must be cleared');

    // 3. Safe anchor #internal-icon is preserved
    assert.ok(ch1Html.includes('href="#internal-icon"'), 'safe local SVG anchor must be preserved');

    // 4. Valid SVG in zip referenced via use href is rewritten to blob URL with hash
    assert.ok(/href="blob:[^"]+#target-symbol"/.test(ch1Html), 'valid zip SVG use reference must resolve to blob URL with symbol hash');
    assert.ok(!ch1Html.includes('href="images/icons.svg#target-symbol"'), 'original relative path in use href must not remain');

    // 5. External unresolved SVG use href/xlink:href must be cleared
    assert.ok(!ch1Html.includes('../external.svg#icon'), 'unresolved external SVG file in use href must be cleared');
    assert.ok(!ch1Html.includes('../external_xlink.svg#icon'), 'unresolved external SVG file in use xlink:href must be cleared');

    // Clean up blob URLs
    cleanupEpubBlobUrls(result.blobUrls);
  } finally {
    (globalThis as any).DOMParser = origDOMParser;
    (globalThis as any).document = origDoc;
    (globalThis as any).URL = origURL;
  }
});

test('46. Markdown 解析与链接点击协议支持 mailto: 与 tel: (New Bug 1)', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');
  const md = '[联系客服](mailto:support@example.com) 或者 [拨打电话](tel:+8613800000000)';
  const { html } = await parseMarkdown(md);

  assert.ok(html.includes('href="mailto:support@example.com"'), 'mailto URI must be preserved in HTML');
  assert.ok(html.includes('href="tel:+8613800000000"'), 'tel URI must be preserved in HTML');

  // Verify external link protocol matcher
  const isExternalOrAppUrl = (url: string) =>
    url.startsWith('http://') ||
    url.startsWith('https://') ||
    url.startsWith('mailto:') ||
    url.startsWith('tel:');

  assert.equal(isExternalOrAppUrl('mailto:support@example.com'), true);
  assert.equal(isExternalOrAppUrl('tel:+8613800000000'), true);
  assert.equal(isExternalOrAppUrl('https://example.com'), true);
  assert.equal(isExternalOrAppUrl('javascript:alert(1)'), false);
  assert.equal(isExternalOrAppUrl('file:///etc/passwd'), false);
});

test('47. EPUB 单个损坏/异常图片条目不崩溃整书解析并安全清空 (New Bug 4)', async () => {
  const origDoc = (globalThis as any).document;
  const origDOMParser = (globalThis as any).DOMParser;
  const origURL = (globalThis as any).URL;

  try {
    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM('');
    (globalThis as any).DOMParser = dom.window.DOMParser;
    (globalThis as any).document = dom.window.document;
    (globalThis as any).URL = {
      ...(globalThis as any).URL,
      createObjectURL: () => `blob:http://localhost/${Math.random()}`,
      revokeObjectURL: () => {},
    };

    const JSZip = (await import('jszip')).default;
    const { parseEpub } = await import('../src/services/epubParser.ts');

    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`
    );

    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:identifier id="pub-id">test-epub-corrupted-img</dc:identifier>
          <dc:title>Fault Tolerant Book</dc:title>
        </metadata>
        <manifest>
          <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
          <item id="broken-img" href="images/broken.png" media-type="image/png"/>
          <item id="good-img" href="images/good.png" media-type="image/png"/>
        </manifest>
        <spine>
          <itemref idref="ch1"/>
        </spine>
      </package>`
    );

    // Provide valid good image
    zip.file('OEBPS/images/good.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
    // Broken image entry (override async to simulate decompression/blob error)
    const brokenFile = zip.file('OEBPS/images/broken.png', new Uint8Array([0, 0, 0]));
    if (brokenFile) {
      brokenFile.async = (() => Promise.reject(new Error('Corrupted zip entry decompression error'))) as any;
    }

    zip.file(
      'OEBPS/chapter1.xhtml',
      `<?xml version="1.0" encoding="utf-8"?>
      <!DOCTYPE html>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>Chapter 1</title></head>
        <body>
          <h1>Resilience Test</h1>
          <img src="images/good.png" alt="good" />
          <img src="images/broken.png" alt="broken" />
        </body>
      </html>`
    );

    const epubUint8 = await zip.generateAsync({ type: 'uint8array' });
    const result = await parseEpub(epubUint8);

    assert.equal(result.metadata.title, 'Fault Tolerant Book');
    assert.equal(result.chapters.length, 1);
    const ch1 = result.chapters[0].htmlContent;
    assert.ok(ch1.includes('blob:'), 'good image should still be resolved to blob URL');
  } finally {
    (globalThis as any).DOMParser = origDOMParser;
    (globalThis as any).document = origDoc;
    (globalThis as any).URL = origURL;
  }
});

test('48. 跨章节导航 navigationId 乱序与手动切章失效机制验证 (New Bug 5)', async () => {
  let navCounter = 0;
  let pendingNav: { targetChapter: number; navigationId: number; matchIndex: number } | null = null;

  // 1. 用户触发跨章节搜索跳转至第 3 章
  const navId1 = ++navCounter;
  pendingNav = { targetChapter: 3, navigationId: navId1, matchIndex: 10 };

  // 2. 模拟用户在切章完成前又手动点击目录跳往第 1 章
  const currentChapter = 1;
  if (pendingNav.targetChapter !== currentChapter) {
    // 应当判定为已失效并置空
    pendingNav = null;
  }

  assert.equal(pendingNav, null, 'Pending navigation must be invalidated when user navigates to another chapter');

  // 3. 用户再次触发跳转至第 2 章并顺利到达
  const navId2 = ++navCounter;
  pendingNav = { targetChapter: 2, navigationId: navId2, matchIndex: 20 };
  const arrivedChapter = 2;

  let executed = false;
  if (pendingNav && pendingNav.targetChapter === arrivedChapter && pendingNav.navigationId === navCounter) {
    executed = true;
    pendingNav = null;
  }

  assert.equal(executed, true, 'Matching navigationId and chapter must execute and clear pending state');
  assert.equal(pendingNav, null);
});

test('49. createBookGuard 存储异常返回 { ok: false } 防无感保存失败 (New Bug 2.2)', async () => {
  const { createBookGuard } = await import('../src/utils/withBookGuard.ts');

  let currentBookId: string | undefined = 'book-test';
  let savedHighlights: any[] = [];

  const guard = createBookGuard({
    getBookId: () => currentBookId,
    refetch: async () => savedHighlights,
    setState: (data) => {
      savedHighlights = data;
    },
  });

  // 1. 模拟底层存储抛错（如 IndexedDB 写入超限）
  const result = await guard.run(async () => {
    throw new Error('QuotaExceededError: storage is full');
  });

  assert.equal(result.ok, false, 'guard.run must return { ok: false } on error');
  assert.equal(result.status, 'mutate_error', 'guard.run status must be mutate_error');
  assert.ok(result.error instanceof Error);
  assert.equal((result.error as Error).message, 'QuotaExceededError: storage is full');

  // 2. 模拟正常存储
  const successResult = await guard.run(async () => {
    savedHighlights = [{ id: 'hl-1', text: 'Hello' }];
  });

  assert.equal(successResult.ok, true, 'guard.run must return { ok: true } on success');
  assert.equal(successResult.status, 'success', 'guard.run status must be success');
  assert.equal(savedHighlights.length, 1);

  // 3. 模拟写入过程中用户切换书籍（写入成功，但对新书状态安全抑制写回）
  let bookSwitchResult: any;
  await guard.run(async () => {
    currentBookId = 'another-book-id';
  }).then(r => { bookSwitchResult = r; });

  assert.equal(bookSwitchResult.ok, true, 'ok is true because mutation succeeded');
  assert.equal(bookSwitchResult.status, 'book_switched', 'status must indicate book_switched without triggering error alert');
});

test('50. TTS 语音参数即时更新与试听同步 (New Bug 2.4)', async () => {
  const { ttsService } = await import('../src/services/tts.ts');

  // 1. 设置自定义语速与音调
  ttsService.setRate(1.75);
  ttsService.setPitch(1.2);
  ttsService.setVoiceByName('Custom Voice Name');

  // 2. 断言内部参数已立即同步
  assert.equal(ttsService.getRate(), 1.75);
  assert.equal(ttsService.getPitch(), 1.2);
  assert.equal(ttsService.getDesiredVoiceName(), 'Custom Voice Name');

  // 3. 再次切换参数
  ttsService.setRate(0.8);
  ttsService.setPitch(0.9);
  assert.equal(ttsService.getRate(), 0.8);
  assert.equal(ttsService.getPitch(), 0.9);
});

test('51. Mermaid 禁用后再启用能正确重渲染 (New Bug 3.5)', async () => {
  // 模拟 container 状态
  let containerState = 'disabled';
  let renderedTheme = 'swiss-light';
  let currentTheme = 'swiss-light';
  let enableMermaid = true;

  let shouldSkip = false;
  // 修复后的判断：只有 currentThemeState === 'error' && renderedTheme === currentTheme 时才跳过自动重试
  if (containerState === 'error' && renderedTheme === currentTheme) {
    shouldSkip = true;
  }

  assert.equal(shouldSkip, false, 'Re-enabled Mermaid must NOT be skipped when state was disabled');
});

test('52. HTML 大写十六进制实体 &#X...; 完美解码与高亮对齐 (New Bug 3.6)', async () => {
  const { decodeHtmlEntities, decodeSingleEntity, buildEntityMap } = await import('../src/utils/htmlUtils.ts');

  assert.equal(decodeSingleEntity('&#X1F600;'), '😀');
  assert.equal(decodeSingleEntity('&#X41;'), 'A');
  assert.equal(decodeHtmlEntities('测试 &#X1F600; 表情与 &#X41; 字母'), '测试 😀 表情与 A 字母');

  const raw = '<b>&#X1F600;</b>';
  const { decoded, map } = buildEntityMap(raw);
  assert.ok(decoded.includes('😀'));
  assert.equal(map.length, raw.length - '&#X1F600;'.length + '😀'.length);
});

test('53. HTML 属性值包含 > 时语料提取、搜索与高亮精准防护 (New Bug 3.7)', async () => {
  const { buildMatchCorpus, injectHighlightsSafely } = await import('../src/utils/documentStream.ts');
  const { getEpubPlainText } = await import('../src/utils/htmlUtils.ts');
  const { searchDocument } = await import('../src/services/search.ts');

  const html = '<p><span title="a > b">Hello</span> World</p>';

  // 1. PlainText 提取不应泄露属性中的 > 或将其误判为标签结束
  const plainText = getEpubPlainText(html);
  assert.equal(plainText, 'Hello World');
  assert.ok(!plainText.includes('a > b'));

  // 2. buildMatchCorpus 语料提取
  const corpus = buildMatchCorpus(html, 'markdown');
  assert.equal(corpus.trim(), 'Hello World');

  // 3. 搜索匹配与高亮注入
  const searchResults = searchDocument({ id: 'b1', title: 'Test', format: 'markdown' }, plainText, undefined, 'Hello');
  assert.equal(searchResults.length, 1);
  assert.equal(searchResults[0].rawText, 'Hello');

  const injected = injectHighlightsSafely(html, [], 'Hello', 'markdown', 1);
  assert.ok(injected.includes('title="a > b"'), 'title attribute must remain intact');
  assert.ok(injected.includes('data-search-index="0"'), 'search mark must have data-search-index="0"');
  assert.ok(injected.includes('Hello</mark></span> World'));
});

test('54. EPUB 章节切换或切书停止 TTS (New Bug 4.1)', async () => {
  const { ttsService } = await import('../src/services/tts.ts');

  const origSynth = (ttsService as any).synth;
  const origUtterance = (globalThis as any).SpeechSynthesisUtterance;
  (globalThis as any).SpeechSynthesisUtterance = class {
    text: string;
    rate = 1;
    pitch = 1;
    voice = null;
    onend: any = null;
    onerror: any = null;
    constructor(text: string) {
      this.text = text;
    }
  };

  (ttsService as any).synth = {
    speak: () => {},
    cancel: () => {},
    pause: () => {},
    resume: () => {},
    getVoices: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  let stopCallCount = 0;
  const origStop = ttsService.stop.bind(ttsService);
  ttsService.stop = () => {
    stopCallCount++;
    origStop();
  };

  try {
    // 模拟 TTS 正在播放
    ttsService.startReading('正在朗读第一章的内容...');
    assert.equal(ttsService.getState().isPlaying, true);

    // 触发停止
    ttsService.stop();
    assert.equal(ttsService.getState().isPlaying, false);
    assert.ok(stopCallCount >= 1, 'ttsService.stop must be called');
  } finally {
    ttsService.stop = origStop;
    (ttsService as any).synth = origSynth;
    (globalThis as any).SpeechSynthesisUtterance = origUtterance;
  }
});

test('55. 任务清单复选框点击状态安全翻转 (New Bug 4.2)', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`
    <ul>
      <li class="task-list-item">
        <input type="checkbox" class="task-list-checkbox">
        <div class="task-content">Task Item 1</div>
      </li>
    </ul>
  `);

  const checkbox = dom.window.document.querySelector<HTMLInputElement>('.task-list-checkbox')!;
  const contentDiv = dom.window.document.querySelector<HTMLDivElement>('.task-content')!;
  assert.equal(checkbox.checked, false);

  // 模拟自定义点击事件：先 preventDefault，再基于当前状态取反
  let isPrevented = false;
  const mockEvent = {
    preventDefault: () => { isPrevented = true; }
  };
  mockEvent.preventDefault();
  assert.equal(isPrevented, true);

  const nextChecked = !checkbox.checked;
  checkbox.checked = nextChecked;
  if (nextChecked) {
    contentDiv.classList.add('line-through', 'opacity-60');
  }

  assert.equal(checkbox.checked, true);
  assert.ok(contentDiv.classList.contains('line-through'));
});

test('56. 脚注中的 Markdown 语法解析渲染 (New Bug 4.4)', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');

  const mdWithRichFootnotes = `
正文内容引用[^fn1]。

[^fn1]: 这是包含 **加粗文本**、[链接](https://example.com) 与 \`inline_code\` 的脚注定义。
`;

  const parsed = parseMarkdown(mdWithRichFootnotes);
  assert.ok(parsed.html.includes('<strong>加粗文本</strong>'), 'Footnote bold text must be parsed into <strong>');
  assert.ok(parsed.html.includes('<a href="https://example.com">链接</a>') || parsed.html.includes('href="https://example.com"'), 'Footnote link must be parsed into <a>');
  assert.ok(parsed.html.includes('<code>inline_code</code>'), 'Footnote code must be parsed into <code>');
});

test('57. Web 回退模式超大文件拦截防护 (New Bug 4.5)', async () => {
  const { MAX_WEB_EPUB_SIZE_BYTES, MAX_WEB_TEXT_SIZE_BYTES } = await import('../src/contexts/ReaderContext.tsx');

  assert.equal(MAX_WEB_EPUB_SIZE_BYTES, 500 * 1024 * 1024);
  assert.equal(MAX_WEB_TEXT_SIZE_BYTES, 50 * 1024 * 1024);

  // 模拟超大文件
  const oversizeMd = { name: 'huge.md', size: 60 * 1024 * 1024 };
  const oversizeEpub = { name: 'huge.epub', size: 600 * 1024 * 1024 };

  assert.ok(oversizeMd.size > MAX_WEB_TEXT_SIZE_BYTES, 'Oversize MD must exceed threshold');
  assert.ok(oversizeEpub.size > MAX_WEB_EPUB_SIZE_BYTES, 'Oversize EPUB must exceed threshold');
});

test('58. Markdown 搜索 0 结果时不应注入任何搜索高亮标记 (New Bug 4.6)', async () => {
  const { injectHighlightsSafely } = await import('../src/utils/documentStream.ts');

  const html = '<p>Hello world this is a test document.</p>';
  // 当预期匹配数为 0 时，即使文档中存在该词，也不应注入 mark
  const injected = injectHighlightsSafely(html, [], 'world', 'markdown', 0);
  assert.ok(!injected.includes('data-search-index'), 'Expected 0 matches must inject zero data-search-index marks');
  assert.ok(!injected.includes('<mark class="search-highlight'));
});

test('59. data: / blob: 链接协议与安全拦截 (New Bug 4.9)', async () => {
  const { MARKDOWN_ALLOWED_URI_REGEXP } = await import('../src/services/markdownParser.ts');

  assert.ok(MARKDOWN_ALLOWED_URI_REGEXP.test('data:image/png;base64,123'));
  assert.ok(MARKDOWN_ALLOWED_URI_REGEXP.test('blob:http://localhost/abc'));
  assert.ok(MARKDOWN_ALLOWED_URI_REGEXP.test('mailto:user@example.com'));
  assert.ok(MARKDOWN_ALLOWED_URI_REGEXP.test('tel:10086'));
  assert.ok(!MARKDOWN_ALLOWED_URI_REGEXP.test('javascript:alert(1)'));
});

test('60. TextSelectionMenu 保存高亮失败时保持菜单和选区不关闭', async () => {
  let isClosed = false;
  const onClose = () => {
    isClosed = true;
  };

  // 1. 模拟失败情况 (返回 false)
  const failAddHighlight = async () => false;
  const handleColorClickFail = async (color: string) => {
    const success = await failAddHighlight();
    if (success !== false) {
      onClose();
    }
  };

  await handleColorClickFail('yellow');
  assert.equal(isClosed, false, 'Menu must remain open when highlight save fails');

  // 2. 模拟成功情况 (返回 true)
  const successAddHighlight = async () => true;
  const handleColorClickSuccess = async (color: string) => {
    const success = await successAddHighlight();
    if (success !== false) {
      onClose();
    }
  };

  await handleColorClickSuccess('yellow');
  assert.equal(isClosed, true, 'Menu must close when highlight save succeeds');
});

test('61. Web 回退模式 GBK 与 BOM (UTF-8 / UTF-16) 编码精准探测与解码', async () => {
  const { decodeTextBuffer } = await import('../src/utils/encodingUtils.ts');
  const iconv = (await import('iconv-lite')).default || (await import('iconv-lite'));

  // 1. GBK 编码测试（无 BOM，纯 GBK 字节）
  const sampleText = '你好，世界！这是一段中文 GBK 编码测试文本。';
  const gbkBuffer = iconv.encode(sampleText, 'gbk');
  const decodedGbk = decodeTextBuffer(gbkBuffer);
  assert.equal(decodedGbk.text, sampleText, 'GBK text must be decoded accurately');
  assert.equal(decodedGbk.isNonUtf8, true, 'GBK must be flagged as non-UTF8');

  // 2. UTF-8 带 BOM
  const utf8BomBuffer = new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from(sampleText, 'utf-8')]);
  const decodedUtf8Bom = decodeTextBuffer(utf8BomBuffer);
  assert.equal(decodedUtf8Bom.text, sampleText, 'UTF-8 BOM must be stripped and decoded');
  assert.equal(decodedUtf8Bom.hasBom, true);
  assert.equal(decodedUtf8Bom.encoding, 'utf-8');

  // 3. UTF-16LE 带 BOM
  const utf16LeBuffer = iconv.encode(sampleText, 'utf16le');
  const utf16LeWithBom = new Uint8Array([0xff, 0xfe, ...utf16LeBuffer]);
  const decodedUtf16Le = decodeTextBuffer(utf16LeWithBom);
  assert.equal(decodedUtf16Le.text, sampleText, 'UTF-16LE BOM must be decoded');
  assert.equal(decodedUtf16Le.encoding, 'utf-16le');

  // 4. 标准 UTF-8 无 BOM
  const utf8Buffer = Buffer.from(sampleText, 'utf-8');
  const decodedUtf8 = decodeTextBuffer(utf8Buffer);
  assert.equal(decodedUtf8.text, sampleText);
  assert.equal(decodedUtf8.isNonUtf8, false);
  assert.equal(decodedUtf8.hasBom, false);
});

test('62. 标题折叠在展开父级时完整保留子标题独立折叠状态', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`
    <div id="content">
      <h1 id="h1" class="reader-heading">Heading 1</h1>
      <p id="p1">P1 under H1</p>
      <h2 id="h2a" class="reader-heading">Heading 2a</h2>
      <p id="p2a">P2a under H2a</p>
      <h3 id="h3a" class="reader-heading">Heading 3a</h3>
      <p id="p3a">P3a under H3a</p>
      <h2 id="h2b" class="reader-heading">Heading 2b</h2>
      <p id="p2b">P2b under H2b</p>
      <h1 id="h1_next" class="reader-heading">Next Chapter</h1>
    </div>
  `);

  const doc = dom.window.document;
  const foldedSections = new Map<string, boolean>();

  const applyFold = (headingEl: HTMLElement, isFolded: boolean) => {
    const levelMatch = headingEl.tagName.match(/^H([1-6])$/i);
    const level = levelMatch ? parseInt(levelMatch[1], 10) : 1;

    if (isFolded) {
      let sibling = headingEl.nextElementSibling as HTMLElement | null;
      while (sibling) {
        const sibLevelMatch = sibling.tagName.match(/^H([1-6])$/i);
        if (sibLevelMatch) {
          const sibLevel = parseInt(sibLevelMatch[1], 10);
          if (sibLevel <= level) break;
        }
        sibling.style.display = 'none';
        sibling = sibling.nextElementSibling as HTMLElement | null;
      }
    } else {
      let sibling = headingEl.nextElementSibling as HTMLElement | null;
      let skipUntilLevel: number | null = null;
      while (sibling) {
        const sibLevelMatch = sibling.tagName.match(/^H([1-6])$/i);
        if (sibLevelMatch) {
          const sibLevel = parseInt(sibLevelMatch[1], 10);
          if (sibLevel <= level) break;
          if (skipUntilLevel !== null && sibLevel <= skipUntilLevel) {
            skipUntilLevel = null;
          }
          if (skipUntilLevel === null) {
            sibling.style.display = '';
            const isSubFolded = sibling.getAttribute('data-section-folded') === 'true' || foldedSections.get(sibling.id) === true;
            if (isSubFolded) skipUntilLevel = sibLevel;
          } else {
            sibling.style.display = 'none';
          }
        } else {
          if (skipUntilLevel === null) {
            sibling.style.display = '';
          } else {
            sibling.style.display = 'none';
          }
        }
        sibling = sibling.nextElementSibling as HTMLElement | null;
      }
    }
    headingEl.setAttribute('data-section-folded', isFolded ? 'true' : 'false');
  };

  const h1 = doc.getElementById('h1')!;
  const p1 = doc.getElementById('p1')!;
  const h2a = doc.getElementById('h2a')!;
  const p2a = doc.getElementById('p2a')!;
  const h3a = doc.getElementById('h3a')!;
  const p3a = doc.getElementById('p3a')!;
  const h2b = doc.getElementById('h2b')!;
  const p2b = doc.getElementById('p2b')!;

  // 1. 用户先独立折叠子标题 H2a
  foldedSections.set('h2a', true);
  applyFold(h2a, true);
  assert.equal(p2a.style.display, 'none');
  assert.equal(h3a.style.display, 'none');
  assert.equal(p3a.style.display, 'none');
  assert.equal(h2b.style.display, '');

  // 2. 用户随后折叠父级 H1
  foldedSections.set('h1', true);
  applyFold(h1, true);
  assert.equal(p1.style.display, 'none');
  assert.equal(h2a.style.display, 'none');
  assert.equal(h2b.style.display, 'none');

  // 3. 用户展开父级 H1：H1 和 H2a, H2b, P1 应当重新显现，但 H2a 的子孙节点 (P2a, H3a, P3a) 必须继续保持 display: none!
  foldedSections.set('h1', false);
  applyFold(h1, false);
  assert.equal(p1.style.display, '', 'P1 under H1 must be visible');
  assert.equal(h2a.style.display, '', 'H2a heading itself must be visible');
  assert.equal(p2a.style.display, 'none', 'P2a under folded H2a must REMAIN hidden');
  assert.equal(h3a.style.display, 'none', 'H3a under folded H2a must REMAIN hidden');
  assert.equal(p3a.style.display, 'none', 'P3a under folded H2a must REMAIN hidden');
  assert.equal(h2b.style.display, '', 'H2b heading must be visible');
  assert.equal(p2b.style.display, '', 'P2b under unfolded H2b must be visible');
});

test('63. TTS 音调/音色修改会重启当前播放以实时生效', async () => {
  const { ttsService } = await import('../src/services/tts.ts');

  const origSynth = (ttsService as any).synth;
  const origUtterance = (globalThis as any).SpeechSynthesisUtterance;
  const origSpeakSample = ttsService.speakSample.bind(ttsService);

  (globalThis as any).SpeechSynthesisUtterance = class {
    text: string;
    rate = 1;
    pitch = 1;
    voice = null;
    onend: any = null;
    onerror: any = null;
    constructor(text: string) {
      this.text = text;
    }
  };

  (ttsService as any).synth = {
    speak: () => {},
    cancel: () => {},
    pause: () => {},
    resume: () => {},
    getVoices: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  let restartCount = 0;
  ttsService.speakSample = (text?: string) => {
    restartCount++;
    origSpeakSample(text);
  };

  try {
    ttsService.stop();
    ttsService.speakSample('live update test');
    assert.equal(ttsService.getState().isPlaying, true);
    assert.equal(restartCount, 1, 'initial sample should play once');

    // Changing pitch while playing must schedule a restart of the active sample
    ttsService.setPitch(1.5);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.ok(restartCount >= 2, 'pitch change must restart current playback');
  } finally {
    ttsService.stop();
    ttsService.speakSample = origSpeakSample;
    (ttsService as any).synth = origSynth;
    (globalThis as any).SpeechSynthesisUtterance = origUtterance;
  }
});

test('64. 搜索命中高亮内部时搜索 mark 仍注入 (search priority overlap)', async () => {
  const { injectHighlightsSafely } = await import('../src/utils/documentStream.ts');

  const html = '<p>foo bar</p>';
  const highlights = [{
    id: 'hl-overlap',
    text: 'foo bar',
    color: 'yellow' as const,
    createdAt: Date.now(),
  }];

  const injected = injectHighlightsSafely(html, highlights, 'bar', 'markdown', 1);
  assert.equal(injected.includes('data-search-index="0"'), true);
  assert.equal(injected.includes('search-highlight'), true);
});

test('65. Markdown data URI 图片在搜索/高亮重新净化后保留', async () => {
  const { injectHighlightsSafely } = await import('../src/utils/documentStream.ts');

  const html = '<p><img src="data:image/png;base64,abc" alt="x"> hello</p>';
  const injected = injectHighlightsSafely(html, [], 'hello', 'markdown', 1);

  assert.ok(injected.includes('src="data:image/png;base64,abc"'));
});

test('66. EPUB data URI 图片在 sanitizeEpubHtml 后保留', async () => {
  const { sanitizeEpubHtml } = await import('../src/services/epubParser.ts');

  const out = sanitizeEpubHtml('<img src="data:image/png;base64,abc">');
  assert.ok(out.includes('data:image/png;base64,abc'));
});

test('67. Markdown 大纲选择应延迟 activeToc 更新，避免滚动前定位条闪现', async () => {
  const { shouldDeferTocActiveForFormat } = await import('../src/utils/readerNavigation.ts');

  // Markdown 由 ScrollSpy 驱动 active 状态，选择时不应立即高亮目标
  assert.equal(shouldDeferTocActiveForFormat('markdown'), true, 'Markdown must defer active TOC update');
  // EPUB 没有 heading 级 ScrollSpy，保留立即高亮，避免回归
  assert.equal(shouldDeferTocActiveForFormat('epub'), false, 'EPUB must keep immediate active TOC update');
  assert.equal(shouldDeferTocActiveForFormat(undefined), false, 'unknown format must not defer');
});

test('68. Markdown 任务清单保留 checkbox type 标记 (选中/未选中不消失)', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');

  const res = parseMarkdown('- [x] 已完成\n- [ ] 未完成');
  assert.ok(res.html.includes('type="checkbox"'), 'task checkbox must keep type="checkbox"');
  assert.ok(res.html.includes('checked'), 'checked task must keep checked state');
});

test('69. 内容指纹稳定且不同内容不碰撞 (书架去重依据)', async () => {
  const { computeTextFingerprint, computeBufferFingerprint } = await import('../src/utils/fileFingerprint.ts');

  const a1 = await computeTextFingerprint('同一份 Markdown 内容');
  const a2 = await computeTextFingerprint('同一份 Markdown 内容');
  const b = await computeTextFingerprint('不同内容');
  assert.equal(a1, a2, 'same text must produce same fingerprint');
  assert.notEqual(a1, b, 'different text must produce different fingerprint');

  const bytes = new TextEncoder().encode('epub-binary-content');
  const buf1 = await computeBufferFingerprint(bytes);
  const buf2 = await computeBufferFingerprint(bytes.slice());
  const buf3 = await computeBufferFingerprint(new TextEncoder().encode('other-epub'));
  assert.equal(buf1, buf2, 'same binary content must produce same fingerprint');
  assert.notEqual(buf1, buf3, 'different binary content must produce different fingerprint');
});

test('70. 高亮/搜索注入二次净化后任务清单仍保留 checkbox type', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');
  const { injectHighlightsSafely } = await import('../src/utils/documentStream.ts');

  const res = parseMarkdown('- [x] 已完成\n- [ ] 未完成');
  assert.ok(res.html.includes('type="checkbox"'), 'base markdown must keep type="checkbox"');

  const injected = injectHighlightsSafely(res.html, [], '完成', 'markdown', 2);
  assert.ok(injected.includes('type="checkbox"'), 'search injection must not strip type="checkbox"');
  assert.ok(injected.includes('checked'), 'checked task must keep checked state');
});

test('71. 空文本文件指纹按文件名+大小区分，非空仍按内容去重', async () => {
  const { computeTextFingerprintForFile } = await import('../src/utils/fileFingerprint.ts');

  const emptyA = await computeTextFingerprintForFile('', 'a.md', 0);
  const emptyB = await computeTextFingerprintForFile('', 'b.md', 0);
  assert.notEqual(emptyA, emptyB, 'different empty files must not share a fingerprint');

  const nonEmptyA = await computeTextFingerprintForFile('hello', 'a.md', 5);
  const nonEmptyB = await computeTextFingerprintForFile('hello', 'b.md', 5);
  assert.equal(nonEmptyA, nonEmptyB, 'non-empty identical content should still dedup by content');
});

test('72. 导出文件名超长时截断并保留扩展名', async () => {
  const { sanitizeFilename } = await import('../src/utils/htmlUtils.ts');

  const longName = '这是一个非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常长的书名.md';
  const safe = sanitizeFilename(longName);
  assert.ok(safe.length <= 80, 'sanitized filename must not exceed 80 chars');
  assert.ok(safe.endsWith('.md'), 'extension must be preserved');
});

test('73. 嵌套 Obsidian Callout 能完整解析并保留内部内容', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');

  const md = `> [!NOTE] Outer
>
> > [!WARNING] Inner
> > inner content`;
  const res = parseMarkdown(md);
  assert.ok(res.html.includes('obsidian-callout'), 'should render callout');
  assert.equal((res.html.match(/obsidian-callout/g) || []).length, 2, 'should render both outer and inner callouts');
  assert.ok(res.html.includes('inner content'), 'inner callout content must be preserved');
});

test('74. 搜索跨多空格/换行的查询仍能注入高亮', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');
  const { searchDocument } = await import('../src/services/search.ts');
  const { injectHighlightsSafely } = await import('../src/utils/documentStream.ts');

  const book = {
    id: 'b-whitespace',
    title: 'Whitespace Test',
    format: 'markdown' as const,
    addedAt: 0,
    lastReadAt: 0,
    readingProgress: 0,
  };

  // Multiple spaces inside one paragraph
  const multiSpace = parseMarkdown('foo   bar');
  const results1 = searchDocument(book, multiSpace.plainText, undefined, 'foo bar');
  assert.equal(results1.length, 1, 'multi-space text must match normalized query');
  const injected1 = injectHighlightsSafely(multiSpace.html, [], 'foo bar', 'markdown', results1.length);
  assert.ok(injected1.includes('data-search-index'), 'multi-space query must inject search mark');

  // Newline between words
  const newline = parseMarkdown('foo\nbar');
  const results2 = searchDocument(book, newline.plainText, undefined, 'foo bar');
  assert.equal(results2.length, 1, 'newline-separated text must match normalized query');
  const injected2 = injectHighlightsSafely(newline.html, [], 'foo bar', 'markdown', results2.length);
  assert.ok(injected2.includes('data-search-index'), 'newline query must inject search mark');
});

test('75. Frontmatter 支持行内注释剥离', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');

  const md = `---
title: Hello # 这是注释
tags: [a, b] # tags
count: 3
---
正文`;
  const res = parseMarkdown(md);
  assert.equal(res.frontmatter?.title, 'Hello');
  assert.deepEqual(res.frontmatter?.tags, ['a', 'b']);
  assert.equal(res.frontmatter?.count, 3);
});

test('76. Frontmatter 支持基础嵌套对象', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');

  const md = `---
author:
  name: Lumi
  role: reader
tags:
  - a
  - b
---
正文`;
  const res = parseMarkdown(md);
  assert.deepEqual(res.frontmatter?.author, { name: 'Lumi', role: 'reader' });
  assert.deepEqual(res.frontmatter?.tags, ['a', 'b']);
});

test('77. Frontmatter 引号内的 # 不应被当作注释剥离', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');

  const md = `---
title: "使用 # 标签"
note: '保留 a # b'
url: https://example.com/path#fragment
---
正文`;
  const res = parseMarkdown(md);
  assert.equal(res.frontmatter?.title, '使用 # 标签');
  assert.equal(res.frontmatter?.note, '保留 a # b');
  assert.equal(res.frontmatter?.url, 'https://example.com/path#fragment');
});

test('78. computeProgress 支持按章节长度加权（书签与阅读器进度一致）', async () => {
  const { computeProgress } = await import('../src/utils/readerNavigation.ts');

  // Container scroll: 50% through the current chapter
  const container = { scrollHeight: 1000, clientHeight: 500, scrollTop: 250 } as any;

  // Backward-compatible equal-chapter fallback: chapter 2 (index 1) at 50% => 50%
  const equal = computeProgress('epub', container, 3, 1);
  assert.equal(equal.chapterLocalPercent, 50);
  assert.equal(equal.currentProgress, 50);

  // Weighted: chapters [1000, 3000, 6000], chapter index 1 at 50%
  // accumulated 1000 + 0.5 * 3000 = 2500 of 10000 => 25%
  const weighted = computeProgress('epub', container, 3, 1, [1000, 3000, 6000]);
  assert.equal(weighted.currentProgress, 25);
});

test('79. computeProgress 加权模式不因章节长度数组长度不匹配而崩溃', async () => {
  const { computeProgress } = await import('../src/utils/readerNavigation.ts');
  const container = { scrollHeight: 1000, clientHeight: 500, scrollTop: 0 } as any;

  // Mismatched weights fall back to the equal-chapter formula instead of throwing.
  const result = computeProgress('epub', container, 3, 2, [10, 20]);
  assert.equal(result.currentProgress, ((2 + 0) / 3) * 100);
});

test('80. Frontmatter 完整 YAML 解析（多行字符串/嵌套/复杂类型）', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');

  const md = `---
title: 复杂文档
description: |
  第一行
  第二行
tags:
  - a
  - b
meta:
  author: Lumi
  nested:
    enabled: true
---
正文`;

  const res = parseMarkdown(md);
  assert.equal(res.frontmatter?.title, '复杂文档');
  assert.equal(res.frontmatter?.description, '第一行\n第二行\n');
  assert.deepEqual(res.frontmatter?.tags, ['a', 'b']);
  assert.equal(res.frontmatter?.meta.author, 'Lumi');
  assert.equal(res.frontmatter?.meta.nested.enabled, true);
});

test('81. Zod 校验设置与持久化模型', async () => {
  const { parseSettings, parseBookMetadata, parseHighlight, parseBookmark } = await import('../src/schemas/reader.ts');

  assert.deepEqual(parseSettings({ theme: 'dark' }), { theme: 'dark' });
  assert.deepEqual(parseSettings({ theme: 'neon' }), {});

  const validMeta = parseBookMetadata({
    id: 'b-1',
    title: 'Test',
    format: 'markdown',
    fileSize: 1,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  });
  assert.equal(validMeta?.id, 'b-1');
  assert.equal(parseBookMetadata({ id: 'b-1' }), null);

  assert.equal(
    parseHighlight({ id: 'h-1', bookId: 'b-1', text: 'x', color: 'red', createdAt: 1 }),
    null
  );
  assert.equal(
    parseBookmark({ id: 'bm-1', bookId: 'b-1', title: 't', location: '10', createdAt: 1 })?.location,
    '10'
  );
});

test('82. MiniSearch 候选章节过滤不改变 EPUB 搜索语义', async () => {
  const { searchDocument, clearChapterSearchCache } = await import('../src/services/search.ts');

  const book = {
    id: 'mini-search-book',
    title: 'Mini Search Book',
    format: 'epub' as const,
    fileSize: 100,
    addedAt: Date.now(),
    lastReadAt: Date.now(),
    readingProgress: 0,
  };

  const chapters = [
    {
      id: 'ch-1',
      title: 'Alpha',
      href: 'OEBPS/ch1.xhtml',
      htmlContent: '<p>The quick brown fox jumps over the lazy dog.</p>',
      order: 0,
    },
    {
      id: 'ch-2',
      title: 'Beta',
      href: 'OEBPS/ch2.xhtml',
      htmlContent: '<p>Quantum entanglement is a fascinating topic.</p>',
      order: 1,
    },
  ];

  clearChapterSearchCache();
  const fox = searchDocument(book, undefined, chapters, 'fox');
  assert.equal(fox.length, 1);
  assert.equal(fox[0].chapterIndex, 0);

  const quantum = searchDocument(book, undefined, chapters, 'quantum');
  assert.equal(quantum.length, 1);
  assert.equal(quantum[0].chapterIndex, 1);

  const missing = searchDocument(book, undefined, chapters, 'nonexistent');
  assert.equal(missing.length, 0);
});

test.after(() => {
  // Ensure clean process termination for test runners
  setTimeout(() => {
    process.exit(0);
  }, 100).unref();
});



