import test from 'node:test';
import assert from 'node:assert/strict';
import type { JSDOM as JSDOMType } from 'jsdom';
import { BookData, BookMetadata, TocItem } from '../../src/types/reader';
import { StorageService } from '../../src/services/storage';
import type { MarkdownParseResult } from '../../src/services/markdownParser';
import type { EpubParseResult } from '../../src/services/epubParser';
import { computeTextFingerprintForFile } from '../../src/utils/fileFingerprint';
import type { PendingProgressSnapshot } from '../../src/hooks/useBookFileActions';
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

interface FileActionsState {
  books: BookMetadata[];
  currentBook: BookMetadata | null;
  mdParseResult: MarkdownParseResult | null;
  epubParseResult: EpubParseResult | null;
  toc: TocItem[];
  activeTocId: string | null;
  currentChapterIndex: number;
  isLoading: boolean;
  pendingAnchor: string | null;
  loadMarkdownCalls: BookMetadata[];
  loadEpubCalls: BookMetadata[];
}

interface FileActionsHarnessOptions {
  loadMarkdownContent?: (rawText: string, metadata: BookMetadata, seq?: number) => boolean;
  loadEpubBlob?: (blob: Blob, metadata: BookMetadata, seq?: number) => Promise<BookMetadata | null>;
  enqueueBookSave?: (save: () => Promise<void>) => Promise<void>;
  flushPendingProgress?: () => Promise<void>;
  /** B-18：模拟打开时当前书已有更新的实时进度。 */
  initialCurrentBook?: BookMetadata | null;
  /** B-18：模拟解析期间已产生但尚未整存的最新进度。 */
  initialPendingProgress?: PendingProgressSnapshot | null;
}

/** 用真实 React 渲染 useBookFileActions；setter 用可记录实现（禁止全 noop）。 */
async function renderFileActionsHarness(dom: JSDOMType, options: FileActionsHarnessOptions = {}) {
  const React = (await import('react')).default;
  const { createRoot } = (await import('react-dom/client')) as typeof import('react-dom/client');
  const { act } = React;
  const { useBookFileActions } = await import('../../src/hooks/useBookFileActions.ts');

  const state: FileActionsState = {
    books: [],
    currentBook: null,
    mdParseResult: null,
    epubParseResult: null,
    toc: [],
    activeTocId: null,
    currentChapterIndex: 0,
    isLoading: false,
    pendingAnchor: null,
    loadMarkdownCalls: [],
    loadEpubCalls: [],
  };
  const refs = {
    loadSeqRef: { current: 0 },
    deletedBookIdsRef: { current: new Set<string>() },
    currentBookRef: { current: options.initialCurrentBook ?? null },
    activeBlobUrlsRef: { current: [] as string[] },
    pendingProgressRef: {
      current: options.initialPendingProgress ?? null,
    },
    hiddenFileInputRef: { current: null as HTMLInputElement | null },
  };

  let api: ReturnType<typeof useBookFileActions> | null = null;
  function Harness() {
    api = useBookFileActions({
      flushPendingProgress: options.flushPendingProgress ?? (async () => {}),
      enqueueBookSave:
        options.enqueueBookSave ??
        (async (save: () => Promise<void>) => {
          await save();
        }),
      loadMarkdownContent: (rawText, metadata, seq) => {
        state.loadMarkdownCalls.push(metadata);
        const loaded = options.loadMarkdownContent
          ? options.loadMarkdownContent(rawText, metadata, seq)
          : true;
        if (loaded) {
          state.currentBook = metadata;
          refs.currentBookRef.current = metadata;
        }
        return loaded;
      },
      loadEpubBlob: async (blob, metadata, seq) => {
        state.loadEpubCalls.push(metadata);
        const result = options.loadEpubBlob
          ? await options.loadEpubBlob(blob, metadata, seq)
          : metadata;
        if (result) {
          state.currentBook = result;
          refs.currentBookRef.current = result;
        }
        return result;
      },
      loadSeqRef: refs.loadSeqRef,
      deletedBookIdsRef: refs.deletedBookIdsRef,
      currentBookRef: refs.currentBookRef,
      activeBlobUrlsRef: refs.activeBlobUrlsRef,
      pendingProgressRef: refs.pendingProgressRef,
      hiddenFileInputRef: refs.hiddenFileInputRef,
      setBooks: value => {
        state.books = typeof value === 'function' ? value(state.books) : value;
      },
      setCurrentBook: value => {
        state.currentBook = typeof value === 'function' ? value(state.currentBook) : value;
        refs.currentBookRef.current = state.currentBook;
      },
      setMdParseResult: value => {
        state.mdParseResult = typeof value === 'function' ? value(state.mdParseResult) : value;
      },
      setEpubParseResult: value => {
        state.epubParseResult = typeof value === 'function' ? value(state.epubParseResult) : value;
      },
      setToc: value => {
        state.toc = typeof value === 'function' ? value(state.toc) : value;
      },
      setActiveTocId: value => {
        state.activeTocId = typeof value === 'function' ? value(state.activeTocId) : value;
      },
      setCurrentChapterIndex: value => {
        state.currentChapterIndex =
          typeof value === 'function' ? value(state.currentChapterIndex) : value;
      },
      setPendingAnchor: value => {
        state.pendingAnchor = typeof value === 'function' ? value(state.pendingAnchor) : value;
      },
      setIsLoading: value => {
        state.isLoading = typeof value === 'function' ? value(state.isLoading) : value;
      },
      maxWebEpubSizeBytes: 500 * 1024 * 1024,
      maxWebTextSizeBytes: 50 * 1024 * 1024,
    });
    return null;
  }

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(Harness));
  });

  return {
    api: () => api as ReturnType<typeof useBookFileActions>,
    state,
    refs,
    act,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

function installJSDOMGlobals(dom: JSDOMType): Record<string, unknown> {
  const keys = [
    'window',
    'document',
    'HTMLElement',
    'Node',
    'MutationObserver',
    'IS_REACT_ACT_ENVIRONMENT',
  ];
  const snapshot: Record<string, unknown> = {};
  for (const key of keys) {
    snapshot[key] = (globalThis as Record<string, unknown>)[key];
  }
  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  return snapshot;
}

function restoreJSDOMGlobals(snapshot: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(snapshot)) {
    if (value === undefined) {
      delete (globalThis as Record<string, unknown>)[key];
    } else {
      (globalThis as Record<string, unknown>)[key] = value;
    }
  }
}

test('[C-36] Electron payload 与 Web File 两入口对同一内容生成相同 metadata 与持久化结果', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const globalsSnapshot = installJSDOMGlobals(dom);

  const originalSaveBook = StorageService.saveBook;
  const originalGetBookMeta = StorageService.getBookMeta;
  const originalGetBookMetaByPath = StorageService.getBookMetaByPath;
  const originalGetAllBooks = StorageService.getAllBooks;
  const originalDateNow = Date.now;
  const savedBooks: BookData[] = [];
  const fixedNow = 1700000000000;
  const harnessRef: {
    current: Awaited<ReturnType<typeof renderFileActionsHarness>> | null;
  } = { current: null };

  try {
    (StorageService as any).saveBook = async (book: BookData) => {
      savedBooks.push(book);
    };
    (StorageService as any).getBookMeta = async () => undefined;
    (StorageService as any).getBookMetaByPath = async () => undefined;
    (StorageService as any).getAllBooks = async () => [];
    // 冻结时钟：两个入口的 addedAt/lastReadAt 才能逐字段比较。
    Date.now = () => fixedNow;

    const harness = await renderFileActionsHarness(dom);
    harnessRef.current = harness;
    const content = '# Same content\n\nidentical payload';

    // Electron 主进程 payload 入口
    await harness.act(async () => {
      await harness.api().openFilePayload({ name: 'same.md', content, isBinary: false });
    });
    // Web File 入口（同一内容、同名校验指纹 → 同一 book id）
    const webFile = {
      name: 'same.md',
      size: content.length,
      arrayBuffer: async () => new TextEncoder().encode(content).buffer,
    } as unknown as File;
    await harness.act(async () => {
      await harness.api().handleFileLoaded(webFile);
    });

    assert.equal(savedBooks.length, 2, '两个入口都必须完成一次整书保存');
    assert.deepEqual(
      savedBooks[0],
      savedBooks[1],
      '同一内容经 Electron payload 与 Web File 打开必须生成相同 id/metadata/持久化结果',
    );
    assert.match(savedBooks[0].id, /^book-/);
    assert.equal(savedBooks[0].rawContent, content);
    assert.equal(savedBooks[0].addedAt, fixedNow);
    assert.equal(savedBooks[0].lastReadAt, fixedNow);
  } finally {
    if (harnessRef.current) {
      await harnessRef.current.unmount();
    }
    Date.now = originalDateNow;
    (StorageService as any).saveBook = originalSaveBook;
    (StorageService as any).getBookMeta = originalGetBookMeta;
    (StorageService as any).getBookMetaByPath = originalGetBookMetaByPath;
    (StorageService as any).getAllBooks = originalGetAllBooks;
    restoreJSDOMGlobals(globalsSnapshot);
  }
});

test('[C-27] 打开 B 期间删除 A 不打断 B 的在途打开', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const globalsSnapshot = installJSDOMGlobals(dom);

  const bookB: BookData = {
    id: 'book-b',
    title: 'Book B',
    format: 'markdown',
    fileSize: 5,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    rawContent: '# B',
  };
  const originalGetBook = StorageService.getBook;
  const originalGetBookMeta = StorageService.getBookMeta;
  const originalSaveBookMeta = StorageService.saveBookMeta;
  const originalDeleteBook = StorageService.deleteBook;
  const originalGetAllBooks = StorageService.getAllBooks;
  const deleted: string[] = [];
  const savedMetas: BookData[] = [];
  let signalGetBookStarted: () => void = () => {};
  const getBookStarted = new Promise<void>(resolve => {
    signalGetBookStarted = resolve;
  });
  let releaseGate: () => void = () => {};
  const gate = new Promise<void>(resolve => {
    releaseGate = resolve;
  });
  const harnessRef: {
    current: Awaited<ReturnType<typeof renderFileActionsHarness>> | null;
  } = { current: null };

  try {
    (StorageService as any).getBook = async (id: string) => {
      if (id === bookB.id) {
        signalGetBookStarted();
        // 门控 B 的读取：制造「B 打开在途」窗口，期间发起对无关书 A 的删除。
        await gate;
        return bookB;
      }
      return undefined;
    };
    (StorageService as any).getBookMeta = async () => undefined;
    (StorageService as any).saveBookMeta = async (book: BookData) => {
      savedMetas.push(book);
    };
    (StorageService as any).deleteBook = async (id: string) => {
      deleted.push(id);
    };
    (StorageService as any).getAllBooks = async () => [];

    const harness = await renderFileActionsHarness(dom);
    harnessRef.current = harness;

    let selectDone: Promise<void> = Promise.resolve();
    await harness.act(async () => {
      selectDone = harness.api().handleSelectBook(bookB.id);
      await getBookStarted;
    });
    // B 仍在途时删除无关书 A
    await harness.act(async () => {
      await harness.api().handleDeleteBook('book-a');
    });
    await harness.act(async () => {
      releaseGate();
      await selectDone;
    });

    assert.deepEqual(deleted, ['book-a'], '删除 A 必须完成');
    assert.deepEqual(
      harness.state.loadMarkdownCalls.map(b => b.id),
      [bookB.id],
      '打开 B 期间删除 A 不得打断 B 的在途打开（旧实现会因全局 loadSeq++ 静默丢弃 B）',
    );
    assert.deepEqual(
      savedMetas.map(b => b.id),
      [bookB.id],
      'B 打开成功后仍必须写入 lastReadAt 元数据',
    );
    assert.equal(harness.refs.deletedBookIdsRef.current.has('book-b'), false);
  } finally {
    if (harnessRef.current) {
      await harnessRef.current.unmount();
    }
    (StorageService as any).getBook = originalGetBook;
    (StorageService as any).getBookMeta = originalGetBookMeta;
    (StorageService as any).saveBookMeta = originalSaveBookMeta;
    (StorageService as any).deleteBook = originalDeleteBook;
    (StorageService as any).getAllBooks = originalGetAllBooks;
    restoreJSDOMGlobals(globalsSnapshot);
  }
});

test('[C-27] 删除 B 自身仍取消其在途打开且不显示被删书', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const globalsSnapshot = installJSDOMGlobals(dom);

  const bookB: BookData = {
    id: 'book-b-self',
    title: 'Book B',
    format: 'markdown',
    fileSize: 5,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    rawContent: '# B',
  };
  const originalGetBook = StorageService.getBook;
  const originalGetBookMeta = StorageService.getBookMeta;
  const originalSaveBookMeta = StorageService.saveBookMeta;
  const originalDeleteBook = StorageService.deleteBook;
  const originalGetAllBooks = StorageService.getAllBooks;
  const deleted: string[] = [];
  const savedMetas: BookData[] = [];
  let signalGetBookStarted: () => void = () => {};
  const getBookStarted = new Promise<void>(resolve => {
    signalGetBookStarted = resolve;
  });
  let releaseGate: () => void = () => {};
  const gate = new Promise<void>(resolve => {
    releaseGate = resolve;
  });
  const harnessRef: {
    current: Awaited<ReturnType<typeof renderFileActionsHarness>> | null;
  } = { current: null };

  try {
    (StorageService as any).getBook = async (id: string) => {
      if (id === bookB.id) {
        signalGetBookStarted();
        await gate;
        return bookB;
      }
      return undefined;
    };
    (StorageService as any).getBookMeta = async () => undefined;
    (StorageService as any).saveBookMeta = async (book: BookData) => {
      savedMetas.push(book);
    };
    (StorageService as any).deleteBook = async (id: string) => {
      deleted.push(id);
    };
    (StorageService as any).getAllBooks = async () => [];

    const harness = await renderFileActionsHarness(dom);
    harnessRef.current = harness;

    let selectDone: Promise<void> = Promise.resolve();
    await harness.act(async () => {
      selectDone = harness.api().handleSelectBook(bookB.id);
      await getBookStarted;
    });
    // 删除的正是还在途打开的那本书
    await harness.act(async () => {
      await harness.api().handleDeleteBook(bookB.id);
    });
    await harness.act(async () => {
      releaseGate();
      await selectDone;
    });

    assert.deepEqual(deleted, [bookB.id], 'B 自身必须被删除');
    assert.deepEqual(
      harness.state.loadMarkdownCalls,
      [],
      '被删书自身的在途打开必须被定向失效（不能显示已删书）',
    );
    assert.deepEqual(savedMetas, [], '被删书不得被在途 select 写回元数据');
    assert.equal(harness.state.currentBook, null, 'currentBook 不得在删除后显示被删书');
  } finally {
    if (harnessRef.current) {
      await harnessRef.current.unmount();
    }
    (StorageService as any).getBook = originalGetBook;
    (StorageService as any).getBookMeta = originalGetBookMeta;
    (StorageService as any).saveBookMeta = originalSaveBookMeta;
    (StorageService as any).deleteBook = originalDeleteBook;
    (StorageService as any).getAllBooks = originalGetAllBooks;
    restoreJSDOMGlobals(globalsSnapshot);
  }
});

test('[B-18] 打开路径整存前合并解析期间的最新进度（pending > live > 点击时快照）', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const globalsSnapshot = installJSDOMGlobals(dom);

  const originalSaveBook = StorageService.saveBook;
  const originalGetBookMeta = StorageService.getBookMeta;
  const originalGetBookMetaByPath = StorageService.getBookMetaByPath;
  const originalGetAllBooks = StorageService.getAllBooks;
  const savedBooks: BookData[] = [];
  const content = '# B18 Snapshot\n\ncontent body';
  const bookId = `book-${await computeTextFingerprintForFile(content, 'b18.md', content.length)}`;
  const liveBook: BookMetadata = {
    id: bookId,
    title: 'B18 Snapshot',
    format: 'markdown',
    fileSize: content.length,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 10,
    currentLocation: '10',
    currentChapterIndex: 1,
  };
  const pendingProgress: PendingProgressSnapshot = {
    bookId,
    progress: 88,
    currentLocation: '88',
    chapterIndex: 2,
  };
  const harnessRef: {
    current: Awaited<ReturnType<typeof renderFileActionsHarness>> | null;
  } = { current: null };
  try {
    (StorageService as any).saveBook = async (book: BookData) => {
      savedBooks.push(book);
    };
    (StorageService as any).getBookMeta = async () => undefined;
    (StorageService as any).getBookMetaByPath = async () => undefined;
    (StorageService as any).getAllBooks = async () => [];

    const harness = await renderFileActionsHarness(dom, {
      initialCurrentBook: liveBook,
      initialPendingProgress: pendingProgress,
    });
    harnessRef.current = harness;

    await harness.act(async () => {
      await harness.api().openFilePayload({ name: 'b18.md', content, isBinary: false });
    });

    assert.equal(savedBooks.length, 1, '打开路径必须完成一次整书保存');
    assert.equal(savedBooks[0].id, bookId);
    assert.equal(
      savedBooks[0].readingProgress,
      88,
      'B-18：pendingProgress 必须优先于 liveBook 与点击时快照，整存不得回退进度',
    );
    assert.equal(savedBooks[0].currentLocation, '88');
    assert.equal(savedBooks[0].currentChapterIndex, 2);
    assert.equal(savedBooks[0].rawContent, content, '内容字段不得丢失');
  } finally {
    if (harnessRef.current) {
      await harnessRef.current.unmount();
    }
    (StorageService as any).saveBook = originalSaveBook;
    (StorageService as any).getBookMeta = originalGetBookMeta;
    (StorageService as any).getBookMetaByPath = originalGetBookMetaByPath;
    (StorageService as any).getAllBooks = originalGetAllBooks;
    restoreJSDOMGlobals(globalsSnapshot);
  }
});
