import assert from 'node:assert/strict';
import test from 'node:test';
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
