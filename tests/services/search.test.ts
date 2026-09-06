import test, { mock } from 'node:test';
import assert from 'node:assert/strict';

import { searchDocument } from '../../src/services/search.ts';
import { BookMetadata, EpubChapter } from '../../src/types/reader.ts';

test('章节搜索缓存隔离含分隔符的书籍身份，并在同章内容变更后刷新', async () => {
  const { getCachedChapterPlainText, clearChapterSearchCache } =
    await import('../../src/services/search.ts');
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
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const { searchDocument } = await import('../../src/services/search.ts');
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');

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

test('44. EPUB 搜索缓存跨书隔离与清理机制 (Item 6)', async () => {
  const { getCachedChapterPlainText, clearChapterSearchCache, searchDocument } =
    await import('../../src/services/search.ts');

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
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const { searchDocument } = await import('../../src/services/search.ts');
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');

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
  const injected1 = injectHighlightsSafely(
    multiSpace.html,
    [],
    'foo bar',
    'markdown',
    results1.length,
  );
  assert.ok(injected1.includes('data-search-index'), 'multi-space query must inject search mark');

  // Newline between words
  const newline = parseMarkdown('foo\nbar');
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
  const { searchDocument } = await import('../../src/services/search.ts');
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
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const { searchDocument } = await import('../../src/services/search.ts');

  const parsed = parseMarkdown('&amp;lt;');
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
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const { searchDocument } = await import('../../src/services/search.ts');

  const parsed = parseMarkdown('foo\n```\ncode\n```\nbar');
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
  const { searchDocument } = await import('../../src/services/search.ts');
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
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const { searchDocument } = await import('../../src/services/search.ts');
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');

  const docMarkdown =
    '# 标题甲\n\n正文开头[^1]提到锚点。\n\n## 小节乙\n\n小节正文。\n\n[^1]: 这是脚注定义内容。';
  const parsed = parseMarkdown(docMarkdown);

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
  const hashDoc = parseMarkdown('# 标题\n\nC# 与 F# 都是语言。');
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
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');

  // 相邻行内标签（无空白分隔）：旧 searchText 对 tag 补空格、注入语料不补，
  // 'hello world' 这类跨标签查询会让两侧计数漂移。M2 后 searchText 直接复用
  // buildMatchCorpus，两侧字符级一致。
  const parsed = parseMarkdown('hello**world** 相邻**行内**标签');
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
