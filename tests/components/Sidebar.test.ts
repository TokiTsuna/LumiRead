import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { createClockedTest } from '../helpers/async.ts';
const { test, clock } = createClockedTest();
import { installDomGlobals } from '../helpers/jsdom.ts';
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import type { JSDOM } from 'jsdom';
import type { Root } from 'react-dom/client';
import type { AnnotationsContextType } from '../../src/contexts/AnnotationsContext';
import type { ReaderContextType } from '../../src/contexts/ReaderContext';
import type { UIContextType } from '../../src/contexts/UIContext';
import type {
  Bookmark,
  BookMetadata,
  Highlight,
  ReaderSettings,
  SearchMatch,
  SidebarTab,
  TocItem,
} from '../../src/types/reader';

test('Ctrl+F 从关闭状态唤起搜索并立即聚焦，重复快捷键立即选中已有查询', async () => {
  const React = await import('react');
  const { createAppHarness } = await import('../helpers/appHarness');
  const { Sidebar } = await import('@/components/Sidebar');
  const { useHotkeys } = await import('@/hooks/useHotkeys');
  const app = await createAppHarness();
  function SearchShortcut() {
    useHotkeys();
    return React.createElement(Sidebar);
  }
  try {
    await app.render(React.createElement(SearchShortcut));
    await app.run(() => {
      app.ui.setIsSidebarOpen(false);
      app.ui.setSidebarTab('toc');
    });
    const ctrlF = () =>
      app.document.dispatchEvent(
        new app.window.KeyboardEvent('keydown', {
          key: 'f',
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    await app.run(ctrlF);
    const input = app.document.querySelector<HTMLInputElement>('input[aria-label="搜索文档全文"]');
    assert.ok(input);
    assert.equal(app.document.activeElement, input, '无需推进计时器或动画帧');
    await setInputValue(React, input, '已有查询');
    assert.equal(input.value, '已有查询');
    input.blur();
    await app.run(ctrlF);
    assert.equal(app.document.activeElement, input);
    assert.equal(input.selectionStart, 0);
    assert.equal(input.selectionEnd, input.value.length);
    await app.unmount();
  } finally {
    await app.close();
  }
});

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

const tocFixture: TocItem[] = [
  {
    id: 'ch-1',
    title: '第一章',
    level: 1,
    href: 'text/ch1.xhtml',
    children: [
      { id: 'ch-1-a', title: '子节一', level: 2, href: 'text/ch1.xhtml', hash: 'sec1' },
      { id: 'ch-1-b', title: '子节二', level: 2, href: 'text/ch1.xhtml', hash: 'sec2' },
    ],
  },
  { id: 'ch-2', title: '第二章', level: 1, href: 'text/ch2.xhtml' },
];

const highlightFixture: Highlight = {
  id: 'hl-1',
  bookId: book.id,
  text: '被高亮的文本',
  color: 'yellow',
  note: '一条笔记',
  createdAt: 1700000000000,
};

const bookmarkFixture: Bookmark = {
  id: 'bm-1',
  bookId: book.id,
  title: '书签标题',
  location: '45',
  createdAt: 1700000000000,
};

const searchMatchFixture: SearchMatch = {
  id: 'match-1',
  chapterIndex: 0,
  chapterTitle: '第一章',
  snippet: '命中的搜索片段',
  matchIndex: 0,
  rawText: '命中的搜索片段',
};

interface SidebarOptions {
  spoilerFreeToc: boolean;
  sidebarTab: SidebarTab;
  isSidebarOpen: boolean;
  searchFocusRequest: number;
  toc: TocItem[];
  activeTocId: string | null;
  books: BookMetadata[];
  currentBook: BookMetadata | null;
  highlights: Highlight[];
  bookmarks: Bookmark[];
  searchResults: SearchMatch[];
  searchQuery: string;
  searchTruncated: boolean;
  searchTotal: number;
}

interface SidebarCalls {
  updateSettings: Partial<ReaderSettings>[];
  selectTocItem: TocItem[];
  selectBook: string[];
  deleteBook: string[];
  selectHighlight: Highlight[];
  deleteHighlight: string[];
  selectBookmark: Bookmark[];
  deleteBookmark: string[];
  selectSearchResult: SearchMatch[];
  setSidebarTab: SidebarTab[];
  setIsSidebarOpen: boolean[];
}

interface SidebarHarness {
  dom: JSDOM;
  React: typeof import('react');
  container: HTMLElement;
  calls: SidebarCalls;
  setOptions: (patch: Partial<SidebarOptions>) => Promise<void>;
  cleanup: () => Promise<void>;
}

function defaultOptions(patch: Partial<SidebarOptions> = {}): SidebarOptions {
  return {
    spoilerFreeToc: false,
    sidebarTab: 'toc',
    isSidebarOpen: true,
    searchFocusRequest: 0,
    toc: tocFixture,
    activeTocId: null,
    books: [book],
    currentBook: book,
    highlights: [highlightFixture],
    bookmarks: [bookmarkFixture],
    searchResults: [searchMatchFixture],
    searchQuery: '',
    searchTruncated: false,
    searchTotal: 1,
    ...patch,
  };
}

async function mountSidebar(patch: Partial<SidebarOptions> = {}): Promise<SidebarHarness> {
  const options = defaultOptions(patch);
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
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });

  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { Sidebar } = await import('../../src/components/Sidebar');
  const { UIContext } = await import('../../src/contexts/UIContext');
  const { ReaderContext } = await import('../../src/contexts/ReaderContext');
  const { AnnotationsContext } = await import('../../src/contexts/AnnotationsContext');

  const calls: SidebarCalls = {
    updateSettings: [],
    selectTocItem: [],
    selectBook: [],
    deleteBook: [],
    selectHighlight: [],
    deleteHighlight: [],
    selectBookmark: [],
    deleteBookmark: [],
    selectSearchResult: [],
    setSidebarTab: [],
    setIsSidebarOpen: [],
  };

  const container = dom.window.document.getElementById('root') as HTMLElement;
  const root: Root = trackReactRoot(createRoot(container));

  const render = async () => {
    const ui = {
      settings: { spoilerFreeToc: options.spoilerFreeToc } as ReaderSettings,
      updateSettings: (partial: Partial<ReaderSettings>) => {
        calls.updateSettings.push(partial);
      },
      sidebarTab: options.sidebarTab,
      setSidebarTab: (tab: SidebarTab) => {
        calls.setSidebarTab.push(tab);
      },
      isSidebarOpen: options.isSidebarOpen,
      setIsSidebarOpen: () => {
        calls.setIsSidebarOpen.push(!options.isSidebarOpen);
      },
      searchFocusRequest: options.searchFocusRequest,
      requestSearchFocus: () => {},
      registerModal: () => () => {},
      isTopModal: () => true,
      isAnyModalOpen: false,
    } as unknown as UIContextType;

    const reader = {
      books: options.books,
      currentBook: options.currentBook,
      toc: options.toc,
      activeTocId: options.activeTocId,
      selectTocItem: (item: TocItem) => {
        calls.selectTocItem.push(item);
      },
      handleSelectBook: async (id: string) => {
        calls.selectBook.push(id);
      },
      handleDeleteBook: async (id: string) => {
        calls.deleteBook.push(id);
      },
    } as unknown as ReaderContextType;

    const annotations = {
      highlights: options.highlights,
      bookmarks: options.bookmarks,
      searchQuery: options.searchQuery,
      setSearchQuery: () => {},
      searchResults: options.searchResults,
      setSearchResults: () => {},
      handleSelectHighlight: (hl: Highlight) => {
        calls.selectHighlight.push(hl);
      },
      handleDeleteHighlight: async (id: string) => {
        calls.deleteHighlight.push(id);
      },
      handleExportHighlights: () => {},
      handleSelectBookmark: (bm: Bookmark) => {
        calls.selectBookmark.push(bm);
      },
      handleDeleteBookmark: async (id: string) => {
        calls.deleteBookmark.push(id);
      },
      handleSearch: () => [],
      handleSelectSearchResult: (match: SearchMatch) => {
        calls.selectSearchResult.push(match);
      },
      searchTruncated: options.searchTruncated,
      searchTotal: options.searchTotal,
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
  };

  await render();

  return {
    dom,
    React,
    container,
    calls,
    async setOptions(nextPatch) {
      Object.assign(options, nextPatch);
      await render();
    },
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

function findButtonByText(container: HTMLElement, text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find(button =>
    (button.textContent ?? '').includes(text),
  );
}

test('Sidebar 保留窄屏抽屉 z-40，桌面分栏使用 md:z-20', async () => {
  const harness = await mountSidebar();
  try {
    const sidebar = harness.container.querySelector('aside[aria-label="阅读器侧边栏"]');
    assert.ok(sidebar);
    assert.ok(sidebar.classList.contains('z-40'));
    assert.ok(sidebar.classList.contains('md:z-20'));
  } finally {
    await harness.cleanup();
  }
});

test('Sidebar 同书进度更新保留筛选和折叠，切书重建局部状态', async () => {
  const harness = await mountSidebar();
  try {
    const filter = harness.container.querySelector<HTMLInputElement>('[aria-label="筛选目录章节"]');
    const fold = harness.container.querySelector<HTMLButtonElement>('[aria-label="折叠子节"]');
    assert.ok(filter);
    assert.ok(fold);
    await harness.React.act(async () => fold.click());
    await setInputValue(harness.React, filter, '第一章');
    await harness.setOptions({ currentBook: { ...book, readingProgress: 30 } });
    assert.equal(filter.value, '第一章');
    await setInputValue(harness.React, filter, '');
    assert.equal(harness.container.textContent?.includes('子节一'), false);

    await setInputValue(harness.React, filter, '第一章');
    await harness.setOptions({ currentBook: { ...book, id: 'another-book' } });
    const nextFilter =
      harness.container.querySelector<HTMLInputElement>('[aria-label="筛选目录章节"]');
    assert.ok(nextFilter);
    assert.notEqual(nextFilter, filter, '新书拥有独立的侧栏局部状态');
    assert.equal(nextFilter.value, '');
    assert.ok(harness.container.textContent?.includes('子节一'));
  } finally {
    await harness.cleanup();
  }
});

test('目录有 5000 项时只挂载视口附近的行，滚动后仍可选择末章', async () => {
  const toc = Array.from({ length: 5000 }, (_, index) => ({
    id: `chapter-${index}`,
    title: `章节 ${index + 1}`,
    level: 1,
  }));
  const harness = await mountSidebar({ toc });
  try {
    const list = harness.container.querySelector('[aria-label="目录章节"]');
    assert.ok(list);
    const viewport = list.parentElement;
    assert.ok(viewport);
    assert.ok(list.querySelectorAll('[data-virtual-row]').length <= 25);
    assert.match(list.textContent ?? '', /章节 1/);
    assert.doesNotMatch(list.textContent ?? '', /章节 5000/);
    await harness.React.act(async () => {
      viewport.scrollTop = 5000 * 34;
      viewport.dispatchEvent(new harness.dom.window.Event('scroll'));
    });
    assert.ok(list.querySelectorAll('[data-virtual-row]').length <= 25);
    const last = Array.from(list.querySelectorAll('button')).find(button =>
      button.textContent?.includes('章节 5000'),
    );
    assert.ok(last);
    await harness.React.act(async () => last.click());
    assert.equal(harness.calls.selectTocItem.at(-1)?.id, 'chapter-4999');
  } finally {
    await harness.cleanup();
  }
});

test('Sidebar 防剧透目录开关写入 ReaderSettings，筛选后仍使用完整 TOC 的未读边界', async () => {
  const harness = await mountSidebar({ activeTocId: 'ch-1-a' });
  try {
    const toggle = harness.container.querySelector<HTMLButtonElement>('[aria-label="防剧透模式"]')!;
    assert.equal(toggle.getAttribute('aria-pressed'), 'false');
    await harness.React.act(async () => toggle.click());
    assert.deepEqual(harness.calls.updateSettings, [{ spoilerFreeToc: true }]);
    await harness.setOptions({ spoilerFreeToc: true });
    assert.equal(toggle.getAttribute('aria-pressed'), 'true');

    const title = (text: string) =>
      Array.from(harness.container.querySelectorAll('span')).find(
        span => span.textContent === text,
      )!;
    assert.equal(title('子节一').classList.contains('blur-[3.5px]'), false);
    assert.equal(title('子节二').classList.contains('blur-[3.5px]'), true);
    assert.equal(title('第二章').classList.contains('blur-[3.5px]'), true);
    assert.equal(title('第二章').hasAttribute('title'), false, '未读标题不能从原生 tooltip 泄露');
    const input = harness.container.querySelector<HTMLInputElement>('[aria-label="筛选目录章节"]')!;
    await setInputValue(harness.React, input, '第二章');
    assert.equal(title('第二章').classList.contains('blur-[3.5px]'), true);
    await harness.setOptions({ activeTocId: 'ch-2' });
    assert.equal(title('第二章').classList.contains('blur-[3.5px]'), false);
    await harness.React.act(async () => toggle.click());
    assert.deepEqual(harness.calls.updateSettings.at(-1), { spoilerFreeToc: false });
    await harness.setOptions({ spoilerFreeToc: false, activeTocId: 'ch-1' });
    assert.equal(title('第二章').classList.contains('blur-[3.5px]'), false);
  } finally {
    await harness.cleanup();
  }
});

function numberedPrefixSpans(container: HTMLElement): Element[] {
  return Array.from(container.querySelectorAll('span')).filter(span =>
    /^\d{2}$/.test((span.textContent ?? '').trim()),
  );
}

async function setInputValue(
  React: typeof import('react'),
  input: HTMLInputElement,
  value: string,
): Promise<void> {
  const view = input.ownerDocument.defaultView;
  assert.ok(view, 'input 必须属于一个 window');
  const setter = Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, 'value')?.set;
  assert.ok(setter, 'HTMLInputElement value setter must exist');
  await React.act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new view.Event('input', { bubbles: true }));
  });
}

test('buildTocActiveMap 一轮后序聚合活跃态并按 item.id 建表，activeTocId=null 不遍历', async () => {
  const { buildTocActiveMap } = await import('../../src/components/Sidebar.tsx');

  const toc: TocItem[] = [
    {
      id: 'l1',
      title: '第一章',
      level: 1,
      children: [
        {
          id: 'l2',
          title: '第一节',
          level: 2,
          children: [{ id: 'l3', title: '第一小节', level: 3, targetId: 'heading-l3' }],
        },
      ],
    },
    { id: 'other', title: '第二章', level: 1 },
  ];

  const map = buildTocActiveMap(toc, 'heading-l3');
  assert.equal(map.get('l3')?.direct, true);
  assert.equal(map.get('l3')?.descendant, false);
  assert.equal(map.get('l2')?.direct, false);
  assert.equal(map.get('l2')?.descendant, true, '中间层必须标记活跃后代');
  assert.equal(map.get('l1')?.direct, false);
  assert.equal(map.get('l1')?.descendant, true, '祖先链必须标记活跃后代');
  assert.equal(map.get('other')?.descendant, false);

  // activeTocId 为 null：短路返回空 Map，不读取 children（零遍历）。
  let childReads = 0;
  const guarded: TocItem = { id: 'guarded', title: '守卫', level: 1 };
  Object.defineProperty(guarded, 'children', {
    get() {
      childReads += 1;
      return [] as TocItem[];
    },
  });
  const empty = buildTocActiveMap([guarded], null);
  assert.equal(empty.size, 0);
  assert.equal(childReads, 0, 'activeTocId=null 时不得遍历目录');
});

test('C-17 同 XHTML 多锚点只点亮章节级条目，3 级目录中间层标记活跃后代', async () => {
  const { buildTocActiveMap, isTocItemDirectActive } =
    await import('../../src/components/Sidebar.tsx');

  const sameChapter: TocItem[] = [
    { id: 'ch-1', title: '第一章', level: 1, href: 'text/ch1.xhtml' },
    { id: 'ch-1-sec-1', title: '第一节', level: 2, href: 'text/ch1.xhtml', hash: 'sec1' },
    { id: 'ch-1-sec-2', title: '第二节', level: 2, href: 'text/ch1.xhtml', hash: 'sec2' },
  ];
  const map = buildTocActiveMap(sameChapter, 'text/ch1.xhtml');
  assert.equal(map.get('ch-1')?.direct, true, '章节级条目必须点亮');
  assert.equal(map.get('ch-1-sec-1')?.direct, false, '同 XHTML 的锚点条目不得同时点亮');
  assert.equal(map.get('ch-1-sec-2')?.direct, false);

  // 子锚点精确高亮仍通过 item.id / targetId 命中，不受 href 规则影响。
  const anchor = sameChapter[1];
  assert.equal(isTocItemDirectActive(anchor, anchor.id), true);
  assert.equal(isTocItemDirectActive(anchor, 'text/ch1.xhtml#sec2'), false);

  const threeLevels: TocItem[] = [
    {
      id: 'n1',
      title: '第一部',
      level: 1,
      children: [
        {
          id: 'n2',
          title: '第一章',
          level: 2,
          children: [{ id: 'n3', title: '第一节', level: 3, targetId: 'n3-target' }],
        },
      ],
    },
  ];
  const nestedMap = buildTocActiveMap(threeLevels, 'n3-target');
  assert.equal(nestedMap.get('n3')?.direct, true);
  assert.equal(nestedMap.get('n2')?.descendant, true);
  assert.equal(nestedMap.get('n1')?.descendant, true);
});

test('filterTocTree 父级命中保留全部子级，子级命中只保留命中链', async () => {
  const { filterTocTree } = await import('../../src/components/Sidebar.tsx');

  const parentMatch = filterTocTree(tocFixture, '第一章');
  assert.equal(parentMatch.length, 1);
  assert.equal(parentMatch[0].id, 'ch-1');
  assert.equal(parentMatch[0].children?.length, 2, '父级命中时保留全部子级');
  assert.equal(parentMatch[0].children?.[0].id, 'ch-1-a');

  const childMatch = filterTocTree(tocFixture, '子节二');
  assert.equal(childMatch.length, 1);
  assert.deepEqual(
    childMatch[0].children?.map(child => child.id),
    ['ch-1-b'],
    '仅命中分支可见，未命中的兄弟被过滤',
  );
  assert.equal(tocFixture[0].children?.length, 2, '过滤不得修改原始目录');
  assert.equal(filterTocTree(tocFixture, '   '), tocFixture, '空白过滤等价于不过滤');
});

test('Sidebar 书架行主体是可聚焦的原生 button，点击只选择书籍', async () => {
  const harness = await mountSidebar({ sidebarTab: 'library' });
  try {
    const action = findButtonByText(harness.container, '测试之书');
    assert.ok(action, '书架行主体必须是可找到的按钮');
    assert.equal(action.tagName, 'BUTTON');
    assert.equal(action.getAttribute('type'), 'button');
    assert.equal(
      harness.container.querySelectorAll('button button').length,
      0,
      'DOM 不得出现嵌套 button',
    );

    assert.notEqual(action.tabIndex, -1, '书架行主体必须可通过 Tab 到达');
    assert.equal(action.disabled, false, '书架行主体不得禁用');
    action.focus();
    assert.equal(harness.dom.window.document.activeElement, action, '书架行主体必须可聚焦');
    const deleteButton = harness.container.querySelector<HTMLButtonElement>(
      'button[aria-label="删除《测试之书》"]',
    );
    assert.ok(deleteButton, '书架必须提供独立的删除按钮');
    assert.equal(action.contains(deleteButton), false, '选择按钮不得嵌套删除按钮');
    assert.equal(deleteButton.parentElement, action.parentElement, '删除按钮必须是同级操作');
    assert.deepEqual(harness.calls.selectBook, [], '聚焦不得触发书籍选择');

    await harness.React.act(async () => {
      action.click();
    });
    assert.deepEqual(harness.calls.selectBook, ['book-1'], '点击行主体必须选择对应书籍一次');
    assert.deepEqual(harness.calls.deleteBook, [], '选择书籍不得误触删除');
    assert.equal(
      harness.dom.window.document.querySelector('[data-confirm-dialog]'),
      null,
      '选择书籍不得触发删除确认对话框',
    );
  } finally {
    await harness.cleanup();
  }
});

test('Sidebar 五组列表均为按钮主体，删除/折叠按钮是兄弟节点且不触发行选中', async () => {
  const harness = await mountSidebar();
  try {
    for (const tab of ['toc', 'library', 'search', 'highlights', 'bookmarks'] as const) {
      await harness.setOptions({ sidebarTab: tab });
      assert.equal(
        harness.container.querySelectorAll('button button').length,
        0,
        `${tab} 标签页出现嵌套 button`,
      );
    }

    // 高亮删除按钮：不触发行选择。
    await harness.setOptions({ sidebarTab: 'highlights' });
    const deleteHighlight = harness.container.querySelector<HTMLButtonElement>(
      'button[aria-label="删除高亮"]',
    );
    assert.ok(deleteHighlight, '高亮删除按钮必须有可访问名称');
    await harness.React.act(async () => {
      deleteHighlight.click();
    });
    // C-20：破坏性操作必须先弹确认框，未确认前不得执行删除。
    assert.deepEqual(harness.calls.deleteHighlight, [], '删除高亮前必须先弹确认框');
    const highlightConfirm =
      harness.dom.window.document.querySelector<HTMLElement>('[data-confirm-dialog]');
    assert.ok(highlightConfirm, '删除高亮必须弹出确认对话框');
    const highlightConfirmAction =
      highlightConfirm.querySelector<HTMLButtonElement>('[data-confirm-action]');
    assert.ok(highlightConfirmAction, '确认对话框必须提供确认按钮');
    await harness.React.act(async () => {
      highlightConfirmAction.click();
    });
    assert.deepEqual(harness.calls.deleteHighlight, ['hl-1'], '确认后必须执行删除');
    assert.equal(harness.calls.selectHighlight.length, 0, '删除按钮不得触发行选中');

    // 目录折叠按钮：aria-expanded 翻转且不触发行选择。
    await harness.setOptions({ sidebarTab: 'toc' });
    const fold = harness.container.querySelector<HTMLButtonElement>(
      'button[aria-label="折叠子节"]',
    );
    assert.ok(fold, '折叠按钮必须有可访问名称');
    assert.equal(fold.getAttribute('aria-expanded'), 'true');
    await harness.React.act(async () => {
      fold.click();
    });
    const expand = harness.container.querySelector<HTMLButtonElement>(
      'button[aria-label="展开子节"]',
    );
    assert.equal(expand?.getAttribute('aria-expanded'), 'false');
    assert.equal(harness.calls.selectTocItem.length, 0, '折叠按钮不得触发目录导航');
    assert.equal(
      (harness.container.textContent ?? '').includes('子节一'),
      false,
      '非过滤态折叠后子级必须隐藏',
    );
  } finally {
    await harness.cleanup();
  }
});

test('C-18 过滤态忽略折叠且隐藏编号，命中子项在折叠区块内可见', async () => {
  const harness = await mountSidebar({ activeTocId: null });
  try {
    const filterInput = harness.container.querySelector<HTMLInputElement>(
      'input[aria-label="筛选目录章节"]',
    );
    assert.ok(filterInput);
    assert.equal(numberedPrefixSpans(harness.container).length, 2, '非过滤态显示层级编号');

    // 先折叠第一章（子项隐藏）。
    const fold = harness.container.querySelector<HTMLButtonElement>(
      'button[aria-label="折叠子节"]',
    );
    assert.ok(fold);
    await harness.React.act(async () => {
      fold.click();
    });
    assert.equal((harness.container.textContent ?? '').includes('子节一'), false);

    // 过滤命中被折叠区块内的子项：过滤态忽略 collapsedItems，子项必须可见。
    await setInputValue(harness.React, filterInput, '子节一');
    assert.ok((harness.container.textContent ?? '').includes('子节一'), '过滤命中子项必须可见');
    assert.equal(numberedPrefixSpans(harness.container).length, 0, '过滤态隐藏编号');
    const filteredClear = harness.container.querySelector('button[aria-label="清空筛选"]');
    assert.ok(filteredClear, '过滤态必须提供带可访问名称的清空按钮');
  } finally {
    await harness.cleanup();
  }
});

test('C-46/C-41 筛选、全文搜索、颜色筛选控件具备可访问名称，且无硬编码深色与内联样式', async () => {
  const harness = await mountSidebar({ sidebarTab: 'toc' });
  try {
    const tocFilter = harness.container.querySelector('input[aria-label="筛选目录章节"]');
    assert.ok(tocFilter);
    const guideRow = harness.container.querySelector('[data-toc-level="2"]');
    const rail = guideRow?.querySelector('[data-toc-rail="1"]');
    assert.ok(rail, '二级目录必须渲染祖先导轨');
    assert.equal(guideRow?.getAttribute('style'), null, '目录行不得使用内联 style');
    assert.equal(rail.getAttribute('style'), null, '目录引导线不得使用内联 style');
    assert.ok(rail.className.includes('bg-m3e-outline-variant/75'));
    assert.ok(rail.classList.contains('bottom-0'), '导轨连续延伸到下一行');

    // 全文搜索输入与清空按钮。
    await harness.setOptions({ sidebarTab: 'search' });
    const searchInput = harness.container.querySelector<HTMLInputElement>(
      'input[aria-label="搜索文档全文"]',
    );
    assert.ok(searchInput);
    await setInputValue(harness.React, searchInput, '关键词');
    assert.ok(
      harness.container.querySelector('button[aria-label="清空搜索"]'),
      '搜索清空按钮必须有可访问名称',
    );

    // 笔记颜色筛选。
    await harness.setOptions({ sidebarTab: 'highlights' });
    const colors = harness.container.querySelector(
      '[role="group"][aria-label="按高亮颜色筛选笔记"]',
    );
    assert.ok(colors);
    assert.equal(colors.querySelectorAll('button[aria-pressed]').length, 6);
    const all = colors.querySelector('button[aria-pressed="true"]');
    assert.equal(all?.textContent?.trim(), '全部');
    const green = colors.querySelector<HTMLButtonElement>('button[aria-label="清新绿"]');
    assert.ok(green);
    assert.equal(green.getAttribute('aria-pressed'), 'false');
    assert.ok(green.querySelector('.bg-emerald-400'));
    await harness.React.act(async () => green.click());
    assert.equal(green.getAttribute('aria-pressed'), 'true');
    assert.equal(all?.getAttribute('aria-pressed'), 'false');
  } finally {
    await harness.cleanup();
  }
});

test('大纲批量折叠保留唯一根节点，定位当前章节会展开其祖先并清空筛选', async () => {
  const toc = [
    {
      id: 'root',
      title: '文档',
      level: 1,
      children: [
        {
          id: 'branch',
          title: '子节',
          level: 2,
          children: [
            {
              id: 'active',
              title: '当前章节',
              level: 3,
            },
          ],
        },
      ],
    },
  ];
  const harness = await mountSidebar({ toc, activeTocId: 'active' });
  try {
    const click = async (label: string) => {
      const button = harness.container.querySelector<HTMLButtonElement>(
        `button[aria-label="${label}"]`,
      );
      assert.ok(button, label);
      await harness.React.act(async () => button.click());
    };
    const activeRow = () => harness.container.querySelector('[aria-current="location"]');
    await click('全部折叠');
    assert.match(harness.container.textContent ?? '', /子节/);
    assert.equal(activeRow(), null);
    const filter =
      harness.container.querySelector<HTMLInputElement>('[aria-label="筛选目录章节"]')!;
    await setInputValue(harness.React, filter, '无结果');
    await click('定位当前章节');
    assert.equal(filter.value, '');
    assert.match(activeRow()?.textContent ?? '', /当前章节/);
    assert.ok(
      activeRow()?.closest('[data-toc-level]')?.querySelector('[data-toc-rail="1"].rounded-b-full'),
    );
  } finally {
    await harness.cleanup();
  }
});

test('Sidebar 打开和重复搜索聚焦请求在提交后立即生效，无需推进计时器', async () => {
  const harness = await mountSidebar({ isSidebarOpen: false, sidebarTab: 'toc' });
  try {
    await harness.setOptions({ isSidebarOpen: true, sidebarTab: 'search', searchFocusRequest: 1 });
    const input = harness.container.querySelector<HTMLInputElement>(
      'input[aria-label="搜索文档全文"]',
    );
    assert.ok(input);
    assert.equal(harness.dom.window.document.activeElement, input);
    input.blur();
    await harness.setOptions({ searchFocusRequest: 2 });
    assert.equal(harness.dom.window.document.activeElement, input);
    await harness.setOptions({ isSidebarOpen: false });
    input.blur();
    await harness.setOptions({ searchFocusRequest: 3 });
    assert.notEqual(harness.dom.window.document.activeElement, input);
  } finally {
    await harness.cleanup();
  }
});

test('B-33 Sidebar 只响应 searchFocusRequest 聚焦搜索框，不自行处理 Ctrl+F', async () => {
  const harness = await mountSidebar({ sidebarTab: 'search' });
  try {
    await harness.React.act(async () => {
      await clock.advance(80);
    });
    const searchInput = harness.container.querySelector<HTMLInputElement>(
      'input[aria-label="搜索文档全文"]',
    );
    assert.ok(searchInput);
    assert.equal(harness.container.ownerDocument.activeElement, searchInput);

    // 手动失焦后，仅凭同一 searchFocusRequest 的重复渲染不得重新聚焦。
    await harness.React.act(async () => {
      searchInput.blur();
    });
    await harness.setOptions({});
    await harness.React.act(async () => {
      await clock.advance(80);
    });
    assert.notEqual(harness.container.ownerDocument.activeElement, searchInput);

    // searchFocusRequest 递增时重新聚焦。
    await harness.setOptions({ searchFocusRequest: 1 });
    await harness.React.act(async () => {
      await clock.advance(80);
    });
    assert.equal(
      harness.container.ownerDocument.activeElement,
      searchInput,
      'searchFocusRequest 变化必须聚焦搜索框',
    );

    // Sidebar 不再自行监听 Ctrl+F：窗口按键不得触发侧栏状态变更。
    await harness.React.act(async () => {
      harness.dom.window.document.dispatchEvent(
        new harness.dom.window.KeyboardEvent('keydown', {
          key: 'f',
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    assert.deepEqual(harness.calls.setSidebarTab, [], 'Sidebar 不得再处理 Ctrl+F');
    assert.deepEqual(harness.calls.setIsSidebarOpen, [], 'Sidebar 不得再处理 Ctrl+F');
  } finally {
    await harness.cleanup();
  }
});
