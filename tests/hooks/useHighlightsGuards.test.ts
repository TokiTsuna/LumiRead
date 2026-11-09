import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  BookData,
  BookMetadata,
  EpubChapter,
  Highlight,
  TextSelectionData,
} from '../../src/types/reader';
import type { EpubParseResult } from '../../src/services/epubParser';

interface HighlightsApi {
  highlights: Highlight[];
  handleAddHighlight: (
    color: Highlight['color'],
    note?: string,
    selectionOverride?: TextSelectionData | null,
  ) => Promise<boolean>;
}

interface GuardsHarness {
  api: () => HighlightsApi;
  run(fn: () => Promise<void>): Promise<void>;
  setChapterIndex(index: number): Promise<void>;
  cleanup(): Promise<void>;
}

function makeBook(id: string, format: BookMetadata['format'] = 'markdown'): BookData {
  return {
    id,
    title: `Book ${id}`,
    format,
    fileSize: 100,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
    rawContent: format === 'markdown' ? '# content' : undefined,
  };
}

interface SelectionOptions {
  targetId?: string;
  chapterHref?: string;
  startOffset?: number;
  endOffset?: number;
  occurrenceIndex?: number;
}

function makeSelection(text: string, options: SelectionOptions = {}): TextSelectionData {
  const hasRange = options.startOffset !== undefined && options.endOffset !== undefined;
  return {
    text,
    rect: { top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 } as DOMRect,
    targetId: options.targetId,
    chapterHref: options.chapterHref,
    occurrenceIndex: options.occurrenceIndex ?? 0,
    range: hasRange
      ? {
          startOffset: options.startOffset,
          endOffset: options.endOffset,
          occurrenceIndex: options.occurrenceIndex ?? 0,
          containerId: options.targetId,
        }
      : undefined,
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

function makeEpubParseResult(book: BookMetadata, hrefs: string[]): EpubParseResult {
  return {
    metadata: book,
    chapters: hrefs.map(
      (href, index): EpubChapter => ({
        id: `ch-${index}`,
        title: href,
        href,
        htmlContent: '',
        order: index,
      }),
    ),
    toc: [],
    blobUrls: [],
  };
}

async function renderHarness(
  book: BookMetadata,
  epubParseResult: EpubParseResult | null,
  initialChapterIndex = 0,
): Promise<GuardsHarness> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const { window } = dom;

  const previousGlobals: Record<string, unknown> = {
    window: (globalThis as Record<string, unknown>).window,
    document: (globalThis as Record<string, unknown>).document,
    HTMLElement: (globalThis as Record<string, unknown>).HTMLElement,
    Element: (globalThis as Record<string, unknown>).Element,
    Node: (globalThis as Record<string, unknown>).Node,
    MutationObserver: (globalThis as Record<string, unknown>).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
    requestAnimationFrame: (globalThis as Record<string, unknown>).requestAnimationFrame,
    cancelAnimationFrame: (globalThis as Record<string, unknown>).cancelAnimationFrame,
  };
  const scope = globalThis as Record<string, unknown>;
  scope.window = window;
  scope.document = window.document;
  scope.HTMLElement = window.HTMLElement;
  scope.Element = window.Element;
  scope.Node = window.Node;
  scope.MutationObserver = window.MutationObserver;
  scope.IS_REACT_ACT_ENVIRONMENT = true;
  scope.requestAnimationFrame = () => 1;
  scope.cancelAnimationFrame = () => {};

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { useHighlights } = await import('../../src/hooks/useHighlights.ts');

  let chapterIndex = initialChapterIndex;
  let currentApi: HighlightsApi | null = null;
  const Harness = () => {
    const [textSelection, setTextSelection] = React.useState<TextSelectionData | null>(null);
    const api = useHighlights({
      currentBook: book,
      epubParseResult,
      currentChapterIndex: chapterIndex,
      setCurrentChapterIndex: index => {
        chapterIndex = index;
      },
      textSelection,
      setTextSelection,
    });
    currentApi = api as unknown as HighlightsApi;
    return null;
  };

  const container = window.document.createElement('div');
  window.document.body.appendChild(container);
  const root = createRoot(container);
  const rerender = async (): Promise<void> => {
    await act(async () => {
      root.render(React.createElement(Harness));
    });
  };
  await rerender();
  await act(async () => {
    await sleep(20);
  });

  return {
    api: () => currentApi as unknown as HighlightsApi,
    async run(fn) {
      await act(async () => {
        await fn();
      });
    },
    async setChapterIndex(index) {
      chapterIndex = index;
      await rerender();
      await act(async () => {
        await sleep(20);
      });
    },
    async cleanup() {
      await act(async () => {
        root.unmount();
      });
      for (const [key, value] of Object.entries(previousGlobals)) {
        if (value === undefined) delete scope[key];
        else scope[key] = value;
      }
    },
  };
}

/**
 * Guarantees the hook modules are already transformed before the first test:
 * a cold dynamic src import inside a node:test callback can hang under vite-node.
 */
test('[B-12] Markdown 包含式重叠（整句 → 句中词）在落库前被拒绝', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const book = makeBook('hl-overlap-md');
  await StorageService.saveBook(book);
  const harness = await renderHarness(book, null);
  const toasts: string[] = [];
  const unsubscribe = subscribeToast(message => toasts.push(message));
  try {
    let first = false;
    await harness.run(async () => {
      first = await harness
        .api()
        .handleAddHighlight(
          'yellow',
          undefined,
          makeSelection('Hello World', { targetId: 'sec-1', startOffset: 0, endOffset: 11 }),
        );
    });
    assert.equal(first, true, 'first highlight must persist');

    let contained = false;
    await harness.run(async () => {
      contained = await harness
        .api()
        .handleAddHighlight(
          'blue',
          undefined,
          makeSelection('World', { targetId: 'sec-1', startOffset: 6, endOffset: 11 }),
        );
    });
    assert.equal(contained, false, 'contained overlapping range must be rejected before persisting');
    assert.ok(
      toasts.some(message => message.includes('重叠')),
      'user must be told the range overlaps an existing highlight',
    );
    assert.equal((await StorageService.getHighlights(book.id)).length, 1, 'only the first must persist');

    let disjoint = false;
    await harness.run(async () => {
      disjoint = await harness
        .api()
        .handleAddHighlight(
          'green',
          undefined,
          makeSelection('Other', { targetId: 'sec-1', startOffset: 50, endOffset: 55 }),
        );
    });
    assert.equal(disjoint, true, 'disjoint range in the same target must persist');
    assert.equal((await StorageService.getHighlights(book.id)).length, 2);

    // 不同段落（不同 targetId）即使 range 偏移相同也互不影响，不得误判重叠。
    let otherParagraph = false;
    await harness.run(async () => {
      otherParagraph = await harness
        .api()
        .handleAddHighlight(
          'pink',
          undefined,
          makeSelection('Hello World', { targetId: 'sec-2', startOffset: 0, endOffset: 11 }),
        );
    });
    assert.equal(
      otherParagraph,
      true,
      'same offsets in a different target must not be treated as an overlap',
    );
    assert.equal((await StorageService.getHighlights(book.id)).length, 3);
  } finally {
    unsubscribe();
    await harness.cleanup();
  }
});

test('[B-12] EPUB 跨章同文本不误判重叠', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const book = makeBook('hl-overlap-epub', 'epub');
  await StorageService.saveBook(book);
  const parseResult = makeEpubParseResult(book, ['c1.xhtml', 'c2.xhtml']);
  const harness = await renderHarness(book, parseResult);
  try {
    let chapterOne = false;
    await harness.run(async () => {
      chapterOne = await harness
        .api()
        .handleAddHighlight('yellow', undefined, makeSelection('echo', { startOffset: 0, endOffset: 4 }));
    });
    assert.equal(chapterOne, true);

    await harness.setChapterIndex(1);
    let chapterTwo = false;
    await harness.run(async () => {
      chapterTwo = await harness
        .api()
        .handleAddHighlight('blue', undefined, makeSelection('echo', { startOffset: 0, endOffset: 4 }));
    });
    assert.equal(chapterTwo, true, 'same text in a different EPUB chapter must not be treated as overlap');
    assert.equal((await StorageService.getHighlights(book.id)).length, 2);
  } finally {
    await harness.cleanup();
  }
});

test('[B-28] 超长高亮文本（100000 字符）被拒绝并提示', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const book = makeBook('hl-oversized-md');
  await StorageService.saveBook(book);
  const harness = await renderHarness(book, null);
  const toasts: string[] = [];
  const unsubscribe = subscribeToast(message => toasts.push(message));
  try {
    const oversized = 'x'.repeat(100000);
    let result = true;
    await harness.run(async () => {
      result = await harness
        .api()
        .handleAddHighlight('yellow', undefined, makeSelection(oversized));
    });
    assert.equal(result, false, 'oversized highlight must be rejected before any trie/storage work');
    assert.ok(toasts.some(message => message.includes('过长')));
    assert.equal((await StorageService.getHighlights(book.id)).length, 0, 'nothing may persist');
  } finally {
    unsubscribe();
    await harness.cleanup();
  }
});
