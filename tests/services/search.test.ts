import test, { before, mock } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

import {
  searchDocument,
  searchDocumentOutcome,
  searchEpubSessionOutcome,
  getCachedChapterPlainText,
  countChapterSearchMatches,
  clearChapterSearchCache,
} from '../../src/services/search.ts';
import { parseMarkdown } from '../../src/services/markdownParser.ts';
import { injectHighlightsSafely } from '../../src/utils/documentStream.ts';
import { findMatchesInCorpus } from '../../src/utils/textMatches.ts';
import { createTextDecorationLayer } from '@/utils/domHighlights';
import { createEpubResourceSession } from '@/services/epubSession';
import { createRegexWorker } from '@/services/engine/searchWorkerClient';
import { getTextChapterRange } from '@/utils/documentStream';
import { BookMetadata, EpubChapter } from '../../src/types/reader.ts';

// B-20：KaTeX 动态 chunk 必须在 parseMarkdown 前加载（本文件含公式文档）。
before(async () => {
  const { preloadKatex } = await import('../../src/services/markdown/math.ts');
  await preloadKatex();
});

function makeSearchBook(id: string, format: 'markdown' | 'epub' | 'txt' = 'epub'): BookMetadata {
  return {
    id,
    title: `Search Book ${id}`,
    format,
    fileSize: 100,
    addedAt: Date.now(),
    lastReadAt: Date.now(),
    readingProgress: 0,
  };
}

test('惰性 EPUB 仅本章正则使用完整语料，且编号与正文标记一致', async () => {
  const chapters = [0, 1].map(order => ({
    id: String(order),
    order,
    title: String(order),
    href: `${order}.xhtml`,
    htmlContent: '',
  }));
  const htmlContent = '<p>Cat <em>CAT</em> catch</p>';
  const reads: number[] = [];
  const session = createEpubResourceSession(
    async (index, resources) => {
      assert.equal(resources, false);
      reads.push(index);
      return { chapter: { ...chapters[index], htmlContent }, resources: [] };
    },
    () => {},
    () => {},
    async () => assert.fail('正则不调用 probe'),
    () => () => {},
  );
  const options = { regex: true, caseSensitive: true, wholeWord: true, scope: 'chapter' } as const;
  try {
    const outcome = await searchEpubSessionOutcome(
      chapters,
      session,
      'C[A-Z]+',
      undefined,
      undefined,
      options,
      1,
    );
    assert.deepEqual(reads, [1]);
    assert.equal(outcome.totalMatched, 1);
    assert.equal(outcome.matches[0]?.chapterIndex, 1);
    const dom = new JSDOM(`<article>${htmlContent}</article>`);
    try {
      const root = dom.window.document.querySelector('article')!;
      const layer = createTextDecorationLayer(root, 'epub');
      layer.update([], 'C[A-Z]+', undefined, options, outcome.locations?.[0]?.ranges);
      assert.equal(root.querySelector('mark[data-search-index="0"]')?.textContent, 'CAT');
    } finally {
      dom.window.close();
    }
  } finally {
    session.dispose();
  }
});

test('正则只统计能在正文标记的换行，保留真实文本换行', () => {
  const htmlContent = '<p>a</p><p>b\nc</p>';
  const book = makeSearchBook('regex-linebreak');
  const chapter = { id: 'one', order: 0, title: '', href: 'one.xhtml', htmlContent };
  const options = { regex: true };
  const result = searchDocumentOutcome(book, undefined, [chapter], '\\n', undefined, options);
  assert.equal(result.totalMatched, 1);
  const dom = new JSDOM(`<article>${htmlContent}</article>`);
  try {
    const root = dom.window.document.querySelector('article')!;
    const layer = createTextDecorationLayer(root, 'epub');
    layer.update([], '\\n', undefined, options, result.locations?.[0]?.ranges);
    assert.equal(root.querySelectorAll('mark[data-search-index]').length, 1);
    assert.equal(root.querySelector('mark[data-search-index="0"]')?.textContent, '\n');
  } finally {
    dom.window.close();
  }
});

test('仅本章在 Markdown 标题范围内搜索，正文使用相同偏移', async () => {
  const parsed = await parseMarkdown('# First\n\nTarget\n\n# Second\n\nTarget twice: Target');
  const book = makeSearchBook('scope-markdown', 'markdown');
  const second = parsed.searchHeadings?.[1];
  assert.ok(second);
  const range = getTextChapterRange(parsed.searchText, parsed.searchHeadings, second.id);
  const options = { scope: 'chapter', caseSensitive: true } as const;
  const result = searchDocumentOutcome(
    book,
    parsed.plainText,
    undefined,
    'Target',
    parsed.searchText,
    options,
    0,
    { range },
  );
  assert.equal(result.totalMatched, 2);
  const dom = new JSDOM(`<article>${parsed.html}</article>`);
  try {
    const root = dom.window.document.querySelector('article')!;
    const layer = createTextDecorationLayer(root);
    layer.update([], 'Target', result.totalMatched, options, undefined, result.textRange);
    assert.equal(root.querySelector('p')?.querySelector('mark'), null);
    assert.equal(root.querySelectorAll('mark[data-search-index]').length, 2);
  } finally {
    dom.window.close();
  }
});

test('单次正则 Worker 执行超过 250 毫秒时终止', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let terminated = false;
  class UnresponsiveWorker {
    onmessage: ((event: { data: object }) => void) | null = null;
    constructor() {
      queueMicrotask(() => this.onmessage?.({ data: {} }));
    }
    postMessage() {}
    terminate() {
      terminated = true;
    }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: UnresponsiveWorker });
  const worker = createRegexWorker('needle', { regex: true });
  try {
    const pending = worker.scan('needle', 10);
    await Promise.resolve();
    await Promise.resolve();
    t.mock.timers.tick(249);
    assert.equal(terminated, false);
    t.mock.timers.tick(1);
    await assert.rejects(pending, /250 毫秒/);
    assert.equal(terminated, true);
  } finally {
    worker.close();
    Reflect.deleteProperty(globalThis, 'Worker');
  }
});

test('章节搜索缓存隔离含分隔符的书籍身份，并在同章内容变更后刷新', async () => {
  clearChapterSearchCache();
  const first: EpubChapter = {
    id: 'c',
    title: '',
    href: '',
    order: 0,
    htmlContent: '<p>first</p>',
  };
  const second = { ...first, id: 'b:c', htmlContent: '<p>second</p>' };
  assert.equal(getCachedChapterPlainText(first, 'a:b'), 'first');
  assert.equal(getCachedChapterPlainText(second, 'a'), 'second');
  assert.equal(
    getCachedChapterPlainText({ ...first, htmlContent: '<p>changed</p>' }, 'a:b'),
    'changed',
  );
});

test('Markdown 搜索输入在真实 DOM 上与跨节点、公式、代码和中文实体语料逐项对齐', async () => {
  const book = makeSearchBook('mounted-markdown-search', 'markdown');
  const parsed = await parseMarkdown(
    '# 标题\n\n前**跨节点**与*斜体* &amp; 中文 😀。\n\n' +
      '公式 $hidden+x$ 后是跨节点与斜体 &amp; 中文。\n\n' +
      '```ts\nhidden = "跨节点与斜体"\n```\n\n' +
      '```mermaid\ngraph TD; hidden-->node\n```\n\n正文[^note]\n\n[^note]: 脚注',
  );
  const dom = new JSDOM('<!doctype html><body><article></article></body>');
  try {
    const root = dom.window.document.querySelector('article')!;
    root.innerHTML = parsed.html;
    const formula = root.querySelector('.katex');
    const mermaid = root.querySelector('.lumi-mermaid-container');
    assert.ok(formula && mermaid);
    const layer = createTextDecorationLayer(root);
    const index = layer.index;
    for (const [query, count] of [
      ['跨节点与斜体', 2],
      ['& 中文', 2],
      ['😀', 1],
      ['hidden', 0],
      ['#', 0],
      ['↩', 0],
      ['脚注 / Footnotes', 0],
      ['', 0],
      ['跨节点', 2],
    ] as const) {
      const results = searchDocument(book, parsed.plainText, undefined, query, parsed.searchText);
      assert.equal(results.length, count, query);
      layer.update([], query, results.length);
      assert.equal(layer.index, index, '输入变化必须复用正文文本索引');
      const marks = Array.from(root.querySelectorAll<HTMLElement>('mark[data-search-index]'));
      const indexes = [...new Set(marks.map(mark => Number(mark.dataset.searchIndex)))];
      assert.deepEqual(
        indexes,
        results.map(result => result.matchIndex),
        query,
      );
      for (const result of results) {
        const text = marks
          .filter(mark => Number(mark.dataset.searchIndex) === result.matchIndex)
          .map(mark => mark.textContent)
          .join('');
        assert.equal(text, query, '同一搜索结果的所有跨节点片段必须拼回准确文本');
      }
      assert.equal(root.querySelector('.katex'), formula);
      assert.equal(root.querySelector('.lumi-mermaid-container'), mermaid);
      assert.equal(root.querySelector('.katex mark, pre mark, .lumi-mermaid-container mark'), null);
    }
    layer.clear();
    assert.equal(root.querySelector('mark[data-search-index]'), null);
  } finally {
    dom.window.close();
  }
});

test('EPUB 活跃章真实 DOM 搜索不受侧边栏摘要截断影响并与索引连续对应', () => {
  const book = makeSearchBook('mounted-epub-search');
  const chapters: EpubChapter[] = [25, 25, 25, 75].map((count, index) => ({
    id: `chapter-${index}`,
    href: `${index}.xhtml`,
    title: `Chapter ${index}`,
    order: index,
    htmlContent:
      '<p><strong>目标</strong>&amp;<em>中文</em></p>'.repeat(count) +
      '<pre>目标&amp;中文</pre><code>目标&amp;中文</code><svg><text>目标&amp;中文</text></svg>',
  }));
  const query = '目标&中文';
  const outcome = searchDocumentOutcome(book, undefined, chapters, query);
  assert.equal(outcome.totalMatched, 150);
  assert.equal(outcome.matches.length, 60);
  const chapterMatches = outcome.matches.filter(match => match.chapterIndex === 3);
  assert.equal(chapterMatches.length, 0);
  const dom = new JSDOM('<!doctype html><body><article></article></body>');
  try {
    const root = dom.window.document.querySelector('article')!;
    root.innerHTML = chapters[3].htmlContent;
    const layer = createTextDecorationLayer(root, 'epub');
    const count = countChapterSearchMatches(chapters[3], book.id, query);
    assert.equal(count, 75);
    for (const expectedCount of [chapterMatches.length, count]) {
      layer.update([], query, expectedCount);
      const marks = Array.from(root.querySelectorAll<HTMLElement>('mark[data-search-index]'));
      const indexes = [...new Set(marks.map(mark => Number(mark.dataset.searchIndex)))];
      assert.deepEqual(
        indexes,
        Array.from({ length: 75 }, (_, index) => index),
      );
      assert.equal(marks.length, 225, '跨 strong、文本和 em 的每条结果必须保留三个片段');
      assert.equal(root.querySelector('pre mark, code mark, svg mark'), null);
    }
    const options = { regex: true, scope: 'chapter' } as const;
    const regex = searchDocumentOutcome(book, undefined, chapters, query, undefined, options, 3);
    layer.update([], query, regex.matches.length, options, regex.locations?.[0]?.ranges);
    assert.equal(regex.totalMatched, 75);
    assert.equal(root.querySelectorAll('mark[data-search-index]').length, 225);
    layer.update([], '不存在', 0);
    assert.equal(root.querySelector('mark[data-search-index]'), null);
  } finally {
    dom.window.close();
  }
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
    },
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
  const mdPlain = 'Special Markdown guide featuring ’quotes’ and code samples.';
  const results3 = searchDocument(mdBook, mdPlain, undefined, '’quotes’');
  assert.equal(results3.length, 1);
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

  const mdContent =
    'Hello WORLD, this is a world test with multiple WORLD occurrences in World context.';
  const results = searchDocument(mdBook, mdContent, undefined, 'world');
  assert.equal(results.length, 4);
  assert.equal(results[0].snippet.toLowerCase().includes('world'), true);
});

test('19. 端到端搜索编号一致性与公式区排除去掩蔽验证 (Math Exclusion & Parity Unmasking / 要求 ①)', async () => {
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

  const parsed = await parseMarkdown(docMarkdown);
  const book = {
    id: 'math-doc-1',
    title: 'Math Doc',
    format: 'markdown' as const,
    fileSize: 100,
    addedAt: 0,
    lastReadAt: 0,
    readingProgress: 0,
  };

  // 1. Search for 'energy'
  // In prose, 'energy' appears 3 times (first paragraph, second paragraph, third paragraph)
  const searchResults = searchDocument(book, parsed.plainText, undefined, 'energy');
  assert.equal(searchResults.length, 3);
  assert.equal(searchResults[0].matchIndex, 0);
  assert.equal(searchResults[1].matchIndex, 1);
  assert.equal(searchResults[2].matchIndex, 2);

  // 2. Inject search highlights with expectedMatchCount (mirrors the App.tsx
  // contract). The corpus/DOM mismatch tripwire in injectHighlightsSafely is only
  // reachable when the fifth argument is supplied, so asserting zero warnings
  // without it would be vacuous.
  const warnMock = mock.method(console, 'warn', () => {});
  let injectedHtml: string;
  try {
    injectedHtml = injectHighlightsSafely(
      parsed.html,
      [],
      'energy',
      'markdown',
      searchResults.length,
    );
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

test('44. EPUB 搜索缓存跨书隔离与清理机制 (Item 6)', async () => {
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

test('74. 搜索跨多空格/换行的查询仍能注入高亮', async () => {
  const book = {
    id: 'b-whitespace',
    title: 'Whitespace Test',
    format: 'markdown' as const,
    fileSize: 100,
    addedAt: 0,
    lastReadAt: 0,
    readingProgress: 0,
  };

  // Multiple spaces inside one paragraph
  const multiSpace = await parseMarkdown('foo   bar');
  const results1 = searchDocument(book, multiSpace.plainText, undefined, 'foo bar');
  assert.equal(results1.length, 1, 'multi-space text must match normalized query');
  const injected1 = injectHighlightsSafely(
    multiSpace.html,
    [],
    'foo bar',
    'markdown',
    results1.length,
  );
  assert.ok(injected1.includes('data-search-index'), 'multi-space query must inject search mark');

  // Newline between words
  const newline = await parseMarkdown('foo\nbar');
  const results2 = searchDocument(book, newline.plainText, undefined, 'foo bar');
  assert.equal(results2.length, 1, 'newline-separated text must match normalized query');
  const injected2 = injectHighlightsSafely(
    newline.html,
    [],
    'foo bar',
    'markdown',
    results2.length,
  );
  assert.ok(injected2.includes('data-search-index'), 'newline query must inject search mark');
});

test('86. 保护块不参与搜索文本边界，不产生跨块幽灵匹配', async () => {
  const book: BookMetadata = {
    id: 'epub-prot',
    title: 'Protected Blocks',
    format: 'epub',
    fileSize: 100,
    addedAt: Date.now(),
    lastReadAt: Date.now(),
    readingProgress: 0,
  };
  const chapter = {
    id: 'ch-1',
    title: 'Chapter One',
    href: 'OEBPS/ch1.xhtml',
    htmlContent: '<span>foo</span><pre>code</pre><span>bar</span>',
    order: 0,
  };

  const results = searchDocument(book, undefined, [chapter], 'foo bar');
  assert.equal(results.length, 0, 'search must not match text across a protected block');
});

test('87. Markdown plainText 已是解码文本，searchDocument 不应二次解码实体', async () => {
  const parsed = await parseMarkdown('&amp;lt;');
  const book: BookMetadata = {
    id: 'md-entity',
    title: 'Entity',
    format: 'markdown',
    fileSize: 10,
    addedAt: Date.now(),
    lastReadAt: Date.now(),
    readingProgress: 0,
  };

  // Rendered text is "&lt;" (one level), not "<" (second decode).
  const results = searchDocument(book, parsed.plainText, undefined, '<');
  assert.equal(results.length, 0, 'double-decoded phantom match must not be reported');
  assert.equal(parsed.plainText, '&lt;');
});

test('90. Markdown 搜索不应跨代码块匹配 foo bar', async () => {
  const parsed = await parseMarkdown('foo\n```\ncode\n```\nbar');
  const book: BookMetadata = {
    id: 'md-code-block',
    title: 'Code Block',
    format: 'markdown',
    fileSize: 10,
    addedAt: Date.now(),
    lastReadAt: Date.now(),
    readingProgress: 0,
  };

  const results = searchDocument(book, parsed.plainText, undefined, 'foo bar', parsed.searchText);
  assert.equal(results.length, 0, 'search must not match across a fenced code block');
});

test('91. EPUB 搜索不应跨保护块匹配 foobar', async () => {
  const book: BookMetadata = {
    id: 'epub-prot-contig',
    title: 'Protected',
    format: 'epub',
    fileSize: 10,
    addedAt: Date.now(),
    lastReadAt: Date.now(),
    readingProgress: 0,
  };
  const chapter = {
    id: 'ch-1',
    title: 'Chapter One',
    href: 'OEBPS/ch1.xhtml',
    htmlContent: '<span>foo</span><pre>code</pre><span>bar</span>',
    order: 0,
  };

  const results = searchDocument(book, undefined, [chapter], 'foobar');
  assert.equal(results.length, 0, 'search must not match contiguous text across a protected block');
});

test('102. [L7] 搜索语料剥离渲染装饰：锚点# / 脚注标题 / 回链↩ 不进入语料且注入对齐', async () => {
  const docMarkdown =
    '# 标题甲\n\n正文开头[^1]提到锚点。\n\n## 小节乙\n\n小节正文。\n\n[^1]: 这是脚注定义内容。';
  const parsed = await parseMarkdown(docMarkdown);

  // 1. 语料不含渲染期装饰字符，但正文与脚注定义内容保留
  assert.equal(parsed.plainText.includes('#'), false, 'anchor # must not pollute plainText');
  assert.equal(
    parsed.plainText.includes('脚注 / Footnotes'),
    false,
    'footnote section heading must not pollute plainText',
  );
  assert.equal(parsed.plainText.includes('↩'), false, 'backref arrow must not pollute plainText');
  assert.equal(parsed.searchText.includes('#'), false, 'anchor # must not pollute searchText');
  assert.ok(parsed.plainText.includes('标题甲'), 'heading text itself must be searchable');
  assert.ok(
    parsed.plainText.includes('脚注定义内容'),
    'footnote definition text must remain searchable',
  );

  const book: BookMetadata = {
    id: 'md-l7',
    title: 'L7 Corpus',
    format: 'markdown',
    fileSize: 10,
    addedAt: Date.now(),
    lastReadAt: Date.now(),
    readingProgress: 0,
  };

  // 2. 搜索装饰字符：不再命中锚点/脚注标题/回链
  assert.equal(
    searchDocument(book, parsed.plainText, undefined, '#', parsed.searchText).length,
    0,
    "searching '#' must not hit heading anchors",
  );
  assert.equal(
    searchDocument(book, parsed.plainText, undefined, 'Footnotes', parsed.searchText).length,
    0,
    'searching footnote heading text must not hit the decorative heading',
  );
  assert.equal(
    searchDocument(book, parsed.plainText, undefined, '↩', parsed.searchText).length,
    0,
    "searching '↩' must not hit back-references",
  );

  // 3. 对齐护栏：正常查询 searchDocument 计数 === 注入 mark 数，且无 mismatch 告警
  const results = searchDocument(book, parsed.plainText, undefined, '锚点', parsed.searchText);
  assert.equal(results.length, 1);
  const warnMock = mock.method(console, 'warn', () => {});
  let injected: string;
  try {
    injected = injectHighlightsSafely(parsed.html, [], '锚点', 'markdown', results.length);
    assert.equal(warnMock.mock.callCount(), 0, 'corpus and DOM must stay aligned after L7 fix');
  } finally {
    warnMock.mock.restore();
  }
  const marks = [...injected.matchAll(/data-search-index="(\d+)"/g)].map(m => Number(m[1]));
  assert.deepEqual(marks, [0], 'injected search marks must match searchDocument results');

  // 4. 渲染 HTML 中装饰元素原样保留（未误删）
  assert.ok(injected.includes('heading-anchor'), 'rendered heading anchor must survive');
  assert.ok(injected.includes('脚注 / Footnotes'), 'footnote section heading must survive');
  assert.ok(injected.includes('↩'), 'back-reference arrow must survive');

  // 5. 注入 '#' 时零 mark 且零告警（语料/DOM 双侧剥离对齐）
  const warnMock2 = mock.method(console, 'warn', () => {});
  try {
    const injectedHash = injectHighlightsSafely(parsed.html, [], '#', 'markdown', 0);
    assert.equal(
      (injectedHash.match(/data-search-index=/g) || []).length,
      0,
      'no search marks for decorative-only character',
    );
    assert.equal(warnMock2.mock.callCount(), 0, 'no mismatch warning for aligned corpus');
    assert.ok(injectedHash.includes('heading-anchor'), 'anchor preserved when searching #');
  } finally {
    warnMock2.mock.restore();
  }

  // 6. 反向不误伤：正文中的字面 # 字符仍可搜索且对齐
  const hashDoc = await parseMarkdown('# 标题\n\nC# 与 F# 都是语言。');
  assert.ok(hashDoc.plainText.includes('C#'), 'literal # in prose must stay in corpus');
  const hashResults = searchDocument(book, hashDoc.plainText, undefined, '#', hashDoc.searchText);
  assert.equal(hashResults.length, 2, 'literal # in prose (C#, F#) must remain searchable');
  const injectedLiteral = injectHighlightsSafely(
    hashDoc.html,
    [],
    '#',
    'markdown',
    hashResults.length,
  );
  assert.equal(
    (injectedLiteral.match(/data-search-index=/g) || []).length,
    2,
    'literal # marks must align with searchDocument count',
  );
  assert.ok(injectedLiteral.includes('C#</mark>') || injectedLiteral.includes('#</mark>'));
});

test('[M2] 相邻行内标签语料对齐：searchDocument 与注入计数一致且无 mismatch 告警', async () => {
  // 相邻行内标签（无空白分隔）：旧 searchText 对 tag 补空格、注入语料不补，
  // 'hello world' 这类跨标签查询会让两侧计数漂移。M2 后 searchText 直接复用
  // buildMatchCorpus，两侧字符级一致。
  const parsed = await parseMarkdown('hello**world** 相邻**行内**标签');
  const book: BookMetadata = {
    id: 'md-m2',
    title: 'M2 Corpus',
    format: 'markdown',
    fileSize: 10,
    addedAt: Date.now(),
    lastReadAt: Date.now(),
    readingProgress: 0,
  };

  const warnMock = mock.method(console, 'warn', () => {});
  try {
    // 1. 紧贴形式查询：两侧各命中 1 次且注入对齐。
    //    注意：跨行内标签的同一匹配会被拆成多个 mark 片段（共享同一
    //    data-search-index），应统计去重后的索引数而非 mark 个数。
    const results1 = searchDocument(
      book,
      parsed.plainText,
      undefined,
      'helloworld',
      parsed.searchText,
    );
    assert.equal(results1.length, 1);
    const injected1 = injectHighlightsSafely(
      parsed.html,
      [],
      'helloworld',
      'markdown',
      results1.length,
    );
    assert.equal(warnMock.mock.callCount(), 0, 'M2 后语料同源，不得出现 mismatch 告警');
    const marks1 = [...injected1.matchAll(/data-search-index="(\d+)"/g)].map(m => Number(m[1]));
    assert.deepEqual([...new Set(marks1)], [0], '注入的去重匹配索引数必须等于 searchDocument 计数');
    assert.ok(
      injected1.includes('>hello</mark>') && injected1.includes('>world</mark>'),
      '跨行内标签的同一匹配必须分段注入（hello 与 world 各自被标记）',
    );

    // 2. 带空格形式查询：两侧同为 0 命中（语料是 helloworld，不是 hello world），
    //    不得出现 searchDocument 命中但注入找不到的错位
    const results2 = searchDocument(
      book,
      parsed.plainText,
      undefined,
      'hello world',
      parsed.searchText,
    );
    assert.equal(results2.length, 0, '相邻行内标签间不应凭空产生空格');
    const injected2 = injectHighlightsSafely(
      parsed.html,
      [],
      'hello world',
      'markdown',
      results2.length,
    );
    assert.equal((injected2.match(/data-search-index=/g) || []).length, 0);
    assert.equal(warnMock.mock.callCount(), 0);

    // 3. 跨行内标签查询（标签间无空白）：语料中相邻拼接，两侧对齐命中
    const results3 = searchDocument(
      book,
      parsed.plainText,
      undefined,
      '相邻行内',
      parsed.searchText,
    );
    assert.equal(results3.length, 1, '行内标签不产生分隔，相邻行内应可命中');
    const injected3 = injectHighlightsSafely(
      parsed.html,
      [],
      '相邻行内',
      'markdown',
      results3.length,
    );
    assert.equal(warnMock.mock.callCount(), 0, '跨行内标签查询两侧计数必须一致');
    const marks3 = [...injected3.matchAll(/data-search-index="(\d+)"/g)].map(m => Number(m[1]));
    assert.deepEqual([...new Set(marks3)], [0]);

    const results4 = searchDocument(book, parsed.plainText, undefined, '相邻', parsed.searchText);
    assert.equal(results4.length, 1);
    const injected4 = injectHighlightsSafely(parsed.html, [], '相邻', 'markdown', results4.length);
    assert.equal(warnMock.mock.callCount(), 0);
    assert.equal((injected4.match(/data-search-index=/g) || []).length, 1);
  } finally {
    warnMock.mock.restore();
  }
});

test('B-05 200 章 EPUB 命中超过 60 时 truncated=true 且 totalMatched 为真实总数', () => {
  const book = makeSearchBook('b05-200-chapters');
  const chapters: EpubChapter[] = Array.from({ length: 200 }, (_, index) => ({
    id: `ch-b05-${index}`,
    title: `Chapter ${index}`,
    href: `OEBPS/ch${index}.xhtml`,
    htmlContent: '<p>needle in the haystack</p>',
    order: index,
  }));

  const outcome = searchDocumentOutcome(book, undefined, chapters, 'needle');
  assert.equal(outcome.totalMatched, 200, '真实命中总数必须跨全部章节累计（只计数不建对象）');
  assert.equal(outcome.truncated, true, '超过全书 60 条上限必须标记 truncated');
  assert.equal(outcome.matches.length, 60, '渲染结果不得超过全书 60 条上限');
  assert.equal(outcome.matches[0].chapterIndex, 0);
  assert.equal(outcome.matches[59].chapterIndex, 59, '后续章节必须可达（不再只覆盖最前几章）');

  // searchDocument 旧签名/返回值语义不变：仍返回被截断后的匹配数组
  assert.deepEqual(
    searchDocument(book, undefined, chapters, 'needle').map(match => match.id),
    outcome.matches.map(match => match.id),
  );
});

test('B-05 EPUB 每章上限 20 条且 chapterIndex/matchIndex 正确', () => {
  const book = makeSearchBook('b05-chapter-cap');
  const denseChapter: EpubChapter = {
    id: 'ch-dense',
    title: 'Dense Chapter',
    href: 'OEBPS/dense.xhtml',
    htmlContent: `<p>${Array.from({ length: 30 }, () => 'needle').join(' ')}</p>`,
    order: 0,
  };
  const sparseChapter: EpubChapter = {
    id: 'ch-sparse',
    title: 'Sparse Chapter',
    href: 'OEBPS/sparse.xhtml',
    htmlContent: '<p>needle</p>',
    order: 1,
  };

  const outcome = searchDocumentOutcome(book, undefined, [denseChapter, sparseChapter], 'needle');
  assert.equal(outcome.totalMatched, 31);
  assert.equal(outcome.truncated, true);
  assert.equal(outcome.matches.length, 21, '每章 20 + 次章 1');

  const denseMatches = outcome.matches.filter(match => match.chapterIndex === 0);
  assert.equal(denseMatches.length, 20, '单章命中超 20 条时必须按章截断');
  assert.deepEqual(
    denseMatches.map(match => match.matchIndex),
    Array.from({ length: 20 }, (_, index) => index),
    '本章 matchIndex 必须是 0..19 的连续值',
  );
  assert.ok(
    denseMatches.every(match => match.id === `search-epub-0-${match.matchIndex}`),
    '命中 id 必须携带正确的 chapterIndex/matchIndex',
  );

  const sparseMatches = outcome.matches.filter(match => match.chapterIndex === 1);
  assert.equal(sparseMatches.length, 1, '后续章节不得被前章挤占');
  assert.equal(sparseMatches[0].matchIndex, 0);
});

test('EPUB 摘要截断为 20 条时正文仍完整高亮，摘要 matchIndex 与对应 mark 对齐且无漂移告警', () => {
  const book = makeSearchBook('b05-injection-contract');
  const html = `<p>${Array.from({ length: 30 }, () => 'target').join(' ')}</p>`;
  const chapter: EpubChapter = {
    id: 'ch-inject-b05',
    title: 'Injection Chapter',
    href: 'OEBPS/inject.xhtml',
    htmlContent: html,
    order: 0,
  };

  const outcome = searchDocumentOutcome(book, undefined, [chapter], 'target');
  const chapterResults = outcome.matches.filter(match => match.chapterIndex === 0);
  assert.equal(chapterResults.length, 20, '本章结果数被单章上限截断为 20');
  assert.equal(outcome.totalMatched, 30);

  // App uses the real active-chapter count for diagnostics, not Sidebar length.
  const expectedMatchCount = countChapterSearchMatches(chapter, book.id, 'target');
  assert.equal(expectedMatchCount, 30);
  const warnMock = mock.method(console, 'warn', () => {});
  try {
    const injected = injectHighlightsSafely(html, [], 'target', 'epub', expectedMatchCount);
    const injectedIndexes = [
      ...new Set(
        [...injected.matchAll(/data-search-index="(\d+)"/g)].map(match => Number(match[1])),
      ),
    ];
    assert.deepEqual(
      injectedIndexes.slice(0, 20),
      chapterResults.map(match => match.matchIndex),
      '摘要的 matchIndex 必须仍指向正文相应的 data-search-index',
    );
    assert.deepEqual(
      injectedIndexes,
      Array.from({ length: 30 }, (_, index) => index),
    );
    assert.equal(warnMock.mock.callCount(), 0, '正常摘要截断不得误报 corpus drift');
  } finally {
    warnMock.mock.restore();
  }
});

test('SearchMatch 摘要范围区分重复命中，并保留正则匹配原文', () => {
  const book = makeSearchBook('snippet-range', 'markdown');
  const { matches } = searchDocumentOutcome(book, '先 Needle 再 needle', undefined, 'needle');
  assert.deepEqual(
    matches.map(({ snippet, snippetMatch }) => {
      assert.ok(snippetMatch);
      return snippet.slice(snippetMatch.start, snippetMatch.end);
    }),
    ['Needle', 'needle'],
  );

  const text = `${'长'.repeat(44)}Code   123 End`;
  const result = searchDocumentOutcome(book, text, undefined, 'Code\\s+\\d+', undefined, {
    regex: true,
  }).matches[0];
  assert.ok(result?.snippetMatch);
  assert.equal(
    result.snippet.slice(result.snippetMatch.start, result.snippetMatch.end),
    'Code 123',
  );
});

test('B-05 Markdown 命中语义不变，同时提供截断元数据', () => {
  const book = makeSearchBook('b05-markdown', 'markdown');
  const text = Array.from({ length: 70 }, () => 'lumen').join(' ');

  const outcome = searchDocumentOutcome(book, text, undefined, 'lumen');
  assert.equal(outcome.totalMatched, 70);
  assert.equal(outcome.truncated, true);
  assert.equal(outcome.matches.length, 60, 'Markdown 保持原有 60 条上限');
  assert.deepEqual(
    outcome.matches.map(match => match.matchIndex),
    Array.from({ length: 60 }, (_, index) => index),
  );

  const small = searchDocumentOutcome(book, 'lumen lumen', undefined, 'lumen');
  assert.equal(small.matches.length, 2);
  assert.equal(small.totalMatched, 2);
  assert.equal(small.truncated, false);

  const empty = searchDocumentOutcome(book, text, undefined, '   ');
  assert.deepEqual(empty, { matches: [], truncated: false, totalMatched: 0 });
});

test('C-16 findMatchesInCorpus 共享匹配器：空白归一/非重叠推进/字面特殊字符', () => {
  // Query whitespace runs collapse to one space; offsets stay in corpus coords.
  assert.deepEqual(findMatchesInCorpus('a   b', 'a b'), [{ start: 0, end: 5 }]);
  // Newline-separated words match a single-space query (same normalization as injection).
  assert.deepEqual(findMatchesInCorpus('foo\nbar', 'foo bar'), [{ start: 0, end: 7 }]);
  // RegExp-style non-overlapping advance: ababa only yields the first 'aba'.
  assert.deepEqual(findMatchesInCorpus('ababa', 'aba'), [{ start: 0, end: 3 }]);
  // RegExp metacharacters are literal (the injection side previously escaped them too).
  assert.deepEqual(findMatchesInCorpus('a.b c.d', '.'), [
    { start: 1, end: 2 },
    { start: 5, end: 6 },
  ]);
  // Whitespace-only / empty queries never match.
  assert.deepEqual(findMatchesInCorpus('abc', '   '), []);
  // Canonical folding: Greek final sigma folds to sigma, Turkish İ does not fold to i.
  assert.deepEqual(findMatchesInCorpus('ς σ', 'σ'), [
    { start: 0, end: 1 },
    { start: 2, end: 3 },
  ]);
  assert.deepEqual(findMatchesInCorpus('İstanbul i', 'i'), [{ start: 9, end: 10 }]);
});

test('C-16 Markdown 特殊字符大小写折叠：searchDocument 计数 === 注入 data-search-index 且一一对应', async () => {
  const book = makeSearchBook('c16-markdown', 'markdown');
  // 旧实现用 toLowerCase()+indexOf，与注入侧 RegExp /i 的 Canonicalize 折叠不同，
  // 这些用例在旧实现下 searchDocument 计数会与注入 mark 数漂移。
  const cases: Array<{ raw: string; query: string; expected: number; note: string }> = [
    { raw: 'İstanbul i', query: 'i', expected: 1, note: '土耳其 İ 不得折叠成 i' },
    { raw: 'İstanbul', query: 'İstanbul', expected: 1, note: 'İ 精确匹配仍可命中' },
    { raw: '\u212A k', query: 'k', expected: 1, note: 'Kelvin 符号 K 不得折叠成 k' },
    { raw: 'ς σ Σ', query: 'σ', expected: 3, note: '希腊 ς/σ/Σ 折叠一致' },
    { raw: '\u212B Å', query: 'å', expected: 1, note: 'Angstrom 符号 Å 与 Å(U+00C5) 区分' },
    { raw: 'ẞ ß', query: 'ß', expected: 1, note: 'ẞ/ß 大小写折叠保持注入一致' },
    { raw: 'a.b c.d', query: '.', expected: 2, note: '正则元字符按字面匹配' },
    { raw: 'a  a  a', query: 'a a', expected: 1, note: '空白归一但推进按非重叠匹配' },
  ];

  for (const testCase of cases) {
    const parsed = await parseMarkdown(testCase.raw);
    const outcome = searchDocumentOutcome(
      book,
      parsed.plainText,
      undefined,
      testCase.query,
      parsed.searchText,
    );
    assert.equal(outcome.totalMatched, testCase.expected, `${testCase.note}: 搜索总数`);
    assert.equal(outcome.matches.length, testCase.expected, `${testCase.note}: 结果数`);

    const warnMock = mock.method(console, 'warn', () => {});
    let injected: string;
    try {
      injected = injectHighlightsSafely(
        parsed.html,
        [],
        testCase.query,
        'markdown',
        outcome.matches.length,
      );
      assert.equal(
        warnMock.mock.callCount(),
        0,
        `${testCase.note}: 计数一致时不得出现 mismatch 告警`,
      );
    } finally {
      warnMock.mock.restore();
    }
    const injectedIndexes = [
      ...new Set([...injected.matchAll(/data-search-index="(\d+)"/g)].map(m => Number(m[1]))),
    ];
    assert.deepEqual(
      injectedIndexes,
      outcome.matches.map(match => match.matchIndex),
      `${testCase.note}: data-search-index 必须与结果 matchIndex 一一对应`,
    );
  }
});

test('C-16 EPUB 特殊字符大小写折叠：searchDocument/searchDocumentOutcome 与注入 mark 数一致', () => {
  const book = makeSearchBook('c16-epub');
  const cases: Array<{ name: string; html: string; query: string; expected: number }> = [
    { name: 'greek-sigma', html: '<p>ς σ Σ</p>', query: 'σ', expected: 3 },
    { name: 'kelvin', html: '<p>\u212A k</p>', query: 'k', expected: 1 },
    { name: 'angstrom', html: '<p>\u212B Å</p>', query: 'å', expected: 1 },
    { name: 'sharp-s', html: '<p>ẞ ß</p>', query: 'ß', expected: 1 },
    { name: 'turkish-i', html: '<p>İstanbul i</p>', query: 'i', expected: 1 },
    { name: 'literal-dot', html: '<p>a.b c.d</p>', query: '.', expected: 2 },
  ];

  for (const testCase of cases) {
    const chapter: EpubChapter = {
      id: `ch-c16-${testCase.name}`,
      title: testCase.name,
      href: `OEBPS/${testCase.name}.xhtml`,
      htmlContent: testCase.html,
      order: 0,
    };
    const outcome = searchDocumentOutcome(book, undefined, [chapter], testCase.query);
    assert.equal(
      countChapterSearchMatches(chapter, book.id, testCase.query),
      testCase.expected,
      `${testCase.name}: 活跃章节诊断计数使用相同匹配语义`,
    );
    assert.equal(outcome.totalMatched, testCase.expected, `${testCase.name}: EPUB 搜索总数`);
    // searchDocument keeps its original signature/semantics as a thin wrapper.
    assert.deepEqual(
      searchDocument(book, undefined, [chapter], testCase.query).map(match => match.matchIndex),
      outcome.matches.map(match => match.matchIndex),
      `${testCase.name}: searchDocument 签名语义不变`,
    );

    const warnMock = mock.method(console, 'warn', () => {});
    let injected: string;
    try {
      injected = injectHighlightsSafely(
        testCase.html,
        [],
        testCase.query,
        'epub',
        outcome.matches.length,
      );
      assert.equal(warnMock.mock.callCount(), 0, `${testCase.name}: 不得出现 mismatch 告警`);
    } finally {
      warnMock.mock.restore();
    }
    const injectedIndexes = [
      ...new Set([...injected.matchAll(/data-search-index="(\d+)"/g)].map(m => Number(m[1]))),
    ];
    assert.deepEqual(
      injectedIndexes,
      outcome.matches.map(match => match.matchIndex),
      `${testCase.name}: data-search-index 必须与本章结果 matchIndex 一一对应`,
    );
  }
});
