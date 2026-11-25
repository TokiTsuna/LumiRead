import { createAnimationFrames } from '../helpers/animationFrames';
import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { createClockedTest } from '../helpers/async.ts';
import { before } from 'node:test';
const { test, clock } = createClockedTest();
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createPurifier } from '@/utils/sanitizeFactory';

// The purifier owns a separate DOM lifetime because each test closes its render window.
before(() => {
  createPurifier();
});
import type { ContextType } from 'react';
import type {
  BookMetadata,
  Bookmark,
  EpubChapter,
  Highlight,
  SearchMatch,
  TextSelectionData,
} from '../../src/types/reader';
import type { EpubParseResult } from '../../src/services/epubParser';
import { StorageService, WriteAbortedError } from '../../src/services/storage.ts';
import {
  clearMermaidCache,
  getCachedMermaidSvg,
  renderMermaidSvgSafe,
} from '@/services/mermaidService';
import JSZip from 'jszip';
import { createSampleEpubBlob } from '@/assets/sampleEpub';
import { libraryWriteQueue } from '@/utils/writeQueue';
import { subscribeToast } from '../../src/utils/toastBus.ts';
import { useBookmarks } from '../../src/hooks/useBookmarks.ts';
import { useDocumentSearch } from '../../src/hooks/useDocumentSearch.ts';
import { useHighlights } from '../../src/hooks/useHighlights.ts';
import { createNavigationCoordinator } from '@/controllers/navigationCoordinator';
import { useNavigationExecutor } from '@/hooks/reader/useNavigationExecutor';
import { createReaderViewportHandle } from '@/types/viewport';
import {
  MAX_WEB_EPUB_SIZE_BYTES,
  MAX_WEB_TEXT_SIZE_BYTES,
} from '../../src/contexts/ReaderContext.tsx';
import { installDomGlobals } from '../helpers/jsdom.ts';

test('48. 跨章节导航 pendingNavigation 真实 hooks：同章直滚、手动切章失效、重新搜索失效 (New Bug 5)', async () => {
  await resetDatabase();
  const book = makeNavigationBook('reader-nav-48');
  const chapters = makeNavigationChapters(4);
  const epubParseResult: EpubParseResult = { metadata: book, chapters, toc: [], blobUrls: [] };
  const harness = await renderReaderNavigationHarness(book, epubParseResult, 0);
  const scroll = installScrollSpy(harness.win);
  const restoreRects = installVisibleClientRects(harness.win);
  try {
    const doc = harness.win.document;
    const scope = doc.createElement('div');
    scope.className = 'reader-content';
    doc.body.appendChild(scope);

    const sameChapterSearchMark = doc.createElement('mark');
    sameChapterSearchMark.className = 'search-highlight';
    sameChapterSearchMark.setAttribute('data-search-index', '0');
    scope.appendChild(sameChapterSearchMark);

    const crossChapterSearchMark = doc.createElement('mark');
    crossChapterSearchMark.className = 'search-highlight';
    crossChapterSearchMark.setAttribute('data-search-index', '5');
    scope.appendChild(crossChapterSearchMark);

    const sameChapterHighlightMark = doc.createElement('mark');
    sameChapterHighlightMark.setAttribute('data-highlight-id', 'hl-same');
    scope.appendChild(sameChapterHighlightMark);

    const scrollContainer = doc.createElement('div');
    scrollContainer.id = 'reader-scroll-container';
    Object.defineProperty(scrollContainer, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(scrollContainer, 'clientHeight', { value: 500, configurable: true });
    doc.body.appendChild(scrollContainer);

    // 1) 同章直接定位：真实 useDocumentSearch/useHighlights/useBookmarks 都不得请求切章。
    await harness.run(() => {
      harness
        .search()
        .handleSelectSearchResult(makeSearchMatch({ matchIndex: 0, chapterIndex: 0 }));
    });
    await harness.flush();
    assert.deepEqual(harness.chapterChangeCalls, [], '同章搜索选择不得请求切章');
    assert.equal(scroll.calls.length, 1, '同章搜索命中必须直接滚动目标 mark');
    assert.equal(
      scroll.calls[0],
      sameChapterSearchMark,
      '滚动的必须是 data-search-index=0 的 mark',
    );

    await harness.run(() => {
      harness
        .highlights()
        .handleSelectHighlight(makeTestHighlight({ id: 'hl-same', chapterHref: chapters[0].href }));
    });
    await harness.flush();
    assert.equal(scroll.calls.length, 2, '同章高亮 mark 命中必须直接滚动一次');
    assert.equal(
      scroll.calls[1],
      sameChapterHighlightMark,
      '滚动的必须是 data-highlight-id=hl-same 的 mark',
    );
    assert.deepEqual(harness.chapterChangeCalls, [], '同章高亮不得请求切章');

    await harness.run(() => {
      harness
        .bookmarks()
        .handleSelectBookmark(
          makeTestBookmark(book.id, { chapterIndex: 0, chapterLocalPercent: 50 }),
        );
    });
    await harness.flush();
    assert.equal(
      scrollContainer.scrollTop,
      250,
      '同章书签必须按 (scrollHeight-clientHeight)*50% 滚动阅读容器',
    );
    assert.deepEqual(harness.chapterChangeCalls, [], '同章书签不得请求切章');

    // 2) 正向锚点：跨章搜索选择只登记 pending + 请求切章；目标章成为当前章后才滚动。
    scroll.calls.length = 0;
    scrollContainer.scrollTop = 0;
    await harness.run(() => {
      harness
        .search()
        .handleSelectSearchResult(makeSearchMatch({ matchIndex: 5, chapterIndex: 2 }));
    });
    assert.deepEqual(harness.chapterChangeCalls, [2], '跨章搜索必须请求切到第 3 章一次');
    assert.equal(scroll.calls.length, 0, '目标章渲染前不得提前滚动');
    await harness.switchChapter(2);
    assert.equal(scroll.calls.length, 1, '到达目标章后待执行导航必须滚动一次');
    assert.equal(scroll.calls[0], crossChapterSearchMark, '滚动的必须是目标章的跨章搜索 mark');
    await harness.switchChapter(0);
    scroll.calls.length = 0;

    // 3) 手动切章失效（搜索）：先切去第 4 章，再回到原目标第 3 章也不得补滚。
    await harness.run(() => {
      harness
        .search()
        .handleSelectSearchResult(makeSearchMatch({ matchIndex: 5, chapterIndex: 2 }));
    });
    assert.deepEqual(harness.chapterChangeCalls, [2, 2], '第二次跨章选择必须再次请求第 3 章');
    await harness.switchChapter(3);
    assert.equal(scroll.calls.length, 0, '手动切章时不得滚动旧目标');
    await harness.switchChapter(2);
    assert.equal(scroll.calls.length, 0, '手动切章必须清除 pending，到达原目标章不得补滚');
    await harness.switchChapter(0);

    // 4) 手动切章失效（高亮）：跨章选中第 2 章高亮（mark 尚未渲染），手动切到第 4 章后再到第 2 章不得补滚。
    scroll.calls.length = 0;
    await harness.run(() => {
      harness
        .highlights()
        .handleSelectHighlight(
          makeTestHighlight({ id: 'hl-cross-manual', chapterHref: chapters[1].href }),
        );
    });
    assert.deepEqual(harness.chapterChangeCalls.slice(-1), [1], '跨章高亮必须请求切到第 2 章');
    assert.equal(scroll.calls.length, 0, '跨章高亮目标章渲染前不得滚动');
    await harness.switchChapter(3);
    const lateHighlightMark = doc.createElement('mark');
    lateHighlightMark.setAttribute('data-highlight-id', 'hl-cross-manual');
    scope.appendChild(lateHighlightMark);
    await harness.switchChapter(1);
    assert.equal(scroll.calls.length, 0, '手动切章后旧的跨章高亮导航不得补滚');
    assert.ok(!scroll.calls.includes(lateHighlightMark), '迟到的目标 mark 不得被滚动');

    // 5) 手动切章失效（书签）：跨章选中第 4 章书签，手动切到第 2 章后再到第 4 章不得补滚。
    await harness.switchChapter(0);
    scrollContainer.scrollTop = 0;
    await harness.run(() => {
      harness
        .bookmarks()
        .handleSelectBookmark(
          makeTestBookmark(book.id, { chapterIndex: 3, chapterLocalPercent: 50 }),
        );
    });
    assert.deepEqual(harness.chapterChangeCalls.slice(-1), [3], '跨章书签必须请求切到第 4 章');
    await harness.switchChapter(1);
    await harness.switchChapter(3);
    assert.equal(scrollContainer.scrollTop, 0, '手动切章必须清除书签 pending，到达目标章不得补滚');

    // 6) 重新搜索失效：新搜索清除待执行跨章导航，之后到达旧目标章不得补滚。
    await harness.switchChapter(0);
    scroll.calls.length = 0;
    await harness.run(() => {
      harness
        .search()
        .handleSelectSearchResult(makeSearchMatch({ matchIndex: 5, chapterIndex: 2 }));
    });
    assert.equal(scroll.calls.length, 0, 'sanity：跨章选择在切章前不滚动');
    await harness.run(() => {
      harness.search().handleSearch('zzz-not-present');
    });
    assert.deepEqual(
      harness.search().searchResults,
      [],
      'sanity：新查询无命中（真实 handleSearch 搜索路径）',
    );
    await harness.switchChapter(2);
    assert.equal(scroll.calls.length, 0, '重新搜索后旧的跨章导航不得在到达目标章时补滚');
  } finally {
    restoreRects();
    scroll.restore();
    await harness.cleanup();
  }
});

test('57. Web 回退模式超大文件拦截：真实 handleFileLoaded 提示且不落库 (New Bug 4.5)', async () => {
  await resetDatabase();
  assert.equal(MAX_WEB_EPUB_SIZE_BYTES, 500 * 1024 * 1024);
  assert.equal(MAX_WEB_TEXT_SIZE_BYTES, 50 * 1024 * 1024);

  const harness = await renderReaderHarness();
  const toasts: string[] = [];
  const unsubscribe = subscribeToast(message => {
    toasts.push(message);
  });
  try {
    await actWrap(async () => {
      await harness.api().handleFileLoaded({
        name: 'huge.epub',
        size: 600 * 1024 * 1024,
      } as unknown as File);
    });
    assert.deepEqual(
      toasts,
      ['EPUB 文件过大（超过 500MB），无法打开'],
      '超过 500MB 的 EPUB 必须由真实 handleFileLoaded 给出明确拦截提示',
    );

    await actWrap(async () => {
      await harness.api().handleFileLoaded({
        name: 'huge.md',
        size: 60 * 1024 * 1024,
      } as unknown as File);
    });
    assert.deepEqual(
      toasts,
      ['EPUB 文件过大（超过 500MB），无法打开', '文本文件过大（超过 50MB），无法打开'],
      '超过 50MB 的文本文件必须由真实 handleFileLoaded 给出明确拦截提示',
    );

    // 拦截发生在读文件/落库之前：假 File 未实现 arrayBuffer，且不得产生任何书架记录。
    await clock.advance(50);
    assert.equal(
      (await StorageService.getAllBooks()).length,
      0,
      '超大文件被拦截后不得写入 IndexedDB（书架必须保持为空）',
    );
  } finally {
    unsubscribe();
    await harness.cleanup();
  }
});

function makeNavigationBook(id: string): BookMetadata {
  return {
    id,
    title: `导航书籍 ${id}`,
    format: 'epub',
    fileSize: 100,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
}

function makeNavigationChapters(count: number): EpubChapter[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `nav-ch-${index}`,
    title: `第${index + 1}章`,
    href: `OEBPS/nav-ch${index + 1}.xhtml`,
    htmlContent: `<p>needle chapter ${index}</p>`,
    order: index,
  }));
}

function makeSearchMatch(overrides: Partial<SearchMatch> & { matchIndex: number }): SearchMatch {
  return {
    id: `search-${overrides.matchIndex}`,
    snippet: `match ${overrides.matchIndex}`,
    rawText: 'needle',
    ...overrides,
  };
}

function makeTestHighlight(overrides: Partial<Highlight> & Pick<Highlight, 'id'>): Highlight {
  return {
    bookId: 'reader-nav-48',
    text: '导航目标文本',
    color: 'yellow',
    createdAt: 1,
    ...overrides,
  };
}

function makeTestBookmark(bookId: string, overrides: Partial<Bookmark> = {}): Bookmark {
  return {
    id: `bm-${bookId}-${Math.random().toString(36).slice(2, 8)}`,
    bookId,
    title: '书签',
    location: '0',
    createdAt: 1,
    ...overrides,
  };
}

type TestWindow = Window & typeof globalThis;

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
 * jsdom 对所有元素返回空 DOMRectList，revealFoldScope 会误判「目标被折叠隐藏」。
 * 本测试无折叠内容，统一返回一个可见矩形即可让真实 hook 的可见性判定走通。
 */
function installVisibleClientRects(win: TestWindow): () => void {
  const original = win.Element.prototype.getClientRects;
  win.Element.prototype.getClientRects = function (this: Element): DOMRectList {
    return [
      { width: 1, height: 1, x: 0, y: 0, top: 0, left: 0, right: 1, bottom: 1 } as DOMRect,
    ] as unknown as DOMRectList;
  };
  return () => {
    win.Element.prototype.getClientRects = original;
  };
}

interface ReaderNavigationHarness {
  win: TestWindow;
  search: () => ReturnType<typeof useDocumentSearch>;
  highlights: () => ReturnType<typeof useHighlights>;
  bookmarks: () => ReturnType<typeof useBookmarks>;
  chapterChangeCalls: number[];
  switchChapter: (index: number) => Promise<void>;
  run: (fn: () => void) => Promise<void>;
  flush: (ms?: number) => Promise<void>;
  cleanup: () => Promise<void>;
}

/**
 * 挂载真实的 useDocumentSearch / useHighlights / useBookmarks 三组导航 hook，
 * 共享 currentChapterIndex 与 recording 版 setCurrentChapterIndex（与阅读器一致：
 * 切章由父级 state 决定，hook 只登记请求）。pendingNavigation 全部走生产实现。
 */
async function renderReaderNavigationHarness(
  book: BookMetadata | null,
  epubParseResult: EpubParseResult | null,
  initialChapterIndex = 0,
): Promise<ReaderNavigationHarness> {
  const frames = createAnimationFrames();
  const domHandle = await installDomGlobals({ overrides: frames.overrides });
  const dom = domHandle.dom;

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;

  const chapterChangeCalls: number[] = [];
  // 稳定回调身份：父级 setState 在真实阅读器中跨渲染保持同一函数。
  function handleChapterChange(index: number): void {
    chapterChangeCalls.push(index);
  }

  let currentChapterIndex = initialChapterIndex;
  let searchApi: ReturnType<typeof useDocumentSearch> | null = null;
  let highlightsApi: ReturnType<typeof useHighlights> | null = null;
  let bookmarksApi: ReturnType<typeof useBookmarks> | null = null;
  const navigation = createNavigationCoordinator();
  const getViewport = () => {
    const el = dom.window.document.getElementById('reader-scroll-container');
    if (!el) return null;
    return createReaderViewportHandle({
      format: book?.format === 'epub' ? 'epub' : 'markdown',
      readingMode: 'scroll',
      containerRef: { current: el },
      contentRef: { current: dom.window.document.querySelector('.reader-content') },
    });
  };

  const Harness = ({ chapterIndex }: { chapterIndex: number }) => {
    const [textSelection, setTextSelection] = React.useState<TextSelectionData | null>(null);
    useNavigationExecutor({
      coordinator: navigation,
      format: book?.format === 'epub' ? 'epub' : 'markdown',
      bookId: book?.id,
      chapterIndex,
      contentReady: true,
      getViewport,
      primary: true,
    });
    searchApi = useDocumentSearch({
      currentBook: book,
      epubChapters: epubParseResult?.chapters,
      currentChapterIndex: chapterIndex,
      setCurrentChapterIndex: handleChapterChange,
      navigation,
    });
    highlightsApi = useHighlights({
      currentBook: book,
      epubParseResult,
      currentChapterIndex: chapterIndex,
      setCurrentChapterIndex: handleChapterChange,
      textSelection,
      setTextSelection,
      navigation,
    });
    bookmarksApi = useBookmarks({
      currentBook: book,
      epubParseResult,
      currentChapterIndex: chapterIndex,
      setCurrentChapterIndex: handleChapterChange,
      navigation,
      getViewport,
    });
    return React.createElement('div');
  };

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = trackReactRoot(createRoot(container));

  const render = () =>
    root.render(React.createElement(Harness, { chapterIndex: currentChapterIndex }));

  await act(async () => {
    render();
  });
  // 等待挂载时的 getHighlights/getBookmarks 初始加载完成
  await act(async () => {
    await clock.advance(20);
  });

  const flush = async (ms = 20) => {
    await act(async () => {
      await clock.advance(ms);
      frames.flush();
    });
  };

  return {
    win: dom.window as unknown as TestWindow,
    search: () => searchApi as ReturnType<typeof useDocumentSearch>,
    highlights: () => highlightsApi as ReturnType<typeof useHighlights>,
    bookmarks: () => bookmarksApi as ReturnType<typeof useBookmarks>,
    chapterChangeCalls,
    switchChapter: async index => {
      currentChapterIndex = index;
      await act(async () => {
        render();
      });
      await flush();
    },
    run: async fn => {
      await act(async () => {
        fn();
      });
    },
    flush,
    cleanup: async () => {
      await act(async () => {
        root.unmount();
      });
      // root.unmount 后统一恢复全局并 close window（C-43）。
      domHandle.restore();
    },
  };
}

async function resetDatabase(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('lumiread_database');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('database delete blocked'));
  });
}

/**
 * 渲染真实的 ReaderProvider，返回 context API 与卸载句柄。
 * persistProgress 节流核心位于 ReaderProvider 内部（pendingProgressRef +
 * 200ms 定时器 + 1500ms 强刷），通过真实渲染验证端到端行为。
 */
async function renderReaderHarness(
  environment?: Awaited<ReturnType<typeof installDomGlobals>>,
): Promise<{
  api: () => NonNullable<
    ContextType<Awaited<ReturnType<typeof getReaderContextModule>>['ReaderContext']>
  >;
  unmount: () => Promise<void>;
  cleanup: () => Promise<void>;
}> {
  const domHandle = environment ?? (await installDomGlobals());
  const dom = domHandle.dom;

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { ReaderContext, ReaderProvider } = await import('../../src/contexts/ReaderContext.tsx');

  type ReaderApi = NonNullable<ContextType<typeof ReaderContext>>;
  let currentApi: ReaderApi | null = null;
  const Harness = () => {
    const ctx = React.useContext(ReaderContext)!;
    currentApi = ctx;
    return React.createElement('div');
  };

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = trackReactRoot(createRoot(container));
  await act(async () => {
    root.render(React.createElement(ReaderProvider, null, React.createElement(Harness)));
  });
  // The initial fetch starts after the mount commits; settle it in a separate act scope.
  await act(async () => {
    await clock.advance(30);
  });

  return {
    api: () => currentApi as unknown as ReaderApi,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
    cleanup: async () => {
      await act(async () => {
        root.unmount();
      });
      // root.unmount 后统一恢复全局并 close window（C-43）。
      if (!environment) domHandle.restore();
    },
  };
}

async function getReaderContextModule() {
  return import('../../src/contexts/ReaderContext.tsx');
}

test('初始化书架的迟到快照不能复活已删除 BookMetadata', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage');
  const book: BookMetadata = {
    id: 'init-delete',
    title: 'Old',
    format: 'markdown',
    fileSize: 1,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
  await StorageService.saveBook({ ...book, rawContent: 'text' });
  const original = StorageService.getAllBooks;
  let release!: (books: BookMetadata[]) => void;
  let first = true;
  StorageService.getAllBooks = () => {
    if (!first) return original();
    first = false;
    return new Promise(resolve => {
      release = resolve;
    });
  };
  const harness = await renderReaderHarness();
  try {
    await actWrap(async () => {
      await harness.api().handleDeleteBook(book.id);
    });
    assert.deepEqual(harness.api().books, []);
    await actWrap(async () => {
      release([book]);
      await clock.advance(20);
    });
    assert.deepEqual(harness.api().books, []);
  } finally {
    release([]);
    StorageService.getAllBooks = original;
    await harness.cleanup();
  }
});

test('[M5] 进度写库失败时用户收到 toast 提示且 10s 窗口内去重（失败可见，非静默丢失）', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');

  const book: BookMetadata & { rawContent: string } = {
    id: 'book-m5-1',
    title: 'M5 Book',
    format: 'markdown',
    fileSize: 30,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    rawContent: '# M5\n\n内容',
  };
  await StorageService.saveBook(book);

  const harness = await renderReaderHarness();
  const toasts: string[] = [];
  const unsubscribe = subscribeToast(msg => toasts.push(msg));
  const origUpdateProgress = StorageService.updateProgress;
  try {
    await actWrap(async () => {
      await harness.api().loadMarkdownContent(book.rawContent, book);
    });

    // 模拟 IDB 故障：updateProgress 永久 reject
    (StorageService as any).updateProgress = async () => {
      throw new Error('simulated idb failure');
    };

    // 首次进度写（强刷阈值立即落库）→ 失败 → 必须 toast
    await actWrap(async () => {
      harness.api().persistProgress(42, '42', 0);
      await clock.advance(300);
    });
    assert.ok(
      toasts.some(m => m.includes('部分阅读数据保存失败')),
      '进度写库失败必须给出用户可感知的提示（此前仅 console.error）',
    );

    // 节流去重：10s 窗口内连续失败不再重复提示
    await actWrap(async () => {
      harness.api().persistProgress(43, '43', 0);
      await clock.advance(250);
      harness.api().persistProgress(44, '44', 0);
      await clock.advance(250);
    });
    const failToastCount = toasts.filter(m => m.includes('部分阅读数据保存失败')).length;
    assert.equal(failToastCount, 1, '10s 窗口内连续失败只应提示一次（防滚动刷屏）');

    // Storage recovery followed by a lifecycle flush must retry the latest
    // failed progress even when the user has stopped scrolling.
    StorageService.updateProgress = origUpdateProgress;
    await actWrap(async () => {
      window.dispatchEvent(new window.Event('pagehide'));
      await clock.advance(100);
    });
    assert.equal((await StorageService.getBookMeta(book.id))?.readingProgress, 44);
    await assert.rejects(libraryWriteQueue.flush(), /simulated idb failure/);
  } finally {
    (StorageService as any).updateProgress = origUpdateProgress;
    unsubscribe();
    await harness.cleanup();
  }
});

test('persistProgress 节流保留两位小数：立即写入、合并待定值与重新打开 BookMetadata', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');

  const book: BookMetadata & { rawContent: string } = {
    id: 'book-throttle-1',
    title: 'Throttle Book',
    format: 'markdown',
    fileSize: 40,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    rawContent: '# Throttle\n\n内容',
  };
  await StorageService.saveBook(book);

  const harness = await renderReaderHarness();
  try {
    // 通过真实入口设置 currentBook（loadMarkdownContent 同步解析并 setCurrentBook）
    for (let i = 0; i < 50 && harness.api().books.length === 0; i++) {
      await actWrap(async () => {
        await clock.advance(20);
      });
    }
    assert.ok(harness.api().books.length > 0, 'sanity：初始书架必须已装载');
    await actWrap(async () => {
      const loaded = await harness.api().loadMarkdownContent(book.rawContent, book);
      assert.equal(loaded, true, 'sanity：Markdown 加载必须成功');
    });
    assert.equal(harness.api().currentBook?.id, book.id);

    // 首次调用：距上次实际保存（初始 0）超过 1500ms 强刷阈值 → 立即落库
    await actWrap(async () => {
      harness.api().persistProgress(10.1234, '10', 0);
      await clock.advance(120);
    });
    let meta = await StorageService.getBookMeta(book.id);
    assert.equal(meta?.readingProgress, 10.12, '超过强刷阈值的首次调用必须立即落库并保留两位小数');
    assert.equal(harness.api().currentBook?.readingProgress, 10.12);
    assert.equal(harness.api().books.find(item => item.id === book.id)?.readingProgress, 10.12);
    assert.equal(meta?.currentLocation, '10');

    // 节流窗口内连续调用：中间值不得落库，最终只写入最新值一次
    await actWrap(async () => {
      harness.api().persistProgress(20.9876, '20', 0);
      harness.api().persistProgress(30.4567, '30', 0);
      await clock.advance(80); // 200ms 定时器尚未到期
    });
    meta = await StorageService.getBookMeta(book.id);
    assert.equal(meta?.readingProgress, 10.12, '节流窗口内（定时器未到期）不得写入中间进度值');

    await actWrap(async () => {
      await clock.advance(350); // 定时器到期 + 串行写完成
    });
    meta = await StorageService.getBookMeta(book.id);
    assert.equal(
      meta?.readingProgress,
      30.46,
      '节流窗口结束后必须只落一次最新值（20 被 30 覆盖合并）',
    );
    assert.equal(meta?.currentLocation, '30', 'currentLocation 必须随最新值同步');
    assert.equal(harness.api().currentBook?.readingProgress, 30.46);
    assert.equal(harness.api().books.find(item => item.id === book.id)?.readingProgress, 30.46);

    await actWrap(async () => {
      harness.api().setCurrentBook(null);
    });
    await actWrap(async () => {
      await harness.api().handleSelectBook(book.id);
    });
    assert.equal(harness.api().currentBook?.readingProgress, 30.46, '重开书籍必须恢复小数进度');
  } finally {
    await harness.cleanup();
  }
});

/** 在 React act 内执行可能触发状态更新的异步操作。 */
async function actWrap(fn: () => Promise<void>): Promise<void> {
  const React = (await import('react')).default;
  await React.act(async () => {
    await fn();
  });
}

test('flushPendingProgress：卸载（页面关闭语义）时待定进度立即落 IndexedDB', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const { serializedWriteQueue } = await import('../../src/utils/writeQueue.ts');

  const book: BookMetadata & { rawContent: string } = {
    id: 'book-flush-1',
    title: 'Flush Book',
    format: 'markdown',
    fileSize: 30,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    rawContent: '# Flush\n\n内容',
  };
  await StorageService.saveBook(book);

  const harness = await renderReaderHarness();
  try {
    await actWrap(async () => {
      await harness.api().loadMarkdownContent(book.rawContent, book);
    });

    // 首次立即落库，让后续调用进入 200ms 节流定时器分支
    await actWrap(async () => {
      harness.api().persistProgress(15, '15', 0);
      await clock.advance(120);
    });
    assert.equal((await StorageService.getBookMeta(book.id))?.readingProgress, 15);

    // 新进度落在定时器窗口内（尚未落库）
    await actWrap(async () => {
      harness.api().persistProgress(55, '55', 1);
      await clock.advance(50);
    });
    assert.equal(
      (await StorageService.getBookMeta(book.id))?.readingProgress,
      15,
      'sanity：卸载前新进度仍在定时器窗口内未落库',
    );

    // 卸载触发 cleanup 中的 flushPendingProgress（pagehide/beforeunload 同一语义）
    await harness.unmount();
    await serializedWriteQueue.flush();
    await clock.advance(50);

    const meta = await StorageService.getBookMeta(book.id);
    assert.equal(
      meta?.readingProgress,
      55,
      'flushPendingProgress 必须把待定进度立即写入 IndexedDB，不得丢失',
    );
    assert.equal(meta?.currentLocation, '55');
    assert.equal(meta?.currentChapterIndex, 1);
  } finally {
    await harness.cleanup();
  }
});

test('20 MiB BookData 的 IndexedDB 写先中止，libraryWriteQueue 才启动下一笔任务', async t => {
  await resetDatabase();
  const zip = await JSZip.loadAsync(await (await createSampleEpubBlob()).arrayBuffer());
  const mib = 1024 * 1024;
  zip.file('unused-padding.bin', new Uint8Array(20 * mib - 512 * 1024), { compression: 'STORE' });
  const bytes = await zip.generateAsync({ type: 'arraybuffer' });
  assert.ok(bytes.byteLength > 19 * mib && bytes.byteLength <= 20 * mib);
  const harness = await renderReaderHarness();
  const order: string[] = [];
  let target: IDBTransaction | undefined;
  let hold = true;
  let notifyWrite!: () => void;
  const written = new Promise<void>(resolve => {
    notifyWrite = resolve;
  });
  const transaction = IDBDatabase.prototype.transaction;
  const abort = IDBTransaction.prototype.abort;
  const put = IDBObjectStore.prototype.put;
  t.mock.method(
    IDBDatabase.prototype,
    'transaction',
    function (this: IDBDatabase, ...args: Parameters<typeof transaction>) {
      const tx = transaction.apply(this, args);
      if (!target && tx.mode === 'readwrite' && tx.objectStoreNames.contains('books')) {
        target = tx;
        const keepAlive = () => {
          if (hold) tx.objectStore('books').getKey('__timeout_probe__').onsuccess = keepAlive;
        };
        keepAlive();
      }
      return tx;
    },
  );
  t.mock.method(
    IDBObjectStore.prototype,
    'put',
    function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
      const request = put.apply(this, args);
      if (this.transaction === target && this.name === 'books')
        request.addEventListener('success', notifyWrite);
      return request;
    },
  );
  t.mock.method(IDBTransaction.prototype, 'abort', function (this: IDBTransaction) {
    if (this === target) order.push('abort');
    return abort.call(this);
  });

  let opening = Promise.resolve();
  try {
    await actWrap(async () => {
      opening = harness.api().handleFileLoaded(new File([bytes], 'slow.epub'));
      await Promise.race([
        written,
        opening.then(() => {
          throw new Error('BookData write never started');
        }),
      ]);
    });
    const next = libraryWriteQueue.run(async () => {
      order.push('next');
    });
    const aborted = libraryWriteQueue.flush().catch((error: unknown) => error);
    await actWrap(async () => {
      await clock.advance(30_000);
      assert.deepEqual(order, [], '30s 默认超时不能释放大书的顺序锁');
      await clock.advance(5_000);
      await Promise.all([opening, next]);
    });
    assert.deepEqual(order, ['abort', 'next']);
    const error = await aborted;
    assert.ok(error instanceof WriteAbortedError);
    assert.equal(error.timeoutMs, 35_000);
    assert.equal(await StorageService.hasBook(harness.api().currentBook!.id), false);
  } finally {
    hold = false;
    try {
      target?.abort();
    } catch {
      /* 事务已被超时取消。 */
    }
    await actWrap(async () => {
      await opening;
    });
    await libraryWriteQueue.flush().catch(() => {});
    await harness.cleanup();
  }
});

test('pagehide 同步暂存尚未提交的 BookMetadata 进度，重新初始化后恢复并确认', async t => {
  await resetDatabase();
  const { serializedWriteQueue } = await import('../../src/utils/writeQueue');
  const book: BookMetadata = {
    id: 'progress-recovery',
    title: 'Recovered',
    format: 'txt',
    fileSize: 7,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 5,
  };
  await StorageService.saveBook({ ...book, rawContent: 'content' });
  const env = await installDomGlobals();
  const harness = await renderReaderHarness(env);
  const storageKey = `lumiread:pending-progress:${book.id}`;
  const original = StorageService.updateProgress;
  const failingWrite = t.mock.method(StorageService, 'updateProgress', async () => {
    throw new Error('page closed before IndexedDB commit');
  });
  try {
    await actWrap(async () => {
      // 同一事件内提交会话并写进度：不等待 React 提交或 useEffect。
      harness.api().setCurrentBook(book);
      harness.api().persistProgress(62.5, '62.5', 0);
      env.window.dispatchEvent(new env.window.Event('pagehide'));
      assert.equal(
        JSON.parse(env.window.localStorage.getItem(storageKey) ?? 'null')?.progress,
        62.5,
      );
    });
    await harness.unmount();
    await serializedWriteQueue.flush().catch(() => {});
    assert.equal((await StorageService.getBookMeta(book.id))?.readingProgress, 5);
    failingWrite.mock.restore();
    const restarted = await renderReaderHarness(env);
    try {
      await actWrap(() => restarted.api().handleSelectBook(book.id));
      assert.equal(restarted.api().currentBook?.readingProgress, 62.5);
      assert.equal(restarted.api().currentBook?.currentLocation, '62.5');
      assert.equal((await StorageService.getBookMeta(book.id))?.readingProgress, 62.5);
      assert.equal(env.window.localStorage.getItem(storageKey), null);
    } finally {
      await restarted.cleanup();
    }
  } finally {
    await harness.cleanup();
    await serializedWriteQueue.flush().catch(() => {});
    StorageService.updateProgress = original;
    env.restore();
  }
});

test('删除当前书丢弃已入队和暂存的进度，不让迟到写入越过墓碑', async t => {
  await resetDatabase();
  const book: BookMetadata = {
    id: 'delete-pending-progress',
    title: 'Delete progress',
    format: 'txt',
    fileSize: 7,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
  await StorageService.saveBook({ ...book, rawContent: 'content' });
  const harness = await renderReaderHarness();
  const writeProgress = t.mock.method(StorageService, 'updateProgress');
  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  const blocker = libraryWriteQueue.run(() => gate);
  let deletion: Promise<boolean> | undefined;
  try {
    await actWrap(async () => {
      await harness.api().loadMarkdownContent('content', book);
      harness.api().persistProgress(42, '42', 0);
      window.dispatchEvent(new window.Event('pagehide'));
      assert.equal(StorageService.getPendingProgress(book.id).length, 1);
      deletion = harness.api().handleDeleteBook(book.id);
      harness.api().persistProgress(55, '55', 0);
      assert.deepEqual(StorageService.getPendingProgress(book.id), []);
      release();
      assert.equal(await deletion, true);
    });
    assert.equal(writeProgress.mock.callCount(), 0);
    assert.equal(await StorageService.getBookMeta(book.id), undefined);
    assert.equal(harness.api().currentBook, null);
    assert.equal(harness.api().mdParseResult, null);
  } finally {
    release();
    await blocker;
    await deletion;
    await harness.cleanup();
  }
});

test('[B-21] 相同进度/位置/章节重复写入不产生新的 currentBook/books 引用，动作身份稳定', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');

  const book: BookMetadata & { rawContent: string } = {
    id: 'book-b21-ref-1',
    title: 'B21 Reference Book',
    format: 'markdown',
    fileSize: 40,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    rawContent: '# B21\n\n内容',
  };
  await StorageService.saveBook(book);

  const harness = await renderReaderHarness();
  try {
    // 先等待初始书架装载，再比较打开后的引用变化。
    for (let i = 0; i < 50 && harness.api().books.length === 0; i++) {
      await actWrap(async () => {
        await clock.advance(20);
      });
    }
    assert.ok(harness.api().books.length > 0, 'sanity：初始书架必须已装载');

    await actWrap(async () => {
      await harness.api().loadMarkdownContent(book.rawContent, book);
    });

    const persistProgressBefore = harness.api().persistProgress;
    const selectTocItemBefore = harness.api().selectTocItem;
    const handleDeleteBookBefore = harness.api().handleDeleteBook;

    // 首次写入：0 → 10，进度/位置/章节真正变化，会重建 currentBook/books。
    await actWrap(async () => {
      harness.api().persistProgress(10, '10', 0);
      await clock.advance(150);
    });
    assert.equal(harness.api().currentBook?.readingProgress, 10);
    assert.equal(harness.api().currentBook?.currentLocation, '10');

    const currentBookAfterFirstWrite = harness.api().currentBook;
    const booksAfterFirstWrite = harness.api().books;

    // B-21：值未变的进度写入不得重建对象引用；动作身份跨进度落库保持稳定。
    assert.equal(
      harness.api().persistProgress,
      persistProgressBefore,
      'persistProgress 必须从 ref 读取当前书，身份不得随进度落库变化',
    );
    assert.equal(
      harness.api().selectTocItem,
      selectTocItemBefore,
      'selectTocItem 必须只依赖派生 primitive，身份不得随进度落库变化',
    );
    assert.equal(
      harness.api().handleDeleteBook,
      handleDeleteBookBefore,
      'handleDeleteBook 必须通过 ref 读取书架列表，身份不得随进度落库变化',
    );

    // 相同进度/位置/章节再次落库（第二次调用走 200ms 节流定时器）
    await actWrap(async () => {
      harness.api().persistProgress(10, '10', 0);
      await clock.advance(350);
    });
    assert.equal(
      harness.api().currentBook,
      currentBookAfterFirstWrite,
      '相同进度/位置/章节写入不得产生新的 currentBook 引用（全树重渲染源）',
    );
    assert.equal(
      harness.api().books,
      booksAfterFirstWrite,
      '相同进度/位置/章节写入不得产生新的 books 数组引用',
    );

    // 落库语义不变：值虽然相同，节流窗口到期后仍会写 IndexedDB。
    assert.equal(
      (await StorageService.getBookMeta(book.id))?.readingProgress,
      10,
      '同值进度仍必须完成落库（引用短路不得跳过写库）',
    );

    // 对照：进度真正变化时仍必须更新 state 引用。
    await actWrap(async () => {
      harness.api().persistProgress(20, '20', 0);
      await clock.advance(350);
    });
    assert.notEqual(
      harness.api().currentBook,
      currentBookAfterFirstWrite,
      '进度真正变化时必须重建 currentBook（进度显示/恢复依赖它）',
    );
    assert.equal(harness.api().currentBook?.readingProgress, 20);
  } finally {
    await harness.cleanup();
  }
});

test('libraryWriteQueue 阻塞期间连续 persistProgress 只排队一笔合并排空并落库最新进度', async t => {
  await resetDatabase();
  const book: BookMetadata & { rawContent: string } = {
    id: 'progress-coalesce',
    title: 'Coalesce Book',
    format: 'txt',
    fileSize: 12,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    rawContent: 'coalesce text',
  };
  await StorageService.saveBook(book);
  const harness = await renderReaderHarness();
  const queueRun = t.mock.method(libraryWriteQueue, 'run');
  const updateProgress = t.mock.method(StorageService, 'updateProgress');
  let releaseBlocker!: () => void;
  const blockerGate = new Promise<void>(resolve => {
    releaseBlocker = resolve;
  });
  const blocker = libraryWriteQueue.run(() => blockerGate);
  queueRun.mock.resetCalls();
  try {
    await actWrap(async () => {
      await harness.api().loadMarkdownContent(book.rawContent, book);
      // 模拟 >1500ms 后连续滚动 10 帧：写队列阻塞期间应合并为单次排空任务。
      for (let i = 1; i <= 10; i++) {
        harness.api().persistProgress(i * 5, String(i * 5), 0);
      }
    });
    assert.equal(
      queueRun.mock.callCount(),
      1,
      '同一本书在途排空期间高频滚动只允许向 libraryWriteQueue 入队 1 笔任务',
    );

    releaseBlocker();
    await actWrap(async () => {
      await blocker;
      await libraryWriteQueue.flushBarrier();
    });
    assert.equal(updateProgress.mock.callCount(), 1, '排空任务执行时只写一次最新快照');
    assert.equal((await StorageService.getBookMeta(book.id))?.readingProgress, 50);

    // 验证写入执行中途到达的新进度不会绕过 200ms 防抖，而是结算后重排并落库。
    let releaseSlowWrite!: () => void;
    let slowWriteStarted!: () => void;
    const slowStarted = new Promise<void>(resolve => {
      slowWriteStarted = resolve;
    });
    const slowGate = new Promise<void>(resolve => {
      releaseSlowWrite = resolve;
    });
    const origUpdate = StorageService.updateProgress;
    let intercepted = false;
    t.mock.method(
      StorageService,
      'updateProgress',
      async (
        id: string,
        progress: number,
        location?: string,
        chapterIndex?: number,
        options?: Parameters<typeof StorageService.updateProgress>[4],
      ) => {
        if (!intercepted) {
          intercepted = true;
          slowWriteStarted();
          await slowGate;
        }
        return origUpdate(id, progress, location, chapterIndex, options);
      },
    );

    await actWrap(async () => {
      await clock.advance(1600);
      queueRun.mock.resetCalls();
      harness.api().persistProgress(60, '60', 0);
      await slowStarted;
      harness.api().persistProgress(75, '75', 0);
      harness.api().persistProgress(85, '85', 0);
      assert.equal(queueRun.mock.callCount(), 1, '事务执行期间的新快照不得立即二次入队');
      releaseSlowWrite();
      await libraryWriteQueue.flushBarrier();
    });
    assert.equal((await StorageService.getBookMeta(book.id))?.readingProgress, 60);
    await actWrap(async () => {
      await clock.advance(250);
      await libraryWriteQueue.flushBarrier();
    });
    assert.equal((await StorageService.getBookMeta(book.id))?.readingProgress, 85);
  } finally {
    releaseBlocker();
    await blocker;
    await harness.cleanup();
  }
});

test('删除无关书籍保留当前书 Mermaid 缓存，resetReaderSession（回到书架）释放 Mermaid 缓存', async () => {
  await resetDatabase();
  clearMermaidCache();
  const bookA: BookMetadata & { rawContent: string } = {
    id: 'mermaid-keep-a',
    title: 'Active MD',
    format: 'markdown',
    fileSize: 20,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    rawContent: '# Active',
  };
  const bookB: BookMetadata & { rawContent: string } = {
    id: 'mermaid-delete-b',
    title: 'Other MD',
    format: 'markdown',
    fileSize: 20,
    addedAt: 900,
    lastReadAt: 900,
    readingProgress: 0,
    rawContent: '# Other',
  };
  await StorageService.saveBook(bookA);
  await StorageService.saveBook(bookB);
  const harness = await renderReaderHarness();
  const code = 'graph TD; Active-->Cached;';
  try {
    await actWrap(async () => {
      await harness.api().loadMarkdownContent(bookA.rawContent, bookA);
    });
    const rendered = await renderMermaidSvgSafe(code, 'light', {
      renderFn: async () => ({ svg: '<svg id="active-book"><g/></svg>' }),
    });
    assert.equal(rendered.success, true, rendered.error);
    assert.ok(getCachedMermaidSvg(code, 'light'), 'sanity：当前书 Mermaid 缓存已写入');

    await actWrap(async () => {
      assert.equal(await harness.api().handleDeleteBook(bookB.id), true);
    });
    assert.ok(
      getCachedMermaidSvg(code, 'light'),
      '删除书架上的无关书籍不得清空当前在读 Markdown 的 Mermaid 缓存',
    );

    await actWrap(async () => {
      harness.api().resetReaderSession();
    });
    assert.equal(harness.api().currentBook, null);
    assert.equal(harness.api().mdParseResult, null);
    assert.equal(
      getCachedMermaidSvg(code, 'light'),
      null,
      '回到书架（resetReaderSession）必须释放 Mermaid 缓存',
    );
  } finally {
    clearMermaidCache();
    await harness.cleanup();
  }
});
