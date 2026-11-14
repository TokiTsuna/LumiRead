import 'fake-indexeddb/auto';
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/jsdom.ts';
import type { BookMetadata, Bookmark, EpubChapter } from '../../src/types/reader';
import type { EpubParseResult } from '../../src/services/epubParser';

interface BookmarksApi {
  bookmarks: Bookmark[];
  handleAddBookmark: () => Promise<void>;
  handleDeleteBookmark: (id: string) => Promise<void>;
  handleSelectBookmark: (bm: Bookmark) => void;
}

function makeBook(id: string): BookMetadata {
  return {
    id,
    title: `Book ${id}`,
    format: 'markdown',
    fileSize: 100,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
}

function makeEpubBook(id: string): BookMetadata {
  return {
    id,
    title: `EPUB ${id}`,
    format: 'epub',
    fileSize: 100,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
}

function makeChapter(index: number, title: string, htmlLength: number): EpubChapter {
  return {
    id: `chapter-${index}`,
    title,
    href: `OEBPS/chapter-${index}.xhtml`,
    htmlContent: 'x'.repeat(htmlLength),
    order: index,
  };
}

function makeParseResult(book: BookMetadata, chapters: EpubChapter[]): EpubParseResult {
  return { metadata: book, chapters, toc: [], blobUrls: [] };
}

function makeBookmark(bookId: string, overrides: Partial<Bookmark> = {}): Bookmark {
  return {
    id: `bm-${bookId}-${Math.random().toString(36).slice(2, 8)}`,
    bookId,
    title: '书签',
    location: '0',
    createdAt: 1,
    ...overrides,
  };
}

/**
 * 挂载真实的 #reader-scroll-container。jsdom 默认 scrollHeight/clientHeight 为 0，
 * pollAndScrollContainer 会判定容器不可用并重试到耗尽，因此必须先定义尺寸。
 */
function attachScrollContainer(scrollHeight = 1000, clientHeight = 500): HTMLElement {
  const container = document.createElement('div');
  container.id = 'reader-scroll-container';
  Object.defineProperty(container, 'scrollHeight', { value: scrollHeight, configurable: true });
  Object.defineProperty(container, 'clientHeight', { value: clientHeight, configurable: true });
  document.body.appendChild(container);
  return container;
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function resetDatabase(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('lumiread_database');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('database delete blocked'));
  });
}

interface BookmarksHarnessOptions {
  epubParseResult?: EpubParseResult | null;
  currentChapterIndex?: number;
  onChapterChange?: (index: number) => void;
  setReadingProgress?: (progress: number) => void;
}

async function renderBookmarksHarness(
  initialBook: BookMetadata | null,
  options: BookmarksHarnessOptions = {},
): Promise<{
  api: () => BookmarksApi;
  run: (fn: () => Promise<void>) => Promise<void>;
  switchBook: (book: BookMetadata | null) => Promise<void>;
  switchChapter: (index: number) => Promise<void>;
  cleanup: () => Promise<void>;
}> {
  const domHandle = await installDomGlobals();
  const dom = domHandle.dom;

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { useBookmarks } = await import('../../src/hooks/useBookmarks.ts');

  const epubParseResult = options.epubParseResult ?? null;
  const onChapterChange = options.onChapterChange;
  const setReadingProgress = options.setReadingProgress;

  // 稳定的回调身份：C-33 回归断言同书仅阅读进度变化时 hook 回调引用不变，
  // harness 若每次 render 新建函数会污染被测依赖，故在此只创建一次。
  function handleChapterChange(index: number): void {
    onChapterChange?.(index);
  }
  function handleReadingProgress(progress: number): void {
    setReadingProgress?.(progress);
  }

  let renderedBook: BookMetadata | null = initialBook;
  let renderedChapterIndex = options.currentChapterIndex ?? 0;

  let currentApi: BookmarksApi | null = null;
  const Harness = ({ book }: { book: BookMetadata | null }) => {
    const api = useBookmarks({
      currentBook: book,
      epubParseResult,
      currentChapterIndex: renderedChapterIndex,
      setCurrentChapterIndex: handleChapterChange,
      setReadingProgress: setReadingProgress ? handleReadingProgress : undefined,
    });
    currentApi = api as unknown as BookmarksApi;
    return React.createElement('div');
  };

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(Harness, { book: initialBook }));
  });
  // 允许挂载时的 getBookmarks 加载 effect 完成
  await act(async () => {
    await sleep(20);
  });

  return {
    api: () => currentApi as unknown as BookmarksApi,
    switchBook: async book => {
      renderedBook = book;
      await act(async () => {
        root.render(React.createElement(Harness, { book }));
      });
    },
    /** 模拟父组件把 setCurrentChapterIndex 落到父级 state：以新章节号重渲染。 */
    switchChapter: async index => {
      renderedChapterIndex = index;
      await act(async () => {
        root.render(React.createElement(Harness, { book: renderedBook }));
      });
    },
    /** 在 React act 内执行会触发状态更新的异步回调。 */
    run: async (fn: () => Promise<void>) => {
      await act(async () => {
        await fn();
      });
    },
    cleanup: async () => {
      await act(async () => {
        root.unmount();
      });
      // root.unmount 后统一恢复全局并 close window（C-59）。
      domHandle.restore();
    },
  };
}

test('同书进度更新保留书签列表，切书后清空旧书书签', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const book = makeBook('bm-progress-stability');
  await StorageService.saveBook(book);
  const harness = await renderBookmarksHarness(book);
  try {
    await harness.run(async () => {
      await harness.api().handleAddBookmark();
    });
    const loaded = harness.api().bookmarks;
    assert.equal(loaded.length, 1);
    await harness.switchBook({ ...book, readingProgress: 50 });
    assert.equal(harness.api().bookmarks, loaded, '进度更新不能清空或重新加载书签');
    await harness.switchBook(null);
    assert.deepEqual(harness.api().bookmarks, []);
  } finally {
    await harness.cleanup();
  }
});

test('handleAddBookmark 正常保存书签并同步状态（不报失败）', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');

  const book = makeBook('bm-add-book');
  await StorageService.saveBook(book);

  const harness = await renderBookmarksHarness(book);
  const toasts: string[] = [];
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const unsubscribeToast = subscribeToast(message => toasts.push(message));
  try {
    await harness.run(async () => {
      await harness.api().handleAddBookmark();
    });

    assert.deepEqual(
      toasts.filter(message => message.includes('失败') || message.includes('未保存')),
      [],
      '正常保存不得弹任何失败/未保存提示',
    );
    assert.ok(toasts.includes('已添加书签'), '正常保存必须提示已添加书签');
    const stored = await StorageService.getBookmarks(book.id);
    assert.equal(stored.length, 1, '书签必须已落库');
    assert.equal(stored[0].bookId, book.id);
    assert.equal(harness.api().bookmarks.length, 1, 'refetch 结果必须同步到 bookmarks 状态');
  } finally {
    unsubscribeToast();
    await harness.cleanup();
  }
});

for (const format of ['markdown', 'epub'] as const) {
  test(`${format} 分页模式保存不同位置的 Bookmark，并能恢复横向位置`, async () => {
    await resetDatabase();
    const { StorageService } = await import('../../src/services/storage.ts');
    const book = format === 'epub' ? makeEpubBook('bm-pages') : makeBook('bm-pages');
    await StorageService.saveBook(book);
    const harness = await renderBookmarksHarness(book, {
      epubParseResult:
        format === 'epub' ? makeParseResult(book, [makeChapter(0, '第一章', 1000)]) : null,
    });
    try {
      const container = attachScrollContainer(600, 600);
      container.dataset.readingMode = 'paginated';
      Object.defineProperties(container, {
        scrollWidth: { value: 2400 },
        clientWidth: { value: 800 },
      });
      container.scrollLeft = 400;
      await harness.run(() => harness.api().handleAddBookmark());
      container.scrollLeft = 1200;
      await harness.run(() => harness.api().handleAddBookmark());
      const bookmarks = harness.api().bookmarks;
      assert.equal(bookmarks.length, 2, '不同分页位置不得误报书签已存在');
      assert.deepEqual(
        bookmarks.map(bookmark => Number(bookmark.location)).sort((a, b) => a - b),
        [25, 75],
      );
      for (const bookmark of bookmarks) {
        container.scrollLeft = 0;
        await harness.run(async () => {
          harness.api().handleSelectBookmark(bookmark);
        });
        assert.equal(container.scrollLeft, bookmark.location === '25' ? 400 : 1200);
      }
    } finally {
      await harness.cleanup();
    }
  });
}

test('saveBookmark 抛错时提示保存书签失败，且不落库、不进入状态', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');

  const book = makeBook('bm-save-failure');
  await StorageService.saveBook(book);

  const harness = await renderBookmarksHarness(book);
  const toasts: string[] = [];
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const unsubscribeToast = subscribeToast(message => toasts.push(message));
  const consoleError = mock.method(console, 'error', () => {});
  const saveBookmark = mock.method(StorageService, 'saveBookmark', async () => {
    throw new Error('disk full');
  });
  try {
    await harness.run(async () => {
      await harness.api().handleAddBookmark();
    });

    assert.deepEqual(
      toasts.filter(message => message.includes('失败')),
      ['保存书签失败，请稍后重试'],
      '写库抛错必须提示保存书签失败，而不是静默或误报成功',
    );
    assert.equal((await StorageService.getBookmarks(book.id)).length, 0, '写库失败不得落库');
    assert.equal(harness.api().bookmarks.length, 0, '写库失败不得进入书签状态');
  } finally {
    saveBookmark.mock.restore();
    consoleError.mock.restore();
    unsubscribeToast();
    await harness.cleanup();
  }
});

test('deleteBookmark 抛错时提示删除书签失败，且库中记录保留', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');

  const book = makeBook('bm-delete-failure');
  await StorageService.saveBook(book);

  const harness = await renderBookmarksHarness(book);
  try {
    await harness.run(async () => {
      await harness.api().handleAddBookmark();
    });
    const stored = await StorageService.getBookmarks(book.id);
    assert.equal(stored.length, 1, 'sanity：删除前必须先有一条书签');

    const toasts: string[] = [];
    const { subscribeToast } = await import('../../src/utils/toastBus.ts');
    const unsubscribeToast = subscribeToast(message => toasts.push(message));
    const consoleError = mock.method(console, 'error', () => {});
    const deleteBookmark = mock.method(StorageService, 'deleteBookmark', async () => {
      throw new Error('idb delete failed');
    });
    try {
      await harness.run(async () => {
        await harness.api().handleDeleteBookmark(stored[0].id);
      });

      assert.deepEqual(
        toasts.filter(message => message.includes('失败')),
        ['删除书签失败，请稍后重试'],
        '删除抛错必须提示删除书签失败',
      );
      assert.equal(
        (await StorageService.getBookmarks(book.id)).length,
        1,
        '删除失败时库中记录必须保留',
      );
      assert.equal(harness.api().bookmarks.length, 1, '删除失败不得把书签从状态中移除');
    } finally {
      deleteBookmark.mock.restore();
      consoleError.mock.restore();
      unsubscribeToast();
    }
  } finally {
    await harness.cleanup();
  }
});

test('书籍已删时 handleAddBookmark 返回未保存并提示，不误报成功', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');

  const book = makeBook('bm-deleted-book');
  await StorageService.saveBook(book);

  const harness = await renderBookmarksHarness(book);
  try {
    // 模拟用户已删书（孤儿防御拦截写入），但界面仍在途的添加书签。
    await StorageService.deleteBook(book.id);

    // 提示通道已从 alert 迁移到全局 toastBus（第五轮审计第 11 项）
    const toasts: string[] = [];
    const { subscribeToast } = await import('../../src/utils/toastBus.ts');
    const unsubscribeToast = subscribeToast(msg => toasts.push(msg));

    try {
      await harness.run(async () => {
        await harness.api().handleAddBookmark();
      });
    } finally {
      unsubscribeToast();
    }

    assert.ok(
      toasts.some(a => a.includes('不存在')),
      '调用侧必须提示书籍不存在未保存，而非静默或报成功',
    );
    assert.equal((await StorageService.getBookmarks(book.id)).length, 0, '书签不得落库');
    assert.equal(harness.api().bookmarks.length, 0, '未保存的写入不得进入 bookmarks 状态');
  } finally {
    await harness.cleanup();
  }
});

test('B-45 EPUB 书签优先按 chapterIndex + chapterLocalPercent 精确定位', async () => {
  await resetDatabase();
  const book = makeEpubBook('bm-epub-exact');
  const chapters = [
    makeChapter(0, '第一章', 1000),
    makeChapter(1, '第二章', 1000),
    makeChapter(2, '第三章', 1000),
  ];
  const chapterChanges: number[] = [];
  const harness = await renderBookmarksHarness(book, {
    epubParseResult: makeParseResult(book, chapters),
    currentChapterIndex: 0,
    onChapterChange: index => chapterChanges.push(index),
  });
  try {
    const scrollEl = attachScrollContainer();
    await harness.run(async () => {
      harness
        .api()
        .handleSelectBookmark(
          makeBookmark(book.id, { location: '50', chapterIndex: 1, chapterLocalPercent: 50 }),
        );
      await Promise.resolve();
    });

    assert.deepEqual(chapterChanges, [1], '跨章定位必须且只能请求一次章节切换');

    await harness.switchChapter(1);
    await harness.run(async () => {
      await Promise.resolve();
    });
    assert.equal(scrollEl.scrollTop, 250, '章节内 50% 必须滚动到 (1000-500)*0.5');
  } finally {
    await harness.cleanup();
  }
});

test('B-45 chapterIndex 越界时 EPUB 书签按 chapterTitle 回退定位', async () => {
  await resetDatabase();
  const book = makeEpubBook('bm-epub-title-fallback');
  const chapters = [
    makeChapter(0, '第一章', 1000),
    makeChapter(1, '第二章', 1000),
    makeChapter(2, '第三章', 1000),
  ];
  const chapterChanges: number[] = [];
  const harness = await renderBookmarksHarness(book, {
    epubParseResult: makeParseResult(book, chapters),
    currentChapterIndex: 0,
    onChapterChange: index => chapterChanges.push(index),
  });
  try {
    const scrollEl = attachScrollContainer();
    await harness.run(async () => {
      harness.api().handleSelectBookmark(
        makeBookmark(book.id, {
          location: '50',
          chapterIndex: 99,
          chapterTitle: '第二章',
          chapterLocalPercent: 25,
        }),
      );
      await Promise.resolve();
    });

    assert.deepEqual(chapterChanges, [1], 'chapterIndex 越界后必须按章节标题回退到第二章');

    await harness.switchChapter(1);
    await harness.run(async () => {
      await Promise.resolve();
    });
    // 标题回退使用书签自己的 chapterLocalPercent(25%)，而非 location('50') 的加权反解。
    assert.equal(scrollEl.scrollTop, 125, '章节内 25% 必须滚动到 (1000-500)*0.25');
  } finally {
    await harness.cleanup();
  }
});

test('C-05 章节长度极端的 EPUB 书签用加权 percent 还原原章节（误差 < 1%）', async () => {
  await resetDatabase();
  const book = makeEpubBook('bm-epub-weighted');
  const chapterLengths = [10, 5000, 20];
  const chapters = [
    makeChapter(0, '第一章', chapterLengths[0]),
    makeChapter(1, '第二章', chapterLengths[1]),
    makeChapter(2, '第三章', chapterLengths[2]),
  ];
  const chapterChanges: number[] = [];
  const harness = await renderBookmarksHarness(book, {
    epubParseResult: makeParseResult(book, chapters),
    currentChapterIndex: 0,
    onChapterChange: index => chapterChanges.push(index),
  });
  try {
    const scrollEl = attachScrollContainer();
    const { computeProgress } = await import('../../src/utils/readerNavigation.ts');
    // 第 2 章（index 1）章节内 50% 的真实加权进度；等分公式会得到恰好 50。
    const fakeContainer = {
      scrollHeight: 1000,
      clientHeight: 500,
      scrollTop: 250,
    } as unknown as HTMLElement;
    const { currentProgress: weightedPercent } = computeProgress(
      'epub',
      fakeContainer,
      3,
      1,
      chapterLengths,
    );
    assert.ok(weightedPercent < 50, '加权进度必须体现超长第 2 章，不能退化为等分公式的 50');

    await harness.run(async () => {
      // 没有 chapterIndex/chapterTitle，只能走 Priority 3 的加权反解。
      harness
        .api()
        .handleSelectBookmark(makeBookmark(book.id, { location: String(weightedPercent) }));
      await Promise.resolve();
    });

    assert.deepEqual(chapterChanges, [1], '加权 percent 必须还原出原 chapterIndex 1');

    await harness.switchChapter(1);
    await harness.run(async () => {
      await Promise.resolve();
    });
    assert.ok(
      Math.abs(scrollEl.scrollTop - 250) <= 10,
      `还原出的章节内比例应接近 50%（实际 scrollTop=${scrollEl.scrollTop}）`,
    );
  } finally {
    await harness.cleanup();
  }
});

test('C-05 加权反解按真实章节长度还原，而非等分公式', async () => {
  await resetDatabase();
  const book = makeEpubBook('bm-epub-weighted-short');
  const chapterLengths = [10, 5000, 20];
  const chapters = [
    makeChapter(0, '第一章', chapterLengths[0]),
    makeChapter(1, '第二章', chapterLengths[1]),
    makeChapter(2, '第三章', chapterLengths[2]),
  ];
  const chapterChanges: number[] = [];
  const harness = await renderBookmarksHarness(book, {
    epubParseResult: makeParseResult(book, chapters),
    currentChapterIndex: 0,
    onChapterChange: index => chapterChanges.push(index),
  });
  try {
    const scrollEl = attachScrollContainer();
    const { computeProgress } = await import('../../src/utils/readerNavigation.ts');
    // 极短的第 1 章（10 字符）内 90%：加权进度约 0.18%，等分公式会误判到章节内 0.5%。
    const fakeContainer = {
      scrollHeight: 1000,
      clientHeight: 500,
      scrollTop: 450,
    } as unknown as HTMLElement;
    const { currentProgress: weightedPercent } = computeProgress(
      'epub',
      fakeContainer,
      3,
      0,
      chapterLengths,
    );

    await harness.run(async () => {
      harness
        .api()
        .handleSelectBookmark(makeBookmark(book.id, { location: String(weightedPercent) }));
      await Promise.resolve();
    });

    assert.deepEqual(chapterChanges, [], '同章定位不得请求章节切换');
    assert.ok(
      Math.abs(scrollEl.scrollTop - 450) <= 10,
      `加权反解应还原章节内 90%（实际 scrollTop=${scrollEl.scrollTop}），等分公式会落在约 2.7`,
    );
  } finally {
    await harness.cleanup();
  }
});

test('B-45 Markdown 书签选择写回 readingProgress 并按百分比滚动', async () => {
  await resetDatabase();
  const book = makeBook('bm-markdown-select');
  const progressUpdates: number[] = [];
  const harness = await renderBookmarksHarness(book, {
    setReadingProgress: progress => progressUpdates.push(progress),
  });
  try {
    const scrollEl = attachScrollContainer();
    await harness.run(async () => {
      harness.api().handleSelectBookmark(makeBookmark(book.id, { location: '40' }));
      await Promise.resolve();
    });

    assert.deepEqual(progressUpdates, [40], 'Markdown 选择书签必须把阅读进度写回 40%');
    assert.equal(scrollEl.scrollTop, 200, '阅读进度 40% 必须滚动到 (1000-500)*0.4');
  } finally {
    await harness.cleanup();
  }
});

test('C-04 并发添加同一位置书签只落库一条并提示已有书签', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');

  const book = makeBook('bm-concurrent-duplicate');
  await StorageService.saveBook(book);

  const harness = await renderBookmarksHarness(book);
  const toasts: string[] = [];
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const unsubscribeToast = subscribeToast(message => toasts.push(message));
  try {
    await harness.run(async () => {
      // 同一 act 内连续触发两次（不等待第一次落库），模拟快速双击。
      const first = harness.api().handleAddBookmark();
      const second = harness.api().handleAddBookmark();
      await Promise.all([first, second]);
    });

    assert.equal(
      toasts.filter(message => message === '已添加书签').length,
      1,
      '只有真正落库的那一次可以提示已添加',
    );
    assert.equal(
      toasts.filter(message => message === '当前位置已有书签').length,
      1,
      '在途重复添加必须提示当前位置已有书签',
    );
    assert.equal(
      (await StorageService.getBookmarks(book.id)).length,
      1,
      '并发重复添加不得落库第二条书签',
    );
    assert.equal(harness.api().bookmarks.length, 1, '书签状态也必须只有一条');
  } finally {
    unsubscribeToast();
    await harness.cleanup();
  }
});

test('C-04 连续添加同一位置书签不重复落库并提示已有书签', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');

  const book = makeBook('bm-consecutive-duplicate');
  await StorageService.saveBook(book);

  const harness = await renderBookmarksHarness(book);
  const toasts: string[] = [];
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const unsubscribeToast = subscribeToast(message => toasts.push(message));
  try {
    await harness.run(async () => {
      await harness.api().handleAddBookmark();
    });
    assert.equal((await StorageService.getBookmarks(book.id)).length, 1, '首次添加必须落库');

    await harness.run(async () => {
      await harness.api().handleAddBookmark();
    });

    assert.equal(
      toasts.filter(message => message === '当前位置已有书签').length,
      1,
      '已记录的书签必须拦住同位置再次添加',
    );
    assert.equal((await StorageService.getBookmarks(book.id)).length, 1, '不得落库第二条书签');
    assert.equal(harness.api().bookmarks.length, 1, '书签状态也必须只有一条');
  } finally {
    unsubscribeToast();
    await harness.cleanup();
  }
});

test('C-33 同书仅 readingProgress 变化时书签回调引用保持稳定', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');

  const book = makeBook('bm-callback-stability');
  await StorageService.saveBook(book);

  // 捕获回调前不添加任何书签：避免列表状态变化本身导致回调重建。
  const harness = await renderBookmarksHarness(book);
  try {
    const before = harness.api();
    const captured = {
      add: before.handleAddBookmark,
      remove: before.handleDeleteBookmark,
      select: before.handleSelectBookmark,
    };

    await harness.switchBook({ ...book, readingProgress: 50 });

    const after = harness.api();
    assert.equal(after.handleAddBookmark, captured.add, '仅阅读进度变化不得重建 handleAddBookmark');
    assert.equal(
      after.handleDeleteBookmark,
      captured.remove,
      '仅阅读进度变化不得重建 handleDeleteBookmark',
    );
    assert.equal(
      after.handleSelectBookmark,
      captured.select,
      '仅阅读进度变化不得重建 handleSelectBookmark',
    );
  } finally {
    await harness.cleanup();
  }
});

test('C-20 删除书签成功后给出可见反馈', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const book = makeBook('bm-delete-toast');
  await StorageService.saveBook(book);
  const bookmark = makeBookmark(book.id);
  await StorageService.saveBookmark(bookmark);

  const harness = await renderBookmarksHarness(book);
  try {
    const toasts: string[] = [];
    const { subscribeToast } = await import('../../src/utils/toastBus.ts');
    const unsubscribeToast = subscribeToast(message => toasts.push(message));
    try {
      await harness.run(async () => {
        await harness.api().handleDeleteBookmark(bookmark.id);
      });
    } finally {
      unsubscribeToast();
    }

    assert.deepEqual(toasts, ['已删除书签'], '成功删除必须提示一次');
    assert.equal(
      (await StorageService.getBookmarks(book.id)).some(item => item.id === bookmark.id),
      false,
    );
  } finally {
    await harness.cleanup();
  }
});

test('EPUB 书签进度按纯文本权重计算，忽略 50KB 内联 SVG 并与滚动进度同口径', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const { clearEpubPlainTextCache } = await import('../../src/utils/htmlUtils.ts');
  clearEpubPlainTextCache();

  const book = makeEpubBook('bm-epub-svg-weight');
  await StorageService.saveBook(book);
  const bigSvg = `<svg>${'<rect width="10" height="10"/>'.repeat(2000)}</svg>`;
  const chapters: EpubChapter[] = [
    {
      id: 'ch-1',
      title: '第一章',
      href: 'ch-1.xhtml',
      htmlContent: `${bigSvg}<p>${'字'.repeat(10)}</p>`,
      order: 0,
    },
    {
      id: 'ch-2',
      title: '第二章',
      href: 'ch-2.xhtml',
      htmlContent: `<p>${'字'.repeat(1000)}</p>`,
      order: 1,
    },
  ];

  const harness = await renderBookmarksHarness(book, {
    epubParseResult: makeParseResult(book, chapters),
    currentChapterIndex: 1,
  });
  try {
    const container = attachScrollContainer(1000, 500);
    container.scrollTop = 0;
    await harness.run(async () => {
      await harness.api().handleAddBookmark();
    });
    assert.equal(harness.api().bookmarks.length, 1);
    const savedProgress = Number(harness.api().bookmarks[0].location);
    assert.ok(
      Math.abs(savedProgress - (10 / 1010) * 100) < 0.01,
      `第 2 章起点书签进度应约 0.99%（非 >95%），实际 ${savedProgress}`,
    );
  } finally {
    await harness.cleanup();
  }
});
