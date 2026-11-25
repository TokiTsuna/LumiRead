import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { buildTextPayload } from '../../electron/filePayload';
import type { ElectronFilePayload, IElectronAPI } from '../../src/types/electron.d.ts';
type DialogWindow = { electronAPI?: Pick<IElectronAPI, 'openNativeFileDialog'> };
import { installDomGlobals } from '../helpers/jsdom.ts';
import 'fake-indexeddb/auto';
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import type { JSDOM as JSDOMType } from 'jsdom';
import { BookData, BookMetadata, TocItem } from '../../src/types/reader';
import { StorageService } from '../../src/services/storage';
import type { MarkdownParseResult } from '../../src/services/markdownParser';
import type { EpubParseResult } from '../../src/services/epubParser';
import { computeTextFingerprintForFile } from '../../src/utils/fileFingerprint';
import type {
  PendingProgressSnapshot,
  UseBookFileActionsOptions,
} from '../../src/hooks/useBookFileActions';
import { applyBookMetaProgress, buildBookToSave } from '../../src/hooks/useBookFileActions';

function textPayload(name: string, content: string): ElectronFilePayload {
  return { ...buildTextPayload(`/books/${name}`, content), persistence: 'session' };
}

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
  const domEnvironment = await installDomGlobals({
    html: `<!doctype html><html><body></body></html>`,
  });
  const dom = domEnvironment.dom;
  try {
    try {
      const React = (await import('react')).default;
      const { createRoot } = await import('react-dom/client');
      const { act } = React;
      const { useBookFileActions } = await import('../../src/hooks/useBookFileActions.ts');
      const { subscribeToast } = await import('../../src/utils/toastBus.ts');

      // 记录隐藏文件选择框是否被点击（= 弹出 Web 选择框）
      const fakeInput = {
        click: () => {
          fakeInput.clickCount++;
        },
        clickCount: 0,
      };
      const noopSet = () => {};

      function makeOptions(flushBehavior: 'ok' | 'throw'): UseBookFileActionsOptions {
        return {
          persistence: {
            flushPendingProgress:
              flushBehavior === 'ok'
                ? async () => {}
                : async () => {
                    throw new Error('simulated load failure');
                  },
            enqueueBookSave: async () => {},
          },
          loaderActions: { loadMarkdownContent: async () => true, loadEpubBlob: async () => null },
          sessionRefs: {
            loadSeqRef: { current: 0 },
            deletedBookIdsRef: { current: new Set<string>() },
            currentBookRef: { current: null },
            activeBlobUrlsRef: { current: [] },
            pendingProgressRef: { current: null },
            hiddenFileInputRef: { current: fakeInput as unknown as HTMLInputElement },
          },
          stateActions: {
            updateBookList: noopSet,
            clearPendingAnchor: noopSet,
            cancelBookLoad: noopSet,
            resetReaderSession: noopSet,
          },
          limits: {
            maxWebEpubSizeBytes: 500 * 1024 * 1024,
            maxWebTextSizeBytes: 50 * 1024 * 1024,
          },
        };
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
        const root = trackReactRoot(createRoot(container));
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
      (dom.window as unknown as DialogWindow).electronAPI = {
        openNativeFileDialog: async () => textPayload('bad.md', '# broken'),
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
      (dom.window as unknown as DialogWindow).electronAPI = {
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
      (dom.window as unknown as DialogWindow).electronAPI = {
        openNativeFileDialog: async () => null,
      };
      const h3 = renderHarness(makeOptions('ok'));
      await h3.mount();
      await act(async () => {
        await h3.api().handleOpenFilePicker();
      });
      assert.equal(fakeInput.clickCount, 1, '用户取消选择时不得回退弹出第二个选择框');
      await h3.unmount();

      // 场景 4：非 Electron 环境 → Web 选择框
      delete (dom.window as unknown as DialogWindow).electronAPI;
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
      dom.window.close();
    }
  } finally {
    domEnvironment.restore();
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
  loadEpubBlob?: (
    blob: Blob | ArrayBuffer | Uint8Array,
    metadata: BookMetadata,
    seq?: number,
  ) => Promise<BookMetadata | null>;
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
      persistence: {
        flushPendingProgress: options.flushPendingProgress ?? (async () => {}),
        enqueueBookSave:
          options.enqueueBookSave ??
          (async (save: () => Promise<void>) => {
            await save();
          }),
      },
      loaderActions: {
        loadMarkdownContent: async (rawText, metadata, seq) => {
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
      },
      sessionRefs: refs,
      stateActions: {
        updateBookList: value => {
          state.books = typeof value === 'function' ? value(state.books) : value;
        },
        clearPendingAnchor: () => {
          state.pendingAnchor = null;
        },
        cancelBookLoad: () => {
          state.isLoading = false;
          state.pendingAnchor = null;
        },
        resetReaderSession: () => {
          state.currentBook = null;
          refs.currentBookRef.current = null;
          state.mdParseResult = null;
          state.epubParseResult = null;
          state.toc = [];
          state.activeTocId = null;
          state.currentChapterIndex = 0;
        },
      },
      limits: {
        maxWebEpubSizeBytes: 500 * 1024 * 1024,
        maxWebTextSizeBytes: 50 * 1024 * 1024,
      },
    });
    return null;
  }

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = trackReactRoot(createRoot(container));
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

function installJSDOMGlobals(_dom: JSDOMType): Record<string, unknown> {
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

test('重开相同 fileFingerprint 的 BookData 不触发 books.put，有凭证选书不触发 books.get', async () => {
  const env = await installDomGlobals();
  const harness = await renderFileActionsHarness(env.dom);
  const payload: ElectronFilePayload = {
    ...buildTextPayload('/books/durable-reopen.txt', 'local content'),
    persistence: 'source',
    sourceToken: 'signed',
  };
  const get = mock.method(IDBObjectStore.prototype, 'get');
  const put = mock.method(IDBObjectStore.prototype, 'put');
  const countBooks = (spy: typeof get | typeof put) =>
    spy.mock.calls.filter(call => (call.this as IDBObjectStore).name === 'books').length;
  try {
    await harness.act(() => harness.api().openFilePayload(payload));
    const id = harness.state.currentBook!.id;
    put.mock.resetCalls();
    await harness.act(() => harness.api().openFilePayload(payload));
    assert.equal(countBooks(put), 0);

    let diskReads = 0;
    let diskPayload: ElectronFilePayload | null = payload;
    Object.defineProperty(env.window, 'electronAPI', {
      configurable: true,
      value: {
        readSourceFile: async () => {
          diskReads++;
          return diskPayload;
        },
      },
    });
    get.mock.resetCalls();
    await harness.act(() => harness.api().handleSelectBook(id));
    assert.equal(diskReads, 1);
    assert.equal(countBooks(get), 0);
    assert.equal(harness.state.currentBook?.id, id);

    diskPayload = {
      ...buildTextPayload(payload.path, 'changed on disk'),
      persistence: 'source',
      sourceToken: 'signed',
    };
    const openCount = harness.state.loadMarkdownCalls.length;
    await harness.act(() => harness.api().handleSelectBook(id));
    assert.equal(countBooks(get), 0, 'fileFingerprint 不符不能回退离线内容');
    assert.equal(harness.state.loadMarkdownCalls.length, openCount);

    diskPayload = null;
    await harness.act(() => harness.api().handleSelectBook(id));
    assert.equal(countBooks(get), 1, '只在磁盘不可用时读取离线正文');
    assert.equal(diskReads, 3, '离线回退不重复调用磁盘 IPC');
    assert.equal(harness.state.loadMarkdownCalls.length, openCount + 1);
  } finally {
    get.mock.restore();
    put.mock.restore();
    await harness.unmount();
    env.restore();
  }
});

test('≤10 MiB 拖拽重开已有凭证的本地书时保留 sourceToken，不降级选书磁盘直读路径', async () => {
  const env = await installDomGlobals();
  const harness = await renderFileActionsHarness(env.dom);
  const content = 'signed small local book';
  const payload: ElectronFilePayload = {
    ...buildTextPayload('/books/signed-small.txt', content),
    persistence: 'source',
    sourceToken: 'signed-small-token',
  };
  const get = mock.method(IDBObjectStore.prototype, 'get');
  const countBooks = () =>
    get.mock.calls.filter(call => (call.this as IDBObjectStore).name === 'books').length;
  try {
    await harness.act(() => harness.api().openFilePayload(payload));
    const id = harness.state.currentBook!.id;
    assert.equal((await StorageService.getBookMeta(id))?.sourceToken, 'signed-small-token');

    // ≤10 MiB 拖拽走 renderer 读盘分支（无 sourcePath/sourceToken），必须保留既有凭证。
    const dropped = new File([content], 'signed-small.txt');
    await harness.act(() => harness.api().handleFileLoaded(dropped, { source: 'drop' }));
    const meta = await StorageService.getBookMeta(id);
    assert.equal(meta?.sourcePath, payload.path);
    assert.equal(meta?.sourceToken, 'signed-small-token');

    let diskReads = 0;
    Object.defineProperty(env.window, 'electronAPI', {
      configurable: true,
      value: {
        readSourceFile: async () => {
          diskReads++;
          return payload;
        },
      },
    });
    get.mock.resetCalls();
    await harness.act(() => harness.api().handleSelectBook(id));
    assert.equal(diskReads, 1);
    assert.equal(countBooks(), 0, '保留 sourceToken 后选书仍走磁盘直读，0 次 books.get');
  } finally {
    get.mock.restore();
    await harness.unmount();
    env.restore();
  }
});

test('冷启动直接 openFilePayload 时合并 localStorage 暂存进度并清理已确认暂存', async () => {
  const env = await installDomGlobals();
  const harness = await renderFileActionsHarness(env.dom);
  const content = 'cold start staged progress content';
  const payload: ElectronFilePayload = {
    ...buildTextPayload('/books/cold-start.txt', content),
    persistence: 'source',
    sourceToken: 'signed-cold',
  };
  const id = 'book-' + payload.contentFingerprint;
  const initialBook = makeFullBook({
    id,
    title: 'cold-start',
    format: 'txt',
    fileSize: content.length,
    sourcePath: payload.path,
    sourceToken: payload.sourceToken,
    contentFingerprint: payload.contentFingerprint,
    readingProgress: 5,
    currentLocation: '5.00',
    lastReadAt: 1000,
    rawContent: content,
  });
  await StorageService.saveBook(initialBook);
  StorageService.stagePendingProgress({
    bookId: id,
    progress: 68.5,
    currentLocation: '68.50',
    chapterIndex: 0,
    updatedAt: 5000,
  });
  try {
    await harness.act(() => harness.api().openFilePayload(payload));
    assert.equal(harness.state.currentBook?.readingProgress, 68.5);
    assert.equal(harness.state.currentBook?.currentLocation, '68.50');
    const savedMeta = await StorageService.getBookMeta(id);
    assert.equal(savedMeta?.readingProgress, 68.5);
    assert.equal(savedMeta?.currentLocation, '68.50');
    assert.deepEqual(StorageService.getPendingProgress(id), []);
  } finally {
    StorageService.clearPendingProgress(id);
    await harness.unmount();
    env.restore();
  }
});

test('导入尚未算出 fileFingerprint 时删除目标，旧请求不能复活 BookData，明确重导入仍可入库', async t => {
  const env = await installDomGlobals();
  const harness = await renderFileActionsHarness(env.dom);
  const file = new File(['sample contents'], 'deleted-mid-import.txt');
  await harness.act(() => harness.api().handleFileLoaded(file));
  const id = harness.state.currentBook!.id;
  const keys = [`lumiread:folds:${id}`, `lumiread:tasks:${id}`];
  for (const key of keys) env.window.localStorage.setItem(key, '[[1,true]]');
  env.window.localStorage.setItem('lumiread:tasks:other-book', '[[2,true]]');
  harness.refs.pendingProgressRef.current = { bookId: id, progress: 25 };

  let read!: () => void;
  let release!: (data: ArrayBuffer) => void;
  const started = new Promise<void>(resolve => {
    read = resolve;
  });
  const input = new Promise<ArrayBuffer>(resolve => {
    release = resolve;
  });
  const bytes = await file.arrayBuffer();
  const readFile = t.mock.method(file, 'arrayBuffer', () => {
    read();
    return input;
  });
  let open = Promise.resolve();
  try {
    await harness.act(async () => {
      open = harness.api().handleFileLoaded(file);
      await started;
    });
    await harness.act(async () => {
      assert.equal(await harness.api().handleDeleteBook(id), true);
    });
    await harness.act(async () => {
      release(bytes);
      await open;
    });
    assert.equal(harness.state.currentBook, null);
    assert.equal(harness.refs.pendingProgressRef.current, null);
    assert.equal(await StorageService.hasBook(id), false);
    assert.equal(harness.refs.deletedBookIdsRef.current.has(id), true);
    for (const key of keys) assert.equal(env.window.localStorage.getItem(key), null);
    assert.equal(env.window.localStorage.getItem('lumiread:tasks:other-book'), '[[2,true]]');

    readFile.mock.restore();
    await harness.act(() => harness.api().handleFileLoaded(file));
    assert.equal(await StorageService.hasBook(id), true);
    assert.equal(harness.refs.deletedBookIdsRef.current.has(id), false);
  } finally {
    release(bytes);
    await open;
    await harness.unmount();
    env.restore();
  }
});

test('删除 by-sourcePath 复用的 BookMetadata 时，旧导入不能改用默认 id 复活', async t => {
  const env = await installDomGlobals();
  const payload = textPayload('legacy-stable.txt', 'stable content');
  const book = makeFullBook({
    id: 'legacy-stable-id',
    format: 'txt',
    sourcePath: payload.path,
    contentFingerprint: payload.contentFingerprint,
  });
  await StorageService.saveBook(book);
  const harness = await renderFileActionsHarness(env.dom, { initialCurrentBook: book });
  const lookup = StorageService.getBookMetaByPath;
  let started!: () => void;
  let release!: () => void;
  const reading = new Promise<void>(resolve => {
    started = resolve;
  });
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  t.mock.method(StorageService, 'getBookMetaByPath', async (path: string) => {
    started();
    await gate;
    return lookup(path);
  });
  let opening = Promise.resolve();
  try {
    await harness.act(async () => {
      opening = harness.api().openFilePayload(payload);
      await reading;
    });
    await harness.act(async () => {
      assert.equal(await harness.api().handleDeleteBook(book.id), true);
    });
    await harness.act(async () => {
      release();
      await opening;
    });
    assert.deepEqual(harness.state.loadMarkdownCalls, []);
    assert.equal(await lookup(payload.path), undefined);
  } finally {
    release();
    await opening;
    await harness.unmount();
    env.restore();
  }
});

for (const [format, id, method] of [
  ['markdown', 'sample-lumi-markdown-guide', 'handleOpenSampleMd'],
  ['epub', 'sample-suntzu-art-of-war', 'handleOpenSampleEpub'],
] as const) {
  test(`加载示例 ${format} 时删除同一本书，迟到的 BookMetadata 不能清除墓碑`, async t => {
    const env = await installDomGlobals();
    const harness = await renderFileActionsHarness(env.dom);
    const book = makeFullBook({ id, format });
    await StorageService.saveBook(book);
    let started!: () => void;
    let release!: (meta: BookMetadata) => void;
    const reading = new Promise<void>(resolve => {
      started = resolve;
    });
    const gate = new Promise<BookMetadata>(resolve => {
      release = resolve;
    });
    const readMeta = StorageService.getBookMeta;
    t.mock.method(StorageService, 'getBookMeta', async (key: string) => {
      if (key !== id) return readMeta(key);
      started();
      return gate;
    });
    let open = Promise.resolve();
    try {
      await harness.act(async () => {
        open = harness.api()[method]();
        await reading;
      });
      await harness.act(async () => {
        assert.equal(await harness.api().handleDeleteBook(id), true);
      });
      await harness.act(async () => {
        release(book);
        await open;
      });
      assert.equal(harness.state.currentBook, null);
      assert.equal(await StorageService.hasBook(id), false);
      assert.equal(harness.refs.deletedBookIdsRef.current.has(id), true);
    } finally {
      release(book);
      await open;
      await harness.unmount();
      env.restore();
    }
  });
}

test('[C-36] Electron payload 与 Web File 两入口对同一内容生成相同 metadata 与持久化结果', async () => {
  const domEnvironment = await installDomGlobals({
    html: '<!doctype html><html><body></body></html>',
  });
  const dom = domEnvironment.dom;
  try {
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
      StorageService.saveBook = async (book: BookData) => {
        savedBooks.push(book);
      };
      StorageService.getBookMeta = async () => undefined;
      StorageService.getBookMetaByPath = async () => undefined;
      StorageService.getAllBooks = async () => [];
      // 冻结时钟：两个入口的 addedAt/lastReadAt 才能逐字段比较。
      Date.now = () => fixedNow;

      const harness = await renderFileActionsHarness(dom);
      harnessRef.current = harness;
      const content = '# Same content\n\nidentical payload';

      // Electron 主进程 payload 入口
      await harness.act(async () => {
        await harness.api().openFilePayload(textPayload('same.md', content));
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
        { ...savedBooks[1], sourcePath: '/books/same.md' },
        '除 Electron 的来源路径外，两个入口应生成相同书架记录',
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
      StorageService.saveBook = originalSaveBook;
      StorageService.getBookMeta = originalGetBookMeta;
      StorageService.getBookMetaByPath = originalGetBookMetaByPath;
      StorageService.getAllBooks = originalGetAllBooks;
      restoreJSDOMGlobals(globalsSnapshot);
    }
  } finally {
    domEnvironment.restore();
  }
});

test('[C-27] 打开 B 期间删除 A 不打断 B 的在途打开', async () => {
  const domEnvironment = await installDomGlobals({
    html: '<!doctype html><html><body></body></html>',
  });
  const dom = domEnvironment.dom;
  try {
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
      StorageService.getBook = async (id: string) => {
        if (id === bookB.id) {
          signalGetBookStarted();
          // 门控 B 的读取：制造「B 打开在途」窗口，期间发起对无关书 A 的删除。
          await gate;
          return bookB;
        }
        return undefined;
      };
      StorageService.getBookMeta = async () => undefined;
      StorageService.saveBookMeta = async (book: BookData) => {
        savedMetas.push(book);
      };
      StorageService.deleteBook = async (id: string) => {
        deleted.push(id);
      };
      StorageService.getAllBooks = async () => [];

      const harness = await renderFileActionsHarness(dom);
      harnessRef.current = harness;

      let selectDone: Promise<void> = Promise.resolve();
      await harness.act(async () => {
        selectDone = harness.api().handleSelectBook(bookB.id);
        await getBookStarted;
      });
      // B 仍在途时删除无关书 A，不得清掉 B 的打开锚点或加载指示。
      harness.state.pendingAnchor = 'target-in-b';
      harness.state.isLoading = true;
      await harness.act(async () => {
        await harness.api().handleDeleteBook('book-a');
      });
      assert.equal(harness.state.pendingAnchor, 'target-in-b');
      assert.equal(harness.state.isLoading, true);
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
      StorageService.getBook = originalGetBook;
      StorageService.getBookMeta = originalGetBookMeta;
      StorageService.saveBookMeta = originalSaveBookMeta;
      StorageService.deleteBook = originalDeleteBook;
      StorageService.getAllBooks = originalGetAllBooks;
      restoreJSDOMGlobals(globalsSnapshot);
    }
  } finally {
    domEnvironment.restore();
  }
});

test('[C-27] 删除 B 自身仍取消其在途打开且不显示被删书', async () => {
  const domEnvironment = await installDomGlobals({
    html: '<!doctype html><html><body></body></html>',
  });
  const dom = domEnvironment.dom;
  try {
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
      StorageService.getBook = async (id: string) => {
        if (id === bookB.id) {
          signalGetBookStarted();
          await gate;
          return bookB;
        }
        return undefined;
      };
      StorageService.getBookMeta = async () => undefined;
      StorageService.saveBookMeta = async (book: BookData) => {
        savedMetas.push(book);
      };
      StorageService.deleteBook = async (id: string) => {
        deleted.push(id);
      };
      StorageService.getAllBooks = async () => [];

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
      StorageService.getBook = originalGetBook;
      StorageService.getBookMeta = originalGetBookMeta;
      StorageService.saveBookMeta = originalSaveBookMeta;
      StorageService.deleteBook = originalDeleteBook;
      StorageService.getAllBooks = originalGetAllBooks;
      restoreJSDOMGlobals(globalsSnapshot);
    }
  } finally {
    domEnvironment.restore();
  }
});

test('[B-18] 打开路径整存前合并解析期间的最新进度（pending > live > 点击时快照）', async () => {
  const domEnvironment = await installDomGlobals({
    html: '<!doctype html><html><body></body></html>',
  });
  const dom = domEnvironment.dom;
  try {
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
      StorageService.saveBook = async (book: BookData) => {
        savedBooks.push(book);
      };
      StorageService.getBookMeta = async () => undefined;
      StorageService.getBookMetaByPath = async () => undefined;
      StorageService.getAllBooks = async () => [];

      const harness = await renderFileActionsHarness(dom, {
        initialCurrentBook: liveBook,
        initialPendingProgress: pendingProgress,
      });
      harnessRef.current = harness;

      await harness.act(async () => {
        await harness.api().openFilePayload(textPayload('b18.md', content));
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
      StorageService.saveBook = originalSaveBook;
      StorageService.getBookMeta = originalGetBookMeta;
      StorageService.getBookMetaByPath = originalGetBookMetaByPath;
      StorageService.getAllBooks = originalGetAllBooks;
      restoreJSDOMGlobals(globalsSnapshot);
    }
  } finally {
    domEnvironment.restore();
  }
});
