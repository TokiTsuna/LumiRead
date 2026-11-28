import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { installDomGlobals } from '../helpers/jsdom';
import { createTextDecorationLayer } from '@/utils/domHighlights';
import { buildCorpusFromRange, buildMatchCorpus } from '@/utils/documentStream';
import type { Highlight } from '@/types/reader';

function highlight(id: string, text: string, createdAt = 1): Highlight {
  return { id, text, bookId: 'book', color: 'green', createdAt };
}

test('正文叠层复用文本索引，跨节点高亮与搜索清理保留原始节点和实时状态', async () => {
  const env = await installDomGlobals({ globals: false });
  try {
    const root = env.document.createElement('article');
    root.innerHTML =
      '<h2 data-section-folded="true">标题</h2><p>前文中<strong>文 &amp;</strong><em>实体</em> 后文</p><input type="checkbox"><div class="lumi-mermaid-container"><svg><text>图表</text></svg></div>';
    env.document.body.append(root);
    const paragraph = root.querySelector('p')!;
    const originalText = paragraph.firstChild;
    const strongText = root.querySelector('strong')!.firstChild;
    const svg = root.querySelector('svg');
    const checkbox = root.querySelector('input')!;
    checkbox.checked = true;
    const layer = createTextDecorationLayer(root);
    const index = layer.index;
    assert.equal(index.corpus, buildMatchCorpus(root.innerHTML));
    Object.defineProperty(root, 'innerHTML', {
      set() {
        assert.fail('叠层不得重写正文 HTML');
      },
    });
    const selected = highlight('跨节点', '中文 &实体');
    for (const query of [undefined, '实体', '文 &', '', undefined]) {
      layer.update([selected], query);
      assert.equal(layer.index, index);
      assert.equal(root.querySelector('svg'), svg);
      assert.equal(root.querySelector('input'), checkbox);
      assert.equal(checkbox.checked, true);
      assert.equal(root.querySelector('h2')?.dataset.sectionFolded, 'true');
      const range = env.document.createRange();
      range.selectNodeContents(root);
      assert.equal(buildCorpusFromRange(range).corpus, index.corpus);
    }
    assert.equal(
      [...root.querySelectorAll('[data-highlight-id]')].map(mark => mark.textContent).join(''),
      '中文 &实体',
    );
    layer.update([]);
    assert.equal(root.querySelector('mark'), null);
    assert.equal(paragraph.firstChild, originalText);
    assert.equal(root.querySelector('strong')!.firstChild, strongText);
    assert.equal(paragraph.textContent, '前文中文 &实体 后文');
    layer.clear();
  } finally {
    env.restore();
  }
});

test('Markdown 表格新增滚动容器后保留单元格和后续正文的高亮偏移', async () => {
  const env = await installDomGlobals({ globals: false });
  try {
    const table =
      '<table><thead><tr><th>标题</th></tr></thead><tbody><tr><td>单元格目标</td></tr></tbody></table>';
    const wrap = (content: string): string =>
      `<p>前文</p><div class="table-wrapper">${content}</div><p>后续正文</p>`;
    const previousCorpus = buildMatchCorpus(wrap(`\n${table}\n`));
    const root = env.document.createElement('article');
    root.innerHTML = wrap(`\n<div class="table-scroll">${table}</div>\n`);
    const layer = createTextDecorationLayer(root, 'markdown');
    assert.equal(layer.index.corpus, previousCorpus);

    layer.update([highlight('表格', '单元格目标')], '目标');
    assert.equal(root.querySelector('td mark[data-search-index]')?.textContent, '目标');
    for (const [selector, text] of [
      ['td', '单元格目标'],
      ['p:last-child', '后续正文'],
    ]) {
      const node = root.querySelector(selector);
      assert.ok(node);
      const range = env.document.createRange();
      range.selectNodeContents(node);
      const startOffset = previousCorpus.indexOf(text);
      assert.deepEqual(layer.resolveDomRange(range), {
        startOffset,
        endOffset: startOffset + text.length,
        text,
      });
    }
    layer.clear();
  } finally {
    env.restore();
  }
});

test('正文叠层沿用出现次数、重叠优先级、颜色白名单和搜索索引', async () => {
  const env = await installDomGlobals({ globals: false });
  try {
    const root = env.document.createElement('article');
    root.innerHTML =
      '<p>abcdef abcdef</p><pre>abcdef</pre><span data-lumi-decoration="true">abcdef</span>';
    const layer = createTextDecorationLayer(root);
    layer.update(
      [
        { ...highlight('旧', 'abcdef'), occurrenceIndex: 1 },
        { ...highlight('新', 'cd', 2), occurrenceIndex: 1 },
      ],
      'bc',
    );
    assert.equal(root.querySelector('[data-highlight-id="旧"]')?.textContent, 'a');
    assert.equal(
      [...root.querySelectorAll('[data-highlight-id="旧"]')].map(mark => mark.textContent).join(''),
      'aef',
    );
    assert.equal(root.querySelector('[data-highlight-id="新"]')?.textContent, 'd');
    assert.deepEqual(
      [...root.querySelectorAll('[data-search-index]')].map(mark => [
        mark.getAttribute('data-search-index'),
        mark.textContent,
      ]),
      [
        ['0', 'bc'],
        ['1', 'bc'],
      ],
    );
    assert.equal(root.querySelector('pre mark'), null);
    assert.equal(root.querySelector('[data-lumi-decoration] mark'), null);
    layer.update([
      {
        ...highlight('unsafe"<>', 'abcdef'),
        color: 'red' as Highlight['color'],
        note: '<img onerror="bad">',
      },
    ]);
    const mark = root.querySelector('mark')!;
    assert.equal(mark.classList.contains('hl-yellow'), true);
    assert.equal(mark.dataset.highlightId, 'unsafe"<>');
    assert.equal(mark.title, '<img onerror="bad">');
    assert.equal(root.querySelector('img'), null);
  } finally {
    env.restore();
  }
});

test('EPUB 正文叠层渲染全部章节命中，Markdown 保留搜索结果上限', async () => {
  const env = await installDomGlobals({ globals: false });
  try {
    for (const format of ['markdown', 'epub'] as const) {
      const root = env.document.createElement('article');
      root.textContent = Array.from({ length: 75 }, () => '中文').join(' ');
      const layer = createTextDecorationLayer(root, format);
      layer.update([], '中文');
      assert.equal(
        root.querySelectorAll('[data-search-index]').length,
        format === 'epub' ? 75 : 60,
      );
      layer.clear();
      assert.equal(root.childNodes.length, 1);
    }
  } finally {
    env.restore();
  }
});

test('正文叠层更新保留文本端点、mark 元素端点和反向原生选区', async () => {
  const env = await installDomGlobals({ globals: false });
  try {
    const root = env.document.createElement('article');
    root.innerHTML = '<p>前文中<strong>文实体</strong>后文</p>';
    env.document.body.append(root);
    const layer = createTextDecorationLayer(root);
    layer.update([highlight('选中', '中文实体')]);
    const mark = root.querySelector('strong mark')!;
    const range = env.document.createRange();
    range.selectNodeContents(mark);
    const selection = env.document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    assert.equal(selection.toString(), '文实体');
    layer.update([], '实体');
    assert.equal(selection.toString(), '文实体');
    const searchText = root.querySelector('mark')!.firstChild!;
    selection.setBaseAndExtent(searchText, 2, searchText, 0);
    layer.update([highlight('选中', '中文实体')]);
    assert.equal(selection.toString(), '实体');
    assert.equal(selection.anchorOffset > selection.focusOffset, true);
    layer.clear();
    assert.equal(selection.toString(), '实体');
  } finally {
    env.restore();
  }
});

test('搜索打字时 100 条高亮执行 0 次高亮重匹配，且 resolveDomRange 在 <mark> 拆分后精确一致', async () => {
  const env = await installDomGlobals({ globals: false });
  try {
    const root = env.document.createElement('article');
    const paragraphs = Array.from({ length: 100 }, (_, i) =>
      i === 0
        ? `<p>第0段正文包含关键词token0以及普通阅读内容。</p>`
        : `<p>第${i}段正文包含关键词token${i}以及检索目标字样。</p>`,
    );
    root.innerHTML = paragraphs.join('');
    env.document.body.append(root);

    const highlights: Highlight[] = Array.from({ length: 100 }, (_, i) =>
      highlight(`hl-${i}`, `token${i}`, i + 1),
    );
    const layer = createTextDecorationLayer(root, 'markdown');
    layer.update(highlights, '');
    assert.equal(layer.stats?.highlightMatchRuns, 1, '首次注入高亮只运行 1 次匹配');
    const firstHighlightMark = root.querySelector('mark[data-highlight-id="hl-0"]');
    assert.ok(firstHighlightMark);

    // 连续打字搜索：highlights 未变，highlightMatchRuns 必须保持为 1（0 次重匹配）。
    for (const q of ['检', '检索', '检索目', '检索目标', '']) {
      layer.update(highlights, q);
    }
    assert.equal(
      layer.stats?.highlightMatchRuns,
      1,
      '搜索打字期间 100 条高亮必须执行 0 次高亮重匹配',
    );
    assert.equal(
      root.querySelector('mark[data-highlight-id="hl-0"]'),
      firstHighlightMark,
      '未受搜索影响的段落其 <mark> 节点应原地保留',
    );

    // 在已被 <mark> 拆分的段落尾部文本节点上调用 resolveDomRange，偏移必须与语料一致。
    const tailText = firstHighlightMark.nextSibling as Text;
    assert.ok(tailText && tailText.nodeType === 3);
    const range = env.document.createRange();
    range.setStart(tailText, 2);
    range.setEnd(tailText, 6);
    const resolved = layer.resolveDomRange(range);
    assert.ok(resolved);
    assert.equal(resolved.text, '普通阅读');
    assert.equal(layer.index.corpus.slice(resolved.startOffset, resolved.endOffset), '普通阅读');
  } finally {
    env.restore();
  }
});
test('切换搜索选项只重匹配搜索标记，并保留既有高亮', () => {
  const dom = new JSDOM('<article><p>cat CAT catch</p></article>');
  try {
    const root = dom.window.document.querySelector('article')!;
    const layer = createTextDecorationLayer(root);
    const highlights = [
      { id: 'note', bookId: 'book', text: 'catch', color: 'yellow', createdAt: 0 },
    ] as const;
    layer.update([...highlights], 'cat', 3);
    assert.equal(root.querySelectorAll('mark[data-search-index]').length, 3);
    layer.update([...highlights], 'cat', 3, { caseSensitive: true, wholeWord: true });
    assert.equal(layer.stats?.highlightMatchRuns, 1);
    assert.equal(layer.stats?.searchMatchRuns, 2);
    assert.equal(root.querySelector('mark[data-search-index="0"]')?.textContent, 'cat');
    assert.equal(root.querySelector('mark[data-search-index="1"]'), null);
    assert.equal(root.querySelector('mark[data-highlight-id="note"]')?.textContent, 'catch');
  } finally {
    dom.window.close();
  }
});
