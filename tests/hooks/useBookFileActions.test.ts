import test from 'node:test';
import assert from 'node:assert/strict';
import { BookData, BookMetadata } from '../../src/types/reader';
import { applyBookMetaProgress, buildBookToSave } from '../../src/hooks/useBookFileActions';

function makeFullBook(overrides: Partial<BookData> = {}): BookData {
  return {
    id: 'book-select',
    title: 'Select Book',
    format: 'markdown',
    fileSize: 100,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 10,
    currentLocation: '10',
    currentChapterIndex: 0,
    rawContent: '# Select',
    ...overrides,
  };
}

function makeMeta(overrides: Partial<BookMetadata> = {}): BookMetadata {
  return {
    id: 'book-select',
    title: 'Select Book',
    format: 'markdown',
    fileSize: 100,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 10,
    ...overrides,
  };
}

test('[M26] 原生对话框选中文件但加载失败时不再弹出第二个选择框，对话框自身失败才回退 Web 选择框', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);

  const previousGlobals = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    HTMLElement: (globalThis as any).HTMLElement,
    Node: (globalThis as any).Node,
    MutationObserver: (globalThis as any).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
  };
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useBookFileActions } = await import('../../src/hooks/useBookFileActions.ts');
    const { subscribeToast } = await import('../../src/utils/toastBus.ts');

    // 记录隐藏文件选择框是否被点击（= 弹出 Web 选择框）
    const fakeInput = {
      click: () => {
        (fakeInput as any).clickCount++;
      },
      clickCount: 0,
    };
    const noop = () => {};
    const noopSet = () => {};

    function makeOptions(flushBehavior: 'ok' | 'throw') {
      return {
        flushPendingProgress:
          flushBehavior === 'ok'
            ? async () => {}
            : async () => {
                throw new Error('simulated load failure');
              },
        enqueueBookSave: async () => {},
        loadMarkdownContent: () => true,
        loadEpubBlob: async () => null,
        loadSeqRef: { current: 0 },
        deletedBookIdsRef: { current: new Set<string>() },
        currentBookRef: { current: null },
        activeBlobUrlsRef: { current: [] as string[] },
        pendingProgressRef: { current: null },
        hiddenFileInputRef: { current: fakeInput as unknown as HTMLInputElement },
        setBooks: noopSet,
        setCurrentBook: noopSet,
        setMdParseResult: noopSet,
        setEpubParseResult: noopSet,
        setToc: noopSet,
        setActiveTocId: noopSet,
        setCurrentChapterIndex: noopSet,
        setPendingAnchor: noopSet,
        setIsLoading: noopSet,
        maxWebEpubSizeBytes: 500 * 1024 * 1024,
        maxWebTextSizeBytes: 50 * 1024 * 1024,
      } as any;
    }

    const harnesses: Array<{
      api: () => ReturnType<typeof useBookFileActions>;
      unmount: () => Promise<void>;
    }> = [];
    const renderHarness = (options: ReturnType<typeof makeOptions>) => {
      let api: ReturnType<typeof useBookFileActions> | null = null;
      const Harness = () => {
        api = useBookFileActions(options);
        return null;
      };
      const container = dom.window.document.createElement('div');
      dom.window.document.body.appendChild(container);
      const root = createRoot(container);
      return {
        api: () => api!,
        mount: async () => {
          await act(async () => {
            root.render(React.createElement(Harness));
          });
        },
        unmount: async () => {
          await act(async () => {
            root.unmount();
          });
        },
      };
    };

    const toasts: string[] = [];
    const unsubscribe = subscribeToast(msg => toasts.push(msg));

    // 场景 1：对话框成功返回 payload，但加载（openFilePayload 内的 flush）抛错。
    // 期望：不弹第二个选择框（click 不触发），只提示一次打开失败。
    (dom.window as any).electronAPI = {
      openNativeFileDialog: async () => ({
        name: 'bad.md',
        content: '# broken',
        isBinary: false,
      }),
    };
    const h1 = renderHarness(makeOptions('throw'));
    await h1.mount();
    await act(async () => {
      await h1.api().handleOpenFilePicker();
    });
    assert.equal(
      fakeInput.clickCount,
      0,
      '文件已选中但加载失败时不得回退弹出第二个 Web 文件选择框',
    );
    assert.ok(
      toasts.some(m => m.includes('打开文件失败')),
      '加载失败必须给出用户可感知的错误提示',
    );
    await h1.unmount();

    // 场景 2：对话框自身抛错 → 回退 Web 选择框
    (dom.window as any).electronAPI = {
      openNativeFileDialog: async () => {
        throw new Error('dialog unavailable');
      },
    };
    const h2 = renderHarness(makeOptions('ok'));
    await h2.mount();
    await act(async () => {
      await h2.api().handleOpenFilePicker();
    });
    assert.equal(fakeInput.clickCount, 1, '原生对话框自身失败时必须回退到 Web 文件选择框');
    await h2.unmount();

    // 场景 3：用户取消（对话框返回 null）→ 不弹选择框、不报错
    (dom.window as any).electronAPI = { openNativeFileDialog: async () => null };
    const h3 = renderHarness(makeOptions('ok'));
    await h3.mount();
    await act(async () => {
      await h3.api().handleOpenFilePicker();
    });
    assert.equal(fakeInput.clickCount, 1, '用户取消选择时不得回退弹出第二个选择框');
    await h3.unmount();

    // 场景 4：非 Electron 环境 → Web 选择框
    delete (dom.window as any).electronAPI;
    const h4 = renderHarness(makeOptions('ok'));
    await h4.mount();
    await act(async () => {
      await h4.api().handleOpenFilePicker();
    });
    assert.equal(fakeInput.clickCount, 2, '非 Electron 环境必须走 Web 文件选择框');
    await h4.unmount();

    unsubscribe();
    void harnesses;
  } finally {
    for (const [key, value] of Object.entries(previousGlobals)) {
      if (value === undefined) {
        delete (globalThis as any)[key];
      } else {
        (globalThis as any)[key] = value;
      }
    }
  }
});

test('applyBookMetaProgress 以 bookMeta 的最新进度覆盖 books 中的旧进度', () => {
  const fullBook = makeFullBook();
  const meta = makeMeta({
    readingProgress: 90,
    currentLocation: '90',
    currentChapterIndex: 3,
    lastReadAt: 9999,
  });

  const merged = applyBookMetaProgress(fullBook, meta);

  assert.equal(merged.readingProgress, 90, '进度以 bookMeta 为准');
  assert.equal(merged.currentLocation, '90');
  assert.equal(merged.currentChapterIndex, 3);
  assert.equal(merged.lastReadAt, 9999, 'lastReadAt 以 bookMeta 为准');
  assert.equal(merged.rawContent, '# Select', 'books 大字段内容保留');
  assert.notEqual(merged, fullBook, '必须返回副本而非原地修改');
  // 输入不可变：books 记录保持旧值
  assert.equal(fullBook.readingProgress, 10);
  assert.equal(fullBook.lastReadAt, 1000);
});

test('applyBookMetaProgress 在 bookMeta 缺失可选进度字段时保留 books 旧值', () => {
  const fullBook = makeFullBook({ currentLocation: '12', currentChapterIndex: 1 });
  const meta = makeMeta({ readingProgress: 40, lastReadAt: 2000 });

  const merged = applyBookMetaProgress(fullBook, meta);

  assert.equal(merged.readingProgress, 40);
  assert.equal(merged.currentLocation, '12', 'bookMeta 未记录位置时保留 books 旧位置');
  assert.equal(merged.currentChapterIndex, 1);
});

test('applyBookMetaProgress 在 bookMeta 缺失时原样返回 books 记录', () => {
  const fullBook = makeFullBook();
  assert.equal(applyBookMetaProgress(fullBook, undefined), fullBook);
});

test('buildBookToSave 合并 liveBook 与 pendingProgress 且不修改已交给 setCurrentBook 的状态对象', () => {
  const fullBook = makeFullBook();
  const liveBook = makeMeta({
    readingProgress: 40,
    currentLocation: '40',
    currentChapterIndex: 2,
  });
  const pending = {
    bookId: 'book-select',
    progress: 60,
    currentLocation: '60',
    chapterIndex: 4,
  };
  const now = 123456;

  const bookToSave = buildBookToSave(fullBook, liveBook, pending, now);

  // pendingProgress 是最新写入意图，必须优先于 liveBook
  assert.equal(bookToSave.readingProgress, 60);
  assert.equal(bookToSave.currentLocation, '60');
  assert.equal(bookToSave.currentChapterIndex, 4);
  assert.equal(bookToSave.lastReadAt, now, '保存副本刷新 lastReadAt');
  assert.equal(bookToSave.rawContent, '# Select', '内容字段完整保留');

  // M2：状态对象保持不可变，保存用副本
  assert.notEqual(bookToSave, fullBook);
  assert.equal(fullBook.readingProgress, 10, '原状态对象的进度不被原地修改');
  assert.equal(fullBook.lastReadAt, 1000, '原状态对象的 lastReadAt 不被原地修改');
  assert.equal(fullBook.currentLocation, '10');
});

test('buildBookToSave 仅合并 id 匹配的 liveBook', () => {
  const fullBook = makeFullBook();
  const otherBookLive = makeMeta({ id: 'book-other', readingProgress: 99 });
  const now = 123456;

  const bookToSave = buildBookToSave(fullBook, otherBookLive, null, now);

  assert.equal(bookToSave.readingProgress, 10, '其他书籍的 liveBook 不得混入');
  assert.equal(bookToSave.lastReadAt, now);
});

test('buildBookToSave 在 liveBook 与 pending 均缺失时仍返回带新 lastReadAt 的副本', () => {
  const fullBook = makeFullBook();
  const now = 654321;

  const bookToSave = buildBookToSave(fullBook, null, null, now);

  assert.equal(bookToSave.readingProgress, 10);
  assert.equal(bookToSave.lastReadAt, now);
  assert.notEqual(bookToSave, fullBook);
  assert.equal(fullBook.lastReadAt, 1000);
});

test('buildBookToSave 在 liveBook 进度缺省时回退到 fullBook 进度', () => {
  const fullBook = makeFullBook({ readingProgress: 25 });
  const liveBook = makeMeta({ readingProgress: undefined as unknown as number });
  const now = 1;

  const bookToSave = buildBookToSave(fullBook, liveBook, null, now);

  assert.equal(bookToSave.readingProgress, 25, 'liveBook.readingProgress 缺省时保留原值');
});
