import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { createClockedTest } from '../helpers/async.ts';
const { test, clock } = createClockedTest();
import { installDomGlobals } from '../helpers/jsdom.ts';
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import type {
  BookData,
  BookMetadata,
  EpubChapter,
  Highlight,
  TextSelectionData,
} from '../../src/types/reader';
import type { EpubParseResult } from '../../src/services/epubParser';
import type { HighlightPatch } from '@/controllers/annotationsController';

interface HighlightsApi {
  highlights: Highlight[];
  handleAddHighlight: (
    color: Highlight['color'],
    note?: string,
    selectionOverride?: TextSelectionData | null,
  ) => Promise<boolean>;
  handleUpdateHighlight: (id: string, patch: HighlightPatch) => Promise<boolean>;
}

interface GuardsHarness {
  api: () => HighlightsApi;
  run(fn: () => Promise<void>): Promise<void>;
  setChapterIndex(index: number): Promise<void>;
  switchBook(book: BookMetadata): Promise<void>;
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
    chapters: hrefs.map((href, index): EpubChapter => ({
      id: `ch-${index}`,
      title: href,
      href,
      htmlContent: '',
      order: index,
    })),
    toc: [],
    blobUrls: [],
  };
}

async function renderHarness(
  book: BookMetadata,
  epubParseResult: EpubParseResult | null,
  initialChapterIndex = 0,
): Promise<GuardsHarness> {
  const dom = (await installDomGlobals({ html: '<!doctype html><html><body></body></html>' })).dom;
  const { window } = dom;

  const scope = globalThis as Record<string, unknown>;

  scope.requestAnimationFrame = () => 1;
  scope.cancelAnimationFrame = () => {};

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { useHighlights } = await import('../../src/hooks/useHighlights.ts');

  let chapterIndex = initialChapterIndex;
  let currentBook = book;
  let currentApi: HighlightsApi | null = null;
  const Harness = () => {
    const [textSelection, setTextSelection] = React.useState<TextSelectionData | null>(null);
    const api = useHighlights({
      currentBook,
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
  const root = trackReactRoot(createRoot(container));
  const rerender = async (): Promise<void> => {
    await act(async () => {
      root.render(React.createElement(Harness));
    });
  };
  await rerender();
  await act(async () => {
    await clock.advance(20);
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
        await clock.advance(20);
      });
    },
    async switchBook(book) {
      currentBook = book;
      await rerender();
    },
    async cleanup() {
      await act(async () => {
        root.unmount();
      });
      dom.window.close();
    },
  };
}

/**
 * Guarantees the hook modules are already transformed before the first test:
 * a cold dynamic src import inside a node:test callback can hang under vite-node.
 */
test('[B-12] Markdown 包含式重叠允许保存，旧 Highlight 保留未重叠部分', async () => {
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
    assert.equal(contained, true, 'contained selection must persist with its new color');
    assert.equal(
      toasts.some(message => message.includes('重叠')),
      false,
    );
    const stored = await StorageService.getHighlights(book.id);
    assert.equal(stored.length, 2);
    const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');
    const html = injectHighlightsSafely('<p>Hello World</p>', stored);
    assert.match(html, /class="hl-yellow[^>]*>Hello <\/mark>/);
    assert.match(html, /class="hl-blue[^>]*>World<\/mark>/);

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
    assert.equal((await StorageService.getHighlights(book.id)).length, 3);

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
    assert.equal((await StorageService.getHighlights(book.id)).length, 4);
  } finally {
    unsubscribe();
    await harness.cleanup();
  }
});

test('[B-12] 同区间 Highlight 更新颜色与批注并保留 id，扩大选区合并被包含条目', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const book = makeBook('hl-update-merge');
  await StorageService.saveBook(book);
  const harness = await renderHarness(book, null);
  const first = makeSelection('Hello', { targetId: 'sec-1', startOffset: 0, endOffset: 5 });
  const second = makeSelection('World', { targetId: 'sec-1', startOffset: 6, endOffset: 11 });
  try {
    await harness.run(async () => {
      assert.equal(await harness.api().handleAddHighlight('yellow', 'first note', first), true);
    });
    const id = harness.api().highlights[0].id;
    await harness.run(async () => {
      assert.equal(await harness.api().handleAddHighlight('blue', undefined, first), true);
    });
    assert.equal(harness.api().highlights[0].id, id);
    assert.equal(harness.api().highlights[0].note, 'first note');
    await harness.run(async () => {
      assert.equal(await harness.api().handleAddHighlight('blue', 'edited note', first), true);
      assert.equal(await harness.api().handleAddHighlight('green', 'second note', second), true);
    });
    assert.equal((await StorageService.getHighlights(book.id)).length, 2);
    await harness.run(async () => {
      assert.equal(
        await harness
          .api()
          .handleAddHighlight(
            'pink',
            undefined,
            makeSelection('Hello World', { targetId: 'sec-1', startOffset: 0, endOffset: 11 }),
          ),
        true,
      );
    });
    const merged = await StorageService.getHighlights(book.id);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].text, 'Hello World');
    assert.equal(merged[0].color, 'pink');
    assert.deepEqual(
      new Set(merged[0].note?.split('\n\n')),
      new Set(['edited note', 'second note']),
    );
    assert.deepEqual(harness.api().highlights, merged);
    await harness.run(async () => {
      assert.equal(
        await harness
          .api()
          .handleAddHighlight(
            'pink',
            '',
            makeSelection('Hello World', { targetId: 'sec-1', startOffset: 0, endOffset: 11 }),
          ),
        true,
      );
    });
    assert.equal((await StorageService.getHighlights(book.id))[0].note, undefined);
  } finally {
    await harness.cleanup();
  }
});

test('[B-12] 连续在途的同区间 Highlight 更新按队列替换，最终只保存最后的颜色和批注', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const book = makeBook('hl-concurrent-update');
  await StorageService.saveBook(book);
  const harness = await renderHarness(book, null);
  const selection = makeSelection('Hello', { startOffset: 0, endOffset: 5 });
  try {
    await harness.run(async () => {
      const results = await Promise.all([
        harness.api().handleAddHighlight('yellow', 'first', selection),
        harness.api().handleAddHighlight('blue', undefined, selection),
        harness.api().handleAddHighlight('green', 'last', selection),
      ]);
      assert.deepEqual(results, [true, true, true]);
    });
    const stored = await StorageService.getHighlights(book.id);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].color, 'green');
    assert.equal(stored[0].note, 'last');
    assert.deepEqual(harness.api().highlights, stored);
  } finally {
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
        .handleAddHighlight(
          'yellow',
          undefined,
          makeSelection('echo', { startOffset: 0, endOffset: 4 }),
        );
    });
    assert.equal(chapterOne, true);

    await harness.setChapterIndex(1);
    let chapterTwo = false;
    await harness.run(async () => {
      chapterTwo = await harness
        .api()
        .handleAddHighlight(
          'blue',
          undefined,
          makeSelection('echo', { startOffset: 0, endOffset: 4 }),
        );
    });
    assert.equal(
      chapterTwo,
      true,
      'same text in a different EPUB chapter must not be treated as overlap',
    );
    assert.equal((await StorageService.getHighlights(book.id)).length, 2);
  } finally {
    await harness.cleanup();
  }
});

test('Highlight 并发换色与批注更新合并写入，保留原有定位与其他高亮', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const { createTextDecorationLayer } = await import('@/utils/domHighlights');
  const book = makeBook('hl-edit-concurrent');
  await StorageService.saveBook(book);
  const harness = await renderHarness(book, null);
  try {
    await harness.run(async () => {
      assert.equal(
        await harness.api().handleAddHighlight('yellow', '原批注', makeSelection('摘录一')),
        true,
      );
      assert.equal(
        await harness.api().handleAddHighlight('green', undefined, makeSelection('摘录二')),
        true,
      );
    });
    const before = harness.api().highlights.find(highlight => highlight.text === '摘录一')!;
    const article = document.createElement('article');
    article.innerHTML = '<p>摘录一</p><p>摘录二</p>';
    const layer = createTextDecorationLayer(article);
    layer.update(harness.api().highlights);
    const otherMark = article.querySelector('p:last-child mark');
    assert.ok(otherMark);
    await harness.run(async () => {
      const { handleUpdateHighlight } = harness.api();
      const results = await Promise.all([
        handleUpdateHighlight(before.id, { color: 'blue' }),
        handleUpdateHighlight(before.id, { note: ' 新批注 ' }),
      ]);
      assert.deepEqual(results, [true, true]);
    });
    const stored = await StorageService.getHighlights(book.id);
    assert.deepEqual(
      stored.find(highlight => highlight.id === before.id),
      {
        ...before,
        color: 'blue',
        note: '新批注',
      },
    );
    layer.update(harness.api().highlights);
    assert.equal(article.querySelector('p:first-child mark')?.getAttribute('title'), '新批注');
    assert.equal(article.querySelector('p:last-child mark'), otherMark);
  } finally {
    await harness.cleanup();
  }
});

test('A → B → A 后旧 Highlight 回调不写入，新会话可正常保存', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage');
  const a = makeBook('highlight-session-a');
  const b = makeBook('highlight-session-b');
  await StorageService.saveBook(a);
  await StorageService.saveBook(b);
  const harness = await renderHarness(a, null);
  const addFromOldA = harness.api().handleAddHighlight;
  try {
    await harness.switchBook(b);
    await harness.switchBook(a);
    await harness.run(async () => {
      assert.equal(await addFromOldA('yellow', undefined, makeSelection('旧会话')), false);
      assert.deepEqual(await StorageService.getHighlights(a.id), []);
      assert.equal(
        await harness.api().handleAddHighlight('blue', undefined, makeSelection('新会话')),
        true,
      );
    });
    assert.deepEqual(
      harness.api().highlights.map(highlight => highlight.text),
      ['新会话'],
    );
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
    assert.equal(
      result,
      false,
      'oversized highlight must be rejected before any trie/storage work',
    );
    assert.ok(toasts.some(message => message.includes('过长')));
    assert.equal((await StorageService.getHighlights(book.id)).length, 0, 'nothing may persist');
  } finally {
    unsubscribe();
    await harness.cleanup();
  }
});
