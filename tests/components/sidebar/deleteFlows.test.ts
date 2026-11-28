import { trackReactRoot } from '../../helpers/jsdomHarness.ts';
import { installDomGlobals } from '../../helpers/jsdom.ts';
import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { JSDOM } from 'jsdom';
import type { Root } from 'react-dom/client';
import type { AnnotationsContextType } from '../../../src/contexts/AnnotationsContext';
import type { ReaderContextType } from '../../../src/contexts/ReaderContext';
import type { UIContextType } from '../../../src/contexts/UIContext';
import type {
  Bookmark,
  BookMetadata,
  Highlight,
  ReaderSettings,
  SearchMatch,
  SidebarTab,
  TocItem,
} from '../../../src/types/reader';

const book: BookMetadata = {
  id: 'book-1',
  title: '测试之书',
  author: '作者',
  format: 'epub',
  fileSize: 1024,
  addedAt: 1,
  lastReadAt: 2,
  readingProgress: 12,
};

const highlightFixture: Highlight = {
  id: 'hl-1',
  bookId: book.id,
  text: '被高亮的文本',
  color: 'yellow',
  createdAt: 1700000000000,
};

const bookmarkFixture: Bookmark = {
  id: 'bm-1',
  bookId: book.id,
  title: '书签标题',
  location: '45',
  createdAt: 1700000000000,
};

interface DeleteCalls {
  addBookmark: number;
  deleteBook: string[];
  deleteHighlight: string[];
  deleteBookmark: string[];
  selectBook: string[];
  selectHighlight: Highlight[];
  selectBookmark: Bookmark[];
}

interface SidebarHarness {
  dom: JSDOM;
  React: typeof import('react');
  container: HTMLElement;
  calls: DeleteCalls;
  cleanup: () => Promise<void>;
}

interface SidebarOptions {
  bookmarks?: Bookmark[];
  currentBook?: BookMetadata | null;
  addBookmark?: () => Promise<void>;
}

async function mountSidebar(
  tab: SidebarTab,
  { bookmarks = [bookmarkFixture], currentBook = book, addBookmark }: SidebarOptions = {},
): Promise<SidebarHarness> {
  const dom = (
    await installDomGlobals({
      globals: false,
      html: '<!doctype html><html><body><div id="root"></div></body></html>',
    })
  ).dom;
  const globals = {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    MutationObserver: dom.window.MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = new Map(
    Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }

  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { Sidebar } = await import('../../../src/components/Sidebar');
  const { UIContext } = await import('../../../src/contexts/UIContext');
  const { ReaderContext } = await import('../../../src/contexts/ReaderContext');
  const { AnnotationsContext } = await import('../../../src/contexts/AnnotationsContext');

  const calls: DeleteCalls = {
    addBookmark: 0,
    deleteBook: [],
    deleteHighlight: [],
    deleteBookmark: [],
    selectBook: [],
    selectHighlight: [],
    selectBookmark: [],
  };

  const container = dom.window.document.getElementById('root') as HTMLElement;
  const root: Root = trackReactRoot(createRoot(container));

  const ui = {
    settings: {} as ReaderSettings,
    sidebarTab: tab,
    setSidebarTab: () => {},
    isSidebarOpen: true,
    setIsSidebarOpen: () => {},
    searchFocusRequest: 0,
    requestSearchFocus: () => {},
    registerModal: (_id: string, onEscape?: () => void) => {
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onEscape?.();
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    },
    isTopModal: () => true,
    isAnyModalOpen: false,
  } as unknown as UIContextType;

  const reader = {
    books: [book],
    currentBook,
    toc: [] as TocItem[],
    activeTocId: null,
    selectTocItem: () => {},
    handleSelectBook: async (id: string) => {
      calls.selectBook.push(id);
    },
    handleDeleteBook: async (id: string) => {
      calls.deleteBook.push(id);
      return true;
    },
  } as unknown as ReaderContextType;

  const annotations = {
    highlights: [highlightFixture],
    bookmarks,
    searchQuery: '',
    setSearchQuery: () => {},
    searchResults: [] as SearchMatch[],
    setSearchResults: () => {},
    handleSelectHighlight: (hl: Highlight) => {
      calls.selectHighlight.push(hl);
    },
    handleDeleteHighlight: async (id: string) => {
      calls.deleteHighlight.push(id);
    },
    handleExportHighlights: () => {},
    handleAddBookmark: async () => {
      calls.addBookmark++;
      await addBookmark?.();
    },
    handleSelectBookmark: (bm: Bookmark) => {
      calls.selectBookmark.push(bm);
    },
    handleDeleteBookmark: async (id: string) => {
      calls.deleteBookmark.push(id);
    },
    handleSearch: () => [],
    handleSelectSearchResult: () => {},
    searchTruncated: false,
    searchTotal: 0,
  } as unknown as AnnotationsContextType;

  await React.act(async () => {
    root.render(
      React.createElement(
        UIContext.Provider,
        { value: ui },
        React.createElement(
          ReaderContext.Provider,
          { value: reader },
          React.createElement(
            AnnotationsContext.Provider,
            { value: annotations },
            React.createElement(Sidebar),
          ),
        ),
      ),
    );
  });

  return {
    dom,
    React,
    container,
    calls,
    async cleanup() {
      await React.act(async () => root.unmount());
      dom.window.close();
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}

function dialog(container: HTMLElement): HTMLElement | null {
  return container.ownerDocument.querySelector<HTMLElement>('[data-confirm-dialog]');
}

test('书签侧栏在空态与列表上方提供添加当前书签按钮，未打开书籍时隐藏', async () => {
  const findAddButton = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('button')).find(button =>
      button.textContent?.includes('添加当前书签'),
    );

  for (const bookmarks of [[], [bookmarkFixture]]) {
    const harness = await mountSidebar('bookmarks', { bookmarks });
    try {
      const button = findAddButton(harness.container);
      assert.ok(button);
      if (bookmarks.length) {
        const list = harness.container.querySelector('[aria-label="书签"]');
        assert.ok(list);
        assert.ok(
          button.compareDocumentPosition(list) &
            harness.dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
        );
      } else {
        assert.match(harness.container.textContent ?? '', /上方「添加当前书签」.*Ctrl\/⌘\+D/);
      }
      await harness.React.act(async () => button.click());
      assert.equal(harness.calls.addBookmark, 1);
    } finally {
      await harness.cleanup();
    }
  }

  const shelf = await mountSidebar('bookmarks', { currentBook: null, bookmarks: [] });
  try {
    assert.equal(findAddButton(shelf.container), undefined);
  } finally {
    await shelf.cleanup();
  }
});

test('书签侧栏添加失败时显示保存失败提示', async t => {
  const harness = await mountSidebar('bookmarks', {
    bookmarks: [],
    addBookmark: async () => {
      throw new Error('bookmark write failed');
    },
  });
  t.after(harness.cleanup);
  t.mock.method(console, 'error', () => {});
  const messages: string[] = [];
  const { subscribeToast } = await import('@/utils/toastBus');
  t.after(subscribeToast(message => messages.push(message)));

  const button = harness.container.querySelector<HTMLButtonElement>('button[aria-keyshortcuts]');
  assert.ok(button);
  await harness.React.act(async () => button.click());
  assert.deepEqual(messages, ['保存书签失败，请重试']);
});

function confirmButton(container: HTMLElement): HTMLButtonElement {
  const button = container.ownerDocument.querySelector<HTMLButtonElement>('[data-confirm-action]');
  assert.ok(button, '确认按钮必须存在');
  return button;
}

function cancelButton(container: HTMLElement): HTMLButtonElement {
  const element = dialog(container);
  assert.ok(element, '确认对话框必须存在');
  const button = Array.from(element.querySelectorAll('button')).find(
    item => (item.textContent ?? '').trim() === '取消',
  );
  assert.ok(button, '取消按钮必须存在');
  return button as HTMLButtonElement;
}

test('C-20 删除书籍：应用内确认、取消不删除、确认后删除并提示', async () => {
  const harness = await mountSidebar('library');
  const toasts: string[] = [];
  const { subscribeToast } = await import('../../../src/utils/toastBus.ts');
  const unsubscribe = subscribeToast(message => toasts.push(message));
  try {
    const deleteButton = harness.container.querySelector<HTMLButtonElement>(
      'button[aria-label="删除《测试之书》"]',
    );
    assert.ok(deleteButton, '删除书籍按钮必须有可访问名称');
    assert.ok(
      deleteButton.className.includes('focus-visible:opacity-100'),
      'hover-only 删除按钮必须提供键盘可见样式',
    );
    assert.ok(
      deleteButton.className.includes('[@media(hover:none)]:opacity-100'),
      '触屏（hover:none）下删除按钮必须常显',
    );

    await harness.React.act(async () => {
      deleteButton.click();
    });
    assert.equal(harness.calls.deleteBook.length, 0, '仅点击删除不得立刻删书');
    const panel = dialog(harness.container);
    assert.ok(panel, '必须弹出应用内确认对话框，而不是原生 confirm');
    assert.equal(panel.getAttribute('role'), 'dialog');
    assert.equal(panel.getAttribute('aria-modal'), 'true');
    assert.ok((panel.textContent ?? '').includes('测试之书'), '确认文案必须点明书名');
    assert.equal(
      harness.container.ownerDocument.activeElement,
      cancelButton(harness.container),
      '打开确认框后焦点应落在取消按钮（安全默认）',
    );

    await harness.React.act(async () => {
      cancelButton(harness.container).click();
    });
    assert.equal(dialog(harness.container), null, '取消后对话框必须关闭');
    assert.equal(harness.calls.deleteBook.length, 0, '取消不得删除书籍');

    await harness.React.act(async () => {
      deleteButton.click();
    });
    await harness.React.act(async () => {
      confirmButton(harness.container).click();
      await Promise.resolve();
    });
    assert.deepEqual(harness.calls.deleteBook, ['book-1'], '确认后必须调用删除');
    assert.equal(dialog(harness.container), null, '确认后对话框必须关闭');
    assert.ok(toasts.includes('已删除书籍'), '成功删除必须有可见反馈');
  } finally {
    unsubscribe();
    await harness.cleanup();
  }
});

test('C-20 删除高亮/书签：确认与 Escape 取消、删除按钮不触发行选中', async () => {
  const harness = await mountSidebar('highlights');
  try {
    const deleteHighlight = harness.container.querySelector<HTMLButtonElement>(
      'button[aria-label="删除高亮"]',
    );
    assert.ok(deleteHighlight);
    await harness.React.act(async () => {
      deleteHighlight.click();
    });
    assert.equal(harness.calls.deleteHighlight.length, 0, '点击删除不得立刻删除高亮');
    assert.ok(dialog(harness.container), '删除高亮必须弹出确认框');

    // Escape 取消（确认框自己监听 window keydown）。
    await harness.React.act(async () => {
      harness.dom.window.dispatchEvent(
        new harness.dom.window.KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    assert.equal(dialog(harness.container), null, 'Escape 必须取消删除');
    assert.equal(harness.calls.deleteHighlight.length, 0);
    assert.equal(harness.calls.selectHighlight.length, 0, '删除流程不得触发高亮跳转');

    await harness.React.act(async () => {
      deleteHighlight.click();
    });
    await harness.React.act(async () => {
      confirmButton(harness.container).click();
      await Promise.resolve();
    });
    assert.deepEqual(harness.calls.deleteHighlight, ['hl-1']);
    assert.equal(harness.calls.selectHighlight.length, 0);
  } finally {
    await harness.cleanup();
  }

  const bookmarkHarness = await mountSidebar('bookmarks');
  try {
    const deleteBookmark = bookmarkHarness.container.querySelector<HTMLButtonElement>(
      'button[aria-label="删除书签"]',
    );
    assert.ok(deleteBookmark);
    assert.ok(deleteBookmark.className.includes('focus-visible:opacity-100'));
    assert.ok(deleteBookmark.className.includes('[@media(hover:none)]:opacity-100'));

    await bookmarkHarness.React.act(async () => {
      deleteBookmark.click();
    });
    assert.equal(bookmarkHarness.calls.deleteBookmark.length, 0, '点击删除不得立刻删除书签');
    await bookmarkHarness.React.act(async () => {
      confirmButton(bookmarkHarness.container).click();
      await Promise.resolve();
    });
    assert.deepEqual(bookmarkHarness.calls.deleteBookmark, ['bm-1']);
    assert.equal(bookmarkHarness.calls.selectBookmark.length, 0);
  } finally {
    await bookmarkHarness.cleanup();
  }
});
