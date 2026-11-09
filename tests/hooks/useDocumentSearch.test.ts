import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import type { BookMetadata, EpubChapter, SearchMatch } from '../../src/types/reader';

interface DocumentSearchApi {
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  searchResults: SearchMatch[];
  setSearchResults: (r: SearchMatch[]) => void;
  handleSearch: (query: string) => SearchMatch[];
  handleSelectSearchResult: (match: SearchMatch) => void;
  searchTruncated: boolean;
  searchTotal: number;
}

interface SearchHarnessOptions {
  mdPlainText?: string;
  epubChapters?: EpubChapter[];
  currentChapterIndex?: number;
  onChapterChange?: (index: number) => void;
}

type TestWindow = Window & typeof globalThis;

interface SearchHarness {
  api: () => DocumentSearchApi;
  win: TestWindow;
  /** 记录 hook 调用 setCurrentChapterIndex 的全部实参（跨章选择回归用）。 */
  chapterChangeCalls: number[];
  /** 在 act 内执行会触发 React 状态更新的回调（如 handleSearch）。 */
  run: (fn: () => void) => Promise<void>;
  /** 冲刷 microtask 与 setTimeout(0)，让同步轮询的 .then 滚动落地。 */
  flush: () => Promise<void>;
  switchBook: (book: BookMetadata | null) => Promise<void>;
  /** 模拟阅读器因章节切换而重渲染（同一个组件实例，仅 currentChapterIndex 变化）。 */
  switchChapter: (index: number) => Promise<void>;
  cleanup: () => Promise<void>;
}

function makeBook(id: string, format: 'markdown' | 'epub'): BookMetadata {
  return {
    id,
    title: `Book ${id}`,
    format,
    fileSize: 100,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
}

function makeChapters(count: number, htmlContent: (index: number) => string): EpubChapter[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `ch-${index}`,
    title: `第${index + 1}章`,
    href: `OEBPS/ch${index + 1}.xhtml`,
    htmlContent: htmlContent(index),
    order: index,
  }));
}

function makeMatch(overrides: Partial<SearchMatch> & { matchIndex: number }): SearchMatch {
  return {
    id: `search-${overrides.matchIndex}`,
    snippet: `match ${overrides.matchIndex}`,
    rawText: 'needle',
    ...overrides,
  };
}

function appendReaderContent(win: TestWindow): HTMLElement {
  const scope = win.document.createElement('div');
  scope.className = 'reader-content';
  win.document.body.appendChild(scope);
  return scope;
}

function appendSearchMark(win: TestWindow, matchIndex: number, parent?: HTMLElement): HTMLElement {
  const mark = win.document.createElement('mark');
  mark.className = 'search-highlight';
  mark.setAttribute('data-search-index', String(matchIndex));
  mark.textContent = `needle-${matchIndex}`;
  (parent ?? win.document.body).appendChild(mark);
  return mark;
}

/** 用真实 DOM 记录 scrollIntoView 的调用者（jsdom 未实现滚动）。 */
function installScrollSpy(win: TestWindow): { calls: Element[]; restore: () => void } {
  const calls: Element[] = [];
  const original = win.HTMLElement.prototype.scrollIntoView;
  win.HTMLElement.prototype.scrollIntoView = function (this: HTMLElement): void {
    calls.push(this);
  };
  return {
    calls,
    restore: () => {
      win.HTMLElement.prototype.scrollIntoView = original;
    },
  };
}

/**
 * jsdom 对所有元素返回空 DOMRectList，折叠可见性无法真实测量。这里按祖先链
 * 的 inline display 模拟：元素自身或任一祖先 display:none 时无矩形，否则有。
 * 这是 revealFoldScope 判定 target.getClientRects().length 的最小真实语义。
 */
function installAncestorAwareClientRects(win: TestWindow): () => void {
  const original = win.Element.prototype.getClientRects;
  const isHiddenByInheritance = (element: Element | null): boolean =>
    !!element &&
    ((element as HTMLElement).style?.display === 'none' ||
      isHiddenByInheritance(element.parentElement));
  win.Element.prototype.getClientRects = function (this: Element): DOMRectList {
    return isHiddenByInheritance(this)
      ? ([] as unknown as DOMRectList)
      : ([1] as unknown as DOMRectList);
  };
  return () => {
    win.Element.prototype.getClientRects = original;
  };
}

function getHeadingLevel(element: Element): number {
  const matched = /^H([1-6])$/i.exec(element.tagName);
  return matched ? Number(matched[1]) : 0;
}

async function renderSearchHarness(
  initialBook: BookMetadata | null,
  options?: SearchHarnessOptions,
): Promise<SearchHarness> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);

  const previousGlobals = {
    window: (globalThis as { window?: unknown }).window,
    document: (globalThis as { document?: unknown }).document,
    HTMLElement: (globalThis as { HTMLElement?: unknown }).HTMLElement,
    Node: (globalThis as { Node?: unknown }).Node,
    MutationObserver: (globalThis as { MutationObserver?: unknown }).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: unknown })
      .IS_REACT_ACT_ENVIRONMENT,
    requestAnimationFrame: (globalThis as { requestAnimationFrame?: unknown })
      .requestAnimationFrame,
    cancelAnimationFrame: (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame,
  };
  (globalThis as { window: unknown }).window = dom.window;
  (globalThis as { document: unknown }).document = dom.window.document;
  (globalThis as { HTMLElement: unknown }).HTMLElement = dom.window.HTMLElement;
  (globalThis as { Node: unknown }).Node = dom.window.Node;
  (globalThis as { MutationObserver?: unknown }).MutationObserver = dom.window.MutationObserver;
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: unknown }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 1;
  (globalThis as { cancelAnimationFrame: unknown }).cancelAnimationFrame = () => {};

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { useDocumentSearch } = await import('../../src/hooks/useDocumentSearch.ts');

  let currentApi: DocumentSearchApi | null = null;
  let currentBookState = initialBook;
  let currentChapterIndex = options?.currentChapterIndex ?? 0;
  const chapterChangeCalls: number[] = [];

  // Stable identity like the real reader's setState: an inline arrow would
  // recreate handleSelectSearchResult on every render.
  const recordChapterChange = (index: number) => {
    chapterChangeCalls.push(index);
    options?.onChapterChange?.(index);
  };

  const Harness = ({ book, chapterIndex }: { book: BookMetadata | null; chapterIndex: number }) => {
    const api = useDocumentSearch({
      currentBook: book,
      mdPlainText: options?.mdPlainText,
      epubChapters: options?.epubChapters,
      currentChapterIndex: chapterIndex,
      setCurrentChapterIndex: recordChapterChange,
    });
    currentApi = api;
    return React.createElement('div');
  };

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = createRoot(container);

  const renderHarness = async () => {
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          book: currentBookState,
          chapterIndex: currentChapterIndex,
        }),
      );
    });
  };

  await renderHarness();

  const flush = async () => {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  };

  return {
    api: () => currentApi as unknown as DocumentSearchApi,
    win: dom.window as unknown as TestWindow,
    chapterChangeCalls,
    /** 在 act 内执行会触发 React 状态更新的回调（如 handleSearch）。 */
    run: async (fn: () => void) => {
      await act(async () => {
        fn();
      });
    },
    flush,
    switchBook: async book => {
      currentBookState = book;
      await renderHarness();
      // 允许重置 effect（依赖 currentBook?.id）跑完并提交状态更新
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
      });
    },
    switchChapter: async index => {
      currentChapterIndex = index;
      await renderHarness();
      await flush();
    },
    cleanup: async () => {
      await act(async () => {
        root.unmount();
      });
      for (const [key, value] of Object.entries(previousGlobals)) {
        if (value === undefined) {
          delete (globalThis as Record<string, unknown>)[key];
        } else {
          (globalThis as Record<string, unknown>)[key] = value;
        }
      }
    },
  };
}

test('useDocumentSearch handleSearch 命中计数与 searchDocument 服务对齐', async () => {
  const mdPlainText = 'Lumen Mentis 是轻量阅读器，lumen 代表光，LUMEN 是大写形态。';
  const book = makeBook('search-align-md', 'markdown');
  const harness = await renderSearchHarness(book, { mdPlainText });
  try {
    const { searchDocument } = await import('../../src/services/search.ts');
    const expected = searchDocument(book, mdPlainText, undefined, 'lumen');

    let returned: SearchMatch[] = [];
    await harness.run(() => {
      returned = harness.api().handleSearch('lumen');
    });

    assert.equal(
      returned.length,
      expected.length,
      'hook 返回的命中数必须与 searchDocument 服务结果一致',
    );
    assert.ok(returned.length >= 3, 'sanity：语料中至少有 3 处 lumen 命中');
    assert.equal(
      harness.api().searchResults.length,
      expected.length,
      'searchResults 状态必须与返回值同步',
    );
    assert.deepEqual(
      returned.map(r => r.id),
      expected.map(r => r.id),
      '命中的 id 序列（matchIndex 语义）必须与服务一致',
    );
  } finally {
    await harness.cleanup();
  }
});

test('useDocumentSearch 搜索大小写不敏感：大写查询命中小写语料', async () => {
  const mdPlainText = 'light 与 lumen 同在，另一处 Lumen 再现。';
  const book = makeBook('search-case-md', 'markdown');
  const harness = await renderSearchHarness(book, { mdPlainText });
  try {
    let returned: SearchMatch[] = [];
    await harness.run(() => {
      returned = harness.api().handleSearch('LUMEN');
    });

    // 语料含小写 lumen 与首字母大写 Lumen，大写查询必须全部命中（toLowerCase 双边匹配）
    assert.equal(returned.length, 2, '大写查询必须命中小写与首字母大写的两处 lumen');
    assert.equal(harness.api().searchResults.length, 2);
  } finally {
    await harness.cleanup();
  }
});

test('useDocumentSearch 空白查询与无书查询清空结果', async () => {
  const mdPlainText = 'lumen light 命中语料';
  const harness = await renderSearchHarness(makeBook('search-empty-md', 'markdown'), {
    mdPlainText,
  });
  try {
    // 先产生有效命中
    await harness.run(() => {
      harness.api().handleSearch('lumen');
    });
    assert.ok(harness.api().searchResults.length > 0, 'sanity：先有命中结果');

    // 空白查询：返回空数组并清空状态
    let returned: SearchMatch[] = [];
    await harness.run(() => {
      returned = harness.api().handleSearch('   ');
    });
    assert.deepEqual(returned, [], '空白查询必须返回空结果');
    assert.deepEqual(harness.api().searchResults, [], '空白查询必须清空 searchResults');
  } finally {
    await harness.cleanup();
  }

  // 无书查询：直接返回空
  const nullBookHarness = await renderSearchHarness(null);
  try {
    let returned: SearchMatch[] | undefined;
    await nullBookHarness.run(() => {
      returned = nullBookHarness.api().handleSearch('anything');
    });
    assert.deepEqual(returned, [], 'currentBook 为 null 时查询必须返回空结果');
    assert.deepEqual(nullBookHarness.api().searchResults, []);
  } finally {
    await nullBookHarness.cleanup();
  }
});

test('useDocumentSearch 切换书籍后搜索查询与结果被重置', async () => {
  const mdPlainText = 'lumen 语料';
  const bookA = makeBook('search-reset-a', 'markdown');
  const bookB = makeBook('search-reset-b', 'markdown');
  const harness = await renderSearchHarness(bookA, { mdPlainText });
  try {
    await harness.run(() => {
      harness.api().handleSearch('lumen');
    });
    await harness.run(() => {
      harness.api().setSearchQuery('lumen');
    });
    assert.equal(harness.api().searchQuery, 'lumen', 'sanity：查询非空');
    assert.ok(harness.api().searchResults.length > 0, 'sanity：结果非空');

    await harness.switchBook(bookB);
    assert.equal(harness.api().searchQuery, '', '切换 currentBook 后 searchQuery 必须被重置');
    assert.deepEqual(
      harness.api().searchResults,
      [],
      '切换 currentBook 后 searchResults 必须被清空',
    );
  } finally {
    await harness.cleanup();
  }
});

test('useDocumentSearch EPUB 章节搜索命中携带章节索引', async () => {
  const chapters: EpubChapter[] = [
    {
      id: 'ch-0',
      title: '第一章',
      href: 'OEBPS/ch1.xhtml',
      htmlContent: '<p>chapter one contains target text</p>',
      order: 0,
    },
    {
      id: 'ch-1',
      title: '第二章',
      href: 'OEBPS/ch2.xhtml',
      htmlContent: '<p>chapter two also mentions target</p>',
      order: 1,
    },
  ];
  const book = makeBook('search-epub-book', 'epub');
  const harness = await renderSearchHarness(book, { epubChapters: chapters });
  try {
    let returned: SearchMatch[] = [];
    await harness.run(() => {
      returned = harness.api().handleSearch('target');
    });

    assert.equal(returned.length, 2, '两章各含一处 target，必须命中 2 次');
    assert.equal(returned[0].chapterIndex, 0, '第一章命中的 chapterIndex 必须是 0');
    assert.equal(returned[1].chapterIndex, 1, '第二章命中的 chapterIndex 必须是 1');
    assert.equal(returned[0].chapterTitle, '第一章');
    assert.equal(returned[1].chapterTitle, '第二章');
  } finally {
    await harness.cleanup();
  }
});

test('useDocumentSearch 同章选择搜索命中只滚动目标一次', async () => {
  const harness = await renderSearchHarness(makeBook('select-same-chapter', 'markdown'), {
    mdPlainText: 'needle 只出现一次',
  });
  const scroll = installScrollSpy(harness.win);
  try {
    const scope = appendReaderContent(harness.win);
    const mark = appendSearchMark(harness.win, 0, scope);

    await harness.run(() => {
      harness.api().handleSelectSearchResult(makeMatch({ matchIndex: 0 }));
    });
    await harness.flush();

    assert.equal(scroll.calls.length, 1, '同章选择必须只滚动一次');
    assert.equal(scroll.calls[0], mark, '滚动的必须是 matchIndex 对应的 mark');
  } finally {
    scroll.restore();
    await harness.cleanup();
  }
});

test('useDocumentSearch 跨章选择先切章、重渲染后再滚动目标一次', async () => {
  const observedChapters: number[] = [];
  const harness = await renderSearchHarness(makeBook('select-cross-chapter', 'epub'), {
    epubChapters: makeChapters(3, index => `<p>chapter ${index}</p>`),
    currentChapterIndex: 0,
    onChapterChange: index => observedChapters.push(index),
  });
  const scroll = installScrollSpy(harness.win);
  try {
    const scope = appendReaderContent(harness.win);
    const target = appendSearchMark(harness.win, 5, scope);
    const match = makeMatch({ matchIndex: 5, chapterIndex: 1, chapterTitle: '第二章' });

    await harness.run(() => {
      harness.api().handleSelectSearchResult(match);
    });
    await harness.flush();

    assert.deepEqual(observedChapters, [1], '跨章选择必须回调 setCurrentChapterIndex(1) 且仅一次');
    assert.deepEqual(harness.chapterChangeCalls, [1], '录制 setter 只应收到 1 次章节切换');
    assert.equal(scroll.calls.length, 0, '章节重渲染之前不得滚动目标');

    await harness.switchChapter(1);

    assert.equal(scroll.calls.length, 1, '目标章节渲染后必须滚动一次');
    assert.equal(scroll.calls[0], target, '滚动的必须是 matchIndex 对应的章节内 mark');
  } finally {
    scroll.restore();
    await harness.cleanup();
  }
});

test('useDocumentSearch 旧导航被新导航取代后不得滚动过期目标', async () => {
  const harness = await renderSearchHarness(makeBook('select-superseded', 'epub'), {
    epubChapters: makeChapters(3, index => `<p>chapter ${index}</p>`),
    currentChapterIndex: 0,
  });
  const scroll = installScrollSpy(harness.win);
  try {
    const chapterTwoTarget = appendSearchMark(
      harness.win,
      8,
      appendReaderContent(harness.win),
    );
    const currentChapterTarget = appendSearchMark(
      harness.win,
      2,
      appendReaderContent(harness.win),
    );

    // 跨章导航 A：第 2 章，等待章节重渲染
    await harness.run(() => {
      harness.api().handleSelectSearchResult(
        makeMatch({ matchIndex: 8, chapterIndex: 2, chapterTitle: '第三章' }),
      );
    });
    assert.deepEqual(harness.chapterChangeCalls, [2], 'sanity：A 已请求切到第 2 章');
    assert.equal(scroll.calls.length, 0, '跨章导航在切章前不得滚动');

    // 同章选择 B 覆盖待执行的 A（更晚的 navigationId 胜出）
    await harness.run(() => {
      harness.api().handleSelectSearchResult(makeMatch({ matchIndex: 2, chapterIndex: 0 }));
    });
    await harness.flush();

    assert.equal(scroll.calls.length, 1, '同章选择 B 必须立即滚动其目标');
    assert.equal(scroll.calls[0], currentChapterTarget, 'B 必须滚动当前章节内的 mark');

    // 用户随后才到达 A 的目标章节：旧导航已被取代，不得补滚动
    await harness.switchChapter(2);
    assert.equal(scroll.calls.length, 1, '被取代的跨章导航不得在章节切换后滚动');
    assert.ok(
      !scroll.calls.includes(chapterTwoTarget),
      '过期的第 2 章目标不得被滚动',
    );
  } finally {
    scroll.restore();
    await harness.cleanup();
  }
});

test('useDocumentSearch 手动切换章节清除待执行跨章导航', async () => {
  const harness = await renderSearchHarness(makeBook('select-manual-switch', 'epub'), {
    epubChapters: makeChapters(4, index => `<p>chapter ${index}</p>`),
    currentChapterIndex: 0,
  });
  const scroll = installScrollSpy(harness.win);
  try {
    const laterTarget = appendSearchMark(harness.win, 4, appendReaderContent(harness.win));

    // 跨章选择：目标第 2 章（pending 等待章节重渲染）
    await harness.run(() => {
      harness.api().handleSelectSearchResult(makeMatch({ matchIndex: 4, chapterIndex: 2 }));
    });
    assert.deepEqual(harness.chapterChangeCalls, [2], 'sanity：已请求切到第 2 章');
    assert.equal(scroll.calls.length, 0);

    // 用户手动切到第 3 章（先不渲染第 2 章）：待执行的跨章导航必须失效
    await harness.switchChapter(3);
    assert.equal(scroll.calls.length, 0, '手动切章不得立即滚动旧目标');

    // 回到第 2 章：pending 已清除，不得补滚动
    await harness.switchChapter(2);
    assert.equal(scroll.calls.length, 0, '清除后的待执行导航不得在到达目标章节时触发');
    assert.ok(!scroll.calls.includes(laterTarget), '失效的导航目标不得被滚动');
  } finally {
    scroll.restore();
    await harness.cleanup();
  }
});

test('useDocumentSearch 折叠区搜索目标选择前自动展开并滚动（B-04）', async () => {
  const harness = await renderSearchHarness(makeBook('select-folded', 'markdown'), {
    mdPlainText: 'needle 在折叠章节内',
  });
  const restoreRects = installAncestorAwareClientRects(harness.win);
  const scroll = installScrollSpy(harness.win);
  try {
    const scope = appendReaderContent(harness.win);

    const heading = harness.win.document.createElement('h2');
    heading.className = 'reader-heading';
    heading.setAttribute('data-section-folded', 'true');
    const foldButton = harness.win.document.createElement('button');
    foldButton.className = 'heading-fold-btn';
    foldButton.textContent = '折叠';
    heading.appendChild(foldButton);
    scope.appendChild(heading);

    // 折叠状态下 mark 本身被 useMarkdownFolding 以 inline display:none 隐藏
    const mark = appendSearchMark(harness.win, 0, scope);
    mark.style.display = 'none';

    // 模拟 useMarkdownFolding 的委托点击：展开标题同级后续兄弟，直到同级/更高级标题
    let foldClicks = 0;
    scope.addEventListener('click', (event: Event) => {
      const clicked = event.target as Element | null;
      const button = clicked?.closest('.heading-fold-btn');
      const headingEl = button?.closest('.reader-heading');
      if (!button || !headingEl) return;
      foldClicks++;
      const level = getHeadingLevel(headingEl);
      let sibling = headingEl.nextElementSibling as HTMLElement | null;
      while (sibling) {
        const siblingLevel = getHeadingLevel(sibling);
        if (siblingLevel > 0 && siblingLevel <= level) break;
        sibling.style.display = '';
        sibling = sibling.nextElementSibling as HTMLElement | null;
      }
      headingEl.setAttribute('data-section-folded', 'false');
    });

    assert.equal(mark.getClientRects().length, 0, 'sanity：折叠中的 mark 无可见矩形');
    assert.equal(foldClicks, 0, 'sanity：选择前未点击折叠按钮');

    await harness.run(() => {
      harness.api().handleSelectSearchResult(makeMatch({ matchIndex: 0 }));
    });
    await harness.flush();

    assert.equal(foldClicks, 1, '折叠按钮必须被点击恰好一次');
    assert.equal(mark.style.display, '', '展开后 mark 的 inline display 必须被清空');
    assert.ok(mark.getClientRects().length > 0, '展开后 mark 必须获得可见矩形');
    assert.equal(heading.getAttribute('data-section-folded'), 'false', '标题折叠状态必须翻转为展开');
    assert.equal(scroll.calls.length, 1, '展开后必须滚动目标一次');
    assert.equal(scroll.calls[0], mark, '滚动的必须是展开后的 mark');
  } finally {
    scroll.restore();
    restoreRects();
    await harness.cleanup();
  }
});

test('useDocumentSearch 搜索目标轮询耗尽时触发 toast 且不滚动（B-04）', async () => {
  const harness = await renderSearchHarness(makeBook('select-poll-exhausted', 'markdown'), {
    mdPlainText: 'needle',
  });
  const scroll = installScrollSpy(harness.win);
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const toasts: string[] = [];
  const unsubscribe = subscribeToast(message => {
    toasts.push(message);
  });
  const debugMock = mock.method(console, 'debug', () => {});
  const warnMock = mock.method(console, 'warn', () => {});
  try {
    // 同章选择，但 DOM 中不存在 data-search-index=7 的 mark → 轮询必然耗尽
    await harness.run(() => {
      harness.api().handleSelectSearchResult(makeMatch({ matchIndex: 7 }));
    });
    // 5 次尝试 × 150ms 间隔 ≈ 750ms，留出余量后断言
    await new Promise(resolve => setTimeout(resolve, 900));

    assert.deepEqual(
      toasts,
      ['未找到目标位置，原文可能已变更'],
      '轮询耗尽必须只提示一次用户可见 toast',
    );
    assert.equal(debugMock.mock.callCount(), 1, '轮询耗尽必须记录一次诊断日志');
    assert.equal(scroll.calls.length, 0, '目标缺失时不得滚动任何元素');
  } finally {
    unsubscribe();
    debugMock.mock.restore();
    warnMock.mock.restore();
    scroll.restore();
    await harness.cleanup();
  }
});

test('useDocumentSearch EPUB 搜索截断状态与真实总数透传（B-05）', async () => {
  const repeatNeedle = (count: number) =>
    Array.from({ length: count }, () => 'needle').join(' ');

  // 章节级上限：2 章 × 40 处真实命中 → 每章只渲染 20 条，共 40 条
  const chapterCapBook = makeBook('search-truncate-chapter-cap', 'epub');
  const chapterCapHarness = await renderSearchHarness(chapterCapBook, {
    epubChapters: [
      {
        id: 'ch-0',
        title: '第一章',
        href: 'OEBPS/ch1.xhtml',
        htmlContent: `<p>lumen ${repeatNeedle(40)}</p>`,
        order: 0,
      },
      {
        id: 'ch-1',
        title: '第二章',
        href: 'OEBPS/ch2.xhtml',
        htmlContent: `<p>${repeatNeedle(40)}</p>`,
        order: 1,
      },
    ],
  });
  try {
    let returned: SearchMatch[] = [];
    await chapterCapHarness.run(() => {
      returned = chapterCapHarness.api().handleSearch('needle');
    });

    assert.equal(returned.length, 40, '2 章各 40 处真实命中，每章上限 20 → 共 40 条');
    assert.equal(chapterCapHarness.api().searchResults.length, 40);
    assert.equal(chapterCapHarness.api().searchTruncated, true, '有真实命中被截断时必须置位');
    assert.equal(chapterCapHarness.api().searchTotal, 80, 'searchTotal 必须是真实命中总数 80');
    assert.deepEqual(
      [...new Set(returned.map(match => match.chapterIndex))].sort((a, b) => Number(a) - Number(b)),
      [0, 1],
      '两章都必须有命中，不能被前一章挤出结果',
    );
    assert.equal(
      returned.filter(match => match.chapterIndex === 0).length,
      20,
      '第一章渲染条数必须被章节上限截到 20',
    );
    assert.equal(
      returned.filter(match => match.chapterIndex === 1).length,
      20,
      '第二章渲染条数必须被章节上限截到 20',
    );

    // 非截断查询：truncated=false，且 searchTotal 与结果数一致
    let single: SearchMatch[] = [];
    await chapterCapHarness.run(() => {
      single = chapterCapHarness.api().handleSearch('lumen');
    });
    assert.equal(single.length, 1, 'lumen 只在第一章出现一次');
    assert.equal(chapterCapHarness.api().searchTruncated, false, '未触达上限时 truncated 必须为 false');
    assert.equal(
      chapterCapHarness.api().searchTotal,
      chapterCapHarness.api().searchResults.length,
      '非截断时 searchTotal 必须等于 searchResults.length',
    );
  } finally {
    await chapterCapHarness.cleanup();
  }

  // 全书上限：4 章 × 20 处真实命中 = 80 → 只渲染前 60 条（第 4 章被全书上限饿死）
  const bookCapBook = makeBook('search-truncate-book-cap', 'epub');
  const bookCapHarness = await renderSearchHarness(bookCapBook, {
    epubChapters: makeChapters(4, index => `<p>${repeatNeedle(20)} chapter-${index}</p>`),
  });
  try {
    let returned: SearchMatch[] = [];
    await bookCapHarness.run(() => {
      returned = bookCapHarness.api().handleSearch('needle');
    });

    assert.equal(returned.length, 60, '4 章各 20 处，全书上限 60 → 只渲染 60 条');
    assert.equal(bookCapHarness.api().searchResults.length, 60);
    assert.equal(bookCapHarness.api().searchTruncated, true);
    assert.equal(bookCapHarness.api().searchTotal, 80, '真实命中总数仍是 80');
    assert.deepEqual(
      [...new Set(returned.map(match => match.chapterIndex))],
      [0, 1, 2],
      '全书上限在第 4 章前用尽，命中章节只能是 0/1/2',
    );
  } finally {
    await bookCapHarness.cleanup();
  }
});

test('C-33 同书仅进度/位置变化时 handleSearch 与 handleSelectSearchResult 引用稳定', async () => {
  const book = makeBook('search-stable-refs', 'markdown');
  const harness = await renderSearchHarness(book, { mdPlainText: 'lumen 语料' });
  try {
    const capturedSearch = harness.api().handleSearch;
    const capturedSelect = harness.api().handleSelectSearchResult;

    // 同一本书只更新进度/位置（ReaderContext 每次进度落库都会浅拷贝 currentBook）
    await harness.switchBook({ ...book, readingProgress: 55, currentLocation: '55.00' });

    assert.equal(
      harness.api().handleSearch,
      capturedSearch,
      'handleSearch 不得因 currentBook 对象身份变化而重建',
    );
    assert.equal(
      harness.api().handleSelectSearchResult,
      capturedSelect,
      'handleSelectSearchResult 不得因 currentBook 对象身份变化而重建',
    );
  } finally {
    await harness.cleanup();
  }
});
