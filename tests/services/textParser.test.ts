import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import type { BookMetadata } from '../../src/types/reader.ts';

test('98. [第五轮] parsePlainText 转义 HTML 特殊字符并按空行段落化', async () => {
  const { parsePlainText } = await import('../../src/services/textParser.ts');

  const raw =
    '开场正文\r\n\r\n价格 <b>5元</b> & "折扣" ==高亮== _下划线_ #井号。\n第二段落\n换行保留';
  const result = parsePlainText(raw);

  // Markdown 语法与 HTML 标签一律按字面文本转义，不触发渲染
  assert.ok(
    result.html.includes('&lt;b&gt;5元&lt;/b&gt;'),
    'HTML tags must be escaped, not rendered',
  );
  assert.ok(result.html.includes('==高亮=='), 'Obsidian highlight syntax stays literal');
  assert.ok(result.html.includes('_下划线_'), 'underscore emphasis stays literal');
  assert.ok(result.html.includes('#井号'), 'heading syntax stays literal');
  assert.ok(!/<h[12]\b/.test(result.html), 'ordinary text must not become a heading');

  // 不符合伪断行规则的单换行也独立成段。
  assert.equal(result.html.match(/<p>/g)?.length, 4, 'normal lines become separate paragraphs');
  assert.ok(!result.html.includes('<br>'));

  // 元数据与 Markdown 管线同构
  assert.equal(result.toc.length, 0, 'ordinary text has no TOC');
  assert.equal(result.frontmatter, null, 'plain text has no frontmatter');
  assert.ok(result.wordCount > 0, 'word count is computed');
  assert.ok(result.readingTimeMinutes >= 1, 'reading time is at least 1 minute');
  const { buildMatchCorpus } = await import('../../src/utils/documentStream.ts');
  assert.equal(
    result.searchText,
    buildMatchCorpus(result.html),
    'search text matches rendered text',
  );
});

test('parsePlainText 将 TXT 卷章和序章解析为 TocItem 树与滚动锚点', async () => {
  const { parsePlainText } = await import('../../src/services/textParser.ts');
  const result = parsePlainText(
    [
      '序章',
      '开场正文',
      ' 第一卷 起点 ',
      '第一章：相逢',
      '正文 <script>alert(1)</script>',
      '第二章',
      '第二卷',
      '第一章 重逢',
    ].join('\r\n'),
  );

  assert.deepEqual(result.toc, [
    { id: 'txt-heading-0', targetId: 'txt-heading-0', title: '序章', level: 2, children: [] },
    {
      id: 'txt-heading-1',
      targetId: 'txt-heading-1',
      title: '第一卷 起点',
      level: 1,
      children: [
        {
          id: 'txt-heading-2',
          targetId: 'txt-heading-2',
          title: '第一章：相逢',
          level: 2,
          children: [],
        },
        { id: 'txt-heading-3', targetId: 'txt-heading-3', title: '第二章', level: 2, children: [] },
      ],
    },
    {
      id: 'txt-heading-4',
      targetId: 'txt-heading-4',
      title: '第二卷',
      level: 1,
      children: [
        {
          id: 'txt-heading-5',
          targetId: 'txt-heading-5',
          title: '第一章 重逢',
          level: 2,
          children: [],
        },
      ],
    },
  ]);
  assert.match(
    result.html,
    /<h1 id="txt-heading-1"[^>]*data-heading-id="txt-heading-1"[^>]*>第一卷 起点<\/h1>/,
  );
  assert.match(
    result.html,
    /<h2 id="txt-heading-0"[^>]*data-heading-id="txt-heading-0"[^>]*>序章<\/h2>/,
  );
  assert.equal(result.html.match(/class="reader-heading\b/g)?.length, 6);
  const { JSDOM } = await import('jsdom');
  const headings = JSDOM.fragment(result.html).querySelectorAll('.reader-heading');
  assert.deepEqual(
    [...headings].map(heading => [
      heading.id,
      heading.getAttribute('data-heading-id'),
      heading.getAttribute('data-heading-level'),
      heading.tagName,
    ]),
    [2, 1, 2, 2, 1, 2].map((level, index) => [
      `txt-heading-${index}`,
      `txt-heading-${index}`,
      String(level),
      `H${level}`,
    ]),
    'ScrollSpy 与目录导航共享标题锚点和层级',
  );
  assert.ok(result.html.includes('<p>开场正文</p>'));
  assert.ok(result.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('99. [第五轮] parsePlainText 空文本与空白文本返回空结果', async () => {
  const { parsePlainText } = await import('../../src/services/textParser.ts');

  const empty = parsePlainText('');
  assert.equal(empty.html, '');
  assert.equal(empty.plainText, '');
  assert.equal(empty.wordCount, 0);
  assert.ok(empty.readingTimeMinutes >= 1, 'reading time floors at 1 minute');

  const blank = parsePlainText('  \n\n  \t ');
  assert.equal(blank.html, '');
  assert.equal(blank.plainText, '');
});

test('parsePlainText 按每条物理行合并连续 35 字硬回车并对齐搜索语料', async () => {
  const { parsePlainText } = await import('../../src/services/textParser.ts');
  const { buildMatchCorpus, injectHighlightsSafely } =
    await import('../../src/utils/documentStream.ts');
  const lines = ['春'.repeat(35), '夏'.repeat(35), '秋'.repeat(35), '冬天到了。'];
  const result = parsePlainText(lines.join('\n'));

  assert.equal(result.html, `<p>${lines.join('')}</p>`);
  assert.equal(result.plainText, lines.join(''));
  assert.equal(result.searchText, buildMatchCorpus(result.html));
  const highlighted = injectHighlightsSafely(result.html, [], '春夏', 'markdown');
  assert.match(highlighted, /<mark[^>]*>春夏<\/mark>/);
  assert.ok(!result.searchText.includes('\n'));

  const literal = parsePlainText(lines.join('\n'), { heuristicUnwrap: false });
  assert.equal(literal.html, lines.map(line => `<p>${line}</p>`).join('\n'));
});

test('parsePlainText 将成对中文弯引号转为直角引号且保持语料长度与偏移', async () => {
  const { parsePlainText } = await import('../../src/services/textParser.ts');
  const raw =
    '第一章 “开场”\n她说：“里面有‘引用’与😀，也有 <b>字面文本</b>。”\n\n“跨行\n引文”之后是落单的“和’';
  const original = parsePlainText(raw);
  const converted = parsePlainText(raw, { cjkCornerQuotes: true });

  assert.equal(
    converted.plainText,
    '第一章 「开场」 她说：「里面有『引用』与😀，也有 <b>字面文本</b>。」 「跨行 引文」之后是落单的“和’',
  );
  assert.equal(converted.plainText.length, original.plainText.length);
  assert.equal(converted.searchText.length, original.searchText.length);
  assert.equal(converted.wordCount, original.wordCount);
  assert.equal(converted.searchText.indexOf('字面文本'), original.searchText.indexOf('字面文本'));
  assert.equal(converted.toc[0].title, '第一章 「开场」');
  assert.ok(converted.html.includes('『引用』'));
  assert.ok(original.html.includes('“开场”'));
  assert.deepEqual(parsePlainText(raw, { cjkCornerQuotes: false }), original);
});

test('parsePlainText 的落单引号不跨空段落配对且后续章节正常转换', async () => {
  const { parsePlainText } = await import('../../src/services/textParser.ts');
  for (const boundary of ['\n \t\n', '\n']) {
    const raw = `第一章\n“未闭合的双引号与‘单引号${boundary}第二章\n”落单右引号’与“正常‘引用’。”`;
    const original = parsePlainText(raw);
    const converted = parsePlainText(raw, { cjkCornerQuotes: true });

    assert.equal(
      converted.plainText,
      '第一章 “未闭合的双引号与‘单引号 第二章 ”落单右引号’与「正常『引用』。」',
    );
    assert.equal(converted.searchText.length, original.searchText.length);
    assert.equal(converted.searchText.indexOf('正常'), original.searchText.indexOf('正常'));
  }
});

test('parsePlainText 识别中英文 TXT 标题并拒绝正文与超过 60 字的行', async () => {
  const { parsePlainText } = await import('../../src/services/textParser.ts');
  const headings = [
    ['第一部 起点', 1],
    ['第二集：继续', 1],
    ['第三篇 开端', 1],
    ['第两万卷', 1],
    ['卷 三', 1],
    ['Part 2 - New start', 1],
    ['Book 3: Home', 1],
    ['volume 10_Arrival', 1],
    ['chapter 10: Arrival', 2],
    ['Section 2. Arrival', 2],
    ['第〇两百回', 2],
    ['第三节', 2],
    ['第四折', 2],
    ['楔子', 2],
    ['序言', 2],
    ['引子', 2],
    ['前言', 2],
    ['尾声', 2],
    ['番外：重逢', 2],
    ['后记', 2],
    ['终章', 2],
    [`第一章 ${'春'.repeat(56)}`, 2],
  ] as const;
  for (const [title, level] of headings) {
    const result = parsePlainText(`  ${title}  `);
    assert.equal(result.toc[0]?.title, title);
    assert.equal(result.toc[0]?.level, level);
  }
  for (const text of [
    '第一章没有分隔符的正文',
    'Chapter house',
    'Chapter 一',
    'Section two',
    '第一章 这是正文。',
    '第一卷 这是正文！',
    'Book 1: The end.',
    'Chapter 1: Stop!',
    `第一章 ${'春'.repeat(57)}`,
  ]) {
    assert.deepEqual(parsePlainText(text).toc, []);
  }
  const escapedHeading = parsePlainText('第一章 <img src=x onerror=alert(1)>');
  assert.ok(escapedHeading.html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!escapedHeading.html.includes('<img'));
});

test('parsePlainText 保留诗句对话、缩进、空行和章节边界，仅合并至少 22 字的非句末行', async () => {
  const { parsePlainText } = await import('../../src/services/textParser.ts');
  for (const punctuation of [
    '。',
    '！',
    '？',
    '…',
    '；',
    '：',
    '”',
    '’',
    '」',
    '』',
    '）',
    ')',
    '.',
    '!',
    '?',
  ]) {
    const line = `${'春'.repeat(35)}${punctuation}`;
    assert.equal(parsePlainText(`${line}\n下一句。`).html, `<p>${line}</p>\n<p>下一句。</p>`);
  }
  for (const length of [19, 20, 21, 22, 60, 61, 100]) {
    const line = '春'.repeat(length);
    const separator = length >= 22 ? '' : '</p>\n<p>';
    assert.equal(parsePlainText(`${line}\n夏至`).html, `<p>${line}${separator}夏至</p>`);
  }
  const line = '春'.repeat(35);
  for (const indentation of ['　', '　　', '  ', '   ', ' \t　']) {
    assert.equal(
      parsePlainText(`${line}\n${indentation}另起一段`).html,
      `<p>${line}</p>\n<p>${indentation}另起一段</p>`,
    );
  }
  assert.equal(parsePlainText(`${line}\n \t\n夏至`).html, `<p>${line}</p>\n<p>夏至</p>`);
  const chapter = `第一章 ${'春'.repeat(31)}`;
  const result = parsePlainText(`${line}\n${chapter}\n夏至`);
  assert.equal(result.toc.length, 1);
  assert.match(result.html, /<\/h2>\n<p>夏至<\/p>/);
  assert.ok(result.html.startsWith(`<p>${line}</p>\n<h2`));
  assert.equal(
    parsePlainText('“你好吗？”\n“我很好。”\n春眠不觉晓\n处处闻啼鸟').html,
    '<p>“你好吗？”</p>\n<p>“我很好。”</p>\n<p>春眠不觉晓</p>\n<p>处处闻啼鸟</p>',
  );
  const englishLines = [
    'This is a long English line with',
    'another long line ending with',
    'words.',
  ];
  assert.equal(parsePlainText(englishLines.join('\n')).html, `<p>${englishLines.join(' ')}</p>`);
  assert.equal(
    parsePlainText(`${'春'.repeat(22)} \n 夏至`).html,
    `<p>${'春'.repeat(22)}夏至</p>`,
    '中文伪断行边界的排版空白不进入正文',
  );
});

test('C-16 TXT 标题、伪断行与实体的全文搜索和高亮 data-search-index 一一对应', async () => {
  const { parsePlainText } = await import('../../src/services/textParser.ts');
  const { searchDocument } = await import('../../src/services/search.ts');
  const { buildMatchCorpus, injectHighlightsSafely } =
    await import('../../src/utils/documentStream.ts');
  const { JSDOM } = await import('jsdom');
  const book: BookMetadata = {
    id: 'txt-search-parity',
    title: 'TXT SearchMatch',
    format: 'txt',
    fileSize: 100,
    addedAt: 0,
    lastReadAt: 0,
    readingProgress: 0,
  };
  const parsed = parsePlainText(
    [
      '第一卷 春夏 & <归来>',
      '第一章 春夏',
      `${'春'.repeat(34)}春`,
      '夏😀 & <归来> &lt; 春夏。',
      '第二章 春夏',
      'İstanbul i K k ς σ Σ。',
    ].join('\n'),
  );
  assert.equal(parsed.toc.length, 1);
  assert.equal(parsed.toc[0].children?.length, 2);
  assert.equal(parsed.searchText, buildMatchCorpus(parsed.html, 'markdown'));

  for (const [query, expected] of [
    ['春夏', 5],
    ['& <归来>', 2],
    ['&lt;', 1],
    ['i', 1],
    ['k', 1],
    ['σ', 3],
    ['春夏 春春', 1],
    ['。 第二章', 1],
    ['data-heading-id', 0],
  ] as const) {
    const matches = searchDocument(book, parsed.plainText, undefined, query, parsed.searchText);
    assert.equal(matches.length, expected, `${query}: SearchMatch 数量`);
    const warning = mock.method(console, 'warn', () => {});
    let injected: string;
    try {
      injected = injectHighlightsSafely(parsed.html, [], query, 'markdown', matches.length);
      assert.equal(warning.mock.callCount(), 0, `${query}: 搜索与注入不得出现 mismatch`);
    } finally {
      warning.mock.restore();
    }
    const fragment = JSDOM.fragment(injected);
    const marks = [...fragment.querySelectorAll('[data-search-index]')];
    const indexes = [...new Set(marks.map(mark => Number(mark.getAttribute('data-search-index'))))];
    assert.deepEqual(
      indexes,
      matches.map(match => match.matchIndex),
      `${query}: 搜索编号`,
    );
    for (const index of indexes) {
      const markedText = marks
        .filter(mark => Number(mark.getAttribute('data-search-index')) === index)
        .map(mark => mark.textContent)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      // 跨段命中可由多个 mark 组成；比较实际标记文本，防止只有计数相等却位置错位。
      const literalQuery = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      assert.match(markedText, new RegExp(`^${literalQuery}$`, 'i'), `${query}: 命中文本与偏移`);
    }
    assert.equal(
      fragment.querySelectorAll('.reader-heading').length,
      3,
      '搜索后标题仍可用于 ScrollSpy',
    );
  }
});
test('异步 TXT 按段落分割，保留同步解析的语料和标题，并支持中止', async () => {
  const { parsePlainText, parsePlainTextAsync } = await import('@/services/textParser');
  const { buildMatchCorpus } = await import('@/utils/documentStream');
  const source = '第一章\n' + '春眠不觉晓。'.repeat(125) + '\n\n';
  const input = source + '读者正文。\n\n'.repeat(9500);
  const result = await parsePlainTextAsync(input);
  assert.equal(result.searchText, buildMatchCorpus(result.html));
  assert.deepEqual(result.toc, parsePlainText(source).toc);
  assert.match(result.html, /<section class="reader-section">/);
  const controller = new AbortController();
  const parsing = parsePlainTextAsync(input, undefined, controller.signal);
  setTimeout(() => controller.abort(), 0);
  await assert.rejects(parsing, { name: 'AbortError' });
});
