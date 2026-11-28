import { createDomHarness, trackReactRoot } from '../helpers/jsdomHarness.ts';
import { installDomGlobals } from '../helpers/jsdom.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { useMarkdownContentEvents } from '../../src/hooks/useMarkdownContentEvents.ts';
import { useMarkdownFolding } from '../../src/hooks/useMarkdownFolding';
import type { BookMetadata } from '../../src/types/reader.ts';
import { parseMarkdown } from '../../src/services/markdownParser';
import { READER_LAYOUT_CHANGE_EVENT } from '@/utils/readerScroll';

function makeBook(id: string, title: string): BookMetadata {
  return {
    id,
    title,
    format: 'markdown',
    fileSize: 100,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
}

interface WikiLinkHarnessOptions {
  contentHtml: string;
  books: BookMetadata[];
  currentBook: BookMetadata | null;
  onScroll?(element: HTMLElement): void;
}

interface WikiLinkHarnessResult {
  container: HTMLElement;
  onSelectBookCalls: { bookId: string; opts?: { keepPendingAnchor?: boolean } }[];
  pendingAnchors: (string | null)[];
  toasts: string[];
  scrolledIds: string[];
  clickWikiLink(selector?: string): Promise<void>;
  cleanup(): Promise<void>;
}

function wikiLinkMarkup(doc: string, heading: string, label: string): string {
  return `<a class="obsidian-wikilink" data-wikilink-doc="${doc}" data-wikilink-heading="${heading}" href="#">${label}</a>`;
}

async function renderWikiLinkHarness(
  options: WikiLinkHarnessOptions,
): Promise<WikiLinkHarnessResult> {
  const dom = (await installDomGlobals({ html: '<!doctype html><html><body></body></html>' })).dom;

  (globalThis as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 1;
  (globalThis as { cancelAnimationFrame: unknown }).cancelAnimationFrame = () => {};

  // react-dom 在模块加载时缓存 DOM 事件能力探测（isInputEventSupported）；顶层静态
  // import 会在测试注册阶段（尚无 window/document）执行，导致整个进程退回旧版
  // onChange polyfill，后续测试文件的 input 事件不再更新 React 状态（P9 C-18/C-46）。
  // 必须等 JSDOM 全局安装完成后再动态导入。
  const { createRoot } = await import('react-dom/client');

  const scrolledIds: string[] = [];
  const originalScrollIntoView = dom.window.HTMLElement.prototype.scrollIntoView;
  dom.window.HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    options.onScroll?.(this);
    scrolledIds.push(this.id || (this.textContent || '').trim());
  };

  const onSelectBookCalls: { bookId: string; opts?: { keepPendingAnchor?: boolean } }[] = [];
  const pendingAnchors: (string | null)[] = [];
  const toasts: string[] = [];

  const Harness = () => {
    const contentRef = React.useRef<HTMLElement | null>(null);
    const { toggleFold } = useMarkdownFolding({ contentRef });
    useMarkdownContentEvents({
      contentRef,
      books: options.books,
      currentBook: options.currentBook,
      onSelectBook: async (bookId, opts) => {
        onSelectBookCalls.push({ bookId, opts });
      },
      setPendingAnchor: anchor => {
        pendingAnchors.push(anchor);
      },
      settings: { theme: 'paper', enableMermaid: false },
      hydrateMermaidContainers: async () => {},
      openMermaidModal: () => {},
      showToast: message => {
        toasts.push(message);
      },
      toggleFold,
      handleTaskChange: () => {},
    });
    return React.createElement('div', {
      ref: contentRef,
      className: 'reader-content',
      dangerouslySetInnerHTML: { __html: options.contentHtml },
    });
  };

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = trackReactRoot(createRoot(container));
  await React.act(async () => {
    root.render(React.createElement(Harness));
  });

  return {
    container,
    onSelectBookCalls,
    pendingAnchors,
    toasts,
    scrolledIds,
    clickWikiLink: async (selector = '.obsidian-wikilink') => {
      const anchor = container.querySelector(selector) as HTMLAnchorElement;
      assert.ok(anchor, `WikiLink anchor must exist: ${selector}`);
      await React.act(async () => {
        anchor.dispatchEvent(
          new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }),
        );
      });
    },
    cleanup: async () => {
      await React.act(async () => {
        root.unmount();
      });
      dom.window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
      dom.window.close();
      dom.window.close();
    },
  };
}

test('Markdown 净化保留软换行按钮，委托点击只切换所属代码块并通知布局变更', async () => {
  const harness = await createDomHarness();
  try {
    const { html } = await parseMarkdown('```js\nconst first = 1;\n```\n\n```\nsecond\n```');

    function Harness() {
      const contentRef = React.useRef<HTMLElement | null>(null);
      useMarkdownContentEvents({
        contentRef,
        books: [],
        currentBook: null,
        onSelectBook: async () => {},
        setPendingAnchor: () => {},
        settings: { theme: 'paper', enableMermaid: false },
        hydrateMermaidContainers: async () => {},
        openMermaidModal: () => {},
        showToast: () => {},
        toggleFold: () => {},
        handleTaskChange: () => {},
      });
      return React.createElement('article', {
        ref: contentRef,
        dangerouslySetInnerHTML: { __html: html },
      });
    }

    await harness.render(React.createElement(Harness));
    const [first, second] = harness.container.querySelectorAll('.code-block-wrapper');
    assert.ok(first && second);
    const button = first.querySelector<HTMLButtonElement>(
      '.code-header > .code-actions > button.code-wrap-btn',
    );
    const icon = button?.querySelector('svg path');
    assert.ok(button && icon);
    assert.ok(button.nextElementSibling?.classList.contains('copy-code-btn'));
    assert.equal(button.type, 'button');
    assert.equal(button.title, '切换自动换行');
    assert.equal(button.getAttribute('aria-label'), '切换自动换行');
    assert.equal(button.getAttribute('aria-pressed'), 'false');
    assert.equal(first.hasAttribute('data-code-wrap'), false);

    const layoutChanges: Array<{ target: EventTarget | null; wrap: string | null }> = [];
    harness.container.addEventListener(READER_LAYOUT_CHANGE_EVENT, event => {
      layoutChanges.push({ target: event.target, wrap: first.getAttribute('data-code-wrap') });
    });

    await harness.run(() =>
      icon.dispatchEvent(new harness.window.MouseEvent('click', { bubbles: true })),
    );
    assert.equal(first.getAttribute('data-code-wrap'), 'true');
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert.equal(second.hasAttribute('data-code-wrap'), false);
    assert.equal(second.querySelector('.code-wrap-btn')?.getAttribute('aria-pressed'), 'false');

    await harness.run(() => button.click());
    assert.equal(first.hasAttribute('data-code-wrap'), false);
    assert.equal(button.getAttribute('aria-pressed'), 'false');
    assert.deepEqual(layoutChanges, [
      { target: first, wrap: 'true' },
      { target: first, wrap: null },
    ]);
  } finally {
    await harness.close();
  }
});

test('Markdown 超过 40 行才折叠代码，委托切换保留完整源码并通知布局', async () => {
  const lines = Array.from({ length: 41 }, (_, index) => `line ${index + 1}`);
  const short = lines.slice(0, 40).join('\n');
  const long = lines.join('\n');
  const { html } = await parseMarkdown(`~~~\n${short}\n~~~\n\n~~~\n${long}\n~~~`);
  const harness = await renderWikiLinkHarness({ contentHtml: html, books: [], currentBook: null });
  try {
    const [first, second] = harness.container.querySelectorAll('.code-block-wrapper');
    assert.ok(first && second);
    assert.equal(first.querySelector('.code-fold-btn'), null);
    const button = second.querySelector<HTMLButtonElement>('button.code-fold-btn');
    const pre = second.querySelector('pre');
    assert.ok(button && pre);
    assert.equal(pre.contains(button), false);
    assert.equal(pre.textContent, long);
    assert.equal(button.getAttribute('data-lumi-decoration'), 'true');
    assert.equal(button.getAttribute('aria-hidden'), 'true');
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.equal(button.textContent, '展开全部 41 行');

    const layoutTargets: Array<EventTarget | null> = [];
    harness.container.addEventListener(READER_LAYOUT_CHANGE_EVENT, event => {
      layoutTargets.push(event.target);
    });
    await React.act(() => button.click());
    assert.equal(second.hasAttribute('data-code-expanded'), true);
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    assert.equal(button.textContent, '收起');
    await React.act(() => button.click());
    assert.equal(second.hasAttribute('data-code-expanded'), false);
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.equal(button.textContent, '展开全部 41 行');
    assert.equal(pre.textContent, long);
    assert.deepEqual(layoutTargets, [second, second]);
  } finally {
    await harness.cleanup();
  }
});

test('C-07 [[mynote#H]] 大小写不一致的页内链接不触发整书重载', async () => {
  const currentBook = makeBook('book-my-note', 'MyNote');
  const harness = await renderWikiLinkHarness({
    contentHtml: `<h2 class="reader-heading" id="heading-H">H</h2>${wikiLinkMarkup('mynote', 'H', '页内跳转')}`,
    books: [currentBook],
    currentBook,
  });
  try {
    await harness.clickWikiLink();
    assert.deepEqual(
      harness.onSelectBookCalls,
      [],
      '同文档页内跳转（大小写不同）不得触发 onSelectBook 整书重载',
    );
    assert.deepEqual(harness.scrolledIds, ['heading-H'], '必须在本篇内滚动到对应标题');
    assert.equal(
      harness.toasts.some(toast => toast.includes('未在本地书架找到')),
      false,
      '不得落入侵跳分支的“未找到文档”提示',
    );
  } finally {
    await harness.cleanup();
  }
});

test('C-07 [[MyNote#H]] 全等标题仍按同文档页内跳转处理（回归）', async () => {
  const currentBook = makeBook('book-my-note-exact', 'MyNote');
  const harness = await renderWikiLinkHarness({
    contentHtml: `<h2 class="reader-heading" id="heading-H">H</h2>${wikiLinkMarkup('MyNote', 'H', '页内跳转')}`,
    books: [currentBook],
    currentBook,
  });
  try {
    await harness.clickWikiLink();
    assert.deepEqual(harness.onSelectBookCalls, [], '全等标题的页内跳转也不得整书重载');
    assert.deepEqual(harness.scrolledIds, ['heading-H']);
  } finally {
    await harness.cleanup();
  }
});

test('C-07 跨文档 WikiLink 正常跳转到其他书并设置 pendingAnchor', async () => {
  const currentBook = makeBook('book-current', 'Current Note');
  const otherBook = makeBook('book-other', 'Other Note');
  const harness = await renderWikiLinkHarness({
    contentHtml: wikiLinkMarkup('Other Note', 'Section X', '跨文档跳转'),
    books: [currentBook, otherBook],
    currentBook,
  });
  try {
    await harness.clickWikiLink();
    assert.deepEqual(
      harness.onSelectBookCalls.map(call => call.bookId),
      ['book-other'],
      '跨文档链接必须打开目标书籍',
    );
    assert.deepEqual(harness.pendingAnchors, ['section-x'], '目标标题锚点必须精确设置');
  } finally {
    await harness.cleanup();
  }
});

test('WikiLink [[#第三章 总结]] 跳转到 Markdown 中文标题且不重载书籍', async () => {
  const currentBook = makeBook('chinese', '中文笔记');
  const harness = await renderWikiLinkHarness({
    contentHtml: (await parseMarkdown('# 前言\n\n## 第三章   总结\n\n[[#第三章 总结]]')).html,
    books: [currentBook],
    currentBook,
  });
  try {
    await harness.clickWikiLink();
    assert.deepEqual(harness.scrolledIds, ['heading-1']);
    assert.deepEqual(harness.onSelectBookCalls, []);
    assert.deepEqual(harness.toasts, []);
  } finally {
    await harness.cleanup();
  }
});

test('WikiLink 同文档优先 slug，其次标题纯文本，最后兼容数字目录 ID', async () => {
  const currentBook = makeBook('priority', 'Priority');
  for (const [headings, heading, expectedId] of [
    [
      '<h2 class="reader-heading" id="heading-2">Chapter 2</h2><h2 class="reader-heading" id="slug" data-heading-slug="chapter-2">Other</h2>',
      'Chapter 2',
      'slug',
    ],
    [
      '<h2 class="reader-heading" id="heading-2">Other</h2><h2 class="reader-heading" id="text"><span class="heading-anchor">#</span><span class="heading-text">2</span></h2>',
      '2',
      'text',
    ],
    ['<h2 class="reader-heading" id="heading-2">Other</h2>', '2', 'heading-2'],
  ]) {
    const harness = await renderWikiLinkHarness({
      contentHtml: headings + wikiLinkMarkup('', encodeURIComponent(heading), 'jump'),
      books: [currentBook],
      currentBook,
    });
    try {
      await harness.clickWikiLink();
      assert.deepEqual(harness.scrolledIds, [expectedId]);
    } finally {
      await harness.cleanup();
    }
  }
});

test('WikiLink [[Go]] 优先完整书名，不能误跳到书架上更早的 Good Morning', async () => {
  const currentBook = makeBook('current', 'Current');
  const harness = await renderWikiLinkHarness({
    contentHtml: wikiLinkMarkup('Go', '', 'Go'),
    books: [currentBook, makeBook('good', 'Good Morning'), makeBook('go', 'Go')],
    currentBook,
  });
  try {
    await harness.clickWikiLink();
    assert.deepEqual(harness.onSelectBookCalls, [
      { bookId: 'go', opts: { keepPendingAnchor: true } },
    ]);
    assert.deepEqual(harness.pendingAnchors, []);
  } finally {
    await harness.cleanup();
  }
});

test('C-07 跨文档查找排除当前书自身，避免自链接触发整书重载', async () => {
  const currentBook = makeBook('book-self-exclude', 'MyNote');
  const harness = await renderWikiLinkHarness({
    // 无 heading 的自引用会进入跨文档分支；必须排除当前书自身而不是重载自己。
    contentHtml: wikiLinkMarkup('mynote', '', '自引用'),
    books: [currentBook],
    currentBook,
  });
  try {
    await harness.clickWikiLink();
    assert.deepEqual(
      harness.onSelectBookCalls,
      [],
      '跨文档查找必须排除当前书，绝不能 onSelectBook(当前书) 触发整书重载',
    );
    assert.ok(
      harness.toasts.some(toast => toast.includes('未在本地书架找到')),
      '确实不存在其他文档时必须提示未找到',
    );
  } finally {
    await harness.cleanup();
  }
});

test('C-70 畸形 data-wikilink 属性不抛 URIError 且不触发导航', async () => {
  const currentBook = makeBook('book-malformed-wikilink', 'MyNote');
  const harness = await renderWikiLinkHarness({
    // 手工篡改/截断的百分号编码：decodeURIComponent 会抛 URIError
    contentHtml:
      '<a class="obsidian-wikilink" data-wikilink-doc="%E0%A4%A" data-wikilink-heading="%ZZ" href="#">坏链接</a>',
    books: [currentBook],
    currentBook,
  });
  try {
    // 点击若抛出 URIError，这一行会直接让用例失败。
    await harness.clickWikiLink();
    assert.deepEqual(harness.onSelectBookCalls, [], '畸形编码不得触发整书导航');
    assert.deepEqual(harness.pendingAnchors, [], '畸形编码不得设置 pendingAnchor');
  } finally {
    await harness.cleanup();
  }
});

test('C-07 同文档页内链接目标标题不存在时提示本篇未找到且不整书重载', async () => {
  const currentBook = makeBook('book-missing-heading', 'MyNote');
  const harness = await renderWikiLinkHarness({
    contentHtml: `<h2 class="reader-heading" id="heading-Other">Other</h2>${wikiLinkMarkup(
      'mynote',
      'Missing',
      '缺标题',
    )}`,
    books: [currentBook],
    currentBook,
  });
  try {
    await harness.clickWikiLink();
    assert.deepEqual(harness.onSelectBookCalls, []);
    assert.deepEqual(harness.scrolledIds, []);
    assert.ok(
      harness.toasts.some(toast => toast.includes('本篇未找到对应章节')),
      '目标标题缺失必须给出本篇提示',
    );
  } finally {
    await harness.cleanup();
  }
});

for (const { name, headings, fragment, expectedId } of [
  {
    name: '解码后优先精确 ID',
    headings: '<h2 id="中文">精确目标</h2><h2 id="heading-中文">前缀目标</h2>',
    fragment: encodeURIComponent('中文'),
    expectedId: '中文',
  },
  {
    name: '兼容 heading-N 且优先于 slug',
    headings: '<h2 id="heading-1">目标</h2><h2 id="other" data-heading-slug="1">其他</h2>',
    fragment: '1',
    expectedId: 'heading-1',
  },
  {
    name: '解码中文 heading 前缀 ID',
    headings: '<h2 id="heading-中文">目标</h2>',
    fragment: ` ${encodeURIComponent('中文')} `,
    expectedId: 'heading-中文',
  },
  {
    name: '中文标题 slug 命中解析器的 heading-N',
    headings: (await parseMarkdown('# 前言\n\n## 第三章 总结')).html,
    fragment: encodeURIComponent('第三章 总结'),
    expectedId: 'heading-1',
  },
  {
    name: '规范化 slug 优先于标题文本',
    headings:
      '<h2 class="reader-heading" id="text">Chapter X</h2><h2 class="reader-heading" id="slug" data-heading-slug="chapter-x">其他</h2>',
    fragment: encodeURIComponent('CHAPTER X'),
    expectedId: 'slug',
  },
  {
    name: 'slug 中的选择器特殊字符精确转义',
    headings:
      '<h2 class="reader-heading" id="special" data-heading-slug="附录[&quot;a&quot;]">其他</h2>',
    fragment: encodeURIComponent('附录["a"]'),
    expectedId: 'special',
  },
  {
    name: '缺少 slug 时回退大小写不敏感的标题文本',
    headings: '<h2 class="reader-heading" id="heading-3"> Chapter Y </h2>',
    fragment: encodeURIComponent('CHAPTER Y'),
    expectedId: 'heading-3',
  },
]) {
  test(`Markdown 页内 #锚点：${name}`, async () => {
    const currentBook = makeBook('anchor', 'Anchors');
    const harness = await renderWikiLinkHarness({
      contentHtml: `${headings}<a href="#${fragment}">跳转</a>`,
      books: [currentBook],
      currentBook,
    });
    try {
      await harness.clickWikiLink('a');
      assert.deepEqual(harness.scrolledIds, [expectedId]);
      assert.deepEqual(harness.onSelectBookCalls, []);
    } finally {
      await harness.cleanup();
    }
  });
}

test('Markdown 页内 #锚点先展开标题折叠作用域和闭合 details 再滚动', async () => {
  const currentBook = makeBook('folded-anchor', 'Anchors');
  const events: string[] = [];
  const harness = await renderWikiLinkHarness({
    contentHtml: `<h1 id="parent" class="reader-heading" data-section-folded="true"><button class="heading-fold-btn">展开</button>父章节</h1><details style="display:none"><summary>提示</summary><h2 class="reader-heading" id="heading-1" data-heading-slug="中文">中文</h2></details><a href="#${encodeURIComponent('中文')}">跳转</a>`,
    books: [currentBook],
    currentBook,
    onScroll: target => {
      assert.equal(target.closest('details')?.open, true);
      assert.equal(target.closest('details')?.style.display, '');
      assert.equal(
        target.closest('.reader-content')?.querySelector('h1')?.dataset.sectionFolded,
        'false',
      );
      events.push('scroll');
    },
  });
  try {
    await harness.clickWikiLink('a');
    assert.deepEqual(harness.scrolledIds, ['heading-1']);
    assert.deepEqual(events, ['scroll']);
  } finally {
    await harness.cleanup();
  }
});
