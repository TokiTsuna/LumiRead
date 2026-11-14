import { installDomGlobals } from '../helpers/jsdom.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { findTtsAnchorOffset, getTtsScreenPosition } from '../../src/utils/ttsPosition';

test('TTS 可见锚点跨行内高亮匹配纯文本，重复段落按正文偏移定位', async () => {
  const dom = (
    await installDomGlobals({
      globals: false,
      html:
        '<div><article class="reader-content"><p>重复段落。</p>' +
        '<pre><code>不朗读的代码</code></pre><p hidden>隐藏文本</p>' +
        '<p>重复<mark>段落</mark>。</p></article></div>',
    })
  ).dom;
  try {
    const container = dom.window.document.querySelector('div')!;
    container.getBoundingClientRect = () => new dom.window.DOMRect(0, 100, 500, 500);
    const paragraphs = container.querySelectorAll('p');
    paragraphs[0].getBoundingClientRect = () => new dom.window.DOMRect(0, 0, 500, 50);
    paragraphs[2].getBoundingClientRect = () => new dom.window.DOMRect(0, 80, 500, 50);
    const screen = getTtsScreenPosition(container);
    assert.equal(screen?.anchorText, '重复段落。');
    assert.equal(findTtsAnchorOffset('重复段落。\r\n  重复段落。', screen), 9);
    assert.equal(findTtsAnchorOffset('没有该段落。', screen), undefined);
  } finally {
    dom.window.close();
  }
});

test('TTS 横向分页忽略上一页和下一页列，锚点只能取当前可见列', async () => {
  const dom = (
    await installDomGlobals({
      globals: false,
      html:
        '<div data-reading-mode="paginated"><article class="reader-content">' +
        '<p>上一页。</p><p>当前页。</p><p>下一页。</p></article></div>',
    })
  ).dom;
  try {
    const container = dom.window.document.querySelector('div')!;
    container.getBoundingClientRect = () => new dom.window.DOMRect(100, 100, 600, 600);
    container.querySelectorAll('p').forEach((paragraph, index) => {
      paragraph.getBoundingClientRect = () =>
        new dom.window.DOMRect(100 + (index - 1) * 650, 100, 600, 500);
    });
    const screen = getTtsScreenPosition(container);
    assert.equal(screen?.anchorText, '当前页。');
    assert.equal(findTtsAnchorOffset('上一页。 当前页。 下一页。', screen), 5);
  } finally {
    dom.window.close();
  }
});

test('TTS 一个段落跨多列时从当前列的文字片段锚定，排除整段包围框中的空隙', async t => {
  const dom = (
    await installDomGlobals({
      globals: false,
      html:
        '<div data-reading-mode="paginated"><article class="reader-content">' +
        '<p>上一页。当前页。下一页。</p></article></div>',
    })
  ).dom;
  try {
    const container = dom.window.document.querySelector('div')!;
    container.getBoundingClientRect = () => new dom.window.DOMRect(0, 0, 500, 500);
    container.querySelector('p')!.getBoundingClientRect = () =>
      new dom.window.DOMRect(-550, 0, 1600, 400);
    // 用可控排版片段模拟同一文本节点跨三页。Range 前缀首次与视口相交在第 5 字。
    const createRange = dom.window.document.createRange.bind(dom.window.document);
    t.mock.method(dom.window.document, 'createRange', () => {
      const range = createRange();
      Object.defineProperty(range, 'getClientRects', {
        value: () => [
          new dom.window.DOMRect(-550, 0, 500, 400),
          ...(range.endOffset > 4 ? [new dom.window.DOMRect(0, 0, 500, 400)] : []),
        ],
      });
      return range;
    });
    const screen = getTtsScreenPosition(container);
    assert.equal(screen?.anchorText, '当前页。下一页。');
    assert.equal(findTtsAnchorOffset('上一页。当前页。下一页。', screen), 4);
  } finally {
    dom.window.close();
  }
});

test('TTS 没有可匹配正文时仍提供当前滚动轴的实时比例，无容器时可兜底', async () => {
  const domEnvironment = await installDomGlobals({ globals: false, html: '<div></div>' });
  const dom = domEnvironment.dom;
  try {
    try {
      const container = dom.window.document.querySelector('div')!;
      Object.defineProperties(container, {
        clientHeight: { value: 100 },
        scrollHeight: { value: 500 },
        clientWidth: { value: 200 },
        scrollWidth: { value: 1000 },
      });
      container.scrollTop = 300;
      container.scrollLeft = 200;
      assert.equal(getTtsScreenPosition(container)?.scrollRatio, 0.75);
      container.dataset.readingMode = 'paginated';
      const screen = getTtsScreenPosition(container);
      assert.equal(screen?.scrollRatio, 0.25);
      assert.equal(findTtsAnchorOffset('正文。', screen), undefined);
      assert.equal(getTtsScreenPosition(null), null);
    } finally {
      dom.window.close();
    }
  } finally {
    domEnvironment.restore();
  }
});
