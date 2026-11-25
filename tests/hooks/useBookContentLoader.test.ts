import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { installDomGlobals } from '../helpers/jsdom.ts';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React from 'react';
import JSZip from 'jszip';

import type { BookMetadata, ReaderSettings, TocItem } from '../../src/types/reader';
import type { MarkdownParseResult } from '../../src/services/markdownParser';
import type { EpubParseResult } from '../../src/services/epubParser';
import { applyLatestProgress, useBookContentLoader } from '../../src/hooks/useBookContentLoader';
import type { BookOpenCommit, LatestBookProgress } from '../../src/hooks/useBookContentLoader';
import { subscribeToast } from '../../src/utils/toastBus';
import { flushAsyncWork } from '../helpers/async';
import { StorageService } from '@/services/storage';
import { createPurifier } from '../../src/utils/sanitizeFactory';

const { act } = React;

// The purifier owns a separate DOM lifetime because each loader test closes its render window.
before(() => {
  createPurifier();
});

// Node 测试环境没有 FileReader，而 JSZip 读取 Blob 输入依赖 FileReader。
// 用 Blob.arrayBuffer() 实现最小 shim，让 loadEpubBlob(blob) 的真实链路可测。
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

/** 安装 hook 运行所需的 JSDOM 全局；返回幂等恢复函数。 */
function installLoaderDomGlobals(dom: JSDOM): () => void {
  const previous: Record<string, unknown> = {};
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
    previous[key] = (globalThis as Record<string, unknown>)[key];
    (globalThis as Record<string, unknown>)[key] = value;
  }

  // JSDOM 没有 createObjectURL/revokeObjectURL；EPUB 资源管线需要它们。
  // 只补静态方法，不替换 URL 构造器（解析器仍需要 new URL 语义）。
  const urlCtor = URL as unknown as Record<string, unknown>;
  const previousCreateObjectURL = urlCtor.createObjectURL;
  const previousRevokeObjectURL = urlCtor.revokeObjectURL;
  let blobUrlCounter = 0;
  urlCtor.createObjectURL = () => `blob:http://localhost/loader-${blobUrlCounter++}`;
  urlCtor.revokeObjectURL = () => {};
  (dom.window.URL as unknown as Record<string, unknown>).createObjectURL = urlCtor.createObjectURL;
  (dom.window.URL as unknown as Record<string, unknown>).revokeObjectURL = urlCtor.revokeObjectURL;

  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete (globalThis as Record<string, unknown>)[key];
      } else {
        (globalThis as Record<string, unknown>)[key] = value;
      }
    }
    if (previousCreateObjectURL === undefined) {
      delete urlCtor.createObjectURL;
    } else {
      urlCtor.createObjectURL = previousCreateObjectURL;
    }
    if (previousRevokeObjectURL === undefined) {
      delete urlCtor.revokeObjectURL;
    } else {
      urlCtor.revokeObjectURL = previousRevokeObjectURL;
    }
    dom.window.close();
  };
}

interface LoaderRecorder {
  currentBook: BookMetadata | null;
  mdParseResult: MarkdownParseResult | null;
  epubParseResult: EpubParseResult | null;
  toc: TocItem[];
  activeTocId: string | null;
  chapterIndexes: number[];
  openSequences: number[];
  commits: BookOpenCommit[];
  loadStates: boolean[];
  preservedAnchors: boolean[];
}

interface LoaderHarness {
  api: () => ReturnType<typeof useBookContentLoader>;
  recorder: LoaderRecorder;
  loadSeqRef: { current: number };
  rerender: () => Promise<void>;
  unmount: () => Promise<void>;
}

/** 渲染真实 useBookContentLoader，setter 用可记录实现（不 mock hook 内部）。 */
async function createLoaderHarness(options: {
  resolveLatestProgress?: (bookId: string) => LatestBookProgress | null;
  settings?: Pick<ReaderSettings, 'txtHeuristicUnwrap' | 'cjkCornerQuotes'>;
  currentBookId?: string | null;
}): Promise<{ harness: LoaderHarness; container: HTMLDivElement }> {
  const recorder: LoaderRecorder = {
    currentBook: null,
    mdParseResult: null,
    epubParseResult: null,
    toc: [],
    activeTocId: null,
    chapterIndexes: [],
    openSequences: [],
    commits: [],
    loadStates: [],
    preservedAnchors: [],
  };
  const loadSeqRef = { current: 0 };
  const activeBlobUrlsRef = { current: [] as string[] };
  let api: ReturnType<typeof useBookContentLoader> | null = null;
  function Harness() {
    api = useBookContentLoader({
      sessionRefs: { loadSeqRef, activeBlobUrlsRef },
      progress: { resolveLatestProgress: options.resolveLatestProgress },
      readerState: { settings: options.settings, currentBookId: options.currentBookId },
      stateActions: {
        beginContentLoad: keepPendingAnchor => {
          recorder.loadStates.push(true);
          recorder.preservedAnchors.push(keepPendingAnchor);
        },
        finishContentLoad: () => {
          recorder.loadStates.push(false);
        },
        replaceTextContent: result => {
          recorder.mdParseResult = result;
          recorder.toc = result.toc;
        },
        commitBookOpen: commit => {
          recorder.commits.push(commit);
          recorder.currentBook = commit.book;
          recorder.mdParseResult = commit.format === 'text' ? commit.result : null;
          recorder.epubParseResult = commit.format === 'epub' ? commit.result : null;
          recorder.toc = commit.result.toc;
          recorder.activeTocId = null;
          recorder.chapterIndexes.push(commit.chapterIndex);
          recorder.openSequences.push(commit.sequence);
        },
      },
    });
    return null;
  }

  const container = document.createElement('div');
  document.body.appendChild(container);
  // 必须在安装 jsdom 全局之后动态加载 react-dom：若在模块顶层静态导入，
  // tests/index.test.ts 的导入阶段尚无 DOM，react-dom 会以 canUseDOM=false
  // 初始化（isInputEventSupported=false），污染整个测试进程的 React 事件系统。
  const { createRoot } = await import('react-dom/client');
  const root = trackReactRoot(createRoot(container));
  await act(async () => {
    root.render(React.createElement(Harness));
  });
  return {
    harness: {
      api: () => api as ReturnType<typeof useBookContentLoader>,
      recorder,
      loadSeqRef,
      rerender: async () => {
        await act(async () => {
          root.render(React.createElement(Harness));
        });
      },
      unmount: async () => {
        await act(async () => {
          root.unmount();
        });
        container.remove();
      },
    },
    container,
  };
}

/** 构造最小合法 EPUB；chapterTitles 决定 spine 章节数（用于 clamp 用例）。 */
async function makeEpubBytes(chapterTitles: string[]): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`,
  );
  const manifest = chapterTitles
    .map(
      (_, index) =>
        `<item id="ch${index + 1}" href="ch${index + 1}.xhtml" media-type="application/xhtml+xml"/>`,
    )
    .join('\n');
  const spine = chapterTitles.map((_, index) => `<itemref idref="ch${index + 1}"/>`).join('\n');
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>Loader Test Book</dc:title>
        </metadata>
        <manifest>${manifest}</manifest>
        <spine>${spine}</spine>
      </package>`,
  );
  chapterTitles.forEach((title, index) => {
    zip.file(
      `OEBPS/ch${index + 1}.xhtml`,
      `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`,
    );
  });
  return zip.generateAsync({ type: 'uint8array' });
}

function makeMetadata(overrides: Partial<BookMetadata> = {}): BookMetadata {
  return {
    id: 'book-loader-test',
    title: 'Loader Test Book',
    format: 'markdown',
    fileSize: 100,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    ...overrides,
  };
}

/** Markdown TOC 是标题树；章节序按展开后的节点序计算。 */
function flattenToc(items: TocItem[]): TocItem[] {
  return items.flatMap(item => [item, ...(item.children ? flattenToc(item.children) : [])]);
}

test('loadMarkdownContent 先发布加载状态，取消等待中的解析后不提交正文', async () => {
  const { dom } = await installDomGlobals({ globals: false, pretendToBeVisual: true });
  const restoreDom = installLoaderDomGlobals(dom);
  const frames = new Map<number, FrameRequestCallback>();
  let frameId = 0;
  dom.window.requestAnimationFrame = callback => {
    frames.set(++frameId, callback);
    return frameId;
  };
  dom.window.cancelAnimationFrame = id => frames.delete(id);
  const flushFrame = () => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(0);
  };
  const { harness } = await createLoaderHarness({});
  const controller = new AbortController();
  const toasts: string[] = [];
  const unsubscribe = subscribeToast(message => toasts.push(message));
  try {
    const pending = harness.api().loadMarkdownContent('# 过期正文', makeMetadata(), undefined, {
      signal: controller.signal,
    });
    assert.deepEqual(harness.recorder.loadStates, [true]);
    await Promise.resolve();
    assert.equal(harness.recorder.commits.length, 0, '微任务完成后仍须给界面绘制机会');
    flushFrame();
    await Promise.resolve();
    assert.equal(harness.recorder.commits.length, 0, '首个动画帧仍保留加载状态');
    controller.abort();
    assert.equal(await pending, false);
    assert.deepEqual(harness.recorder.loadStates, [true, false]);
    assert.equal(harness.recorder.commits.length, 0);
    assert.equal(frames.size, 0);
    assert.deepEqual(toasts, []);
    const retry = harness.api().loadMarkdownContent('# 新正文', makeMetadata());
    flushFrame();
    flushFrame();
    assert.equal(await retry, true);
    assert.equal(harness.recorder.commits[0]?.result.toc[0].title, '新正文');
  } finally {
    unsubscribe();
    await harness.unmount();
    restoreDom();
  }
});

test('useBookContentLoader 分组动作只提交成功且未过期的完整阅读会话', async () => {
  const dom = (
    await installDomGlobals({ globals: false, html: '<!doctype html><html><body></body></html>' })
  ).dom;
  const restoreDom = installLoaderDomGlobals(dom);
  let harness: LoaderHarness | null = null;
  try {
    harness = (await createLoaderHarness({})).harness;
    const book = makeMetadata();
    assert.equal(
      await harness.api().loadMarkdownContent('# 当前书籍', book, undefined, {
        keepPendingAnchor: true,
      }),
      true,
    );
    const { recorder } = harness;
    assert.equal(recorder.commits.length, 1);
    assert.equal(recorder.commits[0].book, book);
    assert.equal(recorder.commits[0].format, 'text');
    assert.equal(recorder.commits[0].result.toc[0].title, '当前书籍');
    assert.equal(recorder.commits[0].chapterIndex, 0);
    assert.equal(recorder.commits[0].sequence, 1);
    assert.deepEqual(recorder.loadStates, [true, false]);
    assert.deepEqual(recorder.preservedAnchors, [true]);

    harness.loadSeqRef.current = 2;
    assert.equal(await harness.api().loadMarkdownContent('# 过期请求', makeMetadata(), 1), false);
    assert.equal(recorder.commits.length, 1, '过期请求不能提交阅读会话');
    await act(async () => {
      assert.equal(
        await harness!.api().loadEpubBlob(
          new Blob(['broken EPUB']),
          makeMetadata({
            format: 'epub',
          }),
        ),
        null,
      );
    });
    assert.equal(recorder.commits.length, 1, '解析失败不能提交部分会话或覆盖当前书籍');
    assert.equal(recorder.currentBook, book);
    assert.equal(recorder.mdParseResult?.toc[0].title, '当前书籍');
    assert.equal(recorder.loadStates.at(-1), false);
  } finally {
    if (harness) await harness.unmount();
    restoreDom();
  }
});

test('TXT 设置变更重新读取已存来源，保留阅读会话与进度', async t => {
  const dom = (
    await installDomGlobals({ globals: false, html: '<!doctype html><html><body></body></html>' })
  ).dom;
  const restoreDom = installLoaderDomGlobals(dom);
  const options = {
    settings: { txtHeuristicUnwrap: false, cjkCornerQuotes: true },
    currentBookId: 'txt-settings-book' as string | null,
  };
  let harness: LoaderHarness | null = null;
  try {
    harness = (await createLoaderHarness(options)).harness;
    const metadata = makeMetadata({
      id: 'txt-settings-book',
      format: 'txt',
      readingProgress: 42,
      currentLocation: '42',
    });
    const rawText = `第一卷\n第一章 “起点”\n${'春'.repeat(35)}\n夏天“到了”。`;
    assert.equal(await harness.api().loadMarkdownContent(rawText, metadata), true);
    assert.ok(
      harness.recorder.mdParseResult?.html.includes(
        `<p>${'春'.repeat(35)}</p>\n<p>夏天「到了」。</p>`,
      ),
      harness.recorder.mdParseResult?.html,
    );
    assert.ok(harness.recorder.mdParseResult?.html.includes('「到了」'));
    assert.equal(harness.recorder.toc[0].children?.[0].title, '第一章 「起点」');

    const savedSource = t.mock.method(StorageService, 'getBook', async () => ({
      ...metadata,
      rawContent: rawText.replace('夏天', '新夏天'),
    }));
    options.settings = { txtHeuristicUnwrap: true, cjkCornerQuotes: false };
    await harness.rerender();
    await act(flushAsyncWork);
    assert.equal(savedSource.mock.callCount(), 1);
    const updatedResult = harness.recorder.mdParseResult;
    assert.ok(
      updatedResult?.html.includes(`${'春'.repeat(35)}新夏天“到了”。`),
      updatedResult?.html,
    );
    assert.equal(harness.recorder.toc[0].children?.[0].title, '第一章 “起点”');
    assert.equal(harness.recorder.currentBook, metadata);
    assert.deepEqual(harness.recorder.openSequences, [1], '重排不重开阅读会话');
    assert.deepEqual(harness.recorder.chapterIndexes, [0], '重排不重置章节进度');

    options.currentBookId = null;
    await harness.rerender();
    options.settings = { txtHeuristicUnwrap: false, cjkCornerQuotes: true };
    await harness.rerender();
    assert.equal(harness.recorder.mdParseResult, updatedResult, '关闭书籍后不重排旧 TXT');

    await harness.api().loadMarkdownContent('# 普通 Markdown “标题”', makeMetadata());
    const markdownResult = harness.recorder.mdParseResult;
    assert.ok(markdownResult?.html.includes('“标题”'), markdownResult?.html);
    options.settings = { txtHeuristicUnwrap: true, cjkCornerQuotes: false };
    await harness.rerender();
    assert.equal(harness.recorder.mdParseResult, markdownResult, 'TXT 设置不重排 Markdown');
  } finally {
    if (harness) await harness.unmount();
    restoreDom();
  }
});

// [S4] 端到端：解压预算错误必须中止整本书，并通过 toast 明确提示用户，
// 而不是降级成普通解析失败或静默返回部分书籍。
test('[S4] loadEpubBlob 将 EpubBudgetExceededError 提示为 toast 并放弃打开该书', async () => {
  const dom = (
    await installDomGlobals({ globals: false, html: '<!doctype html><html><body></body></html>' })
  ).dom;
  const restoreDom = installLoaderDomGlobals(dom);

  let restoreLoadAsync: (() => void) | null = null;
  let unsubscribeToast: (() => void) | null = null;
  let harness: LoaderHarness | null = null;
  try {
    const epubBytes = await makeEpubBytes(['正常章节']);

    // 只篡改“声明值”：OPF 声明解压后 100MB（默认单条目上限 64MB），
    // 走声明值快速失败提示路径 —— 无需真的构造大文件即可验证整书中止 + toast。
    const originalLoadAsync = JSZip.loadAsync;
    JSZip.loadAsync = (async (...args: any[]) => {
      const loaded = await originalLoadAsync.apply(JSZip, args as any);
      const opf = loaded.file('OEBPS/content.opf') as unknown as {
        _data?: { uncompressedSize?: number };
      } | null;
      if (opf?._data && typeof opf._data.uncompressedSize === 'number') {
        opf._data.uncompressedSize = 100 * 1024 * 1024;
      }
      return loaded;
    }) as any;
    restoreLoadAsync = () => {
      JSZip.loadAsync = originalLoadAsync;
    };

    const toasts: string[] = [];
    unsubscribeToast = subscribeToast(message => toasts.push(message));

    const created = await createLoaderHarness({});
    harness = created.harness;
    const metadata = makeMetadata({
      id: 'book-budget-toast',
      format: 'epub',
      fileSize: epubBytes.byteLength,
    });

    let loadedMetadata: BookMetadata | null | undefined;
    await act(async () => {
      loadedMetadata = await harness!
        .api()
        .loadEpubBlob(new Blob([epubBytes as unknown as BlobPart]), metadata);
    });

    assert.equal(loadedMetadata, null, '预算中止时不得返回可用的部分书籍元数据');
    assert.equal(harness.recorder.epubParseResult, null, '预算中止时不得提交解析结果');
    assert.equal(toasts.length, 1, '预算中止必须产生且只产生一条用户可见 toast');
    assert.ok(
      !toasts[0].includes('EPUB 解析失败:'),
      '解压预算超限属于安全中止，不得伪装成普通“EPUB 解析失败”',
    );
    assert.match(toasts[0], /超过单文件/, 'toast 必须说明是解压预算超限');
    assert.match(toasts[0], /已中止解析/, 'toast 必须说明整书已中止');
  } finally {
    if (harness) await harness.unmount();
    if (unsubscribeToast) unsubscribeToast();
    if (restoreLoadAsync) restoreLoadAsync();
    restoreDom();
  }
});

test('[B-18] loadEpubBlob 提交前用解析期间的最新进度覆盖点击时快照并 clamp 章节', async () => {
  const dom = (
    await installDomGlobals({ globals: false, html: '<!doctype html><html><body></body></html>' })
  ).dom;
  const restoreDom = installLoaderDomGlobals(dom);

  let harness: LoaderHarness | null = null;
  const resolvedIds: string[] = [];
  try {
    // 两章 EPUB：latest.currentChapterIndex=99 必须被 clamp 到 1。
    const epubBytes = await makeEpubBytes(['第一章', '第二章']);
    const created = await createLoaderHarness({
      resolveLatestProgress: bookId => {
        resolvedIds.push(bookId);
        return { readingProgress: 66, currentLocation: '66', currentChapterIndex: 99 };
      },
    });
    harness = created.harness;
    const metadata = makeMetadata({
      id: 'book-epub-latest-progress',
      format: 'epub',
      fileSize: epubBytes.byteLength,
    });

    // 用对象持有异步结果：避免 TS 对「闭包内赋值」的流分析把变量收窄成 never。
    const loadedRef: { current: BookMetadata | null } = { current: null };
    await act(async () => {
      loadedRef.current = await harness!
        .api()
        .loadEpubBlob(new Blob([epubBytes as unknown as BlobPart]), metadata);
    });
    const loadedMetadata = loadedRef.current;

    assert.deepEqual(resolvedIds, [metadata.id], 'resolveLatestProgress 必须按 metadata.id 查询');
    assert.ok(loadedMetadata, 'EPUB 应解析成功');
    assert.equal(loadedMetadata.totalChapters, 2, '前置条件：两章 EPUB');
    assert.equal(loadedMetadata.readingProgress, 66, '解析期间的新进度必须覆盖点击时快照');
    assert.equal(loadedMetadata.currentLocation, '66');
    assert.equal(
      loadedMetadata.currentChapterIndex,
      1,
      'currentChapterIndex 必须 clamp 到章节范围',
    );
    assert.equal(
      harness.recorder.currentBook?.readingProgress,
      66,
      'setCurrentBook 必须收到新进度',
    );
    assert.equal(
      harness.recorder.chapterIndexes.at(-1),
      1,
      'setCurrentChapterIndex 必须与 currentBook 的章节一致（Viewer 重挂载不回退）',
    );
  } finally {
    if (harness) await harness.unmount();
    restoreDom();
  }
});

test('[B-18] loadMarkdownContent 用最新进度覆盖快照并 clamp 到 TOC 范围；无更新时行为不变', async () => {
  const dom = (
    await installDomGlobals({ globals: false, html: '<!doctype html><html><body></body></html>' })
  ).dom;
  const restoreDom = installLoaderDomGlobals(dom);

  let harness: LoaderHarness | null = null;
  let harnessWithoutLatest: LoaderHarness | null = null;
  try {
    // resolveLatestProgress 返回越界 chapterIndex=99，TOC 有 3 个标题 → clamp 到 2。
    const created = await createLoaderHarness({
      resolveLatestProgress: () => ({
        readingProgress: 42,
        currentLocation: '42',
        currentChapterIndex: 99,
      }),
    });
    harness = created.harness;
    const content = ['# 第一章', '正文一', '## 第二章', '正文二', '### 第三章', '正文三'].join(
      '\n\n',
    );
    const metadata = makeMetadata({ id: 'book-md-latest-progress' });

    await act(async () => {
      await harness!.api().loadMarkdownContent(content, metadata);
    });

    assert.equal(flattenToc(harness.recorder.toc).length, 3, '前置条件：展开 TOC 应有 3 个标题');
    assert.equal(harness.recorder.currentBook?.readingProgress, 42, '必须使用最新进度');
    assert.equal(harness.recorder.currentBook?.currentLocation, '42');
    assert.equal(
      harness.recorder.currentBook?.currentChapterIndex,
      2,
      '章节索引必须 clamp 到 TOC 范围',
    );
    assert.equal(harness.recorder.chapterIndexes.at(-1), 2);

    // 无更新进度（回调返回 null）时保持原行为：提交点击时 metadata，章节从头开始。
    const createdWithoutLatest = await createLoaderHarness({
      resolveLatestProgress: () => null,
    });
    harnessWithoutLatest = createdWithoutLatest.harness;
    const staleMetadata = makeMetadata({
      id: 'book-md-no-latest',
      readingProgress: 5,
      currentLocation: '5',
    });
    await act(async () => {
      await harnessWithoutLatest!.api().loadMarkdownContent(content, staleMetadata);
    });
    assert.equal(
      harnessWithoutLatest.recorder.currentBook?.readingProgress,
      5,
      '没有更新进度时保留点击时快照',
    );
    assert.equal(harnessWithoutLatest.recorder.chapterIndexes.at(-1), 0, '无更新时章节从头开始');
  } finally {
    if (harness) await harness.unmount();
    if (harnessWithoutLatest) await harnessWithoutLatest.unmount();
    restoreDom();
  }
});

test('[B-18] applyLatestProgress 只覆盖给出的字段并把章节 clamp 到 [0, chapterCount-1]', () => {
  const metadata = makeMetadata({
    readingProgress: 7,
    currentLocation: '7',
    currentChapterIndex: 3,
  });

  // 未提供最新进度时原样返回
  assert.equal(applyLatestProgress(metadata, null), metadata);

  const overridden = applyLatestProgress(metadata, { readingProgress: 88 }, 5);
  assert.equal(overridden.readingProgress, 88);
  assert.equal(overridden.currentLocation, '7', '未给出的字段保留快照值');
  assert.equal(overridden.currentChapterIndex, 3);
  assert.equal(metadata.readingProgress, 7, '不得原地修改入参');

  assert.equal(
    applyLatestProgress(metadata, { currentChapterIndex: 99 }, 3).currentChapterIndex,
    2,
  );
  assert.equal(
    applyLatestProgress(metadata, { currentChapterIndex: -9 }, 3).currentChapterIndex,
    0,
  );
  // Document 只有一章/无章节时 clamp 到 0
  assert.equal(applyLatestProgress(metadata, { currentChapterIndex: 4 }, 1).currentChapterIndex, 0);
  assert.equal(applyLatestProgress(metadata, { currentChapterIndex: 4 }, 0).currentChapterIndex, 0);
  // 进度越界时收敛到 0-100
  assert.equal(applyLatestProgress(metadata, { readingProgress: 150 }).readingProgress, 100);
  assert.equal(applyLatestProgress(metadata, { readingProgress: -3 }).readingProgress, 0);
});
