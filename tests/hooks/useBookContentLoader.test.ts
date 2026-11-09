import test from 'node:test';
import assert from 'node:assert/strict';

import type { BookMetadata } from '../../src/types/reader';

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

// [S4] 端到端：解压预算错误必须中止整本书，并通过 toast 明确提示用户，
// 而不是降级成普通解析失败或静默返回部分书籍。
test('[S4] loadEpubBlob 将 EpubBudgetExceededError 提示为 toast 并放弃打开该书', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>');

  const previousGlobals: Record<string, unknown> = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    DOMParser: (globalThis as any).DOMParser,
    FileReader: (globalThis as any).FileReader,
    URL: (globalThis as any).URL,
    HTMLElement: (globalThis as any).HTMLElement,
    Node: (globalThis as any).Node,
    MutationObserver: (globalThis as any).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
  };
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).DOMParser = dom.window.DOMParser;
  (globalThis as any).FileReader = FileReaderShim;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as any).URL = {
    ...(globalThis as any).URL,
    createObjectURL: () => `blob:http://localhost/${Math.random()}`,
    revokeObjectURL: () => {},
  };

  let restoreLoadAsync: (() => void) | null = null;
  let unsubscribeToast: (() => void) | null = null;
  try {
    const React = (await import('react')).default;
    const { createRoot } = (await import('react-dom/client')) as typeof import('react-dom/client');
    const { act } = React;
    const JSZip = (await import('jszip')).default;
    const { useBookContentLoader } = await import('../../src/hooks/useBookContentLoader.ts');
    const { subscribeToast } = await import('../../src/utils/toastBus.ts');

    const zip = new JSZip();
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`,
    );
    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>Toast Budget Book</dc:title>
        </metadata>
        <manifest>
          <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine><itemref idref="ch1"/></spine>
      </package>`,
    );
    zip.file(
      'OEBPS/ch1.xhtml',
      '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>C1</title></head><body><h1>正常章节</h1></body></html>',
    );
    const epubBytes = await zip.generateAsync({ type: 'uint8array' });

    // 只篡改“声明值”：OPF 声明解压后 100MB（默认单条目上限 64MB），
    // 走声明值快速失败提示路径 —— 无需真的构造大文件即可验证整书中止 + toast。
    const originalLoadAsync = JSZip.loadAsync;
    JSZip.loadAsync = (async (...args: any[]) => {
      const loaded = await originalLoadAsync.apply(JSZip, args as any);
      const opf = loaded.file('OEBPS/content.opf');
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

    const noop = () => {};
    const setEpubParseResultCalls: unknown[] = [];
    const loaderOptions = {
      loadSeqRef: { current: 0 },
      activeBlobUrlsRef: { current: [] as string[] },
      setPendingAnchor: noop,
      setIsLoading: noop,
      setMdParseResult: noop,
      setEpubParseResult: (result: unknown) => setEpubParseResultCalls.push(result),
      setToc: noop,
      setActiveTocId: noop,
      setCurrentChapterIndex: noop,
      setCurrentBook: noop,
      setOpenSequence: noop,
    } as any;

    let loaderApi: ReturnType<typeof useBookContentLoader> | null = null;
    function Harness() {
      loaderApi = useBookContentLoader(loaderOptions);
      return null;
    }

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    const metadata: BookMetadata = {
      id: 'book-budget-toast',
      title: 'Toast Budget Book',
      format: 'epub',
      fileSize: epubBytes.byteLength,
      addedAt: Date.now(),
      lastReadAt: Date.now(),
      readingProgress: 0,
    };

    let loadedMetadata: BookMetadata | null | undefined;
    try {
      await act(async () => {
        root.render(React.createElement(Harness));
      });
      await act(async () => {
        loadedMetadata = await loaderApi!.loadEpubBlob(new Blob([epubBytes]), metadata);
      });
    } finally {
      await act(async () => {
        root.unmount();
      });
    }

    assert.equal(loadedMetadata, null, '预算中止时不得返回可用的部分书籍元数据');
    assert.deepEqual(setEpubParseResultCalls, [], '预算中止时不得提交解析结果');
    assert.equal(toasts.length, 1, '预算中止必须产生且只产生一条用户可见 toast');
    assert.ok(
      !toasts[0].includes('EPUB 解析失败:'),
      '解压预算超限属于安全中止，不得伪装成普通“EPUB 解析失败”',
    );
    assert.match(toasts[0], /超过单文件/, 'toast 必须说明是解压预算超限');
    assert.match(toasts[0], /已中止解析/, 'toast 必须说明整书已中止');
  } finally {
    if (unsubscribeToast) unsubscribeToast();
    if (restoreLoadAsync) restoreLoadAsync();
    for (const [key, value] of Object.entries(previousGlobals)) {
      if (value === undefined) {
        delete (globalThis as any)[key];
      } else {
        (globalThis as any)[key] = value;
      }
    }
    dom.window.close();
  }
});
