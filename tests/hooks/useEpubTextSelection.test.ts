import test from 'node:test';
import assert from 'node:assert/strict';
import type { EpubChapter, TextSelectionData } from '../../src/types/reader';

interface EpubSelectionHarness {
  readonly content: HTMLElement;
  readonly selections: TextSelectionData[];
  readonly toasts: string[];
  select(
    startNode: Node,
    startOffset: number,
    endNode: Node,
    endOffset: number,
    text: string,
  ): Promise<void>;
  cleanup(): Promise<void>;
}

const CURRENT_CHAPTER: EpubChapter = {
  id: 'ch-1',
  title: '第一章',
  href: 'chapter1.xhtml',
  htmlContent: '',
  order: 0,
};

/**
 * jsdom + React harness for useEpubTextSelection. The `text` passed to select()
 * simulates Chromium's Selection.toString() output, which inserts newlines at
 * block boundaries.
 */
async function renderEpubSelectionHarness(html: string): Promise<EpubSelectionHarness> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const { window } = dom;

  const previousGlobals: Record<string, unknown> = {
    window: (globalThis as Record<string, unknown>).window,
    document: (globalThis as Record<string, unknown>).document,
    HTMLElement: (globalThis as Record<string, unknown>).HTMLElement,
    Element: (globalThis as Record<string, unknown>).Element,
    Node: (globalThis as Record<string, unknown>).Node,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
    requestAnimationFrame: (globalThis as Record<string, unknown>).requestAnimationFrame,
    cancelAnimationFrame: (globalThis as Record<string, unknown>).cancelAnimationFrame,
  };
  const scope = globalThis as Record<string, unknown>;
  scope.window = window;
  scope.document = window.document;
  scope.HTMLElement = window.HTMLElement;
  scope.Element = window.Element;
  scope.Node = window.Node;
  scope.IS_REACT_ACT_ENVIRONMENT = true;
  scope.requestAnimationFrame = () => 1;
  scope.cancelAnimationFrame = () => {};

  const content = window.document.createElement('div');
  content.id = 'epub-content';
  content.innerHTML = html;
  window.document.body.appendChild(content);

  const selections: TextSelectionData[] = [];
  const toasts: string[] = [];
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const unsubscribeToast = subscribeToast(message => toasts.push(message));

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { useEpubTextSelection } = await import('../../src/hooks/useEpubTextSelection.ts');

  const contentRef = { current: content };
  const Harness = () => {
    useEpubTextSelection({
      contentRef,
      currentChapter: CURRENT_CHAPTER,
      onTextSelected: selection => selections.push(selection),
    });
    return null;
  };
  const container = window.document.createElement('div');
  window.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(Harness));
  });

  return {
    content,
    selections,
    toasts,
    async select(startNode, startOffset, endNode, endOffset, text) {
      const range = window.document.createRange();
      range.setStart(startNode, startOffset);
      range.setEnd(endNode, endOffset);
      (range as unknown as { getBoundingClientRect: () => DOMRect }).getBoundingClientRect =
        () =>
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
        content.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
      });
    },
    async cleanup() {
      unsubscribeToast();
      await act(async () => {
        root.unmount();
      });
      for (const [key, value] of Object.entries(previousGlobals)) {
        if (value === undefined) delete scope[key];
        else scope[key] = value;
      }
    },
  };
}

test('[B-11] EPUB 普通跨段落选区（浏览器 toString 含空行）仍正常高亮', async () => {
  const harness = await renderEpubSelectionHarness('<p>Hello</p><p>World</p>');
  try {
    const firstText = harness.content.querySelectorAll('p')[0].firstChild!;
    const secondText = harness.content.querySelectorAll('p')[1].firstChild!;
    await harness.select(firstText, 0, secondText, 'World'.length, 'Hello\nWorld');

    assert.equal(harness.selections.length, 1, 'normal cross-paragraph selection must be accepted');
    const selection = harness.selections[0];
    assert.equal(selection.text, 'Hello\nWorld');
    assert.equal(selection.chapterHref, CURRENT_CHAPTER.href, 'chapter href must be carried');
    assert.equal(selection.occurrenceIndex, 0);
    assert.equal(selection.range?.startOffset, 0);
  } finally {
    await harness.cleanup();
  }
});

test('[B-07/B-11] EPUB 跨行内 <code> 保护块的选区不触发回调', async () => {
  const harness = await renderEpubSelectionHarness('<p>before <code>mid</code> after</p>');
  try {
    const paragraph = harness.content.querySelector('p')!;
    await harness.select(paragraph.firstChild!, 0, paragraph.lastChild!, ' after'.length, 'before mid after');
    assert.equal(harness.selections.length, 0, 'selection crossing inline <code> must be ignored');
  } finally {
    await harness.cleanup();
  }
});

test('[B-07] EPUB 端点落在 <pre> 内不触发回调（既有语义）', async () => {
  const harness = await renderEpubSelectionHarness('<pre><code>secret</code></pre>');
  try {
    const codeText = harness.content.querySelector('code')!.firstChild!;
    await harness.select(codeText, 0, codeText, 6, 'secret');
    assert.equal(harness.selections.length, 0);
  } finally {
    await harness.cleanup();
  }
});

test('[C-06] EPUB 自重叠文本不可表示时不回调；可表示时 occurrenceIndex 正确', async () => {
  const unrepresentable = await renderEpubSelectionHarness('<p>ababa</p>');
  try {
    const text = unrepresentable.content.querySelector('p')!.firstChild!;
    await unrepresentable.select(text, 2, text, 5, 'aba');
    assert.equal(unrepresentable.selections.length, 0);
    assert.ok(unrepresentable.toasts.some(message => message.includes('无法精确定位')));
  } finally {
    await unrepresentable.cleanup();
  }

  const representable = await renderEpubSelectionHarness('<p>abab</p>');
  try {
    const text = representable.content.querySelector('p')!.firstChild!;
    await representable.select(text, 2, text, 4, 'ab');
    assert.equal(representable.selections.length, 1);
    assert.equal(representable.selections[0].occurrenceIndex, 1);
  } finally {
    await representable.cleanup();
  }
});

test('[B-28] EPUB 超长选区（>10000 字符）被拒绝并提示', async () => {
  const oversized = 'b'.repeat(10001);
  const harness = await renderEpubSelectionHarness(`<p>${oversized}</p>`);
  try {
    const text = harness.content.querySelector('p')!.firstChild!;
    await harness.select(text, 0, text, oversized.length, oversized);
    assert.equal(harness.selections.length, 0, 'oversized selection must not call onTextSelected');
    assert.ok(harness.toasts.some(message => message.includes('过长')));
  } finally {
    await harness.cleanup();
  }
});
