import test from 'node:test';
import assert from 'node:assert/strict';
import type { BookMetadata, EpubChapter, SearchMatch } from '../../src/types/reader';

interface DocumentSearchApi {
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  searchResults: SearchMatch[];
  setSearchResults: (r: SearchMatch[]) => void;
  handleSearch: (query: string) => SearchMatch[];
  handleSelectSearchResult: (match: SearchMatch) => void;
}

function makeBook(id: string, format: 'markdown' | 'epub'): BookMetadata {
  return {
    id,
    title: `Book ${id}`,
    format,
    fileSize: 100,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
}

async function renderSearchHarness(
  initialBook: BookMetadata | null,
  options?: { mdPlainText?: string; epubChapters?: EpubChapter[] },
): Promise<{
  api: () => DocumentSearchApi;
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
  };
  (globalThis as { window: unknown }).window = dom.window;
  (globalThis as { document: unknown }).document = dom.window.document;
  (globalThis as { HTMLElement: unknown }).HTMLElement = dom.window.HTMLElement;
  (globalThis as { Node: unknown }).Node = dom.window.Node;
  (globalThis as { MutationObserver?: unknown }).MutationObserver = dom.window.MutationObserver;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT: unknown }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 1;
  (globalThis as { cancelAnimationFrame: unknown }).cancelAnimationFrame = () => {};

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { useDocumentSearch } = await import('../../src/hooks/useDocumentSearch.ts');

  let currentApi: DocumentSearchApi | null = null;
  let currentBookState = initialBook;

  const Harness = ({ book }: { book: BookMetadata | null }) => {
    const api = useDocumentSearch({
      currentBook: book,
      mdPlainText: options?.mdPlainText,
      epubChapters: options?.epubChapters,
    });
    currentApi = api;
    return React.createElement('div');
  };

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(Harness, { book: initialBook }));
  });

  return {
    api: () => currentApi as unknown as DocumentSearchApi,
    /** 在 act 内执行会触发 React 状态更新的回调（如 handleSearch）。 */
    run: async (fn: () => void) => {
      await act(async () => {
        fn();
      });
    },
    switchBook: async book => {
      currentBookState = book;
      await act(async () => {
        root.render(React.createElement(Harness, { book: currentBookState }));
      });
      // 允许重置 effect（依赖 currentBook?.id）跑完并提交状态更新
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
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

test('useDocumentSearch handleSearch 命中计数与 searchDocument 服务对齐', async () => {
  const mdPlainText = 'Lumen Mentis 是轻量阅读器，lumen 代表光，LUMEN 是大写形态。';
  const book = makeBook('search-align-md', 'markdown');
  const harness = await renderSearchHarness(book, { mdPlainText });
  try {
    const { searchDocument } = await import('../../src/services/search.ts');
    const expected = searchDocument(book, mdPlainText, undefined, 'lumen');

    let returned: SearchMatch[] = [];
    await harness.run(() => {
      returned = harness.api().handleSearch('lumen');
    });

    assert.equal(
      returned.length,
      expected.length,
      'hook 返回的命中数必须与 searchDocument 服务结果一致',
    );
    assert.ok(returned.length >= 3, 'sanity：语料中至少有 3 处 lumen 命中');
    assert.equal(
      harness.api().searchResults.length,
      expected.length,
      'searchResults 状态必须与返回值同步',
    );
    assert.deepEqual(
      returned.map(r => r.id),
      expected.map(r => r.id),
      '命中的 id 序列（matchIndex 语义）必须与服务一致',
    );
  } finally {
    await harness.cleanup();
  }
});

test('useDocumentSearch 搜索大小写不敏感：大写查询命中小写语料', async () => {
  const mdPlainText = 'light 与 lumen 同在，另一处 Lumen 再现。';
  const book = makeBook('search-case-md', 'markdown');
  const harness = await renderSearchHarness(book, { mdPlainText });
  try {
    let returned: SearchMatch[] = [];
    await harness.run(() => {
      returned = harness.api().handleSearch('LUMEN');
    });

    // 语料含小写 lumen 与首字母大写 Lumen，大写查询必须全部命中（toLowerCase 双边匹配）
    assert.equal(returned.length, 2, '大写查询必须命中小写与首字母大写的两处 lumen');
    assert.equal(harness.api().searchResults.length, 2);
  } finally {
    await harness.cleanup();
  }
});

test('useDocumentSearch 空白查询与无书查询清空结果', async () => {
  const mdPlainText = 'lumen light 命中语料';
  const harness = await renderSearchHarness(makeBook('search-empty-md', 'markdown'), {
    mdPlainText,
  });
  try {
    // 先产生有效命中
    await harness.run(() => {
      harness.api().handleSearch('lumen');
    });
    assert.ok(harness.api().searchResults.length > 0, 'sanity：先有命中结果');

    // 空白查询：返回空数组并清空状态
    let returned: SearchMatch[] = [];
    await harness.run(() => {
      returned = harness.api().handleSearch('   ');
    });
    assert.deepEqual(returned, [], '空白查询必须返回空结果');
    assert.deepEqual(harness.api().searchResults, [], '空白查询必须清空 searchResults');
  } finally {
    await harness.cleanup();
  }

  // 无书查询：直接返回空
  const nullBookHarness = await renderSearchHarness(null);
  try {
    let returned: SearchMatch[] | undefined;
    await nullBookHarness.run(() => {
      returned = nullBookHarness.api().handleSearch('anything');
    });
    assert.deepEqual(returned, [], 'currentBook 为 null 时查询必须返回空结果');
    assert.deepEqual(nullBookHarness.api().searchResults, []);
  } finally {
    await nullBookHarness.cleanup();
  }
});

test('useDocumentSearch 切换书籍后搜索查询与结果被重置', async () => {
  const mdPlainText = 'lumen 语料';
  const bookA = makeBook('search-reset-a', 'markdown');
  const bookB = makeBook('search-reset-b', 'markdown');
  const harness = await renderSearchHarness(bookA, { mdPlainText });
  try {
    await harness.run(() => {
      harness.api().handleSearch('lumen');
    });
    await harness.run(() => {
      harness.api().setSearchQuery('lumen');
    });
    assert.equal(harness.api().searchQuery, 'lumen', 'sanity：查询非空');
    assert.ok(harness.api().searchResults.length > 0, 'sanity：结果非空');

    await harness.switchBook(bookB);
    assert.equal(harness.api().searchQuery, '', '切换 currentBook 后 searchQuery 必须被重置');
    assert.deepEqual(
      harness.api().searchResults,
      [],
      '切换 currentBook 后 searchResults 必须被清空',
    );
  } finally {
    await harness.cleanup();
  }
});

test('useDocumentSearch EPUB 章节搜索命中携带章节索引', async () => {
  const chapters: EpubChapter[] = [
    {
      id: 'ch-0',
      title: '第一章',
      href: 'OEBPS/ch1.xhtml',
      htmlContent: '<p>chapter one contains target text</p>',
      order: 0,
    },
    {
      id: 'ch-1',
      title: '第二章',
      href: 'OEBPS/ch2.xhtml',
      htmlContent: '<p>chapter two also mentions target</p>',
      order: 1,
    },
  ];
  const book = makeBook('search-epub-book', 'epub');
  const harness = await renderSearchHarness(book, { epubChapters: chapters });
  try {
    let returned: SearchMatch[] = [];
    await harness.run(() => {
      returned = harness.api().handleSearch('target');
    });

    assert.equal(returned.length, 2, '两章各含一处 target，必须命中 2 次');
    assert.equal(returned[0].chapterIndex, 0, '第一章命中的 chapterIndex 必须是 0');
    assert.equal(returned[1].chapterIndex, 1, '第二章命中的 chapterIndex 必须是 1');
    assert.equal(returned[0].chapterTitle, '第一章');
    assert.equal(returned[1].chapterTitle, '第二章');
  } finally {
    await harness.cleanup();
  }
});
