import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { BookMetadata, Highlight, TextSelectionData } from '../../src/types/reader';

interface HighlightsApi {
  highlights: Highlight[];
  setHighlights: (h: Highlight[]) => void;
  handleAddHighlight: (
    color: Highlight['color'],
    note?: string,
    selectionOverride?: TextSelectionData | null,
  ) => Promise<boolean>;
  handleDeleteHighlight: (id: string) => Promise<void>;
  handleSelectHighlight: (hl: Highlight) => void;
  handleExportHighlights: () => boolean;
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

function makeSelection(text: string): TextSelectionData {
  return {
    text,
    rect: { top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 } as DOMRect,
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

async function renderHighlightsHarness(initialBook: BookMetadata | null): Promise<{
  api: () => HighlightsApi;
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
  // useHighlights 的重复添加/失败路径以裸 alert 提示；Node 环境下无原生 alert
  (globalThis as { alert?: unknown }).alert = () => {};

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { useHighlights } = await import('../../src/hooks/useHighlights.ts');

  let currentApi: HighlightsApi | null = null;
  const Harness = ({ book }: { book: BookMetadata | null }) => {
    const [textSelection, setTextSelection] = React.useState<TextSelectionData | null>(null);
    const api = useHighlights({
      currentBook: book,
      epubParseResult: null,
      currentChapterIndex: 0,
      setCurrentChapterIndex: () => {},
      textSelection,
      setTextSelection,
    });
    currentApi = api;
    return React.createElement('div');
  };

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = createRoot(container);
  let currentBookState = initialBook;
  await act(async () => {
    root.render(React.createElement(Harness, { book: initialBook }));
  });
  // 允许挂载时的 getHighlights 加载 effect 完成
  await act(async () => {
    await sleep(20);
  });

  return {
    api: () => currentApi as unknown as HighlightsApi,
    /** 在 React act 内执行会触发状态更新的异步回调。 */
    run: async (fn: () => Promise<void>) => {
      await act(async () => {
        await fn();
      });
    },
    switchBook: async book => {
      currentBookState = book;
      await act(async () => {
        root.render(React.createElement(Harness, { book: currentBookState }));
      });
      await act(async () => {
        await sleep(20);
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

test('同书进度更新保留高亮列表，切书后清空旧书高亮', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const book = makeBook('hl-progress-stability');
  await StorageService.saveBook(book);
  const harness = await renderHighlightsHarness(book);
  try {
    await harness.run(async () => {
      await harness.api().handleAddHighlight('yellow', undefined, makeSelection('保留划线'));
    });
    const loaded = harness.api().highlights;
    assert.equal(loaded.length, 1);
    await harness.switchBook({ ...book, readingProgress: 50 });
    assert.equal(harness.api().highlights, loaded, '进度更新不能清空或重新加载高亮');
    await harness.switchBook(null);
    assert.deepEqual(harness.api().highlights, []);
  } finally {
    await harness.cleanup();
  }
});

test('handleAddHighlight 的写经 serializedWriteQueue 串行：被先入队任务阻塞直至其完成（H1 回归锚点）', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const { serializedWriteQueue } = await import('../../src/utils/writeQueue.ts');

  const book = makeBook('hl-queue-add-book');
  await StorageService.saveBook(book);

  const harness = await renderHighlightsHarness(book);
  try {
    let slowDone = false;
    // 模拟整书保存/删书级联等已在队列中的慢写任务
    serializedWriteQueue.run(async () => {
      await sleep(80);
      slowDone = true;
    });

    let addPromise: Promise<boolean> | undefined;
    let midCheck: Highlight[] | undefined;
    await harness.run(async () => {
      addPromise = harness.api().handleAddHighlight('yellow', undefined, makeSelection('串行写入'));
      // 慢任务尚未完成：hook 的写必须仍被阻塞在队列尾部
      await sleep(30);
      midCheck = await StorageService.getHighlights(book.id);
    });

    assert.equal(slowDone, false, 'sanity：慢任务仍在执行');
    assert.equal(
      midCheck!.length,
      0,
      '高亮写必须排在先入队的写任务之后执行（共用 serializedWriteQueue）',
    );

    let result: boolean | undefined;
    await harness.run(async () => {
      result = await addPromise!;
    });
    assert.equal(result, true, '添加必须最终成功');
    assert.equal(slowDone, true, 'sanity：慢任务已完成');

    const stored = await StorageService.getHighlights(book.id);
    assert.equal(stored.length, 1, '高亮必须已落库');
    assert.equal(stored[0].text, '串行写入');
    assert.equal(stored[0].color, 'yellow');
    assert.equal(
      harness.api().highlights.length,
      1,
      '添加成功后 refetch 结果必须同步到 highlights 状态',
    );
  } finally {
    await harness.cleanup();
  }
});

test('handleDeleteHighlight 的写经 serializedWriteQueue 串行并移除高亮', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const { serializedWriteQueue } = await import('../../src/utils/writeQueue.ts');

  const book = makeBook('hl-queue-delete-book');
  await StorageService.saveBook(book);

  const harness = await renderHighlightsHarness(book);
  try {
    let added = false;
    await harness.run(async () => {
      added = await harness.api().handleAddHighlight('green', undefined, makeSelection('待删除'));
    });
    assert.equal(added, true);
    const stored = await StorageService.getHighlights(book.id);
    assert.equal(stored.length, 1);

    let slowDone = false;
    serializedWriteQueue.run(async () => {
      await sleep(60);
      slowDone = true;
    });

    let deletePromise: Promise<void> | undefined;
    let midCheck: Highlight[] | undefined;
    await harness.run(async () => {
      deletePromise = harness.api().handleDeleteHighlight(stored[0].id);
      await sleep(20);
      midCheck = await StorageService.getHighlights(book.id);
    });
    assert.equal(slowDone, false, 'sanity：慢任务仍在执行');
    assert.equal(
      midCheck!.length,
      1,
      '删除写必须排在先入队的写任务之后（共用 serializedWriteQueue）',
    );

    await harness.run(async () => {
      await deletePromise!;
    });
    assert.equal((await StorageService.getHighlights(book.id)).length, 0, '删除必须最终落库');
    assert.equal(harness.api().highlights.length, 0, '删除后 highlights 状态必须同步移除');
  } finally {
    await harness.cleanup();
  }
});

test('in-flight 重复添加相同高亮被拦截：第二次返回 false 且库中仅一条', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');

  const book = makeBook('hl-dup-book');
  await StorageService.saveBook(book);

  const harness = await renderHighlightsHarness(book);
  try {
    // 并发两次完全相同的添加（同文本/targetId/occurrence/颜色），不等待第一次完成
    let first: boolean | undefined;
    let second: boolean | undefined;
    await harness.run(async () => {
      const p1 = harness.api().handleAddHighlight('blue', undefined, makeSelection('重复语料'));
      const p2 = harness.api().handleAddHighlight('blue', undefined, makeSelection('重复语料'));
      [first, second] = await Promise.all([p1, p2]);
    });

    assert.equal(first, true, '第一次添加必须成功');
    assert.equal(second, false, 'in-flight 的完全重复添加必须被拦截');

    const stored = await StorageService.getHighlights(book.id);
    assert.equal(stored.length, 1, '库中必须只有一条高亮');
    assert.equal(harness.api().highlights.length, 1);
  } finally {
    await harness.cleanup();
  }
});

test('无选区或纯空白选区时 handleAddHighlight 返回 false 且不落库', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');

  const book = makeBook('hl-empty-book');
  await StorageService.saveBook(book);

  const harness = await renderHighlightsHarness(book);
  try {
    let noSelection = false;
    let blankSelection = false;
    await harness.run(async () => {
      noSelection = await harness.api().handleAddHighlight('yellow', undefined, null);
      blankSelection = await harness
        .api()
        .handleAddHighlight('yellow', undefined, makeSelection('   '));
    });

    assert.equal(noSelection, false, '无选区必须返回 false');
    assert.equal(blankSelection, false, '纯空白文本必须返回 false');
    assert.equal((await StorageService.getHighlights(book.id)).length, 0, '任何情况都不得落库');
  } finally {
    await harness.cleanup();
  }
});

test('book guard：添加写完成前切换书籍，旧书高亮照常落库但新书状态不被污染', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const { serializedWriteQueue } = await import('../../src/utils/writeQueue.ts');

  const bookA = makeBook('hl-guard-book-a');
  const bookB = makeBook('hl-guard-book-b');
  await StorageService.saveBook(bookA);
  await StorageService.saveBook(bookB);

  const harness = await renderHighlightsHarness(bookA);
  try {
    let slowDone = false;
    serializedWriteQueue.run(async () => {
      await sleep(60);
      slowDone = true;
    });

    let addPromise: Promise<boolean> | undefined;
    await harness.run(async () => {
      addPromise = harness.api().handleAddHighlight('pink', undefined, makeSelection('旧书语料'));
      // 写进行中切换到书 B（触发 book guard 的 book_switched 分支）
      await harness.switchBook(bookB);
    });

    let result: boolean | undefined;
    await harness.run(async () => {
      // await 同时等待队列中的写完成与 add 的全部微任务延续（含 setTextSelection）
      result = await addPromise!;
    });
    assert.equal(result, true, '旧书的写本身必须成功落库');
    assert.equal(slowDone, true);
    assert.equal((await StorageService.getHighlights(bookA.id)).length, 1, '书 A 的高亮必须已写入');
    assert.equal((await StorageService.getHighlights(bookB.id)).length, 0, '书 B 不得有任何高亮');
    assert.equal(
      harness.api().highlights.length,
      0,
      '切书后 highlights 状态不得被旧书的 refetch 结果污染（book_switched guard）',
    );
  } finally {
    await harness.cleanup();
  }
});

test('书籍已删时 handleAddHighlight 返回未保存并提示，不误报成功', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');

  const book = makeBook('hl-deleted-book');
  await StorageService.saveBook(book);

  const harness = await renderHighlightsHarness(book);
  try {
    // 模拟用户已删书（孤儿防御拦截写入），但界面仍在途的划词保存。
    await StorageService.deleteBook(book.id);

    // 提示通道已从 alert 迁移到全局 toastBus（第五轮审计第 11 项）
    const toasts: string[] = [];
    const { subscribeToast } = await import('../../src/utils/toastBus.ts');
    const unsubscribeToast = subscribeToast(msg => toasts.push(msg));

    let result: boolean | undefined;
    try {
      await harness.run(async () => {
        result = await harness
          .api()
          .handleAddHighlight('yellow', undefined, makeSelection('删书后的语料'));
      });
    } finally {
      unsubscribeToast();
    }

    assert.equal(result, false, '书籍不存在时添加路径必须返回“未保存”语义');
    assert.ok(
      toasts.some(a => a.includes('不存在')),
      '调用侧必须提示书籍不存在未保存，而非静默或报成功',
    );
    assert.equal((await StorageService.getHighlights(book.id)).length, 0, '高亮不得落库');
    assert.equal(harness.api().highlights.length, 0, '未保存的写入不得进入 highlights 状态');
  } finally {
    await harness.cleanup();
  }
});
