import { trackReactRoot } from '../../helpers/jsdomHarness.ts';
import { installDomGlobals } from '../../helpers/jsdom.ts';
import { createClockedTest } from '../../helpers/async.ts';
const { test, clock } = createClockedTest();
import assert from 'node:assert/strict';
import type { Highlight, TextSelectionData } from '../../../src/types/reader';
import { createTextDecorationLayer, type TextDecorationLayer } from '@/utils/domHighlights';

interface ReaderSelectionHarness {
  readonly content: HTMLElement;
  readonly selections: TextSelectionData[];
  readonly toasts: string[];
  readonly layer: TextDecorationLayer | null;
  select(
    startNode: Node,
    startOffset: number,
    endNode: Node,
    endOffset: number,
    text: string,
    mode?: 'mouseup' | 'pointerup' | 'keyboard',
  ): Promise<void>;
  rerenderChapter(chapterHref: string): Promise<void>;
  cleanup(): Promise<void>;
}

async function renderSelectionHarness(
  html: string,
  options: {
    format: 'markdown' | 'epub';
    chapterHref?: string;
    withLayer?: boolean;
    initialHighlights?: Highlight[];
    keyboardDebounceMs?: number;
  },
): Promise<ReaderSelectionHarness> {
  const domHandle = await installDomGlobals({ html: '<!doctype html><html><body></body></html>' });
  const { dom } = domHandle;
  const { window } = dom;
  const scope = globalThis as Record<string, unknown>;
  scope.requestAnimationFrame = () => 1;
  scope.cancelAnimationFrame = () => {};

  const content = window.document.createElement('div');
  content.className = 'reader-content';
  content.innerHTML = html;
  window.document.body.appendChild(content);

  let layer: TextDecorationLayer | null = null;
  if (options.withLayer) {
    layer = createTextDecorationLayer(content, options.format);
    if (options.initialHighlights?.length) {
      layer.update(options.initialHighlights);
    }
  }

  const selections: TextSelectionData[] = [];
  const toasts: string[] = [];
  const { subscribeToast } = await import('../../../src/utils/toastBus.ts');
  const unsubscribeToast = subscribeToast(message => toasts.push(message));

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { useReaderTextSelection } =
    await import('../../../src/hooks/reader/useReaderTextSelection.ts');

  const contentRef = { current: content };
  const layerRef = { current: layer };
  let currentHref = options.chapterHref;

  const Harness = ({ chapterHref }: { chapterHref?: string }) => {
    useReaderTextSelection({
      contentRef,
      format: options.format,
      layerRef: options.withLayer ? layerRef : undefined,
      chapterHref,
      onTextSelected: selection => selections.push(selection),
      keyboardDebounceMs: options.keyboardDebounceMs ?? 50,
    });
    return null;
  };

  const container = window.document.createElement('div');
  window.document.body.appendChild(container);
  const root = trackReactRoot(createRoot(container));
  await act(async () => {
    root.render(React.createElement(Harness, { chapterHref: currentHref }));
  });

  return {
    content,
    selections,
    toasts,
    layer,
    async select(startNode, startOffset, endNode, endOffset, text, mode = 'mouseup') {
      const range = window.document.createRange();
      range.setStart(startNode, startOffset);
      range.setEnd(endNode, endOffset);
      (range as unknown as { getBoundingClientRect: () => DOMRect }).getBoundingClientRect = () =>
        ({
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 10,
          bottom: 10,
          width: 10,
          height: 10,
          toJSON: () => ({}),
        }) as DOMRect;
      const fakeSelection = {
        isCollapsed: false,
        anchorNode: range.startContainer,
        focusNode: range.endContainer,
        rangeCount: 1,
        getRangeAt: () => range,
        toString: () => text,
      };
      (window as unknown as { getSelection: () => unknown }).getSelection = () => fakeSelection;
      await act(async () => {
        if (mode === 'keyboard') {
          window.document.dispatchEvent(new window.Event('selectionchange'));
          await clock.advance(options.keyboardDebounceMs ?? 50);
        } else {
          content.dispatchEvent(new window.MouseEvent(mode, { bubbles: true }));
        }
      });
    },
    async rerenderChapter(chapterHref: string) {
      currentHref = chapterHref;
      await act(async () => {
        root.render(React.createElement(Harness, { chapterHref }));
      });
    },
    async cleanup() {
      unsubscribeToast();
      await act(async () => {
        root.unmount();
      });
      domHandle.restore();
    },
  };
}

test('useReaderTextSelection 在已有 <mark> 拆分文本节点内划词，偏移与 domHighlights 100% 一致', async () => {
  const initialHighlights: Highlight[] = [
    {
      id: 'hl-existing',
      bookId: 'book-1',
      text: '已高亮',
      color: 'yellow',
      createdAt: 1,
    },
  ];
  const harness = await renderSelectionHarness(
    '<p>前缀文字已高亮中间片段与重复词，再次出现重复词末尾。</p>',
    { format: 'markdown', withLayer: true, initialHighlights },
  );
  try {
    const p = harness.content.querySelector('p')!;
    const mark = p.querySelector('mark[data-highlight-id="hl-existing"]')!;
    assert.ok(mark, 'sanity: Text 节点已被 <mark> 拆分');
    // tailText 是 splitText 产生的新文本片："中间片段与重复词，再次出现重复词末尾。"
    const tailText = mark.nextSibling as Text;
    assert.ok(tailText && tailText.nodeType === 3);

    const target = '重复词';
    const localStart = tailText.data.lastIndexOf(target);
    const localEnd = localStart + target.length;
    await harness.select(tailText, localStart, tailText, localEnd, target, 'pointerup');

    assert.equal(harness.selections.length, 1);
    const sel = harness.selections[0];
    const expectedOffset = harness.layer!.index.corpus.lastIndexOf(target);
    assert.equal(sel.range?.startOffset, expectedOffset, 'splitText 节点内偏移必须与语料完全一致');
    assert.equal(sel.range?.endOffset, expectedOffset + target.length);
    assert.equal(sel.occurrenceIndex, 1, '第二次出现的 occurrenceIndex 必须准确');

    // 将划词结果写回 domHighlights 必须精确命中同一段文字。
    harness.layer!.update([
      ...initialHighlights,
      {
        id: 'hl-second',
        bookId: 'book-1',
        text: sel.text,
        occurrenceIndex: sel.occurrenceIndex,
        color: 'blue',
        createdAt: 2,
      },
    ]);
    const secondMark = harness.content.querySelector('mark[data-highlight-id="hl-second"]');
    assert.equal(secondMark?.textContent, target);
  } finally {
    await harness.cleanup();
  }
});

test('[B-07] Markdown 行内 <code> 端点选区保持禁止策略，EPUB 跨行内 <code> 同样禁止', async () => {
  const mdHarness = await renderSelectionHarness('<p>前文 <code>inlineCode</code> 后文</p>', {
    format: 'markdown',
    withLayer: true,
  });
  try {
    const codeText = mdHarness.content.querySelector('code')!.firstChild!;
    await mdHarness.select(codeText, 0, codeText, 'inlineCode'.length, 'inlineCode');
    assert.equal(mdHarness.selections.length, 0, 'Markdown 行内 <code> 端点起止选区必须被拦截');
  } finally {
    await mdHarness.cleanup();
  }

  const epubHarness = await renderSelectionHarness('<p>before <code>mid</code> after</p>', {
    format: 'epub',
    chapterHref: 'chapter1.xhtml',
    withLayer: true,
  });
  try {
    const p = epubHarness.content.querySelector('p')!;
    await epubHarness.select(p.firstChild!, 0, p.lastChild!, ' after'.length, 'before mid after');
    assert.equal(epubHarness.selections.length, 0, 'EPUB 跨行内 <code> 选区必须被拦截');
  } finally {
    await epubHarness.cleanup();
  }
});

test('useReaderTextSelection 支持键盘防抖 selectionchange 选区', async () => {
  const harness = await renderSelectionHarness('<p>键盘划词测试段落</p>', {
    format: 'markdown',
    withLayer: true,
    keyboardDebounceMs: 40,
  });
  try {
    const text = harness.content.querySelector('p')!.firstChild!;
    await harness.select(text, 2, text, 6, '划词测试', 'keyboard');
    assert.equal(harness.selections.length, 1);
    assert.equal(harness.selections[0].text, '划词测试');
    assert.equal(harness.selections[0].range?.startOffset, 2);
  } finally {
    await harness.cleanup();
  }
});

test('EPUB 切章更新 chapterHref 不重绑 document 监听，且后续划词携带新章节 href', async () => {
  const domHandle = await installDomGlobals({ html: '<!doctype html><html><body></body></html>' });
  const { window } = domHandle.dom;
  const scope = globalThis as Record<string, unknown>;
  scope.requestAnimationFrame = () => 1;
  scope.cancelAnimationFrame = () => {};

  let docAdds = 0;
  let docRemoves = 0;
  const origAdd = window.document.addEventListener.bind(window.document);
  const origRemove = window.document.removeEventListener.bind(window.document);
  window.document.addEventListener = ((
    type: string,
    listener: EventListenerOrEventListenerObject,
    opts?: boolean | AddEventListenerOptions,
  ) => {
    if (type === 'pointerup' || type === 'selectionchange') docAdds++;
    return origAdd(type, listener, opts);
  }) as typeof window.document.addEventListener;
  window.document.removeEventListener = ((
    type: string,
    listener: EventListenerOrEventListenerObject,
    opts?: boolean | EventListenerOptions,
  ) => {
    if (type === 'pointerup' || type === 'selectionchange') docRemoves++;
    return origRemove(type, listener, opts);
  }) as typeof window.document.removeEventListener;

  const content = window.document.createElement('div');
  content.innerHTML = '<p>Chapter text</p>';
  window.document.body.appendChild(content);
  const layer = createTextDecorationLayer(content, 'epub');
  const selections: TextSelectionData[] = [];

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { useReaderTextSelection } =
    await import('../../../src/hooks/reader/useReaderTextSelection.ts');
  const contentRef = { current: content };
  const layerRef = { current: layer };
  const Harness = ({ href }: { href: string }) => {
    useReaderTextSelection({
      contentRef,
      format: 'epub',
      layerRef,
      chapterHref: href,
      onTextSelected: s => selections.push(s),
    });
    return null;
  };
  const mount = window.document.createElement('div');
  window.document.body.appendChild(mount);
  const root = trackReactRoot(createRoot(mount));
  try {
    await React.act(async () => {
      root.render(React.createElement(Harness, { href: 'ch1.xhtml' }));
    });
    const addsAfterMount = docAdds;
    assert.equal(docRemoves, 0);

    await React.act(async () => {
      root.render(React.createElement(Harness, { href: 'ch2.xhtml' }));
      root.render(React.createElement(Harness, { href: 'ch3.xhtml' }));
    });
    assert.equal(docAdds, addsAfterMount, 'EPUB 切章不得重绑 document 事件监听');
    assert.equal(docRemoves, 0);

    const text = content.querySelector('p')!.firstChild!;
    const range = window.document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 7);
    (range as unknown as { getBoundingClientRect: () => DOMRect }).getBoundingClientRect = () =>
      ({ width: 10, height: 10 }) as DOMRect;
    (window as unknown as { getSelection: () => unknown }).getSelection = () => ({
      isCollapsed: false,
      anchorNode: text,
      focusNode: text,
      rangeCount: 1,
      getRangeAt: () => range,
      toString: () => 'Chapter',
    });
    await React.act(async () => {
      content.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true }));
    });
    assert.equal(selections.length, 1);
    assert.equal(selections[0].chapterHref, 'ch3.xhtml', '经 ref 读取最新的 chapterHref');
  } finally {
    await React.act(async () => {
      root.unmount();
    });
    domHandle.restore();
  }
});

test('[B-25/C-06/B-11/B-28] 保留 Markdown/EPUB 重复次数、渲染装饰拒绝、自重叠与超长拦截语义', async () => {
  const h1 = await renderSelectionHarness(
    '<h2 class="reader-heading" id="heading-0">第一章</h2><p>alpha beta</p><p>alpha beta</p>',
    { format: 'markdown', withLayer: true },
  );
  try {
    const secondText = h1.content.querySelectorAll('p')[1].firstChild!;
    await h1.select(secondText, 0, secondText, 'alpha beta'.length, 'alpha beta');
    assert.equal(h1.selections.length, 1);
    assert.equal(h1.selections[0].occurrenceIndex, 1);
    assert.equal(h1.selections[0].targetId, 'heading-0');
    assert.equal(h1.selections[0].range?.containerId, 'heading-0');
  } finally {
    await h1.cleanup();
  }

  const h2 = await renderSelectionHarness(
    '<p>body <a class="footnote-backref" href="#fn1">↩</a> tail</p>',
    { format: 'markdown', withLayer: true },
  );
  try {
    const p = h2.content.querySelector('p')!;
    await h2.select(p.firstChild!, 0, p.lastChild!, ' tail'.length, 'body ↩ tail');
    assert.equal(h2.selections.length, 0);
    assert.ok(h2.toasts.some(m => m.includes('受保护内容')));
  } finally {
    await h2.cleanup();
  }

  const h3 = await renderSelectionHarness('<p>ababa</p>', { format: 'epub', withLayer: true });
  try {
    const text = h3.content.querySelector('p')!.firstChild!;
    await h3.select(text, 2, text, 5, 'aba');
    assert.equal(h3.selections.length, 0);
    assert.ok(h3.toasts.some(m => m.includes('无法精确定位')));
  } finally {
    await h3.cleanup();
  }

  const oversized = 'a'.repeat(10001);
  const h4 = await renderSelectionHarness(`<p>${oversized}</p>`, {
    format: 'markdown',
    withLayer: true,
  });
  try {
    const text = h4.content.querySelector('p')!.firstChild!;
    await h4.select(text, 0, text, oversized.length, oversized);
    assert.equal(h4.selections.length, 0);
    assert.ok(h4.toasts.some(m => m.includes('过长')));
  } finally {
    await h4.cleanup();
  }
});
