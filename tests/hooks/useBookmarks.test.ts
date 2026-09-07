import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { BookMetadata, Bookmark } from '../../src/types/reader';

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
    rawContent: '# content',
  };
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

async function renderBookmarksHarness(initialBook: BookMetadata | null): Promise<{
  api: () => BookmarksApi;
  run: (fn: () => Promise<void>) => Promise<void>;
  switchBook: (book: BookMetadata | null) => Promise<void>;
  cleanup: () => Promise<void>;
}> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);

  const previousGlobals = {
    window: (globalThis as { window?: unknown }).window,
    document: (globalThis as { document?: unknown }).document,
    HTMLElement: (globalThis as { HTMLElement?: unknown }).HTMLElement,
    Node: (globalThis as { Node?: unknown }).Node,
    MutationObserver: (globalThis as { MutationObserver?: unknown }).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown })
      .IS_REACT_ACT_ENVIRONMENT,
    requestAnimationFrame: (globalThis as { requestAnimationFrame?: unknown })
      .requestAnimationFrame,
    cancelAnimationFrame: (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame,
    alert: (globalThis as { alert?: unknown }).alert,
  };
  (globalThis as { window: unknown }).window = dom.window;
  (globalThis as { document: unknown }).document = dom.window.document;
  (globalThis as { HTMLElement?: unknown }).HTMLElement = dom.window.HTMLElement;
  (globalThis as { Node?: unknown }).Node = dom.window.Node;
  (globalThis as { MutationObserver?: unknown }).MutationObserver = dom.window.MutationObserver;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT: unknown }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 1;
  (globalThis as { cancelAnimationFrame: unknown }).cancelAnimationFrame = () => {};
  // useBookmarks 的失败路径以裸 alert 提示；Node 环境下无原生 alert
  (globalThis as { alert?: unknown }).alert = () => {};

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { useBookmarks } = await import('../../src/hooks/useBookmarks.ts');

  let currentApi: BookmarksApi | null = null;
  const Harness = ({ book }: { book: BookMetadata | null }) => {
    const api = useBookmarks({
      currentBook: book,
      epubParseResult: null,
      currentChapterIndex: 0,
      setCurrentChapterIndex: () => {},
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
      await act(async () => {
        root.render(React.createElement(Harness, { book }));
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
  try {
    const alerts: string[] = [];
    (globalThis as { alert?: unknown }).alert = (msg: string) => alerts.push(String(msg));

    await harness.run(async () => {
      await harness.api().handleAddBookmark();
    });

    assert.equal(alerts.length, 0, '正常保存不得弹任何失败/未保存提示');
    const stored = await StorageService.getBookmarks(book.id);
    assert.equal(stored.length, 1, '书签必须已落库');
    assert.equal(stored[0].bookId, book.id);
    assert.equal(harness.api().bookmarks.length, 1, 'refetch 结果必须同步到 bookmarks 状态');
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
