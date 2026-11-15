import { createAnimationFrames } from '../helpers/animationFrames';
import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { createClockedTest } from '../helpers/async.ts';
const { test, clock } = createClockedTest();
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/jsdom.ts';
import { registerHeadingUnfolder } from '../../src/utils/readerNavigation';
import { createTextDecorationLayer } from '@/utils/domHighlights';
import type {
  BookMetadata,
  EpubChapter,
  Highlight,
  TextSelectionData,
} from '../../src/types/reader';
import type { EpubParseResult } from '../../src/services/epubParser';

interface HighlightsApi {
  highlights: Highlight[];
  setHighlights: (h: Highlight[]) => void;
  handleAddHighlight: (
    color: Highlight['color'],
    note?: string,
    selectionOverride?: TextSelectionData | null,
  ) => Promise<boolean>;
  handleDeleteHighlight: (id: string) => Promise<void>;
  handleSelectHighlight: (hl: Highlight) => void;
  handleExportHighlights: () => boolean;
}

function makeBook(id: string, overrides: Partial<BookMetadata> = {}): BookMetadata {
  return {
    id,
    title: `Book ${id}`,
    format: 'markdown',
    fileSize: 100,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
    ...overrides,
  };
}

function makeEpubBook(id: string): BookMetadata {
  return makeBook(id, { format: 'epub' });
}

function makeEpubResult(book: BookMetadata, hrefs: string[]): EpubParseResult {
  const chapters: EpubChapter[] = hrefs.map((href, index) => ({
    id: `chapter-${index}`,
    title: `Chapter ${index}`,
    href,
    htmlContent: `<p>chapter ${index}</p>`,
    order: index,
  }));
  return { metadata: book, chapters, toc: [], blobUrls: [] };
}

function makeSelection(text: string): TextSelectionData {
  return {
    text,
    rect: { top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 } as DOMRect,
  };
}

function makeHighlight(overrides: Partial<Highlight> & Pick<Highlight, 'id'>): Highlight {
  return {
    bookId: 'hl-navigation-book',
    text: '导航目标文本',
    color: 'yellow',
    createdAt: 1,
    ...overrides,
  };
}

function queryDom<T extends Element = HTMLElement>(selector: string): T {
  const element = (globalThis as { document?: Document }).document?.querySelector(selector);
  assert.ok(element, `DOM must contain selector: ${selector}`);
  return element as T;
}

/** Supply a synchronous folding owner so Highlight navigation can reveal its target. */
function attachFoldController(scope: Element): {
  batches: () => string[][];
  unregister: () => void;
} {
  const batches: string[][] = [];
  const unregister = registerHeadingUnfolder(scope, ids => {
    batches.push(ids);
    for (const heading of scope.querySelectorAll<HTMLElement>('.reader-heading')) {
      if (!ids.includes(heading.id)) continue;
      const level = Number(heading.tagName.slice(1));
      let sibling = heading.nextElementSibling as HTMLElement | null;
      while (sibling) {
        const siblingLevelMatch = sibling.tagName.match(/^H([1-6])$/i);
        if (siblingLevelMatch && Number(siblingLevelMatch[1]) <= level) break;
        sibling.style.display = '';
        sibling = sibling.nextElementSibling as HTMLElement | null;
      }
      heading.setAttribute('data-section-folded', 'false');
    }
  });
  return { batches: () => batches, unregister };
}

async function resetDatabase(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('lumiread_database');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('database delete blocked'));
  });
}

interface HighlightsHarnessOptions {
  epubParseResult?: EpubParseResult | null;
  currentChapterIndex?: number;
  onChapterChange?: (index: number) => void;
}

interface ScrollCall {
  element: HTMLElement;
  options?: ScrollIntoViewOptions;
}

interface HighlightsHarness {
  api: () => HighlightsApi;
  /** 在 React act 内执行会触发状态更新的异步回调。 */
  run: (fn: () => Promise<void>) => Promise<void>;
  flush: () => Promise<void>;
  switchBook: (book: BookMetadata | null) => Promise<void>;
  switchChapter: (index: number) => Promise<void>;
  /** 替换测试用阅读器 DOM（挂在 body 下、不影响 React root）。 */
  setBodyHtml: (html: string) => void;
  appendBodyHtml: (html: string) => void;
  scrollCalls: ScrollCall[];
  chapterChangeCalls: number[];
  cleanup: () => Promise<void>;
}

async function renderHighlightsHarness(
  initialBook: BookMetadata | null,
  options?: HighlightsHarnessOptions,
): Promise<HighlightsHarness> {
  const frames = createAnimationFrames();
  const domHandle = await installDomGlobals({ overrides: frames.overrides });
  const dom = domHandle.dom;

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { useHighlights } = await import('../../src/hooks/useHighlights.ts');

  // Fixed option references: the hook may depend on them, so harness re-renders
  // must not fabricate new identities and disturb C-33 callback stability.
  const epubParseResult = options?.epubParseResult ?? null;
  const chapterChangeCalls: number[] = [];
  const onChapterChangeRef = { current: options?.onChapterChange };

  // Stable spy identity: every hook render receives the same setter function.
  const handleSetCurrentChapterIndex = (index: number) => {
    chapterChangeCalls.push(index);
    onChapterChangeRef.current?.(index);
  };

  // Record scrollIntoView targets and emulate visibility: jsdom otherwise
  // reports zero client rects / no scrollIntoView for every element.
  const scrollCalls: ScrollCall[] = [];
  const originalScrollIntoView = dom.window.HTMLElement.prototype.scrollIntoView;
  const originalGetClientRects = dom.window.Element.prototype.getClientRects;
  dom.window.HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    scrollCalls.push({ element: this });
  } as typeof dom.window.HTMLElement.prototype.scrollIntoView;
  const isHiddenByInheritance = (element: Element | null): boolean => {
    let node = element as HTMLElement | null;
    while (node) {
      const style = node.style;
      if (style && style.display === 'none') return true;
      node = node.parentElement as HTMLElement | null;
    }
    return false;
  };
  dom.window.Element.prototype.getClientRects = function (this: Element): DOMRectList {
    return isHiddenByInheritance(this)
      ? ([] as unknown as DOMRectList)
      : ([
          { width: 1, height: 1, x: 0, y: 0, top: 0, left: 0, right: 1, bottom: 1 },
        ] as unknown as DOMRectList);
  } as typeof dom.window.Element.prototype.getClientRects;

  let currentApi: HighlightsApi | null = null;
  const Harness = ({ book, chapterIndex }: { book: BookMetadata | null; chapterIndex: number }) => {
    const [textSelection, setTextSelection] = React.useState<TextSelectionData | null>(null);
    const api = useHighlights({
      currentBook: book,
      epubParseResult,
      currentChapterIndex: chapterIndex,
      setCurrentChapterIndex: handleSetCurrentChapterIndex,
      textSelection,
      setTextSelection,
    });
    currentApi = api;
    return React.createElement('div');
  };

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  // 独立的阅读器内容宿主：测试可随时替换，不会卸载 React root。
  const contentHost = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(contentHost);

  const root = trackReactRoot(createRoot(container));
  let currentBookState = initialBook;
  let currentChapterIndexState = options?.currentChapterIndex ?? 0;
  const render = () =>
    root.render(
      React.createElement(Harness, {
        book: currentBookState,
        chapterIndex: currentChapterIndexState,
      }),
    );

  await act(async () => {
    render();
  });
  // 允许挂载时的 getHighlights 加载 effect 完成
  await act(async () => {
    await clock.advance(20);
  });

  return {
    api: () => currentApi as unknown as HighlightsApi,
    flush: async () => {
      await act(async () => {
        frames.flush();
      });
    },
    run: async (fn: () => Promise<void>) => {
      await act(async () => {
        await fn();
      });
    },
    switchBook: async book => {
      currentBookState = book;
      await act(async () => {
        render();
      });
      await act(async () => {
        await clock.advance(20);
      });
    },
    switchChapter: async index => {
      currentChapterIndexState = index;
      await act(async () => {
        render();
      });
      // The target chapter has committed; execute its one queued frame.
      await act(async () => {
        frames.flush();
      });
    },
    setBodyHtml: html => {
      contentHost.innerHTML = html;
    },
    appendBodyHtml: html => {
      contentHost.insertAdjacentHTML('beforeend', html);
    },
    scrollCalls,
    chapterChangeCalls,
    cleanup: async () => {
      await act(async () => {
        root.unmount();
      });
      contentHost.remove();
      container.remove();
      if (originalScrollIntoView) {
        dom.window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
      } else {
        delete (dom.window.HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      }
      dom.window.Element.prototype.getClientRects = originalGetClientRects;
      // root.unmount 后统一恢复全局并 close window（C-59）。
      domHandle.restore();
    },
  };
}

test('Highlight 添加、跳转和删除使用已挂载正文叠层，跨节点实体与原始 DOM 保持精确', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const book = makeBook('live-highlight-layer');
  await StorageService.saveBook(book);
  const harness = await renderHighlightsHarness(book);
  try {
    harness.setBodyHtml(
      '<article id="overlay-body" class="reader-content"><h2 id="chapter">章节</h2><p>中文 &amp;实体</p><p id="selected">前文中文 <strong>&amp;实体</strong>后文</p><div class="lumi-mermaid-container"><svg><text>图表</text></svg></div></article>',
    );
    const body = queryDom('#overlay-body');
    const paragraph = queryDom('#selected');
    const originalText = paragraph.firstChild;
    const svg = body.querySelector('svg');
    const layer = createTextDecorationLayer(body);
    const startOffset = layer.index.corpus.lastIndexOf('中文 &实体');
    const selection: TextSelectionData = {
      ...makeSelection('中文 &实体'),
      targetId: 'chapter',
      occurrenceIndex: 1,
      range: { startOffset, endOffset: startOffset + 6, occurrenceIndex: 1 },
    };
    await harness.run(async () => {
      assert.equal(await harness.api().handleAddHighlight('blue', undefined, selection), true);
    });
    const saved = harness.api().highlights[0];
    assert.ok(saved);
    assert.deepEqual(saved.range, selection.range);
    layer.update(harness.api().highlights);
    assert.equal(
      body.querySelector('p')?.querySelector('mark'),
      null,
      '重复文字的第一次出现不得被误标',
    );
    assert.equal(
      [...paragraph.querySelectorAll('mark')].map(mark => mark.textContent).join(''),
      '中文 &实体',
    );
    await harness.run(async () => {
      harness.api().handleSelectHighlight(saved);
      await clock.advance(0);
    });
    await harness.flush();
    assert.equal(harness.scrollCalls.length, 1);
    assert.equal(harness.scrollCalls[0].element, paragraph.querySelector('mark'));
    await harness.run(async () => harness.api().handleDeleteHighlight(saved.id));
    layer.update(harness.api().highlights);
    assert.equal(body.querySelector('mark'), null);
    assert.equal(paragraph.firstChild, originalText);
    assert.equal(body.querySelector('svg'), svg);
    assert.equal(paragraph.textContent, '前文中文 &实体后文');
    assert.deepEqual(await StorageService.getHighlights(book.id), []);
  } finally {
    await harness.cleanup();
  }
});

test('同书进度更新保留高亮列表，切书后清空旧书高亮', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const book = makeBook('hl-progress-stability');
  await StorageService.saveBook(book);
  const harness = await renderHighlightsHarness(book);
  try {
    await harness.run(async () => {
      await harness.api().handleAddHighlight('yellow', undefined, makeSelection('保留划线'));
    });
    const loaded = harness.api().highlights;
    assert.equal(loaded.length, 1);
    await harness.switchBook({ ...book, readingProgress: 50 });
    assert.equal(harness.api().highlights, loaded, '进度更新不能清空或重新加载高亮');
    await harness.switchBook(null);
    assert.deepEqual(harness.api().highlights, []);
  } finally {
    await harness.cleanup();
  }
});

test('handleAddHighlight 的写经 serializedWriteQueue 串行：被先入队任务阻塞直至其完成（H1 回归锚点）', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const { serializedWriteQueue } = await import('../../src/utils/writeQueue.ts');

  const book = makeBook('hl-queue-add-book');
  await StorageService.saveBook(book);

  const harness = await renderHighlightsHarness(book);
  // 确定性屏障：先让一个已入队任务卡在 gate 上，不依赖 20/30/60/80ms 真实计时。
  let releaseGate!: () => void;
  const gate = new Promise<void>(resolve => {
    releaseGate = resolve;
  });
  let markGateStarted!: () => void;
  const gateStarted = new Promise<void>(resolve => {
    markGateStarted = resolve;
  });
  const gateTask = serializedWriteQueue.run(async () => {
    markGateStarted();
    await gate;
  });

  let addPromise: Promise<boolean> | undefined;
  let settled = false;
  try {
    await gateStarted;
    addPromise = harness.api().handleAddHighlight('yellow', undefined, makeSelection('串行写入'));
    void addPromise.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );

    // 让 hook 的异步链与微任务尽可能前进；队列被 gate 卡住时写不可能完成。
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(settled, false, '被先入队任务阻塞时高亮写 promise 不得 settle');
    assert.equal(
      (await StorageService.getHighlights(book.id)).length,
      0,
      '高亮写必须排在先入队的写任务之后执行（共用 serializedWriteQueue）',
    );

    releaseGate();
    await gateTask;
    let result: boolean | undefined;
    await harness.run(async () => {
      result = await addPromise!;
    });
    assert.equal(result, true, '添加必须最终成功');

    const stored = await StorageService.getHighlights(book.id);
    assert.equal(stored.length, 1, '高亮必须已落库');
    assert.equal(stored[0].text, '串行写入');
    assert.equal(stored[0].color, 'yellow');
    assert.equal(
      harness.api().highlights.length,
      1,
      '添加成功后 refetch 结果必须同步到 highlights 状态',
    );
  } finally {
    // 失败路径也必须释放队列，避免污染后续用例。
    releaseGate();
    await gateTask.catch(() => {});
    await harness.cleanup();
  }
});

test('handleDeleteHighlight 的写经 serializedWriteQueue 串行并移除高亮', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const { serializedWriteQueue } = await import('../../src/utils/writeQueue.ts');

  const book = makeBook('hl-queue-delete-book');
  await StorageService.saveBook(book);

  const harness = await renderHighlightsHarness(book);
  try {
    let added = false;
    await harness.run(async () => {
      added = await harness.api().handleAddHighlight('green', undefined, makeSelection('待删除'));
    });
    assert.equal(added, true);
    const stored = await StorageService.getHighlights(book.id);
    assert.equal(stored.length, 1);

    let releaseGate!: () => void;
    const gate = new Promise<void>(resolve => {
      releaseGate = resolve;
    });
    let markGateStarted!: () => void;
    const gateStarted = new Promise<void>(resolve => {
      markGateStarted = resolve;
    });
    const gateTask = serializedWriteQueue.run(async () => {
      markGateStarted();
      await gate;
    });

    let deletePromise: Promise<void> | undefined;
    let settled = false;
    try {
      await gateStarted;
      deletePromise = harness.api().handleDeleteHighlight(stored[0].id);
      void deletePromise.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        },
      );

      await new Promise<void>(resolve => setImmediate(resolve));
      assert.equal(settled, false, '被先入队任务阻塞时删除写 promise 不得 settle');
      assert.equal(
        (await StorageService.getHighlights(book.id)).length,
        1,
        '删除写必须排在先入队的写任务之后（共用 serializedWriteQueue）',
      );

      releaseGate();
      await gateTask;
      await harness.run(async () => {
        await deletePromise!;
      });
      assert.equal((await StorageService.getHighlights(book.id)).length, 0, '删除必须最终落库');
      assert.equal(harness.api().highlights.length, 0, '删除后 highlights 状态必须同步移除');
    } finally {
      releaseGate();
      await gateTask.catch(() => {});
    }
  } finally {
    await harness.cleanup();
  }
});

test('in-flight 重复添加相同高亮被拦截：第二次返回 false 且库中仅一条', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');

  const book = makeBook('hl-dup-book');
  await StorageService.saveBook(book);

  const harness = await renderHighlightsHarness(book);
  try {
    // 并发两次完全相同的添加（同文本/targetId/occurrence/颜色），不等待第一次完成
    let first: boolean | undefined;
    let second: boolean | undefined;
    await harness.run(async () => {
      const p1 = harness.api().handleAddHighlight('blue', undefined, makeSelection('重复语料'));
      const p2 = harness.api().handleAddHighlight('blue', undefined, makeSelection('重复语料'));
      [first, second] = await Promise.all([p1, p2]);
    });

    assert.equal(first, true, '第一次添加必须成功');
    assert.equal(second, false, 'in-flight 的完全重复添加必须被拦截');

    const stored = await StorageService.getHighlights(book.id);
    assert.equal(stored.length, 1, '库中必须只有一条高亮');
    assert.equal(harness.api().highlights.length, 1);
  } finally {
    await harness.cleanup();
  }
});

test('无选区或纯空白选区时 handleAddHighlight 返回 false 且不落库', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');

  const book = makeBook('hl-empty-book');
  await StorageService.saveBook(book);

  const harness = await renderHighlightsHarness(book);
  try {
    let noSelection = false;
    let blankSelection = false;
    await harness.run(async () => {
      noSelection = await harness.api().handleAddHighlight('yellow', undefined, null);
      blankSelection = await harness
        .api()
        .handleAddHighlight('yellow', undefined, makeSelection('   '));
    });

    assert.equal(noSelection, false, '无选区必须返回 false');
    assert.equal(blankSelection, false, '纯空白文本必须返回 false');
    assert.equal((await StorageService.getHighlights(book.id)).length, 0, '任何情况都不得落库');
  } finally {
    await harness.cleanup();
  }
});

test('book guard：添加写完成前切换书籍，旧书高亮照常落库但新书状态不被污染', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const { serializedWriteQueue } = await import('../../src/utils/writeQueue.ts');

  const bookA = makeBook('hl-guard-book-a');
  const bookB = makeBook('hl-guard-book-b');
  await StorageService.saveBook(bookA);
  await StorageService.saveBook(bookB);

  const harness = await renderHighlightsHarness(bookA);
  try {
    let slowDone = false;
    serializedWriteQueue.run(async () => {
      await clock.advance(60);
      slowDone = true;
    });

    let addPromise: Promise<boolean> | undefined;
    await harness.run(async () => {
      addPromise = harness.api().handleAddHighlight('pink', undefined, makeSelection('旧书语料'));
      // 写进行中切换到书 B（触发 book guard 的 book_switched 分支）
      await harness.switchBook(bookB);
    });

    let result: boolean | undefined;
    await harness.run(async () => {
      // await 同时等待队列中的写完成与 add 的全部微任务延续（含 setTextSelection）
      result = await addPromise!;
    });
    assert.equal(result, true, '旧书的写本身必须成功落库');
    assert.equal(slowDone, true);
    assert.equal((await StorageService.getHighlights(bookA.id)).length, 1, '书 A 的高亮必须已写入');
    assert.equal((await StorageService.getHighlights(bookB.id)).length, 0, '书 B 不得有任何高亮');
    assert.equal(
      harness.api().highlights.length,
      0,
      '切书后 highlights 状态不得被旧书的 refetch 结果污染（book_switched guard）',
    );
  } finally {
    await harness.cleanup();
  }
});

test('书籍已删时 handleAddHighlight 返回未保存并提示，不误报成功', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');

  const book = makeBook('hl-deleted-book');
  await StorageService.saveBook(book);

  const harness = await renderHighlightsHarness(book);
  try {
    // 模拟用户已删书（孤儿防御拦截写入），但界面仍在途的划词保存。
    await StorageService.deleteBook(book.id);

    // 提示通道已从 alert 迁移到全局 toastBus（第五轮审计第 11 项）
    const toasts: string[] = [];
    const { subscribeToast } = await import('../../src/utils/toastBus.ts');
    const unsubscribeToast = subscribeToast(msg => toasts.push(msg));

    let result: boolean | undefined;
    try {
      await harness.run(async () => {
        result = await harness
          .api()
          .handleAddHighlight('yellow', undefined, makeSelection('删书后的语料'));
      });
    } finally {
      unsubscribeToast();
    }

    assert.equal(result, false, '书籍不存在时添加路径必须返回“未保存”语义');
    assert.ok(
      toasts.some(a => a.includes('不存在')),
      '调用侧必须提示书籍不存在未保存，而非静默或报成功',
    );
    assert.equal((await StorageService.getHighlights(book.id)).length, 0, '高亮不得落库');
    assert.equal(harness.api().highlights.length, 0, '未保存的写入不得进入 highlights 状态');
  } finally {
    await harness.cleanup();
  }
});

test('B-45 选中高亮优先按 mark[data-highlight-id] 定位：只滚动一次且不切章', async () => {
  await resetDatabase();
  const book = makeBook('hl-select-mark-book');
  const harness = await renderHighlightsHarness(book);
  try {
    harness.setBodyHtml(
      '<div class="reader-content"><mark data-highlight-id="hl-mark-1">已标注文本</mark></div>',
    );
    const mark = queryDom<HTMLElement>('mark[data-highlight-id="hl-mark-1"]');

    await harness.run(async () => {
      harness.api().handleSelectHighlight(makeHighlight({ id: 'hl-mark-1' }));
    });
    await harness.flush();
    await Promise.resolve();

    assert.equal(harness.scrollCalls.length, 1, 'mark 命中时必须且只能滚动一次');
    assert.equal(harness.scrollCalls[0].element, mark, '必须滚动到 mark[data-highlight-id] 元素');
    assert.deepEqual(harness.chapterChangeCalls, [], 'mark 命中时不得请求切换章节');
  } finally {
    await harness.cleanup();
  }
});

test('B-45 无 mark 时回退 targetId 定位：滚动一次且不切章', async () => {
  await resetDatabase();
  const book = makeBook('hl-select-target-book');
  const harness = await renderHighlightsHarness(book);
  try {
    harness.setBodyHtml(
      '<div class="reader-content"><div id="target-node-1">targetId 目标节点</div></div>',
    );
    const target = queryDom<HTMLElement>('#target-node-1');

    await harness.run(async () => {
      harness
        .api()
        .handleSelectHighlight(makeHighlight({ id: 'hl-target-1', targetId: 'target-node-1' }));
    });
    await harness.flush();
    await Promise.resolve();

    assert.equal(harness.scrollCalls.length, 1, 'targetId 命中时必须且只能滚动一次');
    assert.equal(harness.scrollCalls[0].element, target, '必须滚动到 targetId 对应元素');
    assert.deepEqual(harness.chapterChangeCalls, [], 'targetId 命中时不得请求切换章节');
  } finally {
    await harness.cleanup();
  }
});

test('B-45 跨章回退：chapterHref 命中其他章时只请求切章一次，切章后滚动', async () => {
  await resetDatabase();
  const book = makeEpubBook('hl-select-cross-book');
  const epubParseResult = makeEpubResult(book, ['OEBPS/ch1.xhtml', 'OEBPS/ch2.xhtml']);
  const harness = await renderHighlightsHarness(book, {
    epubParseResult,
    currentChapterIndex: 0,
  });
  try {
    await harness.run(async () => {
      harness
        .api()
        .handleSelectHighlight(makeHighlight({ id: 'hl-cross-1', chapterHref: 'OEBPS/ch2.xhtml' }));
    });
    await harness.flush();

    assert.deepEqual(harness.chapterChangeCalls, [1], '跨章标注必须且只能请求切换到目标章索引一次');
    assert.equal(harness.scrollCalls.length, 0, '目标章渲染前不得提前滚动');

    // 模拟切章完成后目标章内容（含 mark）已挂载。
    harness.appendBodyHtml(
      '<div class="reader-content"><mark data-highlight-id="hl-cross-1">跨章高亮</mark></div>',
    );
    const mark = queryDom<HTMLElement>('mark[data-highlight-id="hl-cross-1"]');

    await harness.switchChapter(1);

    assert.equal(harness.scrollCalls.length, 1, '切章完成后待定导航必须滚动一次');
    assert.equal(harness.scrollCalls[0].element, mark, '跨章导航必须滚动到目标 mark');
    assert.deepEqual(harness.chapterChangeCalls, [1], '后续渲染不得重复请求切章');
  } finally {
    await harness.cleanup();
  }
});

test('B-45 同章 EPUB chapterHref 且 targetId 在 DOM 中：直接滚动且不切章', async () => {
  await resetDatabase();
  const book = makeEpubBook('hl-select-same-chapter-book');
  const epubParseResult = makeEpubResult(book, ['OEBPS/ch1.xhtml', 'OEBPS/ch2.xhtml']);
  const harness = await renderHighlightsHarness(book, {
    epubParseResult,
    currentChapterIndex: 0,
  });
  try {
    harness.setBodyHtml(
      '<div class="reader-content"><div id="same-chapter-target">同章目标节点</div></div>',
    );
    const target = queryDom<HTMLElement>('#same-chapter-target');

    await harness.run(async () => {
      harness.api().handleSelectHighlight(
        makeHighlight({
          id: 'hl-same-chapter-1',
          chapterHref: 'OEBPS/ch1.xhtml',
          targetId: 'same-chapter-target',
        }),
      );
    });
    await harness.flush();
    await Promise.resolve();

    assert.equal(harness.scrollCalls.length, 1, '同章目标必须且只能滚动一次');
    assert.equal(harness.scrollCalls[0].element, target);
    assert.deepEqual(harness.chapterChangeCalls, [], '当前章内的标注不得触发章节切换');
  } finally {
    await harness.cleanup();
  }
});

test('折叠章节内的 Highlight：协调器批量展开后只滚动一次', async t => {
  await resetDatabase();
  const book = makeBook('hl-folded-scope-book');
  const harness = await renderHighlightsHarness(book);
  const toasts: string[] = [];
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const unsubscribeToast = subscribeToast(message => toasts.push(message));
  try {
    harness.setBodyHtml(`
      <div class="reader-content">
        <h2 class="reader-heading" data-section-folded="true" id="folded-heading">
          <button type="button" class="heading-fold-btn">fold</button>
        </h2>
        <p>折叠正文</p>
        <mark data-highlight-id="hl-folded-1" style="display: none">折叠区高亮</mark>
        <h2 class="reader-heading" id="next-heading">下一节</h2>
      </div>
    `);
    const scope = queryDom<HTMLElement>('.reader-content');
    const foldController = attachFoldController(scope);
    t.after(foldController.unregister);
    const mark = queryDom<HTMLElement>('mark[data-highlight-id="hl-folded-1"]');
    assert.equal(mark.style.display, 'none', 'sanity：标注初始应处于折叠隐藏状态');

    await harness.run(async () => {
      harness.api().handleSelectHighlight(makeHighlight({ id: 'hl-folded-1' }));
    });
    await harness.flush();
    await Promise.resolve();

    assert.deepEqual(foldController.batches(), [['folded-heading']], '一次请求展开所属标题');
    assert.equal(mark.style.display, '', '展开后标注必须恢复可见');
    assert.equal(harness.scrollCalls.length, 1, '展开后必须且只能滚动一次');
    assert.equal(harness.scrollCalls[0].element, mark, '必须滚动到折叠区内的 mark');
    assert.deepEqual(toasts, [], '成功展开不得提示折叠失败');
  } finally {
    unsubscribeToast();
    await harness.cleanup();
  }
});

test('Markdown Highlight 在导航帧前挂载后展开所属标题并滚动', async t => {
  await resetDatabase();
  const harness = await renderHighlightsHarness(makeBook('hl-delayed-mark-book'));
  const toasts: string[] = [];
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const unsubscribeToast = subscribeToast(message => toasts.push(message));
  try {
    await harness.run(async () => {
      harness.api().handleSelectHighlight(makeHighlight({ id: 'hl-delayed-mark' }));
    });
    assert.equal(harness.scrollCalls.length, 0, '导航帧前不得滚动');
    assert.deepEqual(toasts, [], '导航帧前尚未查询目标');

    harness.setBodyHtml(`<div class="reader-content">
      <h2 id="delayed-heading" class="reader-heading" data-section-folded="true">
        <button class="heading-fold-btn">fold</button>当前章节
      </h2>
      <mark data-highlight-id="hl-delayed-mark" style="display:none">Highlight</mark>
    </div>`);
    const foldController = attachFoldController(queryDom('.reader-content'));
    t.after(foldController.unregister);
    const mark = queryDom('mark');
    await harness.flush();

    assert.deepEqual(foldController.batches(), [['delayed-heading']], '目标挂载后一次请求展开');
    assert.equal(mark.getClientRects().length, 1, '滚动前目标已恢复可见');
    assert.deepEqual(
      harness.scrollCalls.map(call => call.element),
      [mark],
    );
    assert.deepEqual(toasts, [], '延迟挂载成功不得提示失败');
  } finally {
    t.mock.timers.reset();
    unsubscribeToast();
    await harness.cleanup();
  }
});

test('Markdown Highlight 正文提交后目标缺失立即提示且不滚动', async t => {
  await resetDatabase();
  const book = makeBook('hl-missing-target-md-book');
  const harness = await renderHighlightsHarness(book);
  const toasts: string[] = [];
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const unsubscribeToast = subscribeToast(message => toasts.push(message));
  t.mock.method(console, 'debug', () => {});
  t.mock.method(console, 'warn', () => {});
  try {
    await harness.run(async () => {
      harness.api().handleSelectHighlight(makeHighlight({ id: 'hl-missing-md' }));
    });
    await harness.flush();
    await harness.flush();
    await Promise.resolve();

    assert.deepEqual(toasts, ['未找到目标位置，原文可能已变更'], '正文提交后必须提示目标缺失');
    assert.equal(harness.scrollCalls.length, 0, '无目标时不得滚动');
    assert.deepEqual(harness.chapterChangeCalls, [], '无章节信息时不得请求切章');
  } finally {
    t.mock.timers.reset();
    unsubscribeToast();
    await harness.cleanup();
  }
});

test('B-04 EPUB chapterHref 无法匹配任何章节时提示章节不存在且不滚动', async () => {
  await resetDatabase();
  const book = makeEpubBook('hl-missing-target-epub-book');
  const epubParseResult = makeEpubResult(book, ['OEBPS/ch1.xhtml', 'OEBPS/ch2.xhtml']);
  const harness = await renderHighlightsHarness(book, { epubParseResult });
  const toasts: string[] = [];
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const unsubscribeToast = subscribeToast(message => toasts.push(message));
  try {
    await harness.run(async () => {
      harness
        .api()
        .handleSelectHighlight(
          makeHighlight({ id: 'hl-missing-epub', chapterHref: 'OEBPS/missing.xhtml' }),
        );
    });
    await harness.flush();

    assert.deepEqual(toasts, ['该标注所属章节已不存在'], '章节查找失败必须提示章节不存在');
    assert.equal(harness.scrollCalls.length, 0, '查找失败不得滚动');
    assert.deepEqual(harness.chapterChangeCalls, [], '查找失败不得请求切章');
  } finally {
    unsubscribeToast();
    await harness.cleanup();
  }
});

test('同章 chapterHref 目标缺失后提示原文可能已变更', async () => {
  await resetDatabase();
  const book = makeEpubBook('hl-poll-exhaust-book');
  const epubParseResult = makeEpubResult(book, ['OEBPS/ch1.xhtml', 'OEBPS/ch2.xhtml']);
  const harness = await renderHighlightsHarness(book, {
    epubParseResult,
    currentChapterIndex: 0,
  });
  const toasts: string[] = [];
  const debugMessages: string[] = [];
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const unsubscribeToast = subscribeToast(message => toasts.push(message));
  const originalDebug = console.debug;
  const originalWarn = console.warn;
  console.debug = (...args: unknown[]) => {
    debugMessages.push(args.map(arg => String(arg)).join(' '));
  };
  console.warn = () => {};
  try {
    // 当前章命中，但 DOM 中既没有 mark 也没有 targetId：poll 5 × 150ms 后耗尽。
    await harness.run(async () => {
      harness
        .api()
        .handleSelectHighlight(
          makeHighlight({ id: 'hl-poll-missing', chapterHref: 'OEBPS/ch1.xhtml' }),
        );
    });
    await harness.flush();
    assert.equal(harness.scrollCalls.length, 0, 'sanity：目标缺失时不滚动');

    await harness.flush();

    assert.deepEqual(
      toasts,
      ['未找到目标位置，原文可能已变更'],
      '正文提交后缺失必须提示原文可能已变更',
    );
    assert.deepEqual(debugMessages, [], '不再生成轮询耗尽日志');
    assert.equal(harness.scrollCalls.length, 0, '缺失目标不得滚动');
    assert.deepEqual(harness.chapterChangeCalls, [], '同章导航不得请求切章');
  } finally {
    console.debug = originalDebug;
    console.warn = originalWarn;
    unsubscribeToast();
    await harness.cleanup();
  }
});

test('导出：无高亮时返回 false 并提示暂无可导出的划线与批注', async () => {
  await resetDatabase();
  const book = makeBook('hl-export-empty-book');
  const harness = await renderHighlightsHarness(book);
  const toasts: string[] = [];
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const unsubscribeToast = subscribeToast(message => toasts.push(message));
  try {
    assert.equal(harness.api().handleExportHighlights(), false, '无高亮导出必须返回 false');
    assert.deepEqual(toasts, ['暂无可导出的划线与批注'], '无高亮导出必须提示无可导出内容');
  } finally {
    unsubscribeToast();
    await harness.cleanup();
  }
});

test('导出：有高亮时返回 true、创建对象 URL 并在 120s 后 revoke', async t => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const book = makeBook('hl-export-success-book');
  await StorageService.saveBook(book);

  const harness = await renderHighlightsHarness(book);
  const toasts: string[] = [];
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const unsubscribeToast = subscribeToast(message => toasts.push(message));

  const globalWithUrl = globalThis as { URL?: unknown };
  const originalUrl = globalWithUrl.URL;
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  globalWithUrl.URL = {
    createObjectURL: () => {
      const url = `blob:lumiread-test-${createdUrls.length + 1}`;
      createdUrls.push(url);
      return url;
    },
    revokeObjectURL: (url: string) => {
      revokedUrls.push(url);
    },
  };

  const domWindow = (globalThis as { window?: any }).window;
  const originalAnchorClick = domWindow.HTMLAnchorElement.prototype.click;
  domWindow.HTMLAnchorElement.prototype.click = () => {};

  let timersEnabled = false;
  try {
    await harness.run(async () => {
      await harness.api().handleAddHighlight('yellow', undefined, makeSelection('导出语料'));
    });
    assert.equal(harness.api().highlights.length, 1, 'sanity：高亮必须已进入状态');

    // exporter 会排一个 120000ms 的 revoke 定时器：用 mock timers 收口，
    // 避免测试进程被拖住，同时精确断言 revoke 时机。
    timersEnabled = true;

    const exported = harness.api().handleExportHighlights();
    assert.equal(exported, true, '有高亮时导出必须返回 true');
    assert.equal(createdUrls.length, 1, '导出成功必须且只能创建一个对象 URL');
    assert.deepEqual(revokedUrls, [], '120s 前不得 revoke 对象 URL');

    t.mock.timers.tick(120000);
    assert.deepEqual(revokedUrls, createdUrls, '120s 后必须 revoke 已创建的对象 URL');
    assert.ok(
      !toasts.some(message => message.includes('暂无可导出')),
      '成功导出不得提示暂无可导出内容',
    );
  } finally {
    if (timersEnabled) t.mock.timers.reset();
    unsubscribeToast();
    domWindow.HTMLAnchorElement.prototype.click = originalAnchorClick;
    globalWithUrl.URL = originalUrl;
    await harness.cleanup();
  }
});

test('C-33 同书仅进度/位置变化时添加、删除、选择回调引用保持稳定', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const book = makeBook('hl-callback-stability-book');
  await StorageService.saveBook(book);

  const harness = await renderHighlightsHarness(book);
  try {
    const initialApi = harness.api();
    const addHighlight = initialApi.handleAddHighlight;
    const deleteHighlight = initialApi.handleDeleteHighlight;
    const selectHighlight = initialApi.handleSelectHighlight;

    await harness.switchBook({ ...book, readingProgress: 50, currentLocation: '50%' });

    const updatedApi = harness.api();
    assert.equal(
      updatedApi.handleAddHighlight,
      addHighlight,
      '同书仅进度变化不得重建 handleAddHighlight',
    );
    assert.equal(
      updatedApi.handleDeleteHighlight,
      deleteHighlight,
      '同书仅进度变化不得重建 handleDeleteHighlight',
    );
    assert.equal(
      updatedApi.handleSelectHighlight,
      selectHighlight,
      '同书仅进度变化不得重建 handleSelectHighlight',
    );
  } finally {
    await harness.cleanup();
  }
});

test('C-20 删除高亮成功后给出可见反馈', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const book = makeBook('hl-delete-toast');
  await StorageService.saveBook(book);

  const harness = await renderHighlightsHarness(book);
  try {
    await harness.run(async () => {
      await harness.api().handleAddHighlight('green', undefined, makeSelection('删除反馈'));
    });
    const stored = await StorageService.getHighlights(book.id);
    assert.equal(stored.length, 1);

    const toasts: string[] = [];
    const { subscribeToast } = await import('../../src/utils/toastBus.ts');
    const unsubscribeToast = subscribeToast(message => toasts.push(message));
    try {
      await harness.run(async () => {
        await harness.api().handleDeleteHighlight(stored[0].id);
      });
    } finally {
      unsubscribeToast();
    }

    assert.deepEqual(toasts, ['已删除高亮'], '成功删除必须提示一次');
    assert.equal((await StorageService.getHighlights(book.id)).length, 0);
  } finally {
    await harness.cleanup();
  }
});
