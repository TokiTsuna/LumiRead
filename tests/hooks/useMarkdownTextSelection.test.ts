import test from 'node:test';
import assert from 'node:assert/strict';
import type { TextSelectionData } from '../../src/types/reader';

interface MarkdownSelectionHarness {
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

/**
 * jsdom + React harness for useMarkdownTextSelection. The hook only registers a
 * document-level mouseup listener, so the harness mounts a minimal component and
 * drives a fake Selection object (jsdom has no real selection UI/layout).
 */
async function renderMarkdownSelectionHarness(html: string): Promise<MarkdownSelectionHarness> {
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
  content.id = 'content';
  content.innerHTML = html;
  window.document.body.appendChild(content);

  const selections: TextSelectionData[] = [];
  const toasts: string[] = [];
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const unsubscribeToast = subscribeToast(message => toasts.push(message));

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { useMarkdownTextSelection } = await import('../../src/hooks/useMarkdownTextSelection.ts');

  const contentRef = { current: content };
  const Harness = () => {
    useMarkdownTextSelection({
      contentRef,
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

/** Cold dynamic src imports inside node:test callbacks can hang under vite-node. */
async function preloadMarkdownSelectionModules(): Promise<void> {
  await import('../../src/hooks/useMarkdownTextSelection.ts');
  await import('../../src/utils/documentStream.ts');
  await import('../../src/utils/protectTokens.ts');
  await import('../../src/utils/textMatches.ts');
  await import('../../src/utils/toastBus.ts');
}

test('[B-25/C-06] Markdown 第二处出现的高亮 occurrenceIndex 与前缀偏移正确', async () => {
  await preloadMarkdownSelectionModules();
  const harness = await renderMarkdownSelectionHarness(
    '<p id="first">alpha beta</p><p id="second">alpha beta</p>',
  );
  try {
    const secondParagraph = harness.content.querySelectorAll('p')[1];
    const secondText = secondParagraph.firstChild!;
    await harness.select(secondText, 0, secondText, 'alpha beta'.length, 'alpha beta');

    assert.equal(harness.selections.length, 1, 'normal selection must trigger onTextSelected');
    const selection = harness.selections[0];
    assert.equal(selection.text, 'alpha beta');
    assert.equal(selection.occurrenceIndex, 1, 'second occurrence must map to occurrenceIndex 1');
    assert.equal(selection.range?.startOffset, 'alpha beta\n'.length);
    assert.equal(selection.range?.endOffset, 'alpha beta\n'.length + 'alpha beta'.length);
  } finally {
    await harness.cleanup();
  }
});

test('[B-07] Markdown 跨普通内联标签（em/strong）的选区仍正常触发回调', async () => {
  await preloadMarkdownSelectionModules();
  const harness = await renderMarkdownSelectionHarness(
    '<p>Hello <em>World</em> of <strong>Reading</strong>!</p>',
  );
  try {
    const paragraph = harness.content.querySelector('p')!;
    const leading = paragraph.firstChild!;
    const trailing = paragraph.lastChild!;
    await harness.select(leading, 0, trailing, '!'.length, 'Hello World of Reading!');
    assert.equal(harness.selections.length, 1, 'plain inline tags must not block highlighting');
    assert.equal(harness.selections[0].text, 'Hello World of Reading!');
    assert.equal(harness.selections[0].range?.startOffset, 0);
  } finally {
    await harness.cleanup();
  }
});

test('[B-07/B-11] Markdown 跨 <pre> 保护块的选区不触发回调', async () => {
  await preloadMarkdownSelectionModules();
  const harness = await renderMarkdownSelectionHarness(
    '<p id="before">before</p><pre>secret</pre><p id="after">after</p>',
  );
  try {
    const beforeText = harness.content.querySelector('#before')!.firstChild!;
    const afterText = harness.content.querySelector('#after')!.firstChild!;
    await harness.select(beforeText, 0, afterText, 5, 'beforesecretafter');
    assert.equal(
      harness.selections.length,
      0,
      'selection crossing a protected block must be ignored',
    );
  } finally {
    await harness.cleanup();
  }
});

test('[B-07] Markdown 端点落在保护块内仍不触发回调（既有语义）', async () => {
  await preloadMarkdownSelectionModules();
  const harness = await renderMarkdownSelectionHarness('<pre>secret</pre>');
  try {
    const preText = harness.content.querySelector('pre')!.firstChild!;
    await harness.select(preText, 0, preText, 6, 'secret');
    assert.equal(harness.selections.length, 0, 'endpoint inside protected block must be ignored');
  } finally {
    await harness.cleanup();
  }
});

test('[B-11] Markdown 选区内含脚注 ↩ 回链（渲染装饰）被拒绝并提示', async () => {
  await preloadMarkdownSelectionModules();
  const harness = await renderMarkdownSelectionHarness(
    '<p>body <a class="footnote-backref" href="#fn1">↩</a> tail</p>',
  );
  try {
    const paragraph = harness.content.querySelector('p')!;
    const leading = paragraph.firstChild!;
    const trailing = paragraph.lastChild!;
    await harness.select(leading, 0, trailing, ' tail'.length, 'body ↩ tail');
    assert.equal(harness.selections.length, 0, 'decoration inside selection must be rejected');
    assert.ok(
      harness.toasts.some(message => message.includes('受保护内容')),
      'user must be told the selection cannot be highlighted',
    );
  } finally {
    await harness.cleanup();
  }
});

test('[C-06] Markdown 自重叠文本 ababa 中 offset 2 的 aba 不可表示、不回调', async () => {
  await preloadMarkdownSelectionModules();
  const harness = await renderMarkdownSelectionHarness('<p>ababa</p>');
  try {
    const text = harness.content.querySelector('p')!.firstChild!;
    await harness.select(text, 2, text, 5, 'aba');
    assert.equal(
      harness.selections.length,
      0,
      'self-overlapping selection not representable by the non-overlapping scan must be rejected',
    );
    assert.ok(harness.toasts.some(message => message.includes('无法精确定位')));
  } finally {
    await harness.cleanup();
  }
});

test('[C-06] Markdown 可表示的自重叠文本 abab 中 offset 2 的 ab 映射 occurrenceIndex 1', async () => {
  await preloadMarkdownSelectionModules();
  const harness = await renderMarkdownSelectionHarness('<p>abab</p>');
  try {
    const text = harness.content.querySelector('p')!.firstChild!;
    await harness.select(text, 2, text, 4, 'ab');
    assert.equal(harness.selections.length, 1);
    assert.equal(harness.selections[0].occurrenceIndex, 1);
    assert.equal(harness.selections[0].range?.startOffset, 2);
  } finally {
    await harness.cleanup();
  }
});

test('[C-06] Markdown 中文重复字自重叠：哈哈哈 offset 1 的哈哈不可表示，哈哈可表示', async () => {
  await preloadMarkdownSelectionModules();
  const overlapHarness = await renderMarkdownSelectionHarness('<p>哈哈哈</p>');
  try {
    const text = overlapHarness.content.querySelector('p')!.firstChild!;
    await overlapHarness.select(text, 1, text, 3, '哈哈');
    assert.equal(overlapHarness.selections.length, 0);
  } finally {
    await overlapHarness.cleanup();
  }

  const representableHarness = await renderMarkdownSelectionHarness('<p>哈哈</p>');
  try {
    const text = representableHarness.content.querySelector('p')!.firstChild!;
    await representableHarness.select(text, 0, text, 2, '哈哈');
    assert.equal(representableHarness.selections.length, 1);
    assert.equal(representableHarness.selections[0].occurrenceIndex, 0);
  } finally {
    await representableHarness.cleanup();
  }
});

test('[B-28] Markdown 超长选区（>10000 字符）被拒绝并提示', async () => {
  await preloadMarkdownSelectionModules();
  const oversized = 'a'.repeat(10001);
  const harness = await renderMarkdownSelectionHarness(`<p>${oversized}</p>`);
  try {
    const text = harness.content.querySelector('p')!.firstChild!;
    await harness.select(text, 0, text, oversized.length, oversized);
    assert.equal(harness.selections.length, 0, 'oversized selection must not call onTextSelected');
    assert.ok(harness.toasts.some(message => message.includes('过长')));
  } finally {
    await harness.cleanup();
  }
});

for (const { name, html, selector, expectedId } of [
  {
    name: '段落属于前置兄弟 h2',
    html: '<h2 class="reader-heading" id="heading-0">第一章</h2><p>选中文字</p>',
    selector: 'p',
    expectedId: 'heading-0',
  },
  {
    name: '嵌套段落属于最近的前置标题且不误用后续标题',
    html: '<h2 class="reader-heading" id="heading-0">第一章</h2><p>旧正文</p><h2 class="reader-heading" id="heading-1">第二章</h2><blockquote><p><em>选中文字</em></p></blockquote><h2 class="reader-heading" id="heading-2">第三章</h2>',
    selector: 'em',
    expectedId: 'heading-1',
  },
  {
    name: '正文元素 ID 不能覆盖所属章节 targetId',
    html: '<h2 class="reader-heading" id="heading-0">第一章</h2><p id="paragraph"><em id="inline">选中文字</em></p>',
    selector: 'em',
    expectedId: 'heading-0',
  },
  {
    name: '标题内划词保留当前标题 targetId',
    html: '<h2 class="reader-heading" id="heading-0"><span>选中文字</span></h2><p>正文</p>',
    selector: 'span',
    expectedId: 'heading-0',
  },
  {
    name: '首个标题前的正文没有章节 targetId',
    html: '<p>选中文字</p><h2 class="reader-heading" id="heading-0">第一章</h2>',
    selector: 'p',
    expectedId: undefined,
  },
]) {
  test(`Markdown Highlight 章节归属：${name}`, async () => {
    await preloadMarkdownSelectionModules();
    const harness = await renderMarkdownSelectionHarness(html);
    try {
      const text = harness.content.querySelector(selector)!.firstChild!;
      await harness.select(text, 0, text, '选中文字'.length, '选中文字');
      assert.equal(harness.selections.length, 1);
      assert.equal(harness.selections[0].targetId, expectedId);
      assert.equal(harness.selections[0].range?.containerId, expectedId);
    } finally {
      await harness.cleanup();
    }
  });
}

test('Markdown Highlight 跨章节选区归属起始章节', async () => {
  await preloadMarkdownSelectionModules();
  const harness = await renderMarkdownSelectionHarness(
    '<h2 class="reader-heading" id="heading-0">第一章</h2><p>开始</p><h2 class="reader-heading" id="heading-1">第二章</h2><p>结束</p>',
  );
  try {
    const paragraphs = harness.content.querySelectorAll('p');
    await harness.select(
      paragraphs[0].firstChild!,
      0,
      paragraphs[1].firstChild!,
      2,
      '开始\n第二章\n结束',
    );
    assert.equal(harness.selections.length, 1);
    assert.equal(harness.selections[0].targetId, 'heading-0');
    assert.equal(harness.selections[0].range?.containerId, 'heading-0');
  } finally {
    await harness.cleanup();
  }
});
