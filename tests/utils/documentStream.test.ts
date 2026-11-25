import { JSDOM } from 'jsdom';
import { installDomGlobals } from '../helpers/jsdom.ts';
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import type { BookMetadata, EpubChapter, Highlight } from '../../src/types/reader';

test('真实正文文本索引与复杂 Markdown 语料、Range 选区和局部 mark 偏移一致', async () => {
  const { buildTextNodeIndex, buildMatchCorpus, buildCorpusFromRange } =
    await import('../../src/utils/documentStream.ts');
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const { preloadKatex } = await import('../../src/services/markdown/math.ts');
  await preloadKatex();
  const parsed = await parseMarkdown(
    '# 标题 &amp; 中文\n\n前缀 **跨节点**与*斜体* &amp; &#x4e2d;文。\n\n' +
      '公式 $a+b$ 后的 **再次跨节点**与*斜体*。\n\n' +
      '- [ ] 任务正文\n\n```ts\nconst hidden = 1;\n```\n\n' +
      '```mermaid\ngraph TD; A-->B\n```\n\n正文[^note]\n\n[^note]: 注释文本',
  );
  const dom = new JSDOM('<!doctype html><body><article></article></body>');
  try {
    const root = dom.window.document.querySelector('article')!;
    root.innerHTML = parsed.html;
    const expected = buildMatchCorpus(parsed.html);
    const before = buildTextNodeIndex(root);
    assert.equal(before.corpus, expected);
    assert.equal(before.corpus, parsed.searchText);
    assert.ok(!before.segments.some(segment => segment.node.parentElement?.closest('.katex')));
    assert.ok(!before.corpus.includes('hidden'));
    const phrase = '再次跨节点与斜体';
    const start = expected.indexOf(phrase);
    assert.ok(start >= 0);
    const first = before.segments.find(segment => segment.start <= start && segment.end > start);
    const end = start + phrase.length;
    const last = before.segments.find(segment => segment.start < end && segment.end >= end);
    assert.ok(first && last);
    const range = dom.window.document.createRange();
    range.selectNodeContents(root);
    range.setEnd(last.node, end - last.start);
    assert.deepEqual(
      buildCorpusFromRange(range, 'markdown', {
        node: first.node,
        offset: start - first.start,
      }),
      { corpus: expected.slice(0, end), prefixLength: start },
    );
    for (const segment of before.segments) {
      assert.equal(expected.slice(segment.start, segment.end), segment.node.data);
    }

    const strong = root.querySelectorAll('strong')[1];
    const text = strong.firstChild;
    assert.ok(text);
    const mark = dom.window.document.createElement('mark');
    mark.dataset.highlightId = 'inline';
    strong.replaceChild(mark, text);
    mark.append(text);
    const after = buildTextNodeIndex(root);
    assert.equal(after.corpus, expected, '高亮包裹必须对语料透明');
    assert.equal(buildCorpusFromRange(range).corpus, expected.slice(0, end));
  } finally {
    dom.window.close();
  }
});

test('文本索引跳过结构化保护块、历史保护注释和任意标记装饰', async () => {
  const { buildTextNodeIndex, buildMatchCorpus, buildCorpusFromRange } =
    await import('../../src/utils/documentStream.ts');
  const dom = new JSDOM('<!doctype html><body><article></article></body>');
  try {
    const root = dom.window.document.querySelector('article')!;
    const fixtures = [
      '<p>前<span data-lumi-protect-start="katex" hidden></span><span class="katex">公式</span><span data-lumi-protect-end="katex" hidden></span>后</p>',
      '<p>前<!--LUMI_KATEX_START--><span>公式</span><!--LUMI_KATEX_END-->后</p>',
      '<p>前<style>p { color:red }</style><script>hidden()</script><span data-lumi-decoration="true"><em>装饰</em></span>后</p>',
      '<p>前</p><span data-lumi-protect-start="code" hidden></span><div><pre>代码</pre></div><span data-lumi-protect-end="code" hidden></span><p>后</p>',
    ];
    for (const html of fixtures) {
      root.innerHTML = html;
      const index = buildTextNodeIndex(root);
      assert.equal(index.corpus, buildMatchCorpus(html));
      const range = dom.window.document.createRange();
      range.selectNodeContents(root);
      assert.equal(buildCorpusFromRange(range).corpus, index.corpus);
      assert.equal(index.segments.map(segment => segment.node.data).join(''), '前后');
    }
  } finally {
    dom.window.close();
  }
});

test('EPUB 文本索引保留跨行内元素实体偏移并跳过 code、pre 和 SVG', async () => {
  const { buildTextNodeIndex, buildMatchCorpus, buildCorpusFromRange } =
    await import('../../src/utils/documentStream.ts');
  const dom = new JSDOM('<!doctype html><body><article></article></body>');
  try {
    const root = dom.window.document.querySelector('article')!;
    const html =
      '<style>p { color: red }</style><p>前<strong>中文 &amp; </strong><em>😀文字</em>后</p>' +
      '<pre>隐藏代码</pre><p>第二<code>行内代码</code>段</p><svg><text>图中文字</text></svg>';
    root.innerHTML = html;
    const index = buildTextNodeIndex(root, 'epub');
    assert.equal(index.corpus, buildMatchCorpus(html, 'epub'));
    assert.equal(index.corpus, '前中文 & 😀文字后\n\uE000\n第二\uE000段\n\uE000');
    for (const segment of index.segments) {
      assert.equal(index.corpus.slice(segment.start, segment.end), segment.node.data);
    }
    const selected = root.querySelector('em')?.firstChild;
    assert.ok(selected);
    const range = dom.window.document.createRange();
    range.selectNodeContents(root);
    range.setEnd(selected, '😀文字'.length);
    const { corpus, prefixLength } = buildCorpusFromRange(range, 'epub', {
      node: selected,
      offset: 0,
    });
    assert.equal(prefixLength, '前中文 & '.length);
    assert.equal(corpus.slice(prefixLength), '😀文字');
    assert.equal(index.corpus.slice(prefixLength, corpus.length), '😀文字');
  } finally {
    dom.window.close();
  }
});

test('两种 Viewer 都跳过显式装饰标记，EPUB 自有 heading-anchor 类正文仍可搜索', async () => {
  const { buildTextNodeIndex, buildMatchCorpus, buildCorpusFromRange, injectHighlightsSafely } =
    await import('../../src/utils/documentStream.ts');
  const { createTextDecorationLayer } = await import('@/utils/domHighlights');
  const dom = new JSDOM('<!doctype html><body><article></article></body>');
  try {
    const root = dom.window.document.querySelector('article')!;
    const html =
      '<p>前<span data-lumi-decoration="true"><span>装饰</span></span>后</p>' +
      '<p><span class="heading-anchor">作者正文</span><a class="footnote-backref">回链正文</a></p>';
    for (const format of ['markdown', 'epub'] as const) {
      root.innerHTML = html;
      const expected = format === 'markdown' ? '前后' : '前后\n作者正文回链正文';
      assert.equal(buildMatchCorpus(html, format), expected);
      assert.equal(buildTextNodeIndex(root, format).corpus, expected);
      const range = dom.window.document.createRange();
      range.selectNodeContents(root);
      assert.equal(buildCorpusFromRange(range, format).corpus, expected);
      assert.equal(
        injectHighlightsSafely(html, [], '装饰', format, 0).includes('data-search-index'),
        false,
      );
      const layer = createTextDecorationLayer(root, format);
      layer.update([], '装饰', 0);
      assert.equal(root.querySelector('mark'), null);
      layer.update([], '作者正文', format === 'markdown' ? 0 : 1);
      assert.equal(
        root.querySelector('mark')?.textContent ?? '',
        format === 'markdown' ? '' : '作者正文',
      );
      layer.clear();
    }
  } finally {
    dom.window.close();
  }
});

test('局部高亮与搜索包裹后，元素边界 Range 仍返回原始正文前缀、选区和后缀偏移', async () => {
  const { buildCorpusFromRange, buildMatchCorpus } =
    await import('../../src/utils/documentStream.ts');
  const { createTextDecorationLayer } = await import('@/utils/domHighlights');
  const dom = new JSDOM('<!doctype html><body><article></article></body>');
  try {
    const root = dom.window.document.querySelector('article')!;
    const html = '<p>前缀 &amp; 中文</p><p><strong>跨节点</strong>与<em>斜体</em> 后缀</p>';
    root.innerHTML = html;
    const corpus = buildMatchCorpus(html);
    const phrase = '跨节点与斜体';
    const start = corpus.indexOf(phrase);
    const end = start + phrase.length;
    const layer = createTextDecorationLayer(root);
    const strong = root.querySelector('strong');
    const emphasis = root.querySelector('em');
    assert.ok(strong && emphasis);
    for (const query of ['节点', '斜体', '跨节点与斜体', '']) {
      layer.update(
        [{ id: 'cross-element', bookId: 'book', text: phrase, color: 'green', createdAt: 0 }],
        query,
      );
      const extended = dom.window.document.createRange();
      extended.selectNodeContents(root);
      extended.setEnd(emphasis, emphasis.childNodes.length);
      const result = buildCorpusFromRange(extended, 'markdown', { node: strong, offset: 0 });
      assert.equal(result.prefixLength, start);
      assert.equal(result.corpus.slice(result.prefixLength), phrase);
      assert.equal(result.corpus.slice(0, result.prefixLength), corpus.slice(0, start));
      assert.equal(layer.index.corpus.slice(result.corpus.length), corpus.slice(end));
      assert.equal(root.querySelector('strong'), strong);
      assert.equal(root.querySelector('em'), emphasis);
    }
    layer.clear();
  } finally {
    dom.window.close();
  }
});

test('Markdown 用户同名脚注标题可搜索和划词高亮，系统脚注标题不进入语料', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const { searchDocument } = await import('../../src/services/search.ts');
  const { buildMatchCorpus, buildCorpusFromRange, injectHighlightsSafely } =
    await import('../../src/utils/documentStream.ts');
  const title = '脚注 / Footnotes';
  const book: BookMetadata = {
    id: 'markdown-footnote-title',
    title: 'Footnote headings',
    format: 'markdown',
    fileSize: 0,
    addedAt: 0,
    lastReadAt: 0,
    readingProgress: 0,
  };

  for (const heading of [`#### ${title}`, `<h4>${title}</h4>`]) {
    const parsed = await parseMarkdown(`${heading}\n\n正文[^note]\n\n[^note]: 脚注内容`);
    const dom = (
      await installDomGlobals({ globals: false, html: '<!doctype html><html><body></body></html>' })
    ).dom;
    try {
      const doc = dom.window.document;
      doc.body.innerHTML = parsed.html;
      const headings = doc.querySelectorAll('h4');
      assert.equal(headings.length, 2, '用户标题和系统脚注标题都应保留在正文中');
      assert.equal(headings[0].getAttribute('data-lumi-decoration'), null);
      assert.equal(headings[1].getAttribute('data-lumi-decoration'), 'true');
      assert.equal(parsed.plainText.split(title).length - 1, 1);
      assert.equal(parsed.searchText.split(title).length - 1, 1);

      const results = searchDocument(book, parsed.plainText, undefined, title, parsed.searchText);
      assert.equal(results.length, 1, '只有用户标题可以被搜索');
      assert.equal(results[0].rawText, title);
      const searched = JSDOM.fragment(
        injectHighlightsSafely(parsed.html, [], title, 'markdown', results.length),
      );
      assert.equal(searched.querySelectorAll('mark.search-highlight').length, 1);
      assert.equal(searched.querySelector('[data-lumi-decoration="true"] mark'), null);

      const range = doc.createRange();
      range.selectNodeContents(doc.body);
      assert.equal(buildCorpusFromRange(range).corpus, parsed.searchText);
      assert.equal(buildMatchCorpus(parsed.html), parsed.searchText);
      range.selectNodeContents(headings[1]);
      assert.equal(buildCorpusFromRange(range).corpus, '', '只选中系统标题时语料也应为空');

      const titleElement = headings[0].querySelector('.heading-text') ?? headings[0];
      const titleText = titleElement.firstChild;
      assert.ok(titleText);
      range.selectNodeContents(doc.body);
      range.setEnd(titleText, title.length);
      const { corpus, prefixLength } = buildCorpusFromRange(range, 'markdown', {
        node: titleText,
        offset: 0,
      });
      assert.equal(corpus.slice(prefixLength), title, '划词选区的正文标题语料应完整保留');
      const highlighted = JSDOM.fragment(
        injectHighlightsSafely(parsed.html, [
          {
            id: 'footnote-title-highlight',
            bookId: book.id,
            text: corpus.slice(prefixLength),
            occurrenceIndex: 0,
            color: 'yellow',
            createdAt: 0,
          },
        ]),
      );
      const mark = highlighted.querySelector('[data-highlight-id="footnote-title-highlight"]');
      assert.ok(mark);
      assert.equal(mark.textContent, title);
      assert.equal(mark.closest('h4')?.getAttribute('data-lumi-decoration'), null);
      assert.equal(highlighted.querySelectorAll('[data-highlight-id]').length, 1);
      assert.equal(highlighted.querySelector('[data-lumi-decoration="true"] mark'), null);
    } finally {
      dom.window.close();
    }
  }
});

test('脚注装饰按精确结构标记跳过，标题文案和行内格式不影响语料对齐', async () => {
  const { buildMatchCorpus, buildCorpusFromRange } =
    await import('../../src/utils/documentStream.ts');
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');
  const { MARKDOWN_DOMPURIFY_CONFIG } = await import('../../src/utils/sanitizeConfig.ts');
  const dom = (
    await installDomGlobals({ globals: false, html: '<!doctype html><html><body></body></html>' })
  ).dom;
  try {
    const doc = dom.window.document;
    const fixtures: Array<[string, string]> = [
      ['<h4 data-lumi-decoration="true" title="a > b"><em>References</em></h4>', ''],
      ['<h4 data-lumi-decoration="false">脚注 / Footnotes</h4>', '脚注 / Footnotes'],
      ['<h4 data-lumi-decoration="TRUE">Title</h4>', 'Title'],
      ['<h4 user-data-lumi-decoration="true">Title</h4>', 'Title'],
      ['<h4 title=\'data-lumi-decoration="true" >\'>Title</h4>', 'Title'],
    ];
    for (const [heading, text] of fixtures) {
      const html = sanitizeSafe(`<p>before</p>${heading}<p>after</p>`, MARKDOWN_DOMPURIFY_CONFIG);
      doc.body.innerHTML = html;
      const range = doc.createRange();
      range.selectNodeContents(doc.body);
      const expected = text ? `before\n${text}\nafter` : 'before\nafter';
      assert.equal(buildMatchCorpus(html), expected, heading);
      assert.equal(buildCorpusFromRange(range).corpus, expected, heading);
    }
  } finally {
    dom.window.close();
  }
});

test('EPUB 前三章耗尽侧边栏 60 条摘要后，第四章正文高亮不受摘要计数裁剪', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');
  const { searchDocumentOutcome, countChapterSearchMatches } =
    await import('../../src/services/search.ts');
  const book: BookMetadata = {
    id: 'epub-sidebar-cap',
    title: 'Search Book',
    format: 'epub',
    fileSize: 0,
    addedAt: 0,
    lastReadAt: 0,
    readingProgress: 0,
  };
  const chapters: EpubChapter[] = [25, 25, 25, 75].map((count, index) => ({
    id: `chapter-${index}`,
    title: `第 ${index + 1} 章`,
    href: `chapter-${index}.xhtml`,
    htmlContent: '<p>needle</p>'.repeat(count),
    order: index,
  }));
  const outcome = searchDocumentOutcome(book, undefined, chapters, 'needle');
  assert.equal(outcome.totalMatched, 150);
  assert.equal(outcome.matches.length, 60);
  assert.equal(outcome.truncated, true);
  const sidebarChapterCount = outcome.matches.filter(match => match.chapterIndex === 3).length;
  assert.equal(sidebarChapterCount, 0, '前三章各占 20 条摘要，第四章不在侧边栏结果内');
  const chapterCount = countChapterSearchMatches(chapters[3], book.id, 'needle');
  assert.equal(chapterCount, 75, '活跃章节的语料诊断计数独立于侧边栏摘要');

  const warnMock = mock.method(console, 'warn', () => {});
  try {
    // A stale/capped expectation is a diagnostic, never an EPUB rendering cap.
    for (const expected of [sidebarChapterCount, undefined, chapterCount]) {
      warnMock.mock.resetCalls();
      const injected = injectHighlightsSafely(
        chapters[3].htmlContent,
        [],
        'needle',
        'epub',
        expected,
      );
      const marks = JSDOM.fragment(injected).querySelectorAll('mark.search-highlight');
      assert.equal(marks.length, 75, '第四章全部 75 处命中必须高亮，包括第 60 条之后的命中');
      assert.deepEqual(
        Array.from(marks, mark => mark.getAttribute('data-search-index')),
        Array.from({ length: 75 }, (_, index) => String(index)),
      );
      assert.ok(Array.from(marks).every(mark => mark.textContent === 'needle'));
      assert.equal(
        warnMock.mock.callCount(),
        expected === sidebarChapterCount ? 1 : 0,
        '只对错误语料预期告警，未提供预期或传入真实章节计数时不得虚报漂移',
      );
    }
  } finally {
    warnMock.mock.restore();
  }
});

test('EPUB 样式和脚本不占语料偏移，DOM Range、搜索与 Highlight 保持一致', async () => {
  const { buildMatchCorpus, buildCorpusFromRange, injectHighlightsSafely } =
    await import('../../src/utils/documentStream.ts');
  const domEnvironment = await installDomGlobals({ globals: false, html: '' });
  const dom = domEnvironment.dom;
  try {
    const content = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(content);
    const plain = '<p>alpha</p><pre>protected</pre><p>beta <em>alpha</em></p>';
    const styled =
      '<style>.chapter p { text-indent:2em }</style>' +
      '<p>alpha</p><script>const hidden = "alpha";</script><pre>protected</pre>' +
      '<p>beta <style>.chapter em { font-weight:700 }</style><em>alpha</em></p>';
    for (const format of ['markdown', 'epub'] as const) {
      const expected = 'alpha\n\uE000\nbeta alpha';
      assert.equal(buildMatchCorpus(plain, format), expected);
      assert.equal(buildMatchCorpus(styled, format), expected, '样式和脚本不能引入额外分隔符');
      content.innerHTML = styled;
      const range = dom.window.document.createRange();
      range.selectNodeContents(content);
      const selected = content.querySelector('em')!.firstChild!;
      assert.deepEqual(buildCorpusFromRange(range, format, { node: selected, offset: 0 }), {
        corpus: expected,
        prefixLength: 'alpha\n\uE000\nbeta '.length,
      });
      const result = injectHighlightsSafely(
        styled,
        [
          {
            id: 'second',
            bookId: 'book',
            text: 'alpha',
            occurrenceIndex: 1,
            color: 'yellow',
            createdAt: 0,
          },
        ],
        undefined,
        format,
      );
      assert.match(result, /<em><mark[^>]*data-highlight-id="second"[^>]*>alpha<\/mark><\/em>/);
      const searched = injectHighlightsSafely(styled, [], 'beta alpha', format, 1);
      const marks = JSDOM.fragment(searched).querySelectorAll('mark.search-highlight');
      assert.equal(Array.from(marks, mark => mark.textContent).join(''), 'beta alpha');
      assert.equal(marks.length, 2);
      assert.ok(!searched.includes('\uE000'));
    }
    dom.window.close();
  } finally {
    domEnvironment.restore();
  }
});

test('EPUB 章节经 Highlight 二次净化后保留已净化 style 和 data-epub-chapter', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');
  const { sanitizeAndScopeEpubCss } = await import('../../src/utils/sanitizeConfig.ts');
  const css = sanitizeAndScopeEpubCss('p { text-indent:2em; position:fixed; }', '.chapter');
  const html = `<style>${css}</style><div data-epub-chapter="one" class="chapter"><p>alpha beta</p></div>`;
  const injected = injectHighlightsSafely(
    html,
    [{ id: 'alpha', bookId: 'book', text: 'alpha', color: 'yellow', createdAt: 0 }],
    'beta',
    'epub',
    1,
  );
  const fragment = JSDOM.fragment(injected);
  assert.equal(fragment.querySelector('style')?.textContent, css);
  assert.equal(fragment.querySelector('.chapter')?.getAttribute('data-epub-chapter'), 'one');
  assert.equal(fragment.querySelector('mark[data-highlight-id]')?.textContent, 'alpha');
  assert.equal(fragment.querySelector('mark[data-search-index]')?.textContent, 'beta');
  assert.ok(!injected.includes('position:fixed'));
});

test('STYLE/SCRIPT 原始文本中的标签字面量和未闭合块不改变语料边界', async () => {
  const { buildMatchCorpus, buildCorpusFromRange, injectHighlightsSafely } =
    await import('../../src/utils/documentStream.ts');
  const domEnvironment = await installDomGlobals({ globals: false, html: '' });
  const dom = domEnvironment.dom;
  try {
    const content = dom.window.document.createElement('div');
    for (const format of ['markdown', 'epub'] as const) {
      for (const block of [
        '<script>const tag = "<script>";</script>',
        '<STYLE title="a > b">p { content:"<style>" }</STYLE>',
      ]) {
        const html = `<span>before</span>${block}<span>after</span>`;
        content.innerHTML = html;
        const range = dom.window.document.createRange();
        range.selectNodeContents(content);
        assert.equal(buildMatchCorpus(html, format), 'beforeafter');
        assert.equal(buildCorpusFromRange(range, format).corpus, 'beforeafter');
        const result = injectHighlightsSafely(html, [], 'beforeafter', format, 1);
        const marks = JSDOM.fragment(result).querySelectorAll('mark.search-highlight');
        assert.equal(Array.from(marks, mark => mark.textContent).join(''), 'beforeafter');
      }
      for (const tag of ['style', 'script']) {
        const html = `<span>before</span><${tag}>hidden`;
        content.innerHTML = html;
        const range = dom.window.document.createRange();
        range.selectNodeContents(content);
        assert.equal(buildMatchCorpus(html, format), 'before');
        assert.equal(buildCorpusFromRange(range, format).corpus, 'before');
      }
    }
    dom.window.close();
  } finally {
    domEnvironment.restore();
  }
});

test('已净化的 Markdown/EPUB 跳过二次净化时仍转义 Highlight 属性并保留搜索和保护块', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');
  const { MARKDOWN_DOMPURIFY_CONFIG, EPUB_DOMPURIFY_CONFIG } =
    await import('../../src/utils/sanitizeConfig.ts');
  const highlight: Highlight = {
    id: 'hl"><img src=x onerror="alert(1)">',
    bookId: 'book-1',
    text: 'Hello & friend',
    note: 'note " \' <script>alert(1)</script> &amp;',
    // Simulate invalid persisted color data at the public injection boundary.
    color: 'pink" onmouseover="alert(1)' as Highlight['color'],
    createdAt: 0,
  };
  const protectedBlock = '<pre><code>search &lt;script&gt;</code></pre>';
  for (const format of ['markdown', 'epub'] as const) {
    const html = sanitizeSafe(
      `<p>Hello &amp; friend <em>search</em></p>${protectedBlock}`,
      format === 'epub' ? EPUB_DOMPURIFY_CONFIG : MARKDOWN_DOMPURIFY_CONFIG,
    );
    const result = injectHighlightsSafely(html, [highlight], 'search', format, 1, {
      skipReSanitize: true,
    });
    // A second DOM serialization would normalize these escapes. The trusted
    // path must preserve the injector's escaped attribute strings verbatim.
    assert.ok(result.includes('data-highlight-id="hl&quot;&gt;&lt;img'));
    assert.ok(result.includes('title="note &quot; &#39; &lt;script&gt;'));
    assert.ok(result.includes(protectedBlock), 'protected markup must stay unchanged');
    const fragment = JSDOM.fragment(result);
    const mark = fragment.querySelector('mark[data-highlight-id]')!;
    assert.equal(mark.getAttribute('data-highlight-id'), highlight.id);
    assert.equal(mark.getAttribute('title'), highlight.note);
    assert.equal(mark.className, 'hl-yellow cursor-pointer transition-all');
    assert.deepEqual(mark.getAttributeNames().sort(), ['class', 'data-highlight-id', 'title']);
    assert.equal(mark.textContent, highlight.text);
    assert.equal(fragment.querySelector('p')?.textContent, 'Hello & friend search');
    assert.equal(fragment.querySelectorAll('mark.search-highlight').length, 1);
    assert.equal(
      fragment.querySelector('mark.search-highlight')?.getAttribute('data-search-index'),
      '0',
    );
    assert.equal(fragment.querySelector('pre mark, script, img, [onmouseover], [onerror]'), null);
  }
});

test('默认或显式要求二次净化时仍过滤 Markdown/EPUB 脏 HTML', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');
  const dirty =
    '<p onclick="alert(1)">search</p><script>alert(1)</script>' +
    '<img src="https://attacker.example/beacon" onerror="alert(1)">' +
    '<a href="javascript:alert(1)">link</a>';
  for (const format of ['markdown', 'epub'] as const) {
    for (const options of [undefined, { skipReSanitize: false }]) {
      const result = injectHighlightsSafely(dirty, [], 'search', format, 1, options);
      const fragment = JSDOM.fragment(result);
      assert.equal(fragment.querySelector('script, [onclick], [onerror], a[href], img[src]'), null);
      assert.equal(fragment.querySelectorAll('mark.search-highlight').length, 1);
    }
  }
});

test('多个 Highlight 的出现序号独立计数且跨标签实体偏移不损坏正文', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');
  const html = '<p>ababa</p><p>ababa</p><p>A&amp;<em>B</em> 😀</p>';
  const result = injectHighlightsSafely(html, [
    {
      id: 'second-aba',
      bookId: 'book-1',
      text: 'aba',
      occurrenceIndex: 1,
      color: 'yellow',
      createdAt: 0,
    },
    {
      id: 'first-bab',
      bookId: 'book-1',
      text: 'bab',
      occurrenceIndex: 0,
      color: 'blue',
      createdAt: 0,
    },
    { id: 'entity', bookId: 'book-1', text: 'A&B 😀', color: 'green', createdAt: 0 },
  ]);
  assert.match(result, /<p>a<mark[^>]*data-highlight-id="first-bab"[^>]*>bab<\/mark>a<\/p>/);
  assert.match(result, /<p><mark[^>]*data-highlight-id="second-aba"[^>]*>aba<\/mark>ba<\/p>/);
  assert.match(result, /data-highlight-id="entity"[^>]*>A&amp;<\/mark><em>/);
});

test('嵌套代码 wrapper 整体退出搜索语料，未闭合保护块按剩余内容保护', async () => {
  const { buildMatchCorpus } = await import('../../src/utils/documentStream.ts');
  const html =
    '<p>before</p><div class="code-block-wrapper"><div>header</div>secret<pre>code</pre></div><p>after</p>';
  const corpus = buildMatchCorpus(html);
  assert.ok(!corpus.includes('secret'));
  assert.ok(corpus.includes('before') && corpus.includes('after'));
  assert.ok(
    !buildMatchCorpus('<p>before</p>' + '<pre>'.repeat(20000) + 'secret').includes('secret'),
  );
});

test('保护占位符字面量不能移动代码块或标题装饰', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');
  const html =
    '<p>before<!--__LUMI_PROT_0__--><!--__LUMI_DECOR_0__--></p>' +
    '<pre><code>$& protected</code></pre><h1>Title<span class="heading-anchor">#</span></h1><p>after</p>';
  const result = injectHighlightsSafely(html, [], 'after');
  assert.ok(result.indexOf('</p>') < result.indexOf('<pre>'), '代码块必须留在正文段落之后');
  assert.match(result, /<h1>Title<span class="heading-anchor">#<\/span><\/h1>/);
  assert.equal((result.match(/protected/g) || []).length, 1);
});

test('20. 搜索结果数 mismatch 护栏告警与截断兜底 (Search Mismatch Guard & Truncation / 要求 ①)', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');

  const warnMock = mock.method(console, 'warn', () => {});
  try {
    const html = '<p>Apple Banana Apple Cherry Apple</p>';
    // There are 3 'Apple' in the document, but we pass expectedMatchCount = 2 (mismatch!)
    const injected = injectHighlightsSafely(html, [], 'Apple', 'markdown', 2);

    // 1. console.warn must be triggered
    assert.equal(warnMock.mock.callCount(), 1);
    const warnMsg = warnMock.mock.calls[0].arguments[0];
    assert.equal(
      warnMsg.includes(
        '[LumiRead search] Injected mark count (3) does not match searchDocument result count (2)',
      ),
      true,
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

test('25. 高亮与搜索流边界安全检查 (injectHighlightsSafely bounds check)', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');

  // Test empty HTML
  assert.equal(injectHighlightsSafely('', []), '');

  // Test HTML with multiple tags and search query at boundaries
  const html = '<p>Start <strong>Middle</strong> End</p>';
  const result = injectHighlightsSafely(
    html,
    [{ id: 'hl-1', bookId: 'book-1', text: 'Middle', color: 'yellow', createdAt: Date.now() }],
    'Start',
  );

  assert.equal(result.includes('hl-yellow'), true);
  assert.equal(result.includes('data-search-index="0"'), true);
});

test('34. [M2 & M3] 语料对齐与跨行内标签高亮 (buildMatchCorpus, countMatchesInCorpus & injectHighlightsSafely)', async () => {
  const { buildMatchCorpus, countMatchesInCorpus, injectHighlightsSafely } =
    await import('../../src/utils/documentStream.ts');

  // M3: Inline tags should not insert newlines, block tags should insert newlines
  const inlineHtml =
    '<p>Hello <em>World</em> of <strong>Reading</strong>!</p><p>Next paragraph.</p>';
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
      bookId: 'book-1',
      text: 'World of Reading',
      color: 'yellow' as const,
      createdAt: Date.now(),
      occurrenceIndex: 0,
    },
  ];
  const injected = injectHighlightsSafely(inlineHtml, highlights);
  assert.ok(injected.includes('<mark class="hl-yellow'), 'Should inject mark element');
  assert.ok(
    injected.includes(
      '<em><mark class="hl-yellow cursor-pointer transition-all" data-highlight-id="hl-1" title="高亮标记">World</mark></em><mark class="hl-yellow cursor-pointer transition-all" data-highlight-id="hl-1" title="高亮标记"> of </mark><strong><mark class="hl-yellow cursor-pointer transition-all" data-highlight-id="hl-1" title="高亮标记">Reading</mark></strong>',
    ),
  );
});

test('40. Emoji 与 HTML 实体组合文本高亮及搜索精准对齐 (Item 9)', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');
  const { buildEntityMap } = await import('../../src/utils/htmlUtils.ts');

  // 1. buildEntityMap test with mixed emojis and HTML entities
  const rawHtml = '<p>Hello 🌟 world 😃 &amp; peace! 🚀</p>';
  const { decoded, map } = buildEntityMap('Hello 🌟 world 😃 &amp; peace! 🚀');
  assert.equal(decoded, 'Hello 🌟 world 😃 & peace! 🚀');
  assert.equal(map.length, decoded.length, 'map length must match UTF-16 decoded length');

  // 2. Highlight text containing emoji
  const highlights = [
    {
      id: 'hl-emoji-1',
      bookId: 'book-1',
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

test('43. EPUB 高亮注入与搜索流 SVG 完整子结构保留 (Item 3)', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');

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
    [
      {
        id: 'hl-svg-1',
        bookId: 'book-1',
        text: 'Overview',
        color: 'yellow' as const,
        createdAt: Date.now(),
      },
    ],
    'paragraph',
    'epub',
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

test('53. HTML 属性值包含 > 时语料提取、搜索与高亮精准防护 (New Bug 3.7)', async () => {
  const { buildMatchCorpus, injectHighlightsSafely } =
    await import('../../src/utils/documentStream.ts');
  const { getEpubPlainText } = await import('../../src/utils/htmlUtils.ts');
  const { searchDocument } = await import('../../src/services/search.ts');

  const html = '<p><span title="a > b">Hello</span> World</p>';

  // 1. PlainText 提取不应泄露属性中的 > 或将其误判为标签结束
  const plainText = getEpubPlainText(html);
  assert.equal(plainText, 'Hello World');
  assert.ok(!plainText.includes('a > b'));

  // 2. buildMatchCorpus 语料提取
  const corpus = buildMatchCorpus(html, 'markdown');
  assert.equal(corpus.trim(), 'Hello World');

  // 3. 搜索匹配与高亮注入
  const searchResults = searchDocument(
    {
      id: 'b1',
      title: 'Test',
      format: 'markdown',
      fileSize: 0,
      addedAt: 0,
      lastReadAt: 0,
      readingProgress: 0,
    },
    plainText,
    undefined,
    'Hello',
  );
  assert.equal(searchResults.length, 1);
  assert.equal(searchResults[0].rawText, 'Hello');

  const injected = injectHighlightsSafely(html, [], 'Hello', 'markdown', 1);
  assert.ok(injected.includes('title="a > b"'), 'title attribute must remain intact');
  assert.ok(
    injected.includes('data-search-index="0"'),
    'search mark must have data-search-index="0"',
  );
  assert.ok(injected.includes('Hello</mark></span> World'));
});

test('58. Markdown 搜索 0 结果时不应注入任何搜索高亮标记 (New Bug 4.6)', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');

  const html = '<p>Hello world this is a test document.</p>';
  // 当预期匹配数为 0 时，即使文档中存在该词，也不应注入 mark
  const injected = injectHighlightsSafely(html, [], 'world', 'markdown', 0);
  assert.ok(
    !injected.includes('data-search-index'),
    'Expected 0 matches must inject zero data-search-index marks',
  );
  assert.ok(!injected.includes('<mark class="search-highlight'));
});

test('64. 搜索命中高亮内部时搜索 mark 仍注入 (search priority overlap)', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');

  const html = '<p>foo bar</p>';
  const highlights = [
    {
      id: 'hl-overlap',
      bookId: 'book-1',
      text: 'foo bar',
      color: 'yellow' as const,
      createdAt: Date.now(),
    },
  ];

  const injected = injectHighlightsSafely(html, highlights, 'bar', 'markdown', 1);
  assert.equal(injected.includes('data-search-index="0"'), true);
  assert.equal(injected.includes('search-highlight'), true);
});

test('65. Markdown data URI 图片在搜索/高亮重新净化后保留', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');

  const html = '<p><img src="data:image/png;base64,abc" alt="x"> hello</p>';
  const injected = injectHighlightsSafely(html, [], 'hello', 'markdown', 1);

  assert.ok(injected.includes('src="data:image/png;base64,abc"'));
});

test('[M33] EPUB 高亮注入的二次净化剥离远程资源（BLOCK_REMOTE_RESOURCES 不丢失）', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');

  // 输入包含远程图片与远程视频源：二次净化（注入路径）必须剥离远程加载，
  // 本地 blob:/data: URI 不受影响。
  const html =
    '<p>章节内容 hello</p>' +
    '<img src="https://attacker.example/beacon.png">' +
    '<video src="https://attacker.example/track.mp4"></video>' +
    '<img src="blob:http://localhost/cover" alt="local">' +
    '<img src="data:image/png;base64,abc" alt="inline">';

  const injected = injectHighlightsSafely(html, [], 'hello', 'epub', 1);

  assert.equal(
    injected.includes('https://attacker.example/beacon.png'),
    false,
    '二次净化必须剥离远程 img src',
  );
  assert.equal(
    injected.includes('https://attacker.example/track.mp4'),
    false,
    '二次净化必须剥离远程 video src',
  );
  assert.ok(injected.includes('data-lumi-blocked-remote'), '被剥离的远程元素必须携带屏蔽标记');
  assert.ok(injected.includes('src="blob:http://localhost/cover"'), '本地 blob: URI 必须保留');
  assert.ok(injected.includes('src="data:image/png;base64,abc"'), 'data: URI 必须保留');
  assert.ok(injected.includes('data-search-index="0"'), '搜索注入仍正常工作');
});

test('70. 高亮/搜索注入二次净化后任务清单仍保留 checkbox type', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');

  const res = await parseMarkdown('- [x] 已完成\n- [ ] 未完成');
  assert.ok(res.html.includes('type="checkbox"'), 'base markdown must keep type="checkbox"');

  const injected = injectHighlightsSafely(res.html, [], '完成', 'markdown', 2);
  assert.ok(
    injected.includes('type="checkbox"'),
    'search injection must not strip type="checkbox"',
  );
  assert.ok(injected.includes('checked'), 'checked task must keep checked state');
});

test('83. 搜索与高亮部分重叠时保留高亮的非重叠前缀/后缀', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');

  const html = '<p>Hello World Example</p>';
  const highlights = [
    {
      id: 'hl-partial',
      bookId: 'book-1',
      text: 'Hello World',
      color: 'yellow' as const,
      createdAt: Date.now(),
    },
  ];

  const injected = injectHighlightsSafely(html, highlights, 'World', 'markdown', 1);
  assert.equal(
    injected.includes('data-highlight-id="hl-partial"'),
    true,
    'non-overlapped part of highlight must remain',
  );
  assert.ok(
    injected.includes('>Hello </mark><mark class="search-highlight'),
    'highlight prefix before search mark must be preserved',
  );
  assert.equal(injected.includes('data-search-index="0"'), true);

  // Suffix case: highlight "World Example", search "World"
  const suffixInjected = injectHighlightsSafely(
    '<p>Hello World Example</p>',
    [
      {
        id: 'hl-suffix',
        bookId: 'book-1',
        text: 'World Example',
        color: 'green' as const,
        createdAt: Date.now(),
      },
    ],
    'World',
    'markdown',
    1,
  );
  assert.equal(
    suffixInjected.includes('data-highlight-id="hl-suffix"'),
    true,
    'non-overlapped suffix of highlight must remain',
  );
  assert.ok(
    suffixInjected.includes('> Example</mark></p>'),
    'highlight suffix after search mark must be preserved',
  );
});

test('92. 保护块搜索分隔符不会泄漏到渲染 HTML，跨块查询不注入碎片 mark', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');

  const html = '<span>foo</span><pre>code</pre><span>bar</span>';
  const injected = injectHighlightsSafely(html, [], 'foobar', 'epub', 0);

  assert.ok(
    !injected.includes('\uE000'),
    'search block separator must not appear in rendered HTML',
  );
  assert.equal(
    injected.includes('search-highlight'),
    false,
    'cross-protected query with 0 expected matches must inject nothing',
  );
  assert.equal(injected.includes('<pre>code</pre>'), true, 'protected block must be preserved');
});

test('[B-25] buildCorpusFromRange 与 buildMatchCorpus(prefixHtml) 完全一致（含块边界/保护块/实体）', async () => {
  const { buildCorpusFromRange, buildMatchCorpus } =
    await import('../../src/utils/documentStream.ts');
  const dom = (
    await installDomGlobals({ globals: false, html: '<!doctype html><html><body></body></html>' })
  ).dom;
  const doc = dom.window.document;
  const content = doc.createElement('div');
  doc.body.appendChild(content);

  const fixtures: Array<[string, 'markdown' | 'epub']> = [
    ['<p>Hello <em>World</em> of <strong>Reading</strong>!</p><p>Next paragraph.</p>', 'markdown'],
    ['<p>a &amp; b</p>\n  <p>c &#x1F600; d</p>', 'markdown'],
    [
      '<p>before</p><div class="code-block-wrapper"><div>header</div>secret<pre>code</pre></div><p>after</p>',
      'markdown',
    ],
    ['<h1>Title<span class="heading-anchor">#</span></h1><p>tail</p>', 'markdown'],
    ['<p>body <a class="footnote-backref" href="#fn1">↩</a> tail</p>', 'markdown'],
    ['<p>a</p><pre><code>code</code></pre><p>b</p>', 'epub'],
    ['<p>lumi <code>inline</code> code</p><p>next</p>', 'epub'],
  ];

  for (const [html, format] of fixtures) {
    content.innerHTML = html;
    const range = doc.createRange();
    range.selectNodeContents(content);
    const actual = buildCorpusFromRange(range, format).corpus;
    const expected = buildMatchCorpus(html, format);
    assert.equal(actual, expected, `range corpus must match string corpus: ${html}`);
  }

  // Prefix ending inside a text node must equal buildMatchCorpus of the range's
  // serialized fragment (the legacy implementation's reference output).
  content.innerHTML = '<p>Hello <em>World</em> of</p><p>Next</p>';
  const emText = content.querySelector('em')!.firstChild!;
  const prefixRange = doc.createRange();
  prefixRange.selectNodeContents(content);
  prefixRange.setEnd(emText, 3); // after "Hello Wo"
  const fragment = prefixRange.cloneContents();
  const wrapper = doc.createElement('div');
  wrapper.appendChild(fragment);
  assert.equal(
    buildCorpusFromRange(prefixRange, 'markdown').corpus,
    buildMatchCorpus(wrapper.innerHTML, 'markdown'),
    'partial prefix corpus must match fragment-based corpus',
  );
});

test('[B-25/C-06] buildCorpusFromRange 单趟返回选区起点前缀长度', async () => {
  const { buildCorpusFromRange } = await import('../../src/utils/documentStream.ts');
  const dom = (
    await installDomGlobals({
      globals: false,
      html: '<!doctype html><html><body><div id="content"><p>alpha beta</p><p>alpha beta</p></div></body></html>',
    })
  ).dom;
  const doc = dom.window.document;
  const content = doc.getElementById('content')!;
  const secondText = content.querySelectorAll('p')[1].firstChild!;

  const extended = doc.createRange();
  extended.selectNodeContents(content);
  extended.setEnd(secondText, 'alpha beta'.length);

  const { corpus, prefixLength } = buildCorpusFromRange(extended, 'markdown', {
    node: secondText,
    offset: 0,
  });
  assert.equal(corpus, 'alpha beta\nalpha beta');
  assert.equal(prefixLength, 'alpha beta\n'.length, 'prefix length = corpus up to selection start');
  assert.equal(corpus.slice(prefixLength), 'alpha beta', 'selection corpus is the extended suffix');
});

test('[C-15] 字面 &amp; 文本的高亮与搜索不再二次实体解码', async () => {
  const { countMatchesInCorpus, injectHighlightsSafely } =
    await import('../../src/utils/documentStream.ts');

  // Rendered text is the literal four characters "&amp;" → HTML "&amp;amp;".
  const html = '<p>foo &amp;amp; bar</p>';
  const highlighted = injectHighlightsSafely(
    html,
    [{ id: 'hl-amp', bookId: 'book-1', text: 'foo &amp; bar', color: 'yellow', createdAt: 0 }],
    undefined,
  );
  assert.match(
    highlighted,
    /<mark[^>]*data-highlight-id="hl-amp"[^>]*>foo &amp;amp; bar<\/mark>/,
    'literal &amp; highlight must wrap the whole phrase instead of only "&"',
  );

  // Search query literal "&amp;" must match the rendered literal text once.
  const searched = injectHighlightsSafely(html, [], '&amp;', 'markdown', 1);
  assert.equal(
    (searched.match(/search-highlight/g) || []).length,
    1,
    'literal &amp; query must inject exactly one search mark',
  );
  assert.match(searched, /data-search-index="0"/);
  assert.match(searched, /&amp;amp;<\/mark>/);

  // Occurrence counting is literal: a shadow "&" must not be counted for "&amp;".
  assert.equal(countMatchesInCorpus('a & b &amp; c', '&amp;'), 1);
  assert.equal(countMatchesInCorpus('a &amp; b &amp; c', '&amp;'), 2);
  assert.equal(countMatchesInCorpus('a & b c', '&'), 1, 'plain "&" queries still count');
});

test('[B-12] 新 Highlight 优先显示，重叠裁剪保留旧 Highlight 的前缀和后缀且搜索优先', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');
  const old = {
    id: 'old',
    bookId: 'book',
    text: 'Hello World again',
    color: 'yellow' as const,
    createdAt: 1,
  };
  const latest = {
    id: 'latest',
    bookId: 'book',
    text: 'World',
    color: 'blue' as const,
    createdAt: 2,
  };
  const html = '<p>Hello <em>World</em> again</p>';
  const result = injectHighlightsSafely(html, [old, latest]);
  assert.match(result, /data-highlight-id="old"[^>]*>Hello <\/mark><em>/);
  assert.match(result, /data-highlight-id="latest"[^>]*>World<\/mark><\/em>/);
  assert.match(result, /data-highlight-id="old"[^>]*> again<\/mark>/);
  assert.equal(
    injectHighlightsSafely(html, [latest, old]),
    result,
    '存储返回顺序不得改变更新优先级',
  );
  const searched = injectHighlightsSafely(html, [old, latest], 'orl');
  assert.match(searched, /data-highlight-id="latest"[^>]*>W<\/mark>/);
  assert.match(searched, /data-search-index="0"[^>]*>orl<\/mark>/);
  assert.match(searched, /data-highlight-id="latest"[^>]*>d<\/mark>/);
  for (const [oldText, newText, prefix, suffix] of [
    ['Hello World', 'World again', 'Hello ', 'World again'],
    ['World again', 'Hello World', 'Hello World', ' again'],
  ]) {
    const partial = injectHighlightsSafely('<p>Hello World again</p>', [
      { ...old, text: oldText },
      { ...latest, text: newText },
    ]);
    assert.ok(partial.includes(`>${prefix}</mark>`));
    assert.ok(partial.includes(`>${suffix}</mark>`));
    assert.equal((partial.match(/<mark\b/g) ?? []).length, 2, '部分重叠保留两个不嵌套的分片');
  }
});

test('[B-12] 被搜索 mark 完全覆盖的高亮聚合告警；部分覆盖仍保留前缀', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');

  const warnMock = mock.method(console, 'warn', () => {});
  try {
    const html = '<p>Hello World</p>';
    const fullyClipped = injectHighlightsSafely(
      html,
      [{ id: 'hl-clipped', bookId: 'book-1', text: 'World', color: 'yellow', createdAt: 0 }],
      'World',
      'markdown',
      1,
    );
    assert.equal(
      fullyClipped.includes('data-highlight-id="hl-clipped"'),
      false,
      'search mark (priority 2) must clip the fully overlapped highlight',
    );
    assert.ok(fullyClipped.includes('data-search-index="0"'), 'search mark must still render');
    assert.equal(
      warnMock.mock.callCount(),
      1,
      'clipped highlight must produce one aggregated warn',
    );
    const warning = String(warnMock.mock.calls[0].arguments[0]);
    assert.ok(warning.includes('hl-clipped'), 'warning must carry the highlight id');

    warnMock.mock.resetCalls();
    const partiallyClipped = injectHighlightsSafely(
      html,
      [{ id: 'hl-partial-2', bookId: 'book-1', text: 'Hello World', color: 'green', createdAt: 0 }],
      'World',
      'markdown',
      1,
    );
    assert.ok(
      partiallyClipped.includes('data-highlight-id="hl-partial-2"'),
      'partially overlapped highlight keeps its non-overlapped prefix',
    );
    assert.equal(warnMock.mock.callCount(), 0, 'partial clipping must not warn as orphan');
  } finally {
    warnMock.mock.restore();
  }
});

test('[B-28] 超长存量高亮被过滤并聚合告警，常规高亮不受影响', async () => {
  const { MAX_HIGHLIGHT_TEXT_LENGTH, injectHighlightsSafely } =
    await import('../../src/utils/documentStream.ts');

  assert.equal(MAX_HIGHLIGHT_TEXT_LENGTH, 10000);
  const oversized = 'x'.repeat(MAX_HIGHLIGHT_TEXT_LENGTH + 1);
  const warnMock = mock.method(console, 'warn', () => {});
  try {
    const html = `<p>${oversized}</p><p>keep this text</p>`;
    const injected = injectHighlightsSafely(html, [
      { id: 'hl-oversized', bookId: 'book-1', text: oversized, color: 'yellow', createdAt: 0 },
      { id: 'hl-normal', bookId: 'book-1', text: 'keep this text', color: 'blue', createdAt: 0 },
    ]);
    assert.equal(
      injected.includes('data-highlight-id="hl-oversized"'),
      false,
      'oversized persisted highlight must be ignored at injection time',
    );
    assert.ok(injected.includes('data-highlight-id="hl-normal"'), 'normal highlight still renders');
    assert.equal(warnMock.mock.callCount(), 1, 'oversized highlights warn once in aggregate');
    assert.ok(String(warnMock.mock.calls[0].arguments[0]).includes('hl-oversized'));
    assert.ok(String(warnMock.mock.calls[0].arguments[0]).includes('10000'));
  } finally {
    warnMock.mock.restore();
  }
});

test('[B-02] hidden 属性的保护占位 span 仍被识别为保护块（不再依赖 style=display:none）', async () => {
  const { buildMatchCorpus, injectHighlightsSafely } =
    await import('../../src/utils/documentStream.ts');
  const { makeProtectStart, makeProtectEnd } = await import('../../src/utils/protectTokens.ts');

  const html =
    '<p>before</p>' +
    makeProtectStart('code') +
    '<div class="code-block-wrapper"><pre>secret code</pre></div>' +
    makeProtectEnd('code') +
    '<p>after</p>';

  assert.ok(
    !makeProtectStart('code').includes('style='),
    'protect spans must not rely on style="display:none" (B-02)',
  );
  const corpus = buildMatchCorpus(html, 'markdown');
  assert.ok(!corpus.includes('secret'), 'protected content must stay out of the corpus');
  assert.ok(corpus.includes('before') && corpus.includes('after'));

  const injected = injectHighlightsSafely(html, [], 'after', 'markdown', 1);
  assert.ok(injected.includes('data-search-index="0"'));
  assert.match(injected, /<p>before<\/p>/);
  assert.ok(injected.includes('secret code'), 'protected block must be restored verbatim');
  assert.equal(injected.includes('style="display:none"'), false);
});
