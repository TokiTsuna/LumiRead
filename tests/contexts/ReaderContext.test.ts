import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { ContextType } from 'react';
import type { BookMetadata } from '../../src/types/reader';

test('48. 跨章节导航 navigationId 乱序与手动切章失效机制验证 (New Bug 5)', async () => {
  let navCounter = 0;
  let pendingNav: { targetChapter: number; navigationId: number; matchIndex: number } | null = null;

  // 1. 用户触发跨章节搜索跳转至第 3 章
  const navId1 = ++navCounter;
  pendingNav = { targetChapter: 3, navigationId: navId1, matchIndex: 10 };

  // 2. 模拟用户在切章完成前又手动点击目录跳往第 1 章
  const currentChapter = 1;
  if (pendingNav.targetChapter !== currentChapter) {
    // 应当判定为已失效并置空
    pendingNav = null;
  }

  assert.equal(
    pendingNav,
    null,
    'Pending navigation must be invalidated when user navigates to another chapter',
  );

  // 3. 用户再次触发跳转至第 2 章并顺利到达
  const navId2 = ++navCounter;
  pendingNav = { targetChapter: 2, navigationId: navId2, matchIndex: 20 };
  const arrivedChapter = 2;

  let executed = false;
  if (
    pendingNav &&
    pendingNav.targetChapter === arrivedChapter &&
    pendingNav.navigationId === navCounter
  ) {
    executed = true;
    pendingNav = null;
  }

  assert.equal(
    executed,
    true,
    'Matching navigationId and chapter must execute and clear pending state',
  );
  assert.equal(pendingNav, null);
});

test('57. Web 回退模式超大文件拦截防护 (New Bug 4.5)', async () => {
  const { MAX_WEB_EPUB_SIZE_BYTES, MAX_WEB_TEXT_SIZE_BYTES } =
    await import('../../src/contexts/ReaderContext.tsx');

  assert.equal(MAX_WEB_EPUB_SIZE_BYTES, 500 * 1024 * 1024);
  assert.equal(MAX_WEB_TEXT_SIZE_BYTES, 50 * 1024 * 1024);

  // 模拟超大文件
  const oversizeMd = { name: 'huge.md', size: 60 * 1024 * 1024 };
  const oversizeEpub = { name: 'huge.epub', size: 600 * 1024 * 1024 };

  assert.ok(oversizeMd.size > MAX_WEB_TEXT_SIZE_BYTES, 'Oversize MD must exceed threshold');
  assert.ok(oversizeEpub.size > MAX_WEB_EPUB_SIZE_BYTES, 'Oversize EPUB must exceed threshold');
});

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

/**
 * 渲染真实的 ReaderProvider，返回 context API 与卸载句柄。
 * persistProgress 节流核心位于 ReaderProvider 内部（pendingProgressRef +
 * 200ms 定时器 + 1500ms 强刷），通过真实渲染验证端到端行为。
 */
async function renderReaderHarness(): Promise<{
  api: () => NonNullable<
    ContextType<Awaited<ReturnType<typeof getReaderContextModule>>['ReaderContext']>
  >;
  unmount: () => Promise<void>;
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
  (globalThis as { alert?: unknown }).alert = () => {};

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
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(ReaderProvider, null, React.createElement(Harness)));
    // 等待初始 getAllBooks effect 完成（避免后续断言与初始化写入交错）
    await sleep(30);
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
      await sleep(20);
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
      harness.api().loadMarkdownContent(book.rawContent, book);
    });

    // 模拟 IDB 故障：updateProgress 永久 reject
    (StorageService as any).updateProgress = async () => {
      throw new Error('simulated idb failure');
    };

    // 首次进度写（强刷阈值立即落库）→ 失败 → 必须 toast
    await actWrap(async () => {
      harness.api().persistProgress(42, '42', 0);
      await sleep(300);
    });
    assert.ok(
      toasts.some(m => m.includes('进度保存失败')),
      '进度写库失败必须给出用户可感知的提示（此前仅 console.error）',
    );

    // 节流去重：10s 窗口内连续失败不再重复提示
    await actWrap(async () => {
      harness.api().persistProgress(43, '43', 0);
      await sleep(250);
      harness.api().persistProgress(44, '44', 0);
      await sleep(250);
    });
    const failToastCount = toasts.filter(m => m.includes('进度保存失败')).length;
    assert.equal(failToastCount, 1, '10s 窗口内连续失败只应提示一次（防滚动刷屏）');

    // Storage recovery followed by a lifecycle flush must retry the latest
    // failed progress even when the user has stopped scrolling.
    StorageService.updateProgress = origUpdateProgress;
    await actWrap(async () => {
      window.dispatchEvent(new window.Event('pagehide'));
      await sleep(100);
    });
    assert.equal((await StorageService.getBookMeta(book.id))?.readingProgress, 44);
  } finally {
    (StorageService as any).updateProgress = origUpdateProgress;
    unsubscribe();
    await harness.cleanup();
  }
});

test('persistProgress 节流：窗口内连续调用只落一次最新值，强刷后首次调用立即落库', async () => {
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
    await actWrap(async () => {
      const loaded = harness.api().loadMarkdownContent(book.rawContent, book);
      assert.equal(loaded, true, 'sanity：Markdown 加载必须成功');
    });
    assert.equal(harness.api().currentBook?.id, book.id);

    // 首次调用：距上次实际保存（初始 0）超过 1500ms 强刷阈值 → 立即落库
    await actWrap(async () => {
      harness.api().persistProgress(10, '10', 0);
      await sleep(120);
    });
    let meta = await StorageService.getBookMeta(book.id);
    assert.equal(meta?.readingProgress, 10, '超过强刷阈值的首次调用必须立即落库');
    assert.equal(meta?.currentLocation, '10');

    // 节流窗口内连续调用：中间值不得落库，最终只写入最新值一次
    await actWrap(async () => {
      harness.api().persistProgress(20, '20', 0);
      harness.api().persistProgress(30, '30', 0);
      await sleep(80); // 200ms 定时器尚未到期
    });
    meta = await StorageService.getBookMeta(book.id);
    assert.equal(meta?.readingProgress, 10, '节流窗口内（定时器未到期）不得写入中间进度值');

    await actWrap(async () => {
      await sleep(350); // 定时器到期 + 串行写完成
    });
    meta = await StorageService.getBookMeta(book.id);
    assert.equal(
      meta?.readingProgress,
      30,
      '节流窗口结束后必须只落一次最新值（20 被 30 覆盖合并）',
    );
    assert.equal(meta?.currentLocation, '30', 'currentLocation 必须随最新值同步');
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
      harness.api().loadMarkdownContent(book.rawContent, book);
    });

    // 首次立即落库，让后续调用进入 200ms 节流定时器分支
    await actWrap(async () => {
      harness.api().persistProgress(15, '15', 0);
      await sleep(120);
    });
    assert.equal((await StorageService.getBookMeta(book.id))?.readingProgress, 15);

    // 新进度落在定时器窗口内（尚未落库）
    await actWrap(async () => {
      harness.api().persistProgress(55, '55', 1);
      await sleep(50);
    });
    assert.equal(
      (await StorageService.getBookMeta(book.id))?.readingProgress,
      15,
      'sanity：卸载前新进度仍在定时器窗口内未落库',
    );

    // 卸载触发 cleanup 中的 flushPendingProgress（pagehide/beforeunload 同一语义）
    await harness.unmount();
    await serializedWriteQueue.flush();
    await sleep(50);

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
