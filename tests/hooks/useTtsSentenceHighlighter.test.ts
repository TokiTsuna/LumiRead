import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { createDomHarness } from '../helpers/jsdomHarness';
import { useTtsSentenceHighlighter } from '../../src/hooks/useTtsSentenceHighlighter';
import type { TtsState } from '../../src/services/tts';
import { TTSContext, type TTSContextType } from '../../src/contexts/TTSContext';
import { ReaderContext, type ReaderContextType } from '../../src/contexts/ReaderContext';
import { ProgressSetContext } from '../../src/contexts/ProgressContext';
import { MarkdownViewer } from '../../src/components/MarkdownViewer';
import { EpubViewer } from '../../src/components/EpubViewer';
import { DEFAULT_SETTINGS } from '../../src/services/storage';
import { createPurifier } from '../../src/utils/sanitizeFactory';
import { registerHeadingUnfolder } from '../../src/utils/readerNavigation';
import { usePageNavigation } from '../../src/hooks/usePageNavigation';

before(createPurifier);

test('TTS 长文本窗口的伴读从全文偏移定位重复句，不把视图拉回书首', async () => {
  const env = await createDomHarness();
  const contentRef = React.createRef<HTMLDivElement>();
  const containerRef = React.createRef<HTMLDivElement>();
  const value = {
    ttsState: {
      isPlaying: true,
      isPaused: false,
      currentText: '重复句。尾句。',
      currentSentence: '重复句。',
      currentSentenceIndex: 0,
      totalSentences: 2,
      progress: 0,
    },
    readingPosition: {
      chapterIndex: null,
      sentenceIndex: 0,
      sentences: ['重复句。', '尾句。'],
      textStartOffset: 4,
    },
  } as unknown as TTSContextType;
  function Content() {
    useTtsSentenceHighlighter({ contentRef, containerRef });
    return React.createElement(
      'div',
      { ref: containerRef },
      React.createElement('article', {
        ref: contentRef,
        dangerouslySetInnerHTML: { __html: '<p>重复句。</p><p>重复句。</p><p>尾句。</p>' },
      }),
    );
  }
  try {
    await env.render(
      React.createElement(TTSContext.Provider, { value }, React.createElement(Content)),
    );
    const paragraphs = env.container.querySelectorAll('p');
    assert.equal(paragraphs[0].hasAttribute('data-tts-active'), false);
    assert.equal(paragraphs[1].dataset.ttsActive, 'true');
  } finally {
    await env.close();
  }
});

test('TTS 按句子索引定位重复正文，保留 Highlight 节点与选区，停止和卸载清理属性', async () => {
  const env = await createDomHarness();
  let state: TtsState = {
    isPlaying: true,
    isPaused: false,
    currentText: '重复句。重复句。尾句。',
    currentSentence: '重复句。',
    currentSentenceIndex: 0,
    totalSentences: 3,
    progress: 0,
  };
  const contentRef = React.createRef<HTMLDivElement>();
  const containerRef = React.createRef<HTMLDivElement>();
  const html = { __html: '<p>重复<mark>句</mark>。</p><p>重复句。</p><li>尾句。</li>' };
  function Harness() {
    useTtsSentenceHighlighter({ contentRef, containerRef, ttsState: state });
    return React.createElement(
      'div',
      { ref: containerRef },
      React.createElement('div', { ref: contentRef, dangerouslySetInnerHTML: html }),
    );
  }
  try {
    await env.render(React.createElement(Harness));
    const paragraphs = contentRef.current!.querySelectorAll('p');
    const mark = contentRef.current!.querySelector('mark')!;
    assert.equal(paragraphs[0].dataset.ttsActive, 'true');
    const selection = env.window.getSelection()!;
    selection.selectAllChildren(mark);
    state = { ...state, currentSentenceIndex: 1 };
    await env.render(React.createElement(Harness));
    assert.equal(paragraphs[0].hasAttribute('data-tts-active'), false);
    assert.equal(paragraphs[1].dataset.ttsActive, 'true');
    assert.equal(contentRef.current!.querySelector('mark'), mark);
    assert.equal(selection.toString(), '句');
    state = { ...state, isPaused: true };
    await env.render(React.createElement(Harness));
    assert.equal(paragraphs[1].dataset.ttsActive, 'true');
    state = { ...state, isPaused: false, currentSentenceIndex: 2, currentSentence: '尾句。' };
    await env.render(React.createElement(Harness));
    assert.equal(contentRef.current!.querySelector('li')!.dataset.ttsActive, 'true');
    state = { ...state, isPlaying: false, currentSentence: '' };
    await env.render(React.createElement(Harness));
    assert.equal(contentRef.current!.querySelector('[data-tts-active]'), null);
    state = { ...state, isPlaying: true, currentSentenceIndex: 1, currentSentence: '重复句。' };
    await env.render(React.createElement(Harness));
    await env.unmount();
    assert.equal(paragraphs[1].hasAttribute('data-tts-active'), false);
  } finally {
    await env.close();
  }
});

test('TTS 在局部 Highlight 添加删除后重建句子 Range，伴读句离屏也不滚动', async () => {
  const env = await createDomHarness();
  const contentRef = React.createRef<HTMLDivElement>();
  const containerRef = React.createRef<HTMLDivElement>();
  let state: TtsState = {
    isPlaying: true,
    isPaused: false,
    currentText: '开头。正在朗读。结尾。',
    currentSentence: '正在朗读。',
    currentSentenceIndex: 1,
    totalSentences: 3,
    progress: 0,
  };
  const html = { __html: '<p>开头。正在朗读。结尾。</p>' };
  const measuredSentences: string[] = [];
  let scrolls = 0;
  let rect: DOMRect = new env.window.DOMRect(0, 200, 200, 30);
  env.window.Range.prototype.getClientRects = function (this: Range): DOMRectList {
    measuredSentences.push(this.toString());
    return {
      0: rect,
      length: 1,
      item: () => rect,
      [Symbol.iterator]: () => [rect][Symbol.iterator](),
    };
  };
  function Harness() {
    useTtsSentenceHighlighter({
      contentRef,
      containerRef,
      ttsState: state,
      contentVersion: 'body',
    });
    return React.createElement(
      'div',
      { ref: containerRef },
      React.createElement('article', { ref: contentRef, dangerouslySetInnerHTML: html }),
    );
  }
  try {
    await env.render(React.createElement(Harness));
    const root = contentRef.current!;
    const paragraph = root.querySelector('p')!;
    containerRef.current!.getBoundingClientRect = () => new env.window.DOMRect(0, 0, 800, 600);
    paragraph.scrollIntoView = () => {
      scrolls++;
    };
    const text = paragraph.firstChild;
    assert.ok(text instanceof env.window.Text);
    const selected = text.splitText(3);
    selected.splitText(5);
    const mark = env.document.createElement('mark');
    selected.replaceWith(mark);
    mark.appendChild(selected);
    root.dispatchEvent(new env.window.Event('lumi-text-decorations-change', { bubbles: true }));
    assert.equal(measuredSentences.length, 1, '装饰更新只刷新 Range，不触发伴读跟随');
    assert.equal(paragraph.dataset.ttsActive, 'true');
    state = { ...state, isPaused: true };
    await env.render(React.createElement(Harness));
    state = { ...state, isPaused: false };
    await env.render(React.createElement(Harness));
    assert.equal(measuredSentences.at(-1), '正在朗读。');
    assert.equal(scrolls, 0);

    rect = new env.window.DOMRect(0, 800, 200, 30);
    mark.replaceWith(...mark.childNodes);
    paragraph.normalize();
    root.dispatchEvent(new env.window.Event('lumi-text-decorations-change', { bubbles: true }));
    assert.equal(scrolls, 0, '伴读句离屏时装饰更新也不改变滚动位置');
    assert.equal(measuredSentences.length, 2);
    state = { ...state, isPaused: true };
    await env.render(React.createElement(Harness));
    state = { ...state, isPaused: false };
    await env.render(React.createElement(Harness));
    assert.deepEqual(measuredSentences, ['正在朗读。', '正在朗读。', '正在朗读。']);
    assert.equal(scrolls, 1, '恢复朗读后仍使用重建的精确 Range 正常跟随');
    assert.equal(root.querySelector('p'), paragraph);
  } finally {
    await env.close();
  }
});

for (const format of ['markdown', 'epub'] as const) {
  test(`${format} Viewer 切句保留正文与 Highlight DOM，内容更新重新定位，停止移除伴读`, async () => {
    const env = await createDomHarness();
    const settings = { ...DEFAULT_SETTINGS, enableMermaid: false };
    const reader = {
      books: [],
      currentBook: { id: 'viewer-book', format },
      currentChapterIndex: 0,
      setCurrentChapterIndex() {},
      setActiveTocId() {},
      persistProgress() {},
      setPendingAnchor() {},
      pendingAnchor: null,
    } as unknown as ReaderContextType;
    const sentences = ['第一句。', '第二句。'];
    let state: TtsState = {
      isPlaying: true,
      isPaused: false,
      currentText: sentences.join(''),
      currentSentence: sentences[0],
      currentSentenceIndex: 0,
      totalSentences: 2,
      progress: 0,
    };
    let html = '<pre>第一句。</pre><p>第<mark>一句</mark>。</p><blockquote>第二句。</blockquote>';
    const render = () => {
      const value = {
        ttsState: state,
        readingPosition: {
          chapterIndex: format === 'epub' ? 0 : null,
          sentenceIndex: state.currentSentenceIndex,
          sentences,
        },
      } as unknown as TTSContextType;
      const viewer =
        format === 'markdown'
          ? React.createElement(MarkdownViewer, { htmlContent: html, settings })
          : React.createElement(EpubViewer, {
              settings,
              chapters: [
                { id: 'one', href: 'one.xhtml', title: '正文', htmlContent: html, order: 0 },
              ],
            });
      return env.render(
        React.createElement(
          ReaderContext.Provider,
          { value: reader },
          React.createElement(
            ProgressSetContext.Provider,
            { value: () => {} },
            React.createElement(TTSContext.Provider, { value }, viewer),
          ),
        ),
      );
    };
    try {
      await render();
      const paragraph = env.container.querySelector('p')!;
      const mark = paragraph.querySelector('mark')!;
      assert.equal(paragraph.dataset.ttsActive, 'true');
      assert.equal(env.container.querySelector('pre')!.hasAttribute('data-tts-active'), false);
      state = { ...state, currentSentence: sentences[1], currentSentenceIndex: 1 };
      await render();
      assert.equal(env.container.querySelector('p'), paragraph, '切句不重建正文');
      assert.equal(env.container.querySelector('mark'), mark, '切句不重建 Highlight');
      assert.equal(paragraph.hasAttribute('data-tts-active'), false);
      const quote = env.container.querySelector('blockquote')!;
      assert.equal(quote.dataset.ttsActive, 'true');
      html = '<p>第一句。</p><blockquote>第<strong>二</strong>句。</blockquote>';
      await render();
      assert.equal(quote.hasAttribute('data-tts-active'), false);
      assert.equal(env.container.querySelector('blockquote')!.dataset.ttsActive, 'true');
      state = { ...state, isPlaying: false, currentSentence: '' };
      await render();
      assert.equal(env.container.querySelector('[data-tts-active]'), null);
    } finally {
      await env.close();
    }
  });
}

test('TTS 超出视口 15% 边距才平滑跟随，分页使用包含列间距的页步长', async () => {
  const env = await createDomHarness();
  const contentRef = React.createRef<HTMLDivElement>();
  const containerRef = React.createRef<HTMLDivElement>();
  const state: TtsState = {
    isPlaying: true,
    isPaused: false,
    currentText: '正在朗读。',
    currentSentence: '正在朗读。',
    currentSentenceIndex: 0,
    totalSentences: 1,
    progress: 0,
  };
  let version = 'first';
  let paginated = false;
  let top = 300;
  let left = 80;
  const scrolls: ScrollIntoViewOptions[] = [];
  const pages: number[] = [];
  const goToPage = (page: number) => {
    pages.push(page);
  };
  const rect = (x: number, y: number, width: number, height: number) => ({
    x,
    y,
    top: y,
    bottom: y + height,
    left: x,
    right: x + width,
    width,
    height,
    toJSON() {},
  });
  function Harness() {
    useTtsSentenceHighlighter({
      contentRef,
      containerRef,
      ttsState: state,
      contentVersion: version,
      isPaginated: paginated,
      goToPage,
    });
    return React.createElement(
      'div',
      {
        ref: (el: HTMLDivElement | null) => {
          containerRef.current = el;
          if (el) {
            el.getBoundingClientRect = () => rect(50, 100, 800, 600);
            Object.defineProperty(el, 'clientWidth', { value: 800, configurable: true });
          }
        },
      },
      React.createElement(
        'div',
        { ref: contentRef, style: { columnGap: '32px' } },
        React.createElement(
          'p',
          {
            ref: (el: HTMLParagraphElement | null) => {
              if (el) {
                el.getBoundingClientRect = () => rect(left, top, 100, 30);
                el.scrollIntoView = options => scrolls.push(options as ScrollIntoViewOptions);
              }
            },
          },
          '正在朗读。',
        ),
      ),
    );
  }
  try {
    await env.render(React.createElement(Harness));
    assert.equal(scrolls.length, 0, '可视区内不滚动');
    top = 680;
    version = 'outside';
    await env.render(React.createElement(Harness));
    assert.deepEqual(scrolls, [{ behavior: 'smooth', block: 'center' }]);
    paginated = true;
    left = 50 + 2 * 832;
    version = 'page';
    await env.render(React.createElement(Harness));
    assert.deepEqual(pages, [2]);
    assert.equal(scrolls.length, 1, '分页不调用纵向滚动');
  } finally {
    await env.close();
  }
});

test('TTS 跳过 KaTeX MathML、自动展开折叠段落、且不触发 usePageNavigation 布局重算', async t => {
  let pageMeasureCalls = 0;
  const env = await createDomHarness({
    overrides: {
      requestAnimationFrame: undefined,
      cancelAnimationFrame: undefined,
      getComputedStyle: () => {
        pageMeasureCalls++;
        return { columnGap: '32px' };
      },
    },
  });
  const contentRef = React.createRef<HTMLDivElement>();
  const containerRef = React.createRef<HTMLDivElement>();
  let state: TtsState = {
    isPlaying: true,
    isPaused: false,
    currentText: '第一句。折叠内句。',
    currentSentence: '第一句。',
    currentSentenceIndex: 0,
    totalSentences: 2,
    progress: 0,
  };
  const html = {
    __html:
      '<p>第一句。<span class="lumi-protect-start" data-lumi-protect-start="katex" hidden></span>' +
      '<span class="katex"><span class="katex-mathml"><math>折叠内句。</math></span></span>' +
      '<span class="lumi-protect-end" data-lumi-protect-end="katex" hidden></span></p>' +
      '<h2 id="fold-sec" class="reader-heading" data-section-folded="true">折叠章节</h2>' +
      '<p id="folded-p" style="display:none">折叠内句。</p>',
  };

  function Harness() {
    usePageNavigation({ containerRef, contentRef, enabled: true });
    useTtsSentenceHighlighter({
      contentRef,
      containerRef,
      ttsState: state,
      contentVersion: 'katex-fold',
    });
    return React.createElement(
      'div',
      { ref: containerRef, 'data-reader-viewport': 'true' },
      React.createElement('article', {
        ref: contentRef,
        className: 'reader-content',
        dangerouslySetInnerHTML: html,
      }),
    );
  }

  try {
    await env.render(React.createElement(Harness));
    const container = containerRef.current!;
    const root = contentRef.current!;
    const foldedP = root.querySelector<HTMLElement>('#folded-p')!;
    const events: string[] = [];

    Object.defineProperties(container, {
      clientWidth: { value: 800, configurable: true },
      scrollWidth: { value: 1600, configurable: true },
    });
    container.getBoundingClientRect = () => new env.window.DOMRect(0, 0, 800, 600);
    Object.defineProperty(foldedP, 'getClientRects', {
      value: () =>
        foldedP.style.display === 'none' ? [] : [new env.window.DOMRect(0, 900, 200, 30)],
    });
    foldedP.getBoundingClientRect = () => new env.window.DOMRect(0, 900, 200, 30);
    foldedP.scrollIntoView = () => {
      assert.equal(foldedP.style.display, '', 'followSentence 滚动前必须已展开折叠段落');
      events.push('scroll');
    };
    const unregister = registerHeadingUnfolder(root, ids => {
      assert.deepEqual(ids, ['fold-sec']);
      root.querySelector<HTMLElement>('#fold-sec')!.dataset.sectionFolded = 'false';
      foldedP.style.display = '';
      events.push('unfold');
    });
    t.after(unregister);

    // 切换到第二句：必须跳过 KaTeX MathML 中的同名文本，定位到折叠段落并自动展开，且不触发分页重算。
    pageMeasureCalls = 0;
    state = { ...state, currentSentenceIndex: 1, currentSentence: '折叠内句。' };
    await env.render(React.createElement(Harness));

    assert.equal(foldedP.dataset.ttsActive, 'true', '必须跳过 KaTeX MathML 命中真实折叠段落');
    assert.deepEqual(events, ['unfold', 'scroll']);
    assert.equal(pageMeasureCalls, 0, '[data-tts-active] 切换不得触发 usePageNavigation 重算');
  } finally {
    await env.close();
  }
});
