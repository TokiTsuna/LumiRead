import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import type { JSDOM } from 'jsdom';
import { flushAsyncWork } from '../helpers/async.ts';
import { installDomGlobals } from '../helpers/jsdom.ts';
import 'fake-indexeddb/auto';
import test, { afterEach, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import JSZip from 'jszip';
import { createPurifier } from '../../src/utils/sanitizeFactory';

// The purifier owns a separate DOM lifetime because afterEach closes each test's render window.
before(() => {
  createPurifier();
});
import type { BookData, Bookmark, BookMetadata, Highlight, TocItem } from '../../src/types/reader';
import type { ElectronFilePayload } from '../../src/types/electron';
import { buildBinaryPayload, buildTextPayload } from '../../electron/filePayload';
import { LOCAL_BOOK_CACHE_LIMIT_BYTES, type SessionFilePayload } from '../../shared/ipcContract';
import type { MarkdownParseResult } from '../../src/services/markdownParser';
import type { EpubParseResult } from '../../src/services/epubParser';
// 静态 import（vite-node 直跑限制）：测试回调/before 内的首次 await import(src 模块)
// 会让进程在用例全部通过后挂起。所有生产模块必须在文件顶部静态载入。
import { StorageService, WriteAbortedError } from '../../src/services/storage';
import { useBookFileActions } from '../../src/hooks/useBookFileActions';
import { useBookContentLoader } from '../../src/hooks/useBookContentLoader';
import { subscribeToast } from '../../src/utils/toastBus';
import { SerializedWriteQueue } from '../../src/utils/writeQueue';

/**
 * B-46：useBookFileActions 真实 IndexedDB 集成 Harness。
 *
 * 组合方式（见 docs/fix-prompts-2026-11-09.md 批次 B-46）：
 * - fake-indexeddb/auto + 真实 StorageService，不 mock 存储内部；
 * - React 19 + react-dom/client + JSDOM + act；
 * - 同一个 Harness 组件里同时渲染真实 useBookContentLoader（真实
 *   parseMarkdown / parsePlainText / parseEpub）与 useBookFileActions；
 * - setter 全部是真实 React useState（状态可被测试读取），ref 全部 useRef；
 * - enqueueBookSave 由测试自有 SerializedWriteQueue.run 实现，保留串行语义
 *   （需要模拟保存失败时注入 reject 版本，结束后换回真实实现）。
 *
 * 测试分为「稳定行为」与「目标行为」两组：稳定行为描述生产代码当前必须
 * 一直满足的主链路；目标行为是 C-12 / C-27 / C-69 / B-23 的回归锚点，断言
 * 的是目标语义，不随实现细节回退。所有断言都只读 storage 最终状态、React
 * 状态或 toastBus 消息，不修改生产代码。
 */

interface DynamicModules {
  React: typeof React;
  // react-dom 必须等 JSDOM 全局安装后动态导入（见 before 中的赋值）：
  // 它在模块加载时缓存 DOM 事件能力探测，顶层静态 import 会让整个进程退回
  // 旧版 onChange polyfill，破坏后续测试文件的 input 事件（P9 C-18/C-46）。
  createRoot?: typeof import('react-dom/client').createRoot;
  JSZip: typeof JSZip;
  StorageService: typeof StorageService;
  useBookFileActions: typeof useBookFileActions;
  useBookContentLoader: typeof useBookContentLoader;
  subscribeToast: (listener: (message: string) => void) => () => void;
  SerializedWriteQueue: typeof SerializedWriteQueue;
}

const modules: DynamicModules = {
  React,
  JSZip,
  StorageService,
  useBookFileActions,
  useBookContentLoader,
  subscribeToast,
  SerializedWriteQueue,
};
let dom: JSDOM;

let originalCreateObjectURL: unknown;
let originalRevokeObjectURL: unknown;

/** Node 没有 FileReader，而 JSZip 读取 Blob 输入依赖它；用 arrayBuffer 实现最小 shim。 */
class FileReaderShim {
  result: ArrayBuffer | null = null;
  onload: ((event: { target: { result: ArrayBuffer } }) => void) | null = null;
  onerror: ((event: { target: { error: unknown } }) => void) | null = null;

  readAsArrayBuffer(blob: Blob): void {
    void blob.arrayBuffer().then(
      buffer => {
        this.result = buffer;
        this.onload?.({ target: { result: buffer } });
      },
      error => {
        this.onerror?.({ target: { error } });
      },
    );
  }
}

await describe('Book file actions integration', async () => {
  beforeEach(async () => {
    dom = (
      await installDomGlobals({
        html: '<!doctype html><html><body></body></html>',
        ...{ url: 'http://localhost/' },
      })
    ).dom;

    const globals: Record<string, unknown> = {
      window: dom.window,
      document: dom.window.document,
      DOMParser: dom.window.DOMParser,
      HTMLElement: dom.window.HTMLElement,
      Node: dom.window.Node,
      MutationObserver: dom.window.MutationObserver,
      FileReader: FileReaderShim,
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [key, value] of Object.entries(globals)) {
      (globalThis as Record<string, unknown>)[key] = value;
    }

    // react-dom 在模块加载时缓存 DOM 事件能力探测（isInputEventSupported）；必须在
    // JSDOM 全局安装完成后再导入，否则整个进程退回旧版 onChange polyfill，
    // 后续测试文件的 input 事件不再更新 React 状态（P9 Sidebar C-18/C-46）。
    modules.createRoot = (await import('react-dom/client')).createRoot;

    // JSDOM 本身没有 createObjectURL/revokeObjectURL；EPUB 图片管线需要它们。
    // 不整体替换 URL 构造器，避免破坏 new URL() 语义。
    originalCreateObjectURL = (URL as unknown as Record<string, unknown>).createObjectURL;
    originalRevokeObjectURL = (URL as unknown as Record<string, unknown>).revokeObjectURL;
    let blobUrlCounter = 0;
    (URL as unknown as Record<string, unknown>).createObjectURL = () =>
      `blob:http://localhost/harness-${blobUrlCounter++}`;
    (URL as unknown as Record<string, unknown>).revokeObjectURL = () => {};
    (dom.window.URL as unknown as Record<string, unknown>).createObjectURL = (
      URL as unknown as Record<string, unknown>
    ).createObjectURL;
    (dom.window.URL as unknown as Record<string, unknown>).revokeObjectURL = (
      URL as unknown as Record<string, unknown>
    ).revokeObjectURL;
  });

  afterEach(async () => {
    const urlCtor = URL as unknown as Record<string, unknown>;
    if (originalCreateObjectURL === undefined) {
      delete urlCtor.createObjectURL;
    } else {
      urlCtor.createObjectURL = originalCreateObjectURL;
    }
    if (originalRevokeObjectURL === undefined) {
      delete urlCtor.revokeObjectURL;
    } else {
      urlCtor.revokeObjectURL = originalRevokeObjectURL;
    }
    dom.window.close();
    dom?.window?.close();
  });

  async function resetDatabase(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase('lumiread_database');
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('database delete blocked'));
    });
  }

  beforeEach(async () => {
    await resetDatabase();
  });

  /** 用原生 IDB 事务直接写 store（模拟幽灵 meta / 迁移中断等脏状态）。 */
  function mutateRawStore(storeName: string, fn: (store: IDBObjectStore) => void): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const openReq = indexedDB.open('lumiread_database', 3);
      openReq.onupgradeneeded = () => {
        const db = openReq.result;
        if (!db.objectStoreNames.contains('books')) {
          db.createObjectStore('books', { keyPath: 'id' }).createIndex('by-lastRead', 'lastReadAt');
        }
        if (!db.objectStoreNames.contains('bookMeta')) {
          const metaStore = db.createObjectStore('bookMeta', { keyPath: 'id' });
          metaStore.createIndex('by-lastRead', 'lastReadAt');
          metaStore.createIndex('by-sourcePath', 'sourcePath');
        }
        if (!db.objectStoreNames.contains('highlights')) {
          db.createObjectStore('highlights', { keyPath: 'id' }).createIndex('by-bookId', 'bookId');
        }
        if (!db.objectStoreNames.contains('bookmarks')) {
          db.createObjectStore('bookmarks', { keyPath: 'id' }).createIndex('by-bookId', 'bookId');
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings');
        }
      };
      openReq.onsuccess = () => {
        const db = openReq.result;
        try {
          const tx = db.transaction(storeName, 'readwrite');
          fn(tx.objectStore(storeName));
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error ?? new Error('transaction aborted'));
          };
        } catch (err) {
          db.close();
          reject(err);
        }
      };
      openReq.onerror = () => reject(openReq.error);
    });
  }

  interface HarnessSnapshot {
    books: BookMetadata[];
    currentBook: BookMetadata | null;
    mdParseResult: MarkdownParseResult | null;
    epubParseResult: EpubParseResult | null;
    toc: TocItem[];
    activeTocId: string | null;
    currentChapterIndex: number;
    pendingAnchor: string | null;
    isLoading: boolean;
  }

  interface HarnessRefs {
    loadSeqRef: { current: number };
    deletedBookIdsRef: { current: Set<string> };
    currentBookRef: { current: BookMetadata | null };
    pendingProgressRef: { current: unknown };
    activeBlobUrlsRef: { current: string[] };
    hiddenFileInputRef: { current: HTMLInputElement | null };
  }

  interface HarnessActions {
    openFilePayload(payload: ElectronFilePayload): Promise<void>;
    reloadTextSource(sessionId: string, bookId: string): Promise<boolean>;
    handleFileLoaded(file: File, opts?: { source?: 'drop' | 'input' }): Promise<void>;
    handleOpenFilePicker(): Promise<void>;
    handleOpenSampleMd(): Promise<void>;
    handleOpenSampleEpub(): Promise<void>;
    handleSelectBook(bookId: string, opts?: { keepPendingAnchor?: boolean }): Promise<void>;
    handleDeleteBook(bookId: string): Promise<boolean>;
  }

  interface HarnessRuntime {
    queue: SerializedWriteQueue;
    enqueueImplRef: { current: (save: () => Promise<void>) => Promise<void> };
    initialBooks: BookMetadata[];
  }

  interface HarnessApiBundle {
    actions: HarnessActions;
    state: () => HarnessSnapshot;
    refs: HarnessRefs;
  }

  /**
   * 测试侧读取最近一次渲染发布的 hook API。
   *
   * 不能用「props 里的 ref 对象」发布：react-hooks/immutability 禁止组件在
   * effect 里修改 props（runtime.apiRef.current = ...）。测试串行执行且同一时刻
   * 只挂载一个 Harness，因此模块级发布槽是等价且 lint 干净的实现。
   */
  let publishedHarnessApi: HarnessApiBundle | null = null;

  interface Harness {
    actions: HarnessActions;
    state(): HarnessSnapshot;
    refs(): HarnessRefs;
    enqueueImplRef: { current: (save: () => Promise<void>) => Promise<void> };
    queue: SerializedWriteQueue;
    unmount(): Promise<void>;
  }

  /**
   * 真实 hook 组合 Harness：
   * - 与 ReaderContext 相同的 state/ref 结构；
   * - flushPendingProgress 语义：清掉写队列的失败记录（本 Harness 不产生进度写，
   *   失败记录只可能来自被测动作本身，与 ReaderContext 的 catch 行为保持一致）；
   * - currentBookRef 用 effect 同步，模拟 ReaderContext。
   */
  function BookFileActionsHarness({ runtime }: { runtime: HarnessRuntime }) {
    const React: typeof import('react') = modules.React;
    const [books, setBooks] = React.useState<BookMetadata[]>(runtime.initialBooks);
    const [currentBook, setCurrentBook] = React.useState<BookMetadata | null>(null);
    const [mdParseResult, setMdParseResult] = React.useState<MarkdownParseResult | null>(null);
    const [epubParseResult, setEpubParseResult] = React.useState<EpubParseResult | null>(null);
    const [toc, setToc] = React.useState<TocItem[]>([]);
    const [activeTocId, setActiveTocId] = React.useState<string | null>(null);
    const [currentChapterIndex, setCurrentChapterIndex] = React.useState<number>(0);
    const [pendingAnchor, setPendingAnchor] = React.useState<string | null>(null);
    const [isLoading, setIsLoading] = React.useState<boolean>(false);
    const [, setOpenSequence] = React.useState<number>(0);

    const hiddenFileInputRef = React.useRef<HTMLInputElement | null>(null);
    const activeBlobUrlsRef = React.useRef<string[]>([]);
    const loadSeqRef = React.useRef<number>(0);
    const currentBookRef = React.useRef<BookMetadata | null>(null);
    const deletedBookIdsRef = React.useRef<Set<string>>(new Set<string>());
    const pendingProgressRef = React.useRef<{
      bookId: string;
      progress: number;
      currentLocation?: string;
      chapterIndex?: number;
    } | null>(null);

    React.useEffect(() => {
      currentBookRef.current = currentBook;
    }, [currentBook]);

    const flushPendingProgress = React.useCallback(async () => {
      try {
        await runtime.queue.flush();
      } catch {
        // ReaderContext 同样把进度刷新失败降级为 console/toast 层，不阻断导航。
      }
    }, [runtime]);

    // 读最新写入实现：测试可在不重新 render 的情况下注入 reject 版本。
    const enqueueBookSave = React.useCallback(
      (save: () => Promise<void>) => runtime.enqueueImplRef.current(save),
      [runtime],
    );

    const { loadMarkdownContent, loadEpubBlob } = modules.useBookContentLoader({
      sessionRefs: { loadSeqRef, activeBlobUrlsRef },
      stateActions: {
        beginContentLoad: (keepPendingAnchor: boolean) => {
          if (!keepPendingAnchor) setPendingAnchor(null);
          setIsLoading(true);
        },
        finishContentLoad: () => setIsLoading(false),
        replaceTextContent: (result: MarkdownParseResult) => {
          setMdParseResult(result);
          setToc(result.toc);
        },
        commitBookOpen: (commit: import('../../src/hooks/useBookContentLoader').BookOpenCommit) => {
          setCurrentBook(commit.book);
          setMdParseResult(commit.format === 'text' ? commit.result : null);
          setEpubParseResult(commit.format === 'epub' ? commit.result : null);
          setToc(commit.result.toc);
          setActiveTocId(null);
          setCurrentChapterIndex(commit.chapterIndex);
          setOpenSequence(commit.sequence);
        },
      },
    });

    const actions: HarnessActions = modules.useBookFileActions({
      persistence: { flushPendingProgress, enqueueBookSave },
      loaderActions: { loadMarkdownContent, loadEpubBlob },
      sessionRefs: {
        loadSeqRef,
        deletedBookIdsRef,
        currentBookRef,
        activeBlobUrlsRef,
        pendingProgressRef,
        hiddenFileInputRef,
      },
      stateActions: {
        updateBookList: setBooks,
        clearPendingAnchor: () => setPendingAnchor(null),
        cancelBookLoad: () => {
          setIsLoading(false);
          setPendingAnchor(null);
        },
        resetReaderSession: () => {
          setCurrentBook(null);
          setMdParseResult(null);
          setEpubParseResult(null);
          setToc([]);
          setActiveTocId(null);
          setCurrentChapterIndex(0);
        },
      },
      limits: {
        maxWebEpubSizeBytes: 500 * 1024 * 1024,
        maxWebTextSizeBytes: 50 * 1024 * 1024,
      },
    });

    // 把最新 API / 状态发布给测试（模块级发布槽；不修改 props）。
    React.useEffect(() => {
      publishedHarnessApi = {
        actions,
        state: () => ({
          books,
          currentBook,
          mdParseResult,
          epubParseResult,
          toc,
          activeTocId,
          currentChapterIndex,
          pendingAnchor,
          isLoading,
        }),
        refs: {
          loadSeqRef,
          deletedBookIdsRef,
          currentBookRef,
          pendingProgressRef,
          activeBlobUrlsRef,
          hiddenFileInputRef,
        },
      };
    });

    return React.createElement('div');
  }

  async function actRun(fn: () => Promise<unknown> | void): Promise<void> {
    await modules.React.act(async () => {
      await fn();
    });
  }

  async function createHarness(): Promise<Harness> {
    const queue = new modules.SerializedWriteQueue();
    const enqueueImplRef = {
      current: (save: () => Promise<void>) => queue.run(save),
    };
    const initialBooks = (await modules.StorageService.getAllBooks()) as BookMetadata[];
    const runtime: HarnessRuntime = {
      queue,
      enqueueImplRef,
      initialBooks,
    };
    publishedHarnessApi = null;

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    assert.ok(modules.createRoot, 'React root factory must be installed after the DOM');
    const root = trackReactRoot(modules.createRoot(container));
    await modules.React.act(async () => {
      root.render(modules.React.createElement(BookFileActionsHarness, { runtime }));
    });
    if (!publishedHarnessApi) {
      throw new Error('harness failed to publish its API');
    }

    return {
      get actions() {
        return publishedHarnessApi!.actions;
      },
      state() {
        return publishedHarnessApi!.state();
      },
      refs() {
        return publishedHarnessApi!.refs;
      },
      enqueueImplRef,
      queue,
      async unmount() {
        await modules.React.act(async () => {
          root.unmount();
        });
        container.remove();
        publishedHarnessApi = null;
      },
    };
  }

  /**
   * 统一的用例收尾：订阅/退订 toast、挂载/卸载 Harness。
   * setup 在挂载前执行（用于先写入数据库，让 Harness 初始书架快照包含预置书）。
   */
  async function runHarness(
    fn: (ctx: { harness: Harness; toasts: string[] }) => Promise<void>,
    setup?: () => Promise<void>,
  ): Promise<void> {
    if (setup) await setup();
    const toasts: string[] = [];
    const unsubscribe = modules.subscribeToast(message => toasts.push(message));
    let harness: Harness | null = null;
    try {
      harness = await createHarness();
      await fn({ harness, toasts });
    } finally {
      unsubscribe();
      if (harness) await harness.unmount();
    }
  }

  /** 临时替换 StorageService 方法，返回恢复函数（用例内必须在 finally 调用）。 */
  function replaceStorageMethod<Key extends keyof typeof StorageService>(
    name: Key,
    implementation: (typeof StorageService)[Key],
  ): () => void {
    const storage = modules.StorageService;
    const original = Object.getOwnPropertyDescriptor(storage, name);
    Object.defineProperty(storage, name, {
      value: implementation,
      configurable: true,
      writable: true,
    });
    return () => {
      if (original) Object.defineProperty(storage, name, original);
      else Reflect.deleteProperty(storage, name);
    };
  }

  function makeBook(overrides: Partial<BookData> & { id: string }): BookData {
    return {
      title: overrides.id,
      format: 'markdown',
      fileSize: 100,
      addedAt: 1000,
      lastReadAt: 1000,
      readingProgress: 0,
      rawContent: '# Book\n\nBody text.',
      ...overrides,
    };
  }

  function mdPayload(
    name: string,
    content: string,
    { path = `/books/${name}` }: { path?: string } = {},
  ): SessionFilePayload {
    return { ...buildTextPayload(path, content), name, persistence: 'session' };
  }

  function epubPayload(name: string, bytes: ArrayBuffer): SessionFilePayload {
    return { ...buildBinaryPayload(`/books/${name}`, Buffer.from(bytes)), persistence: 'session' };
  }

  function fakeFile(name: string, size: number, read: () => Promise<ArrayBuffer>): File {
    return { name, size, arrayBuffer: read } as unknown as File;
  }

  function flattenToc(items: TocItem[]): TocItem[] {
    return items.flatMap(item => [item, ...(item.children ? flattenToc(item.children) : [])]);
  }

  function assertToast(toasts: string[], expected: string): void {
    assert.ok(
      toasts.some(message => message === expected),
      `expected toast ${JSON.stringify(expected)}; observed: ${JSON.stringify(toasts)}`,
    );
  }

  function assertNoToastContaining(toasts: string[], fragment: string): void {
    assert.ok(
      !toasts.some(message => message.includes(fragment)),
      `did not expect a toast containing ${JSON.stringify(fragment)}; observed: ${JSON.stringify(toasts)}`,
    );
  }

  /** 现场构造最小合法 EPUB（container.xml + content.opf + 单章 spine）。 */
  async function makeMinimalEpubBytes(): Promise<ArrayBuffer> {
    const zip = new modules.JSZip();
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
    );
    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">urn:uuid:lumiread-integration-harness</dc:identifier>
    <dc:title>Minimal EPUB Title</dc:title>
    <dc:creator>Harness Author</dc:creator>
    <dc:language>zh-CN</dc:language>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>`,
    );
    zip.file(
      'OEBPS/ch1.xhtml',
      `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter One</title></head>
<body><h1>Chapter One</h1><p>Hello from the integration harness.</p></body>
</html>`,
    );
    return (await zip.generateAsync({ type: 'arraybuffer' })) as ArrayBuffer;
  }

  // ============================================================================
  // 稳定行为：当前生产代码下必须全绿
  // ============================================================================

  test('本地大 EPUB 按路径重开，不保存归档副本；文件丢失时提示重新定位且不删除书架', async () => {
    await runHarness(async ({ harness, toasts }) => {
      const bytes = await makeMinimalEpubBytes();
      const payload = {
        ...buildBinaryPayload('C:\\Books\\local.epub', Buffer.from(bytes)),
        name: 'local.epub',
        persistence: 'source',
        sourceToken: 'signed-local',
        fileSize: 20 * 1024 * 1024,
      } satisfies ElectronFilePayload;
      await actRun(() => harness.actions.openFilePayload(payload));
      const id = harness.state().currentBook!.id;
      assert.equal((await StorageService.getBook(id))?.epubBlob, undefined);
      assert.equal(harness.state().epubParseResult?.chapters[0].htmlContent, '');
      assert.match(harness.state().epubParseResult?.activeChapter?.htmlContent ?? '', /Hello from/);
      const calls: string[] = [];
      Object.defineProperty(dom.window, 'electronAPI', {
        configurable: true,
        value: {
          readSourceFile: async (filePath: string, token: string) => {
            calls.push(`${filePath}|${token}`);
            return payload;
          },
        },
      });
      await actRun(() => harness.actions.handleSelectBook(id));
      assert.deepEqual(calls, ['C:\\Books\\local.epub|signed-local']);
      assert.equal(harness.state().currentBook?.id, id);
      Object.defineProperty(dom.window, 'electronAPI', {
        configurable: true,
        value: { readSourceFile: async () => null },
      });
      await actRun(() => harness.actions.handleSelectBook(id));
      assert.ok(toasts.some(message => /移动|删除|重新定位/.test(message)));
      assert.ok(await StorageService.getBookMeta(id), '文件丢失不得删除书架、进度和批注身份');
      await StorageService.saveHighlight({
        id: 'local-source-highlight',
        bookId: id,
        text: 'Hello',
        color: 'yellow',
        createdAt: 1,
      });
      await actRun(() =>
        harness.actions.openFilePayload({
          ...payload,
          path: 'C:\\Moved\\local.epub',
          sourceToken: 'signed-moved',
        }),
      );
      assert.equal(harness.state().currentBook?.id, id, '重新定位同一内容时保留书籍身份');
      assert.equal((await StorageService.getBookMeta(id))?.sourcePath, 'C:\\Moved\\local.epub');
      assert.equal((await StorageService.getHighlights(id))[0]?.id, 'local-source-highlight');
    });
  });

  test('手动重载本地 Markdown 更新正文与图片会话，保留书籍身份、进度和划词', async () => {
    await runHarness(async ({ harness }) => {
      const before = {
        ...buildTextPayload('/books/local.md', '# Before\n\nKeep this highlight.'),
        sessionId: 'a'.repeat(64),
        persistence: 'source' as const,
        sourceToken: 'signed-local',
      };
      await actRun(() => harness.actions.openFilePayload(before));
      const book = harness.state().currentBook;
      assert.ok(book);
      harness.refs().currentBookRef.current = {
        ...book,
        readingProgress: 37,
        currentLocation: '37',
      };
      await StorageService.saveHighlight({
        id: 'keep-highlight',
        bookId: book.id,
        text: 'Keep this highlight.',
        color: 'yellow',
        createdAt: 1,
      });
      const updated = {
        ...buildTextPayload(before.path, '# After\n\nKeep this highlight.\n\n![Local](./pic.png)'),
        sessionId: 'b'.repeat(64),
        persistence: 'session' as const,
      };
      Object.defineProperty(dom.window, 'electronAPI', {
        configurable: true,
        value: {
          reloadSource: async (id: string) => {
            assert.equal(id, before.sessionId);
            return updated;
          },
        },
      });
      try {
        await actRun(async () => {
          assert.equal(await harness.actions.reloadTextSource(before.sessionId, book.id), true);
        });
        assert.equal(harness.state().currentBook?.id, book.id);
        assert.equal(harness.state().currentBook?.readingProgress, 37);
        assert.equal(harness.state().currentBook?.currentLocation, '37');
        assert.match(harness.state().mdParseResult?.html ?? '', /After/);
        assert.ok(
          harness
            .state()
            .mdParseResult?.html.includes(`lumiread-asset://md/${updated.sessionId}/pic.png`),
        );
        assert.equal(
          (await StorageService.getBook(book.id))?.contentFingerprint,
          updated.contentFingerprint,
        );
        assert.deepEqual(
          (await StorageService.getHighlights(book.id)).map(item => item.id),
          ['keep-highlight'],
        );
      } finally {
        Reflect.deleteProperty(dom.window, 'electronAPI');
      }
    });
  });

  test('Electron 拖拽优先使用本地会话，小文件可回退，大文件只保存重定位元数据', async () => {
    await runHarness(async ({ harness, toasts }) => {
      const large = {
        ...mdPayload('large.md', '# Large'),
        fileSize: LOCAL_BOOK_CACHE_LIMIT_BYTES + 1,
      };
      const requested: File[] = [];
      const original = Object.getOwnPropertyDescriptor(dom.window, 'electronAPI');
      Object.defineProperty(dom.window, 'electronAPI', {
        configurable: true,
        value: {
          openDroppedFile: async (file: File) => {
            requested.push(file);
            return file.name === 'large.md' ? large : null;
          },
        },
      });
      try {
        const smallFile = fakeFile(
          'small.md',
          LOCAL_BOOK_CACHE_LIMIT_BYTES,
          async () => new TextEncoder().encode('# Small').buffer,
        );
        await actRun(() => harness.actions.handleFileLoaded(smallFile));
        assert.deepEqual(requested, [smallFile]);
        const smallId = harness.state().currentBook!.id;
        assert.equal((await StorageService.getBook(smallId))?.rawContent, '# Small');

        const noRendererRead = async () => assert.fail('大文件不得回退到 renderer 读盘');
        const largeFile = fakeFile('large.md', large.fileSize, noRendererRead);
        await actRun(() => harness.actions.handleFileLoaded(largeFile));
        assert.deepEqual(requested, [smallFile, largeFile]);
        const largeId = harness.state().currentBook!.id;
        const largeBook = await StorageService.getBook(largeId);
        assert.equal(largeBook?.sourcePath, large.path);
        assert.equal(largeBook?.contentFingerprint, large.contentFingerprint);
        assert.equal(largeBook?.sourceToken, undefined);
        assert.equal(largeBook?.rawContent, undefined);

        await actRun(() =>
          harness.actions.handleFileLoaded(
            fakeFile('untrusted.md', large.fileSize, noRendererRead),
          ),
        );
        assert.equal(harness.state().currentBook?.id, largeId);
        assertToast(toasts, '无法读取此大文件，请使用“打开文件”选择本地文件');

        // Electron 中 <input type="file"> 选中的 >10 MiB 文件（source: 'input'）不受拖拽门禁拦截。
        const pickedLarge = fakeFile(
          'picked-large.md',
          LOCAL_BOOK_CACHE_LIMIT_BYTES + 1,
          async () => new TextEncoder().encode('# Picked Large').buffer,
        );
        const requestedBeforeInput = requested.length;
        await actRun(() => harness.actions.handleFileLoaded(pickedLarge, { source: 'input' }));
        assert.equal(requested.length, requestedBeforeInput, 'input 来源不应触发 openDroppedFile');
        assert.equal(harness.state().currentBook?.title, 'picked-large');
      } finally {
        if (original) Object.defineProperty(dom.window, 'electronAPI', original);
        else Reflect.deleteProperty(dom.window, 'electronAPI');
      }
    });
  });

  test('Electron openDroppedFile 抛错时平稳吞错并提示用户', async () => {
    await runHarness(async ({ harness, toasts }) => {
      const original = Object.getOwnPropertyDescriptor(dom.window, 'electronAPI');
      const origError = console.error;
      console.error = () => {};
      Object.defineProperty(dom.window, 'electronAPI', {
        configurable: true,
        value: {
          openDroppedFile: async () => {
            throw new Error('IPC denied');
          },
        },
      });
      try {
        const dropped = fakeFile('blocked-drop.md', LOCAL_BOOK_CACHE_LIMIT_BYTES + 1, async () =>
          assert.fail('IPC 失败后不得回退 renderer 读盘'),
        );
        await actRun(() => harness.actions.handleFileLoaded(dropped, { source: 'drop' }));
        assert.equal(harness.state().currentBook, null);
        assertToast(toasts, '无法读取此大文件，请使用“打开文件”选择本地文件');
      } finally {
        console.error = origError;
        if (original) Object.defineProperty(dom.window, 'electronAPI', original);
        else Reflect.deleteProperty(dom.window, 'electronAPI');
      }
    });
  });

  test('会话级大文件拖拽不会覆盖同一本书的历史离线副本', async () => {
    const content = '# 已离线保存';
    const payload = {
      ...mdPayload('session-copy.md', content),
      fileSize: LOCAL_BOOK_CACHE_LIMIT_BYTES + 1,
    };
    const id = 'book-' + payload.contentFingerprint;
    await runHarness(
      async ({ harness }) => {
        await actRun(() => harness.actions.openFilePayload(payload));
        assert.equal(harness.state().currentBook?.id, id);
        assert.equal(
          harness.state().currentBook?.sourcePath,
          undefined,
          '内存中的 currentBook 与保留的离线 bookMeta 保持一致',
        );
        assert.equal((await StorageService.getBook(id))?.rawContent, content);
        assert.equal((await StorageService.getBookMeta(id))?.sourcePath, undefined);
      },
      () =>
        StorageService.saveBook(makeBook({ id, fileSize: payload.fileSize, rawContent: content })),
    );
  });

  test(
    '[稳定] openFilePayload Markdown：books/bookMeta 落库且解析状态正确，无错误 toast',
    { timeout: 10000 },
    async () => {
      await runHarness(async ({ harness, toasts }) => {
        const content = '# Alpha\n\nIntro paragraph.\n\n## Beta\n\nMore text.\n';
        await actRun(() => harness.actions.openFilePayload(mdPayload('alpha.md', content)));

        const state = harness.state();
        assert.ok(state.currentBook, 'currentBook must be set after a successful open');
        assert.match(state.currentBook!.id, /^book-[0-9a-f]+$/, 'fingerprint id must be stable');
        assert.equal(state.currentBook!.format, 'markdown');
        assert.equal(state.currentBook!.title, 'alpha');
        assert.equal(state.currentBook!.fileSize, content.length);

        assert.ok(state.mdParseResult, 'Markdown parse result must be committed');
        assert.equal(state.epubParseResult, null);
        assert.deepEqual(
          flattenToc(state.mdParseResult!.toc).map(item => item.title),
          ['Alpha', 'Beta'],
        );
        assert.deepEqual(state.toc, state.mdParseResult!.toc);
        assert.equal(state.activeTocId, null);
        assert.equal(state.currentChapterIndex, 0);
        assert.equal(state.pendingAnchor, null);
        assert.equal(state.isLoading, false);

        assert.equal(state.books.length, 1, '书架必须出现且只出现这一本书');
        assert.equal(state.books[0].id, state.currentBook!.id);

        const storedBook = await modules.StorageService.getBook(state.currentBook!.id);
        assert.equal(storedBook?.rawContent, content);
        const storedMeta = await modules.StorageService.getBookMeta(state.currentBook!.id);
        assert.equal(storedMeta?.format, 'markdown');
        assert.equal(storedMeta?.title, 'alpha');
        assert.deepEqual(toasts, [], '成功打开不得产生错误 toast');
      });
    },
  );

  test(
    '[稳定] openFilePayload TXT：走纯文本管线（format=txt，无 Markdown 标题）',
    { timeout: 10000 },
    async () => {
      await runHarness(async ({ harness, toasts }) => {
        const content =
          'Plain text line one.\n\nSecond paragraph with # hash and _underscore_ and **bold** markers.\n';
        await actRun(() => harness.actions.openFilePayload(mdPayload('notes.txt', content)));

        const state = harness.state();
        assert.equal(state.currentBook?.format, 'txt');
        assert.equal(state.currentBook?.title, 'notes');
        assert.ok(state.mdParseResult, 'TXT still produces a MarkdownParseResult-shaped result');
        assert.deepEqual(state.mdParseResult!.toc, [], '纯文本没有标题层级');
        assert.equal(state.mdParseResult!.frontmatter, null);
        assert.ok(state.mdParseResult!.html.includes('<p>'), '纯文本必须被段落化');
        assert.ok(
          state.mdParseResult!.html.includes('Second paragraph with # hash'),
          '纯文本中的 # 必须保持字面量，不得被当作 Markdown 标题',
        );
        assert.ok(!state.mdParseResult!.html.includes('<h1'), 'TXT 不应产生标题元素');

        const storedBook = await modules.StorageService.getBook(state.currentBook!.id);
        assert.equal(storedBook?.rawContent, content);
        assert.equal(storedBook?.format, 'txt');
        assert.deepEqual(toasts, []);
      });
    },
  );

  test(
    '[稳定] openFilePayload EPUB：ArrayBuffer payload 解析成功并保持 epubBlob 入库',
    { timeout: 10000 },
    async () => {
      const epubBytes = await makeMinimalEpubBytes();
      await runHarness(async ({ harness, toasts }) => {
        await actRun(() =>
          harness.actions.openFilePayload(epubPayload('minimal-epub.epub', epubBytes)),
        );

        const state = harness.state();
        assert.equal(state.currentBook?.format, 'epub');
        assert.equal(state.currentBook?.title, 'minimal-epub');
        assert.equal(state.mdParseResult, null);
        assert.ok(state.epubParseResult, 'EPUB parse result must be committed');
        assert.equal(state.epubParseResult!.chapters.length, 1, '单章 spine 必须解析出一章');
        assert.equal(state.toc.length, 1, '无 NAV/NCX 时 TOC 回退到 spine 章节');

        const bookId = state.currentBook!.id;
        const storedBook = await modules.StorageService.getBook(bookId);
        assert.ok(storedBook?.epubBlob instanceof Blob, 'books 记录必须含 epubBlob');
        assert.ok((storedBook!.epubBlob as Blob).size > 0);
        assert.equal(storedBook?.rawContent, undefined);
        const storedMeta = await modules.StorageService.getBookMeta(bookId);
        assert.equal(storedMeta?.format, 'epub');
        assert.equal(storedMeta?.totalChapters, 1);
        assert.deepEqual(toasts, []);
      });
    },
  );

  test('[稳定] openFilePayload 缺少内容/不支持扩展名的三种提示', { timeout: 10000 }, async () => {
    await runHarness(async ({ harness, toasts }) => {
      const missingText = mdPayload('missing-content.md', 'fixture');
      const missingData = epubPayload('missing-data.epub', new ArrayBuffer(0));
      // 注入不符合契约的线缆载荷，验证运行时仍给出明确错误。
      Reflect.deleteProperty(missingText, 'content');
      Reflect.deleteProperty(missingData, 'data');
      await actRun(() => harness.actions.openFilePayload(missingText));
      await actRun(() => harness.actions.openFilePayload(missingData));
      await actRun(() => harness.actions.openFilePayload(mdPayload('unsupported.pdf', 'pdf-ish')));

      assert.deepEqual(toasts, [
        '无法读取文本文件内容',
        '无法读取 EPUB 文件内容',
        '仅支持打开 .md, .markdown, .epub, .txt 格式文件',
      ]);
      assert.equal(harness.state().currentBook, null);
      assert.equal(harness.state().books.length, 0);
      assert.equal((await modules.StorageService.getAllBooks()).length, 0);
    });
  });

  test(
    '[稳定] 指纹去重：同一 Markdown 连续打开只保留一条书架记录且复用 addedAt',
    { timeout: 10000 },
    async () => {
      await runHarness(async ({ harness, toasts }) => {
        const content = '# Dedup\n\nSame content, opened twice.';
        const payload = mdPayload('same.md', content);
        await actRun(() => harness.actions.openFilePayload(payload));
        const firstId = harness.state().currentBook!.id;
        const firstMeta = await modules.StorageService.getBookMeta(firstId);
        assert.ok(firstMeta, 'sanity: first open persisted bookMeta');

        await flushAsyncWork();
        await actRun(() => harness.actions.openFilePayload(payload));

        const state = harness.state();
        assert.equal(state.books.length, 1, '同一内容不得产生第二条书架记录');
        assert.equal(state.currentBook!.id, firstId, 'book id 必须稳定');
        assert.equal((await modules.StorageService.getAllBooks()).length, 1, 'bookMeta 只有一条');
        assert.equal(
          (await modules.StorageService.getBookMeta(firstId))?.addedAt,
          firstMeta!.addedAt,
          '第二次打开必须复用 existing.addedAt',
        );
        assert.deepEqual(toasts, []);
      });
    },
  );

  test(
    'sourcePath 内容指纹变化时建立独立 BookData，保留旧书进度与 Highlight',
    { timeout: 10000 },
    async () => {
      await runHarness(async ({ harness, toasts }) => {
        const sourcePath = 'C:\\books\\a.md';
        await actRun(() =>
          harness.actions.openFilePayload(
            mdPayload('a.md', '# Version One\n\nfirst content', { path: sourcePath }),
          ),
        );
        const firstId = harness.state().currentBook!.id;
        await modules.StorageService.updateProgress(firstId, 73, '73', 2);
        await modules.StorageService.saveHighlight({
          id: 'original-highlight',
          bookId: firstId,
          text: 'first content',
          color: 'yellow',
          createdAt: 1,
        });

        await flushAsyncWork();
        await actRun(() =>
          harness.actions.openFilePayload(
            mdPayload('a.md', '# Version Two\n\nchanged content', { path: sourcePath }),
          ),
        );

        const state = harness.state();
        const secondId = state.currentBook!.id;
        assert.equal(state.books.length, 2, '内容不同的书籍必须独立入库');
        assert.notEqual(secondId, firstId, '同一路径不得冒用旧书 id');
        assert.equal(state.currentBook!.readingProgress, 0);
        assert.equal(state.currentBook!.currentLocation, undefined);
        assert.equal(state.currentBook!.currentChapterIndex, undefined);
        const storedBook = await modules.StorageService.getBook(firstId);
        assert.equal(storedBook?.rawContent, '# Version One\n\nfirst content');
        assert.equal((await modules.StorageService.getBookMeta(firstId))?.readingProgress, 73);
        assert.equal(
          (await modules.StorageService.getBook(secondId))?.rawContent,
          '# Version Two\n\nchanged content',
        );
        assert.equal((await modules.StorageService.getHighlights(firstId)).length, 1);
        assert.deepEqual(await modules.StorageService.getHighlights(secondId), []);
        await modules.StorageService.updateProgress(secondId, 21, '21');
        await actRun(() =>
          harness.actions.openFilePayload(
            mdPayload('a.md', '# Version Two\n\nchanged content', { path: sourcePath }),
          ),
        );
        assert.equal(
          harness.state().currentBook!.id,
          secondId,
          '重复打开覆盖后的文件仍须按指纹去重',
        );
        assert.equal(harness.state().currentBook!.readingProgress, 21);
        assert.equal((await modules.StorageService.getAllBooks()).length, 2);
        assert.deepEqual(toasts, []);
      });
    },
  );

  for (const format of ['md', 'txt', 'empty', 'epub']) {
    test('Electron 与 Web 共用内容身份和进度：' + format, { timeout: 10000 }, async () => {
      const name = format === 'empty' ? 'empty.txt' : 'shared.' + format;
      const text = format === 'empty' ? '\u3000 \n' : '# Shared\n\n同一本书的内容。';
      const bytes =
        format === 'epub' ? await makeMinimalEpubBytes() : new TextEncoder().encode(text).buffer;
      await runHarness(async ({ harness, toasts }) => {
        const payload = format === 'epub' ? epubPayload(name, bytes) : mdPayload(name, text);
        await actRun(() => harness.actions.openFilePayload(payload));
        const bookId = harness.state().currentBook!.id;
        const meta = await StorageService.getBookMeta(bookId);
        assert.equal(meta?.contentFingerprint, payload.contentFingerprint, '持久化主进程字节指纹');
        await StorageService.updateProgress(bookId, 52, '52');
        await actRun(() =>
          harness.actions.handleFileLoaded(fakeFile(name, bytes.byteLength, async () => bytes)),
        );
        assert.equal(harness.state().currentBook!.id, bookId);
        assert.equal(harness.state().currentBook!.readingProgress, 52);
        assert.equal(harness.state().books.length, 1);
        if (format === 'epub') {
          await actRun(() =>
            harness.actions.openFilePayload(epubPayload('binary-without-extension', bytes)),
          );
          assert.equal(harness.state().currentBook!.id, bookId);
          assert.equal((await StorageService.getBook(bookId))?.epubBlob?.size, bytes.byteLength);
        }
        assert.deepEqual(toasts, []);
      });
    });
  }

  test('[稳定] 保存失败 toast 且重新打开成功后墓碑被清除', { timeout: 10000 }, async () => {
    await runHarness(async ({ harness, toasts }) => {
      const payload = mdPayload('fail-once.md', '# Fail\n\nbody');
      const realEnqueue = harness.enqueueImplRef.current;
      harness.enqueueImplRef.current = () =>
        harness.queue.run(async () => {
          throw new Error('simulated book save failure');
        });

      await actRun(() => harness.actions.openFilePayload(payload));

      assertToast(toasts, '书籍保存失败，本次打开不会被记录到书架');
      assert.equal(toasts.filter(t => t.includes('书籍保存失败')).length, 1);
      const bookId = harness.state().currentBook!.id;
      assert.equal(
        await modules.StorageService.getBookMeta(bookId),
        undefined,
        '保存失败不得落库 bookMeta',
      );
      assert.equal(await modules.StorageService.getBook(bookId), undefined);
      assert.equal(harness.state().books.length, 0);

      // 模拟删除路径留下的墓碑：重新打开同一文件并成功入库后必须被清除。
      harness.refs().deletedBookIdsRef.current.add(bookId);
      harness.enqueueImplRef.current = realEnqueue;

      await actRun(() => harness.actions.openFilePayload(payload));

      assert.equal(harness.state().currentBook!.id, bookId, '重开后 book id 仍稳定');
      assert.ok(await modules.StorageService.getBook(bookId), '重开后必须成功入库');
      assert.ok(await modules.StorageService.getBookMeta(bookId));
      assert.equal((await modules.StorageService.getAllBooks()).length, 1);
      assert.equal(
        harness.refs().deletedBookIdsRef.current.has(bookId),
        false,
        '成功入库后必须清除墓碑',
      );
      assertNoToastContaining(toasts, '打开书籍失败');
    });
  });

  test(
    '[稳定] handleFileLoaded：文本恰好 50MB 不被“过大”拦截，读取失败提示读取错误',
    { timeout: 10000 },
    async () => {
      await runHarness(async ({ harness, toasts }) => {
        let arrayBufferCalled = false;
        const file = fakeFile('exactly-limit.md', 50 * 1024 * 1024, async () => {
          arrayBufferCalled = true;
          throw new Error('simulated file read failure');
        });
        await actRun(() => harness.actions.handleFileLoaded(file));

        assert.equal(arrayBufferCalled, true, 'size === 50MB 必须进入读取阶段（上限判断是 >）');
        assertToast(toasts, '文件内容读取失败，无法打开');
        assertNoToastContaining(toasts, '过大');
        assert.equal(harness.state().books.length, 0);
      });
    },
  );

  test('[稳定] handleFileLoaded：文本 50MB+1 拒绝并提示超限', { timeout: 10000 }, async () => {
    await runHarness(async ({ harness, toasts }) => {
      let arrayBufferCalled = false;
      const file = fakeFile('over-limit.md', 50 * 1024 * 1024 + 1, async () => {
        arrayBufferCalled = true;
        return new ArrayBuffer(0);
      });
      await actRun(() => harness.actions.handleFileLoaded(file));

      assertToast(toasts, '文本文件过大（超过 50MB），无法打开');
      assert.equal(arrayBufferCalled, false, '超限文件不得再读取内容');
      assert.equal(harness.state().books.length, 0);
    });
  });

  test('[稳定] handleFileLoaded：EPUB 500MB+1 拒绝并提示超限', { timeout: 10000 }, async () => {
    await runHarness(async ({ harness, toasts }) => {
      let arrayBufferCalled = false;
      const file = fakeFile('huge.epub', 500 * 1024 * 1024 + 1, async () => {
        arrayBufferCalled = true;
        return new ArrayBuffer(0);
      });
      await actRun(() => harness.actions.handleFileLoaded(file));

      assertToast(toasts, 'EPUB 文件过大（超过 500MB），无法打开');
      assert.equal(arrayBufferCalled, false, '超限 EPUB 不得再读取内容');
      assert.equal(harness.state().books.length, 0);
    });
  });

  test(
    '[稳定] handleFileLoaded：arrayBuffer 读取失败提示读取错误',
    { timeout: 10000 },
    async () => {
      await runHarness(async ({ harness, toasts }) => {
        const file = fakeFile('broken.md', 10, async () => {
          throw new Error('simulated file read failure');
        });
        await actRun(() => harness.actions.handleFileLoaded(file));

        assertToast(toasts, '文件内容读取失败，无法打开');
        assert.equal(harness.state().books.length, 0);
        assert.equal(harness.state().currentBook, null);
      });
    },
  );

  test(
    '[稳定] handleDeleteBook：级联删除当前书并清空 currentBook/parse/TOC/章节状态',
    { timeout: 10000 },
    async () => {
      const bookA = makeBook({
        id: 'book-delete-a',
        title: 'Delete A',
        rawContent: '# A\n\nAlpha content',
      });
      const bookB = makeBook({
        id: 'book-delete-b',
        title: 'Delete B',
        rawContent: '# B\n\nBeta content',
      });
      const highlight: Highlight = {
        id: 'hl-delete-a-1',
        bookId: bookA.id,
        text: 'Alpha',
        color: 'yellow',
        createdAt: 2000,
      };
      const bookmark: Bookmark = {
        id: 'bm-delete-a-1',
        bookId: bookA.id,
        title: 'A mark',
        location: '0',
        createdAt: 3000,
      };

      await runHarness(
        async ({ harness, toasts }) => {
          await actRun(() => harness.actions.handleSelectBook(bookA.id));
          const selected = harness.state();
          assert.equal(selected.currentBook?.id, bookA.id, 'sanity: A must be the current book');
          assert.ok(selected.mdParseResult, 'sanity: A must be parsed');
          assert.ok(selected.toc.length > 0, 'sanity: A must have TOC from its heading');

          await actRun(() => harness.actions.handleDeleteBook(bookA.id));

          assert.equal(await modules.StorageService.getBook(bookA.id), undefined);
          assert.equal(await modules.StorageService.getBookMeta(bookA.id), undefined);
          assert.deepEqual(await modules.StorageService.getHighlights(bookA.id), []);
          assert.deepEqual(await modules.StorageService.getBookmarks(bookA.id), []);

          const state = harness.state();
          assert.equal(state.currentBook, null, '删除当前书后 currentBook 必须清空');
          assert.equal(state.mdParseResult, null);
          assert.equal(state.epubParseResult, null);
          assert.deepEqual(state.toc, []);
          assert.equal(state.activeTocId, null);
          assert.equal(state.currentChapterIndex, 0);

          assert.equal(state.books.length, 1, '书架只剩 B');
          assert.equal(state.books[0].id, bookB.id);
          assert.ok(await modules.StorageService.getBook(bookB.id), 'B 不得被级联删除');
          assert.deepEqual(toasts, [], '成功删除不得产生错误 toast');
        },
        async () => {
          await modules.StorageService.saveBook(bookA);
          await modules.StorageService.saveBook(bookB);
          await modules.StorageService.saveHighlight(highlight);
          await modules.StorageService.saveBookmark(bookmark);
        },
      );
    },
  );

  test(
    '[稳定] handleDeleteBook：删除失败 toast 且墓碑回滚后可重新选择',
    { timeout: 10000 },
    async () => {
      const book = makeBook({ id: 'book-delete-fail', rawContent: '# Rollback\n\nbody' });
      await runHarness(
        async ({ harness, toasts }) => {
          const realEnqueue = harness.enqueueImplRef.current;
          harness.enqueueImplRef.current = () =>
            harness.queue.run(async () => {
              throw new Error('simulated delete failure');
            });
          try {
            await actRun(() => harness.actions.handleDeleteBook(book.id));
          } finally {
            harness.enqueueImplRef.current = realEnqueue;
          }

          assertToast(toasts, '删除书籍失败，请稍后重试');
          assert.ok(await modules.StorageService.getBook(book.id), '删除失败后书籍必须仍在');
          assert.ok(await modules.StorageService.getBookMeta(book.id));
          assert.equal(
            harness.refs().deletedBookIdsRef.current.has(book.id),
            false,
            '删除失败必须回滚墓碑',
          );

          await actRun(() => harness.actions.handleSelectBook(book.id));
          assert.equal(harness.state().currentBook?.id, book.id, '墓碑回滚后 A 必须仍可打开');
          assertNoToastContaining(toasts, '打开书籍失败');
        },
        async () => {
          await modules.StorageService.saveBook(book);
        },
      );
    },
  );

  test(
    '[稳定] handleDeleteBook：删除非当前书不清空当前书 UI 状态',
    { timeout: 10000 },
    async () => {
      const bookA = makeBook({ id: 'book-keep-a', rawContent: '# Keep A\n\ncontent a' });
      const bookB = makeBook({ id: 'book-drop-b', rawContent: '# Drop B\n\ncontent b' });
      await runHarness(
        async ({ harness, toasts }) => {
          await actRun(() => harness.actions.handleSelectBook(bookA.id));
          const before = harness.state();
          assert.equal(before.currentBook?.id, bookA.id);
          assert.ok(before.mdParseResult);
          assert.ok(before.toc.length > 0);

          await actRun(() => harness.actions.handleDeleteBook(bookB.id));

          const after = harness.state();
          assert.equal(after.currentBook?.id, bookA.id, '删除非当前书不得清空 currentBook');
          assert.equal(after.mdParseResult, before.mdParseResult, '解析结果必须保持不变');
          assert.deepEqual(after.toc, before.toc, 'TOC 必须保持不变');
          assert.equal(after.activeTocId, before.activeTocId);
          assert.equal(after.currentChapterIndex, before.currentChapterIndex);
          assert.deepEqual(
            after.books.map(b => b.id),
            [bookA.id],
            '书架只应剩下当前书',
          );
          assert.equal(await modules.StorageService.getBook(bookB.id), undefined);
          assert.ok(await modules.StorageService.getBook(bookA.id));
          assert.deepEqual(toasts, []);
        },
        async () => {
          await modules.StorageService.saveBook(bookA);
          await modules.StorageService.saveBook(bookB);
        },
      );
    },
  );

  test('[稳定] handleOpenSampleMd：示例 Markdown 成功打开并入库', { timeout: 10000 }, async () => {
    await runHarness(async ({ harness, toasts }) => {
      await actRun(() => harness.actions.handleOpenSampleMd());

      const state = harness.state();
      assert.equal(state.currentBook?.id, 'sample-lumi-markdown-guide');
      assert.equal(state.currentBook?.format, 'markdown');
      assert.ok(state.mdParseResult);
      assert.ok(
        state.books.some(book => book.id === 'sample-lumi-markdown-guide'),
        '示例书必须出现在书架',
      );
      assert.ok(
        await modules.StorageService.getBook('sample-lumi-markdown-guide'),
        '示例书必须真实入库',
      );
      assert.ok(await modules.StorageService.getBookMeta('sample-lumi-markdown-guide'));
      assert.deepEqual(toasts, []);
    });
  });

  // ============================================================================
  // 目标行为：C-12 / C-27 / C-69 / B-23 回归锚点
  // ============================================================================

  test('[目标 C-12] select 幽灵 bookMeta：提示并从书架移除', { timeout: 10000 }, async () => {
    const ghostId = 'book-ghost-meta-target';
    await runHarness(
      async ({ harness, toasts }) => {
        assert.ok(
          harness.state().books.some(book => book.id === ghostId),
          'sanity: 书架初始快照必须包含这条幽灵 meta',
        );

        await actRun(() => harness.actions.handleSelectBook(ghostId));

        assertToast(toasts, '该书籍数据已损坏，已从书架移除');
        assert.equal(
          await modules.StorageService.getBookMeta(ghostId),
          undefined,
          '幽灵 bookMeta 必须被清理',
        );
        assert.ok(
          !harness.state().books.some(book => book.id === ghostId),
          '清理后书架列表不得再包含幽灵条目',
        );
        assert.equal(harness.state().currentBook, null);
      },
      async () => {
        // 只写 bookMeta、不写 books：模拟历史迁移中断留下的幽灵书架条目。
        await mutateRawStore('bookMeta', store => {
          store.put({
            id: ghostId,
            title: 'Ghost Meta Book',
            format: 'markdown',
            fileSize: 10,
            addedAt: 1000,
            lastReadAt: 1000,
            readingProgress: 0,
          });
        });
      },
    );
  });

  test(
    '[目标 C-12] select 损坏记录：提示数据不完整且不刷新 lastReadAt',
    { timeout: 10000 },
    async () => {
      const bookId = 'book-corrupt-record-target';
      const staleLastReadAt = 123456;
      await runHarness(
        async ({ harness, toasts }) => {
          await flushAsyncWork();
          await actRun(() => harness.actions.handleSelectBook(bookId));

          assertToast(toasts, '书籍数据不完整，请重新打开该文件');
          const meta = await modules.StorageService.getBookMeta(bookId);
          assert.ok(meta, '损坏记录早退不得删除 bookMeta（只要求不刷新）');
          assert.equal(meta!.lastReadAt, staleLastReadAt, '损坏记录不得刷新 lastReadAt');
          assert.equal(meta!.readingProgress, 0);
          assert.equal(harness.state().currentBook, null, '损坏记录不得假装打开成功');
          assertNoToastContaining(toasts, '打开书籍失败');
        },
        async () => {
          // format 声明 markdown，但 rawContent 与 epubBlob 都缺失。
          await modules.StorageService.saveBook({
            id: bookId,
            title: 'Corrupt Record',
            format: 'markdown',
            fileSize: 5,
            addedAt: 1000,
            lastReadAt: staleLastReadAt,
            readingProgress: 0,
          });
        },
      );
    },
  );

  test(
    '[目标 B-23] select 只写 bookMeta：books 大记录不被整书重写',
    { timeout: 10000 },
    async () => {
      const bookId = 'book-select-metadata-only';
      const rawContent = '# Metadata\n\nOriginal content';
      let metaLastReadAtBeforeSelect = 0;
      await runHarness(
        async ({ harness, toasts }) => {
          await flushAsyncWork();
          await actRun(() => harness.actions.handleSelectBook(bookId));

          const state = harness.state();
          assert.equal(state.currentBook?.id, bookId);
          assert.equal(
            state.currentBook?.readingProgress,
            42,
            'currentBook 必须采用 bookMeta 进度',
          );

          const storedBook = await modules.StorageService.getBook(bookId);
          assert.equal(storedBook?.rawContent, rawContent, 'rawContent 必须保持不变');
          assert.equal(
            storedBook?.readingProgress,
            0,
            'B-23：books 记录不得被整书重写（readingProgress 保持旧值）',
          );
          assert.equal(storedBook?.lastReadAt, 1000, 'B-23：books 记录 lastReadAt 不得被整书重写');

          const storedMeta = await modules.StorageService.getBookMeta(bookId);
          assert.equal(storedMeta?.readingProgress, 42, 'bookMeta 必须持有合并后的进度');
          assert.ok(
            (storedMeta?.lastReadAt ?? 0) > metaLastReadAtBeforeSelect,
            'bookMeta.lastReadAt 必须被刷新',
          );
          assert.deepEqual(toasts, []);
        },
        async () => {
          await modules.StorageService.saveBook({
            id: bookId,
            title: 'Metadata Only',
            format: 'markdown',
            fileSize: 120,
            addedAt: 1000,
            lastReadAt: 1000,
            readingProgress: 0,
            rawContent,
          });
          await modules.StorageService.updateProgress(bookId, 42, '42', 1);
          metaLastReadAtBeforeSelect = (await modules.StorageService.getBookMeta(bookId))!
            .lastReadAt;
        },
      );
    },
  );

  test('[目标 C-69] select 保存失败：提示“书籍保存失败，请重试”', { timeout: 10000 }, async () => {
    const bookId = 'book-select-save-fail';
    await runHarness(
      async ({ harness, toasts }) => {
        const restore = replaceStorageMethod('saveBookMeta', async () => {
          throw new Error('simulated saveBookMeta failure');
        });
        try {
          await actRun(() => harness.actions.handleSelectBook(bookId));
        } finally {
          restore();
        }

        assertToast(toasts, '书籍保存失败，请重试');
        assertNoToastContaining(toasts, '打开书籍失败');
        assert.equal(harness.state().currentBook?.id, bookId, '保存失败不应影响本次打开');
      },
      async () => {
        await modules.StorageService.saveBook(
          makeBook({ id: bookId, rawContent: '# Select Save Fail\n\nbody' }),
        );
      },
    );
  });

  test(
    '[目标 C-69] 删书后 refreshBooks 失败：提示“书架刷新失败，请重试”',
    { timeout: 10000 },
    async () => {
      const bookId = 'book-refresh-fail';
      await runHarness(
        async ({ harness, toasts }) => {
          const restore = replaceStorageMethod('getAllBooks', async () => {
            throw new Error('simulated getAllBooks failure');
          });
          try {
            await actRun(() => harness.actions.handleDeleteBook(bookId));
          } finally {
            restore();
          }

          assert.equal(
            await modules.StorageService.getBook(bookId),
            undefined,
            '删除本身必须已经成功',
          );
          assertToast(toasts, '书架刷新失败，请重试');
        },
        async () => {
          await modules.StorageService.saveBook(
            makeBook({ id: bookId, rawContent: '# Refresh Fail\n\nbody' }),
          );
        },
      );
    },
  );

  test(
    '[目标 C-69] 示例读取失败：handleOpenSampleMd 提示“示例读取失败，请重试”',
    { timeout: 10000 },
    async () => {
      await runHarness(async ({ harness, toasts }) => {
        const restore = replaceStorageMethod('getBook', async () => {
          throw new Error('simulated getBook failure');
        });
        try {
          await actRun(() => harness.actions.handleOpenSampleMd());
        } finally {
          restore();
        }

        assertToast(toasts, '示例读取失败，请重试');
        assert.equal(harness.state().currentBook, null, '示例读取失败不得打开任何书');
      });
    },
  );

  test(
    '[目标 C-69] 示例读取失败：handleOpenSampleEpub 提示“示例读取失败，请重试”',
    { timeout: 10000 },
    async () => {
      await runHarness(async ({ harness, toasts }) => {
        const restore = replaceStorageMethod('getBook', async () => {
          throw new Error('simulated getBook failure');
        });
        try {
          await actRun(() => harness.actions.handleOpenSampleEpub());
        } finally {
          restore();
        }

        assertToast(toasts, '示例读取失败，请重试');
        assert.equal(harness.state().currentBook, null, '示例读取失败不得打开任何书');
      });
    },
  );

  test('[目标 C-27] 打开 B 期间删除 A：不得打断 B 的打开', { timeout: 10000 }, async () => {
    const bookA = makeBook({ id: 'book-timing-a', rawContent: '# Timing A\n\ncontent a' });
    const bookB = makeBook({ id: 'book-timing-b', rawContent: '# Timing B\n\ncontent b' });
    await runHarness(
      async ({ harness, toasts }) => {
        const realGetBook = modules.StorageService.getBook;
        let releaseGate: () => void = () => {};
        const gate = new Promise<void>(resolve => {
          releaseGate = resolve;
        });
        let signalEntered: () => void = () => {};
        const entered = new Promise<void>(resolve => {
          signalEntered = resolve;
        });
        let intercepted = 0;
        const restoreGetBook = replaceStorageMethod('getBook', async (id: string) => {
          if (id === bookB.id) {
            intercepted += 1;
            signalEntered();
            // 关键：必须等待 gate 后再调用真实 getBook，禁止只返回过期快照。
            await gate;
            return realGetBook.call(modules.StorageService, id);
          }
          return realGetBook.call(modules.StorageService, id);
        });

        let selectPromise: Promise<void> | null = null;
        try {
          await actRun(async () => {
            selectPromise = harness.actions.handleSelectBook(bookB.id);
            await entered;
          });
          assert.equal(intercepted, 1, 'sanity: B 的 getBook 必须被门控拦截');

          await actRun(async () => {
            await harness.actions.handleDeleteBook(bookA.id);
          });
          assert.equal(
            await modules.StorageService.getBook(bookA.id),
            undefined,
            'sanity: A 必须已被删除',
          );

          await actRun(async () => {
            releaseGate();
            await selectPromise!;
          });
        } finally {
          releaseGate();
          restoreGetBook();
        }

        const state = harness.state();
        assert.equal(
          state.currentBook?.id,
          bookB.id,
          '删除无关的 A 不得打断在途打开 B（C-27 定向失效）',
        );
        const metaB = await modules.StorageService.getBookMeta(bookB.id);
        assert.ok(metaB, 'B 的 bookMeta 必须存在');
        assert.ok(
          metaB!.lastReadAt > bookB.lastReadAt,
          'B 的 bookMeta.lastReadAt 必须被刷新，证明 select 没有静默放弃',
        );
        assertNoToastContaining(toasts, '打开书籍失败');
      },
      async () => {
        await modules.StorageService.saveBook(bookA);
        await modules.StorageService.saveBook(bookB);
      },
    );
  });

  test('[目标 C-27] 删除在途打开的 B：取消打开且不写回已删书籍', { timeout: 10000 }, async () => {
    const bookB = makeBook({ id: 'book-timing-delete-b', rawContent: '# Delete B\n\ncontent b' });
    await runHarness(
      async ({ harness, toasts }) => {
        const realGetBook = modules.StorageService.getBook;
        let releaseGate: () => void = () => {};
        const gate = new Promise<void>(resolve => {
          releaseGate = resolve;
        });
        let signalEntered: () => void = () => {};
        const entered = new Promise<void>(resolve => {
          signalEntered = resolve;
        });
        const restoreGetBook = replaceStorageMethod('getBook', async (id: string) => {
          if (id === bookB.id) {
            signalEntered();
            await gate;
            // gate 释放后再读真实存储：此时 B 已被删除，真实 getBook 返回 undefined。
            return realGetBook.call(modules.StorageService, id);
          }
          return realGetBook.call(modules.StorageService, id);
        });

        let selectPromise: Promise<void> | null = null;
        try {
          await actRun(async () => {
            selectPromise = harness.actions.handleSelectBook(bookB.id);
            await entered;
          });

          await actRun(async () => {
            await harness.actions.handleDeleteBook(bookB.id);
          });
          assert.equal(
            await realGetBook.call(modules.StorageService, bookB.id),
            undefined,
            'sanity: B 必须已被删除',
          );

          await actRun(async () => {
            releaseGate();
            await selectPromise!;
          });
        } finally {
          releaseGate();
          restoreGetBook();
        }

        const state = harness.state();
        assert.notEqual(state.currentBook?.id, bookB.id, '不得显示已删除的 B');
        assert.ok(!state.books.some(book => book.id === bookB.id), '书架列表不得包含已删除的 B');
        assert.equal(
          await modules.StorageService.getBookMeta(bookB.id),
          undefined,
          '已删除书籍不得被在途 select 写回 bookMeta',
        );
        assert.equal(await modules.StorageService.getBook(bookB.id), undefined);
        assertNoToastContaining(toasts, '打开书籍失败');
      },
      async () => {
        await modules.StorageService.saveBook(bookB);
      },
    );
  });

  // ============================================================================
  // B-46 补充：handleSelectBook 的墓碑/过期 seq/解析失败，以及 C-28 删除超时分支
  // ============================================================================

  test(
    '[目标 B-46] select 墓碑：删除留下的墓碑阻止在途 select 写回 lastReadAt',
    { timeout: 10000 },
    async () => {
      const book = makeBook({ id: 'book-tombstone-select' });
      await runHarness(
        async ({ harness }) => {
          // 模拟「删除动作已把 bookId 加入墓碑，而在途 select 尚未检查」的窗口。
          harness.refs().deletedBookIdsRef.current.add(book.id);
          await actRun(() => harness.actions.handleSelectBook(book.id));

          assert.equal(harness.state().currentBook, null, '墓碑书的 select 必须静默放弃');
          assert.equal(harness.state().mdParseResult, null, '墓碑书不得提交解析结果');
          const meta = await modules.StorageService.getBookMeta(book.id);
          assert.equal(meta?.lastReadAt, 1000, '墓碑书不得被写回 lastReadAt');
        },
        async () => {
          await modules.StorageService.saveBook(book);
        },
      );
    },
  );

  test(
    '[目标 B-46] select 过期 seq：更晚的打开已开始后，旧 select 不得写 lastReadAt',
    { timeout: 10000 },
    async () => {
      const bookA = makeBook({ id: 'book-stale-seq-a', rawContent: '# Stale A\n\ncontent a' });
      const bookB = makeBook({ id: 'book-stale-seq-b', rawContent: '# Newer B\n\ncontent b' });
      await runHarness(
        async ({ harness }) => {
          const realGetBook = modules.StorageService.getBook;
          let releaseGate: () => void = () => {};
          const gate = new Promise<void>(resolve => {
            releaseGate = resolve;
          });
          let signalEntered: () => void = () => {};
          const entered = new Promise<void>(resolve => {
            signalEntered = resolve;
          });
          const restoreGetBook = replaceStorageMethod('getBook', async (id: string) => {
            if (id === bookA.id) {
              signalEntered();
              await gate;
              return realGetBook.call(modules.StorageService, id);
            }
            return realGetBook.call(modules.StorageService, id);
          });

          let staleSelect: Promise<void> = Promise.resolve();
          try {
            await actRun(async () => {
              staleSelect = harness.actions.handleSelectBook(bookA.id);
              await entered;
            });
            // 更晚的一次打开（B）推高 loadSeqRef：A 的 seq 立即过期。
            await actRun(() => harness.actions.handleSelectBook(bookB.id));
            assert.equal(harness.state().currentBook?.id, bookB.id, '更晚的打开必须生效');

            await actRun(async () => {
              releaseGate();
              await staleSelect;
            });
          } finally {
            releaseGate();
            restoreGetBook();
          }

          assert.equal(
            harness.state().currentBook?.id,
            bookB.id,
            '过期 seq 的 select 不得覆盖当前书',
          );
          const metaA = await modules.StorageService.getBookMeta(bookA.id);
          assert.equal(metaA?.lastReadAt, 1000, '过期 seq 的旧 select 不得写 lastReadAt');
        },
        async () => {
          await modules.StorageService.saveBook(bookA);
          await modules.StorageService.saveBook(bookB);
        },
      );
    },
  );

  test(
    '[目标 B-46] select 解析失败：EPUB 解析失败不得刷新 lastReadAt',
    { timeout: 10000 },
    async () => {
      const book = makeBook({
        id: 'book-parse-fail-select',
        format: 'epub',
        fileSize: 16,
        rawContent: undefined,
        epubBlob: new Blob(['this-is-not-an-epub-file'], { type: 'application/epub+zip' }),
      });
      await runHarness(
        async ({ harness, toasts }) => {
          await actRun(() => harness.actions.handleSelectBook(book.id));

          assert.ok(
            toasts.some(message => message.includes('EPUB 解析失败')),
            `解析失败必须有 toast；observed: ${JSON.stringify(toasts)}`,
          );
          assert.equal(harness.state().currentBook, null, '解析失败不得假装打开成功');
          const meta = await modules.StorageService.getBookMeta(book.id);
          assert.equal(meta?.lastReadAt, 1000, '解析失败不得把书标记为最近阅读');
        },
        async () => {
          await modules.StorageService.saveBook(book);
        },
      );
    },
  );

  test(
    '[目标 C-28] 删除超时：保留墓碑、提示结果未知并 refreshBooks 重同步',
    { timeout: 10000 },
    async () => {
      const book = makeBook({ id: 'book-delete-timeout' });
      await runHarness(
        async ({ harness, toasts }) => {
          // 模拟底层 deleteBook 事务超时被 abort（WriteAbortedError）。
          const restore = replaceStorageMethod('deleteBook', async () => {
            throw new WriteAbortedError(25000);
          });
          try {
            await actRun(() => harness.actions.handleDeleteBook(book.id));
          } finally {
            restore();
          }

          assertToast(toasts, '删除超时，结果未知');
          assert.ok(
            !toasts.some(message => message.includes('删除书籍失败')),
            '超时分支不得被误报成普通删除失败',
          );
          assert.ok(
            harness.refs().deletedBookIdsRef.current.has(book.id),
            'C-28：超时后结果未知，墓碑必须保留（防止已删书被在途 select 复活）',
          );
          assert.ok(
            await modules.StorageService.getBook(book.id),
            'sanity: 模拟超时时书籍实际未被删除',
          );
          assert.ok(
            harness.state().books.some(item => item.id === book.id),
            'refreshBooks 必须把真实存储状态重新同步回书架',
          );
        },
        async () => {
          await modules.StorageService.saveBook(book);
        },
      );
    },
  );
});
