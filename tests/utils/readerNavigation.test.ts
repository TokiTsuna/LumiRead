import { installTestClock } from '../helpers/async.ts';
import { installDomGlobals } from '../helpers/jsdom.ts';
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';

/**
 * 在 jsdom 全局 document/Node/CSS 下执行断言，结束后恢复既有全局（用例之间互不污染）。
 * 只注入 document 而不注入 CSS 会让 production 的 CSS.escape 分支在测试里不可达
 * （C-61），因此这里同步注入 dom.window.CSS。
 * jsdom 没有布局引擎，getClientRects 一律为空；需要“可见性”的用例自行 stub。
 */
async function withJsdomDom<T>(
  html: string,
  fn: (dom: { window: any; document: any }) => T | Promise<T>,
): Promise<T> {
  const dom = (
    await installDomGlobals({
      globals: false,
      html: `<!doctype html><html><body>${html}</body></html>`,
    })
  ).dom;
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const previousNode = Object.getOwnPropertyDescriptor(globalThis, 'Node');
  const previousCss = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  Object.defineProperty(globalThis, 'document', {
    value: dom.window.document,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'Node', { value: dom.window.Node, configurable: true });
  Object.defineProperty(globalThis, 'CSS', {
    value: dom.window.CSS,
    configurable: true,
    writable: true,
  });
  try {
    return await fn({ window: dom.window, document: dom.window.document });
  } finally {
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else Reflect.deleteProperty(globalThis, 'document');
    if (previousNode) Object.defineProperty(globalThis, 'Node', previousNode);
    else Reflect.deleteProperty(globalThis, 'Node');
    if (previousCss) Object.defineProperty(globalThis, 'CSS', previousCss);
    else Reflect.deleteProperty(globalThis, 'CSS');
    dom.window.close();
  }
}

/**
 * jsdom 无布局：按“自身或祖先是否 display:none”模拟可见性，
 * 使 revealFoldScope 的 getClientRects().length 判定可测。
 */
function hasHiddenAncestor(element: Element | null): boolean {
  let node = element as HTMLElement | null;
  while (node) {
    if (node.style && node.style.display === 'none') return true;
    if (node.matches('details:not([open])') && node !== element) return true;
    node = node.parentElement as HTMLElement | null;
  }
  return false;
}

function stubRectsByDisplay(win: any): void {
  win.Element.prototype.getClientRects = function (this: Element) {
    return hasHiddenAncestor(this) ? [] : [{}];
  };
}

test('C-61 queryHighlightElement 在 CSS.escape 可用时走转义选择器分支（元字符 ID 精确命中）', async () => {
  const { queryHighlightElement } = await import('../../src/utils/readerNavigation.ts');
  await withJsdomDom('<mark id="target">x</mark>', ({ window, document }) => {
    assert.equal(
      typeof window.CSS?.escape,
      'function',
      'jsdom 必须提供 CSS.escape，否则这条用例会静默退回 Array.find 分支',
    );

    const mark = document.getElementById('target') as Element;
    const highlightId = 'quote"\\][data-other="x';
    mark.setAttribute('data-highlight-id', highlightId);

    // 计数包装：证明真的执行了 CSS.escape 选择器分支，而不是 querySelectorAll + Array.find 回退。
    const cssApi = window.CSS as { escape: (value: string) => string };
    const originalEscape = cssApi.escape;
    let escapeCalls = 0;
    cssApi.escape = (value: string): string => {
      escapeCalls += 1;
      return originalEscape.call(cssApi, value);
    };

    const originalQuerySelectorAll = document.querySelectorAll.bind(document);
    let querySelectorAllCalls = 0;
    document.querySelectorAll = (selector: string) => {
      querySelectorAllCalls += 1;
      return originalQuerySelectorAll(selector);
    };

    try {
      assert.equal(
        queryHighlightElement(highlightId),
        mark,
        'CSS.escape 分支必须精确命中含选择器元字符的 ID',
      );
      assert.ok(
        escapeCalls >= 1,
        '必须真实调用 CSS.escape（把 CSS.escape(highlightId) 改成裸插值后该计数为 0，用例会失败）',
      );
      assert.equal(
        querySelectorAllCalls,
        0,
        'CSS.escape 分支不得退化为 querySelectorAll + Array.find 回退',
      );
      assert.equal(queryHighlightElement('missing"\\]'), null, '不存在的 ID 必须返回 null');
    } finally {
      cssApi.escape = originalEscape;
      document.querySelectorAll = originalQuerySelectorAll;
    }
  });
});

test('C-61 querySearchHighlightElement 真实 DOM 按 index 精确命中且不回退首个 mark', async () => {
  const { querySearchHighlightElement } = await import('../../src/utils/readerNavigation.ts');
  await withJsdomDom(
    '<div class="reader-content"><mark class="search-highlight" data-search-index="0">first</mark><mark class="search-highlight" data-search-index="1">second</mark></div>',
    ({ document }) => {
      const marks = Array.from(document.querySelectorAll('mark.search-highlight'));
      assert.equal(marks.length, 2, '夹具必须包含两枚搜索高亮 mark');

      assert.equal(querySearchHighlightElement(1), marks[1], 'index 1 必须返回第二枚 mark');
      assert.equal(querySearchHighlightElement(0), marks[0], 'index 0 必须返回第一枚 mark');
      assert.equal(
        querySearchHighlightElement(999),
        null,
        '不存在的 index 必须返回 null，不得静默回退到首个 mark',
      );
    },
  );
});

test('isHorizontalScrollContainer 识别自身或祖先的分页模式，以及仅横向溢出的容器', async () => {
  const { isHorizontalScrollContainer } = await import('../../src/utils/readerNavigation.ts');
  await withJsdomDom('<section><div id="reader"></div></section>', ({ document }) => {
    const container = document.getElementById('reader') as HTMLElement;
    const parent = container.parentElement!;
    assert.equal(isHorizontalScrollContainer(null), false);
    assert.equal(isHorizontalScrollContainer(container), false);

    container.dataset.readingMode = 'paginated';
    assert.equal(isHorizontalScrollContainer(container), true, '单页尚未溢出时也识别分页模式');
    delete container.dataset.readingMode;
    parent.dataset.readingMode = 'paginated';
    assert.equal(isHorizontalScrollContainer(container), true, '识别分页祖先');
    delete parent.dataset.readingMode;

    Object.defineProperties(container, {
      scrollWidth: { value: 2400 },
      clientWidth: { value: 800 },
      scrollHeight: { value: 600, configurable: true },
      clientHeight: { value: 600 },
    });
    assert.equal(isHorizontalScrollContainer(container), true, '仅横向溢出也使用横轴');
    Object.defineProperty(container, 'scrollHeight', { value: 1200 });
    assert.equal(isHorizontalScrollContainer(container), false, '双轴溢出不误判为横向分页');
  });
});

test('computeProgress 按横向分页位置记录 Markdown 书签及 EPUB 章节与加权全书进度', async () => {
  const { computeProgress } = await import('../../src/utils/readerNavigation.ts');
  await withJsdomDom('<div id="reader" data-reading-mode="paginated"></div>', ({ document }) => {
    const container = document.getElementById('reader') as HTMLElement;
    Object.defineProperties(container, {
      scrollWidth: { value: 2400 },
      clientWidth: { value: 800, configurable: true },
      scrollHeight: { value: 1200 },
      clientHeight: { value: 600 },
    });
    container.scrollLeft = 800;
    assert.deepEqual(computeProgress('markdown', container, 0, 0), {
      currentProgress: 50,
      chapterLocalPercent: 0,
    });
    assert.deepEqual(computeProgress('epub', container, 3, 1), {
      currentProgress: 50,
      chapterLocalPercent: 50,
    });
    assert.deepEqual(computeProgress('epub', container, 3, 1, [1000, 3000, 6000]), {
      currentProgress: 25,
      chapterLocalPercent: 50,
    });
    container.scrollLeft = 1600;
    assert.equal(computeProgress('markdown', container, 0, 0).currentProgress, 100);
    container.scrollLeft = 0;
    assert.equal(computeProgress('markdown', container, 0, 0).currentProgress, 0);
    Object.defineProperty(container, 'clientWidth', { value: 2400, configurable: true });
    assert.deepEqual(computeProgress('epub', container, 3, 0), {
      currentProgress: 0,
      chapterLocalPercent: 0,
    });
  });
});

test('pollAndScrollContainer 将书签比例应用到分页横轴，并保留连续滚动的纵轴行为', async () => {
  const { pollAndScrollContainer } = await import('../../src/utils/readerNavigation.ts');
  await withJsdomDom(
    '<section data-reading-mode="paginated"><div id="reader"></div></section>',
    async ({ document }) => {
      const container = document.getElementById('reader') as HTMLElement;
      Object.defineProperties(container, {
        scrollWidth: { value: 2400 },
        clientWidth: { value: 800 },
        scrollHeight: { value: 0, configurable: true },
        clientHeight: { value: 0, configurable: true },
      });
      container.scrollTop = 75;
      const cancel = pollAndScrollContainer('reader', 0.5, { maxRetries: 1 });
      assert.equal(typeof cancel, 'function');
      await Promise.resolve();
      assert.equal(container.scrollLeft, 800, 'scrollHeight 为零时仍能恢复横向书签');
      assert.equal(container.scrollTop, 75, '横向恢复不改变纵轴');

      delete container.parentElement!.dataset.readingMode;
      Object.defineProperties(container, {
        scrollHeight: { value: 1200 },
        clientHeight: { value: 400 },
      });
      pollAndScrollContainer('reader', 0.25, { maxRetries: 1 });
      await Promise.resolve();
      assert.equal(container.scrollTop, 200, '连续滚动继续恢复纵向书签');
      assert.equal(container.scrollLeft, 800, '纵向恢复不改变横轴');
    },
  );
});

test('[B-50] computeProgress 加权进度边界：章节起点/中点/终点百分比（替代自证式 calcProgress 副本）', async () => {
  const { computeProgress } = await import('../../src/utils/readerNavigation.ts');

  // 与旧自证式 calcProgress 用例相同的六个期望值，但全部经由真实 computeProgress 计算：
  // 章节长度权重 [1000, 3000, 6000]，总长 10000；容器 maxScroll = 500。
  const chapterLengths = [1000, 3000, 6000];
  const chaptersCount = chapterLengths.length;
  const maxScroll = 500;
  const progressAt = (chapterIndex: number, ratio: number): number =>
    computeProgress(
      'epub',
      {
        scrollHeight: 1000,
        clientHeight: 500,
        scrollTop: maxScroll * ratio,
      } as unknown as HTMLElement,
      chaptersCount,
      chapterIndex,
      chapterLengths,
    ).currentProgress;

  assert.equal(progressAt(0, 0), 0);
  assert.equal(progressAt(0, 0.5), 5);
  assert.equal(progressAt(1, 0), 10);
  assert.equal(progressAt(1, 0.5), 25);
  assert.equal(progressAt(2, 0), 40);
  assert.equal(progressAt(2, 1), 100);
});

test('28. pollUntil 有界轮询原语 (成功 / 耗尽 / 取消)', async t => {
  const clock = installTestClock(t);
  const { pollUntil } = await import('../../src/utils/readerNavigation.ts');

  // a. Target appears within 3 attempts → resolves with value, correct attempt count
  let attemptsA = 0;
  const handleA = pollUntil(
    () => {
      attemptsA++;
      return attemptsA >= 3 ? 'found' : null;
    },
    { attempts: 5, intervalMs: 5 },
  );
  await clock.advance(10);
  assert.equal(await handleA.promise, 'found');
  assert.equal(attemptsA, 3);

  // b. Target never appears → resolves null after exactly `attempts` tries
  const debugMock = mock.method(console, 'debug', () => {});
  const warnMock = mock.method(console, 'warn', () => {});
  try {
    let attemptsB = 0;
    const handleB = pollUntil(
      () => {
        attemptsB++;
        return null;
      },
      { attempts: 4, intervalMs: 5 },
    );
    await clock.advance(15);
    assert.equal(await handleB.promise, null);
    assert.equal(attemptsB, 4, 'must try exactly the attempt limit');
    assert.equal(debugMock.mock.callCount(), 1, 'exhaustion must be logged via console.debug');
  } finally {
    debugMock.mock.restore();
    warnMock.mock.restore();
  }

  // c. Cancel mid-poll → queryFn stops being called
  let attemptsC = 0;
  const handleC = pollUntil(
    () => {
      attemptsC++;
      return null;
    },
    { attempts: 10, intervalMs: 5 },
  );
  await clock.advance(12); // a couple of attempts fire
  handleC.cancel();
  const attemptsAtCancel = attemptsC;
  await clock.advance(25);
  assert.equal(attemptsC, attemptsAtCancel, 'no further polling after cancel');
  assert.ok(attemptsC < 10);
});

test('37. [C-61] 无 DOM 环境下 querySearchHighlightElement 提前返回 null（选择器分支不可执行）', async () => {
  const { querySearchHighlightElement } = await import('../../src/utils/readerNavigation.ts');

  // 显式移除全局 document，保证覆盖 production 的 `typeof document === 'undefined'` 分支，
  // 且无论该用例被以何种顺序执行都不受其他用例的 jsdom 全局影响。
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const removed = Reflect.deleteProperty(globalThis, 'document');
  try {
    assert.equal(removed, true, '本用例需要临时移除全局 document 才能覆盖无 DOM 分支');
    assert.equal(querySearchHighlightElement(999), null);
  } finally {
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
  }
});

test('67. Markdown 大纲选择应延迟 activeToc 更新，避免滚动前定位条闪现', async () => {
  const { shouldDeferTocActiveForFormat } = await import('../../src/utils/readerNavigation.ts');

  // Markdown 由 ScrollSpy 驱动 active 状态，选择时不应立即高亮目标
  assert.equal(
    shouldDeferTocActiveForFormat('markdown'),
    true,
    'Markdown must defer active TOC update',
  );
  assert.equal(shouldDeferTocActiveForFormat('txt'), true, 'TXT must defer active TOC update');
  // EPUB 没有 heading 级 ScrollSpy，保留立即高亮，避免回归
  assert.equal(
    shouldDeferTocActiveForFormat('epub'),
    false,
    'EPUB must keep immediate active TOC update',
  );
  assert.equal(shouldDeferTocActiveForFormat(undefined), false, 'unknown format must not defer');
});

test('78. computeProgress 支持按章节长度加权（书签与阅读器进度一致）', async () => {
  const { computeProgress } = await import('../../src/utils/readerNavigation.ts');

  // Container scroll: 50% through the current chapter
  const container = { scrollHeight: 1000, clientHeight: 500, scrollTop: 250 } as any;

  // Backward-compatible equal-chapter fallback: chapter 2 (index 1) at 50% => 50%
  const equal = computeProgress('epub', container, 3, 1);
  assert.equal(equal.chapterLocalPercent, 50);
  assert.equal(equal.currentProgress, 50);

  // Weighted: chapters [1000, 3000, 6000], chapter index 1 at 50%
  // accumulated 1000 + 0.5 * 3000 = 2500 of 10000 => 25%
  const weighted = computeProgress('epub', container, 3, 1, [1000, 3000, 6000]);
  assert.equal(weighted.currentProgress, 25);
});

test('79. computeProgress 加权模式不因章节长度数组长度不匹配而崩溃', async () => {
  const { computeProgress } = await import('../../src/utils/readerNavigation.ts');
  const container = { scrollHeight: 1000, clientHeight: 500, scrollTop: 0 } as any;

  // Mismatched weights fall back to the equal-chapter formula instead of throwing.
  const result = computeProgress('epub', container, 3, 2, [10, 20]);
  assert.equal(result.currentProgress, ((2 + 0) / 3) * 100);
});

test('findActiveHeadingId 用缓存坐标定位当前标题（无 getBoundingClientRect 的纯计算）', async () => {
  const { findActiveHeadingId } = await import('../../src/utils/readerNavigation.ts');

  const headings = [
    { id: 'h1', top: 0 },
    { id: 'h2', top: 400 },
    { id: 'h3', top: 900 },
  ];

  // 顶部：尚未越过任何标题阈值线 → 沿用首个标题（对齐旧 ScrollSpy 默认）
  assert.equal(findActiveHeadingId(headings, 0, 120), 'h1');
  // 滚到 300：h2.top(400) <= 300+120 → 命中 h2
  assert.equal(findActiveHeadingId(headings, 300, 120), 'h2');
  // 滚到 850：h3.top(900) <= 850+120 → 命中 h3
  assert.equal(findActiveHeadingId(headings, 850, 120), 'h3');
  // 空列表 → null
  assert.equal(findActiveHeadingId([], 100, 120), null);
});

test('pollAndScrollToElement 命中时只滚动，耗尽时调用 onExhausted（返回取消函数）', async t => {
  const { pollAndScrollToElement } = await import('../../src/utils/readerNavigation.ts');
  const debugMock = mock.method(console, 'debug', () => {});
  const warnMock = mock.method(console, 'warn', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    // 命中：scrollIntoView 一次，onExhausted 不触发
    const scrollOptionsSeen: ScrollIntoViewOptions[] = [];
    const fakeElement = {
      scrollIntoView: (options: ScrollIntoViewOptions) => scrollOptionsSeen.push(options),
    } as unknown as Element;
    let exhaustedOnHit = 0;
    const cancelHit = pollAndScrollToElement(() => fakeElement, {
      maxRetries: 3,
      intervalMs: 2,
      onExhausted: () => exhaustedOnHit++,
    });
    assert.equal(typeof cancelHit, 'function', '必须继续返回取消函数（返回类型不变）');
    await Promise.resolve();
    assert.equal(scrollOptionsSeen.length, 1, '命中必须只滚动一次');
    assert.equal(scrollOptionsSeen[0].behavior, 'smooth');
    assert.equal(exhaustedOnHit, 0, '命中时不得调用 onExhausted');

    // 耗尽：onExhausted 恰好一次，不滚动
    let exhaustedOnMiss = 0;
    pollAndScrollToElement(() => null, {
      maxRetries: 3,
      intervalMs: 2,
      onExhausted: () => exhaustedOnMiss++,
    });
    t.mock.timers.tick(2);
    t.mock.timers.tick(2);
    await Promise.resolve();
    assert.equal(exhaustedOnMiss, 1, '轮询耗尽必须恰好回调一次 onExhausted');
  } finally {
    t.mock.timers.reset();
    debugMock.mock.restore();
    warnMock.mock.restore();
  }
});

test('pollAndScrollToElement 首次轮询命中时也先展开闭合 details 再滚动', async () => {
  const { pollAndScrollToElement } = await import('../../src/utils/readerNavigation.ts');
  await withJsdomDom(
    '<div class="reader-content"><details><summary>提示</summary><mark>Highlight</mark></details></div>',
    async ({ window, document }) => {
      stubRectsByDisplay(window);
      const details = document.querySelector('details') as HTMLDetailsElement;
      const mark = document.querySelector('mark') as HTMLElement;
      const visibleAtScroll: boolean[] = [];
      mark.scrollIntoView = () => visibleAtScroll.push(mark.getClientRects().length > 0);
      pollAndScrollToElement(() => mark);
      await Promise.resolve();
      assert.equal(details.open, true);
      assert.deepEqual(visibleAtScroll, [true], '初始命中也必须先展开且只滚动一次');
    },
  );
});

test('pollAndScrollToElement 取消已命中但尚未处理的 Highlight 定位时不再滚动', async () => {
  const { pollAndScrollToElement } = await import('../../src/utils/readerNavigation.ts');
  const scroll = mock.fn();
  const cancel = pollAndScrollToElement(() => ({ scrollIntoView: scroll }) as unknown as Element);
  cancel();
  await Promise.resolve();
  assert.equal(scroll.mock.callCount(), 0, '取消操作必须阻止排队中的定位');
});

test('pollAndScrollToElement 两次未命中后展开延迟挂载 Highlight 的 details 与所属标题再滚动', async t => {
  const { pollAndScrollToElement, queryHighlightElement } =
    await import('../../src/utils/readerNavigation.ts');
  const { registerHeadingUnfolder } = await import('../../src/utils/readerNavigation.ts');
  await withJsdomDom(
    `<div class="reader-content">
      <h2 id="delayed-heading" class="reader-heading" data-section-folded="true">
        <button class="heading-fold-btn">fold</button>当前章节
      </h2>
      <details style="display:none"><summary>提示</summary></details>
    </div>`,
    async ({ window, document }) => {
      stubRectsByDisplay(window);
      const details = document.querySelector('details') as HTMLDetailsElement;
      const heading = document.querySelector('.reader-heading') as HTMLElement;
      const batches: string[][] = [];
      const unregister = registerHeadingUnfolder(
        document.querySelector('.reader-content')!,
        ids => {
          batches.push(ids);
          heading.dataset.sectionFolded = 'false';
          details.style.display = '';
        },
      );
      t.mock.timers.enable({ apis: ['setTimeout'] });
      let attempts = 0;
      const cancel = pollAndScrollToElement(
        () => {
          attempts++;
          return queryHighlightElement('delayed');
        },
        { maxRetries: 5, intervalMs: 150 },
      );
      try {
        assert.equal(attempts, 1, '初始 DOM 中没有目标');
        t.mock.timers.tick(150);
        assert.equal(attempts, 2, '前两次轮询均未命中');

        const mark = document.createElement('mark') as HTMLElement;
        mark.dataset.highlightId = 'delayed';
        details.appendChild(mark);
        assert.equal(mark.getClientRects().length, 0, '目标挂载在闭合且被标题隐藏的 details 内');
        const scrolled: Array<ScrollIntoViewOptions | boolean | undefined> = [];
        const visibleAtScroll: boolean[] = [];
        mark.scrollIntoView = options => {
          visibleAtScroll.push(mark.getClientRects().length > 0);
          scrolled.push(options);
        };

        t.mock.timers.tick(150);
        await Promise.resolve();
        assert.equal(attempts, 3, '第三次轮询命中延迟挂载的 Highlight');
        assert.equal(details.open, true, '滚动前必须展开 details');
        assert.equal(heading.dataset.sectionFolded, 'false', '滚动前必须展开所属标题');
        assert.deepEqual(batches, [['delayed-heading']], '一次请求展开所属标题');
        assert.deepEqual(visibleAtScroll, [true], '滚动时目标必须已可见');
        assert.deepEqual(scrolled, [{ behavior: 'smooth', block: 'center' }]);
        t.mock.timers.tick(1500);
        assert.equal(attempts, 3, '命中后停止轮询');
      } finally {
        unregister();
        cancel();
        t.mock.timers.reset();
      }
    },
  );
});

test('collectFoldedHeadings 纯查找按外到内收集 H1 到 H4，跳过结束的小节与目标自己的折叠', async () => {
  const { collectFoldedHeadings } = await import('../../src/utils/readerNavigation.ts');
  await withJsdomDom(
    `<div class="reader-content">
    <h1 class="reader-heading" id="parent" data-section-folded="true">章</h1>
    <h2 class="reader-heading" id="section" data-section-folded="true">节</h2>
    <h3 class="reader-heading" id="old" data-section-folded="true">旧小节</h3>
    <h3 class="reader-heading" id="child" data-section-folded="true">当前小节</h3>
    <h4 class="reader-heading" id="leaf" data-section-folded="true">段</h4><p id="target">正文</p>
    <h3 class="reader-heading" id="next" data-section-folded="true">下一小节</h3>
    </div>`,
    ({ document }) => {
      const scope = document.querySelector('.reader-content')!;
      const before = scope.innerHTML;
      assert.deepEqual(
        collectFoldedHeadings(scope, document.getElementById('target')!).map(heading => heading.id),
        ['parent', 'section', 'child', 'leaf'],
      );
      assert.deepEqual(
        collectFoldedHeadings(scope, document.getElementById('child')!).map(heading => heading.id),
        ['parent', 'section'],
      );
      assert.deepEqual(collectFoldedHeadings(scope, document.body), []);
      assert.equal(scope.innerHTML, before, '收集过程不得改变折叠状态或 DOM');
    },
  );
});

test('collectFoldedHeadings 收集超过十层容器内的折叠标题，不将不同容器的同级标题误作边界', async () => {
  const { collectFoldedHeadings } = await import('../../src/utils/readerNavigation.ts');
  const nested = Array.from({ length: 12 }, (_, index) => index).reduceRight(
    (body, index) =>
      `<h2 class="reader-heading" id="heading-${index}" data-section-folded="true">节</h2><section>${body}</section>`,
    '<p id="target">正文</p>',
  );
  await withJsdomDom(`<div class="reader-content">${nested}</div>`, ({ document }) => {
    assert.deepEqual(
      collectFoldedHeadings(
        document.querySelector('.reader-content')!,
        document.getElementById('target')!,
      ).map(heading => heading.id),
      [
        'heading-0',
        'heading-1',
        'heading-2',
        'heading-3',
        'heading-4',
        'heading-5',
        'heading-6',
        'heading-7',
        'heading-8',
        'heading-9',
        'heading-10',
        'heading-11',
      ],
    );
  });
});

test('revealFoldScope 目标已可见时直接返回 true 且不触发折叠点击', async () => {
  const { revealFoldScope } = await import('../../src/utils/readerNavigation.ts');
  await withJsdomDom(
    '<div class="reader-content"><p>visible</p><mark data-highlight-id="m1">x</mark></div>',
    ({ window, document }) => {
      stubRectsByDisplay(window);
      const content = document.querySelector('.reader-content') as HTMLElement;
      let clicks = 0;
      content.addEventListener('click', () => clicks++);
      const mark = document.querySelector('mark') as Element;
      assert.equal(revealFoldScope(mark), true);
      assert.equal(clicks, 0, '已可见目标不得点击任何折叠按钮');
    },
  );
});

test('revealFoldScope 展开第 2 章闭合 Callout 中的 Highlight，不点击已结束的第 1 章折叠按钮', async () => {
  const { revealFoldScope } = await import('../../src/utils/readerNavigation.ts');
  await withJsdomDom(
    `<div class="reader-content">
      <h2 class="reader-heading" data-heading-level="2" data-section-folded="true">
        <button class="heading-fold-btn">fold</button>第 1 章
      </h2>
      <p style="display:none">第 1 章正文</p>
      <h2 class="reader-heading" data-heading-level="2">第 2 章</h2>
      <details class="obsidian-callout">
        <summary>提示</summary>
        <details><summary>嵌套提示</summary><mark data-highlight-id="m2">target</mark></details>
      </details>
    </div>`,
    ({ window, document }) => {
      stubRectsByDisplay(window);
      const button = document.querySelector('.heading-fold-btn') as HTMLElement;
      let clicks = 0;
      button.addEventListener('click', () => clicks++);
      const mark = document.querySelector('mark') as HTMLElement;
      assert.equal(mark.getClientRects().length, 0, '闭合 details 内的目标起初不可见');

      assert.equal(revealFoldScope(mark), true, '必须展开全部闭合 details 祖先');
      const details = Array.from(document.querySelectorAll('details')) as HTMLDetailsElement[];
      assert.ok(
        details.every(detail => detail.open),
        '内外两层 details 都应展开',
      );
      assert.equal(clicks, 0, '第 1 章的折叠按钮绝对不能被点击');
      assert.equal(button.closest('.reader-heading')?.getAttribute('data-section-folded'), 'true');
    },
  );
});

for (const boundaryLevel of [2, 1]) {
  test(`revealFoldScope 等级 ${boundaryLevel} 的标题已结束前置折叠章节作用域`, async () => {
    const { revealFoldScope } = await import('../../src/utils/readerNavigation.ts');
    await withJsdomDom(
      `<div class="reader-content">
        <h2 class="reader-heading" data-heading-level="2" data-section-folded="true">
          <button class="heading-fold-btn">fold</button>旧章节
        </h2>
        <h${boundaryLevel} class="reader-heading" data-heading-level="${boundaryLevel}">当前章节</h${boundaryLevel}>
        <h3 class="reader-heading" data-heading-level="3">当前小节</h3>
        <mark style="display:none">target</mark>
      </div>`,
      ({ window, document }) => {
        stubRectsByDisplay(window);
        let clicks = 0;
        document.querySelector('.heading-fold-btn')!.addEventListener('click', () => clicks++);
        assert.equal(revealFoldScope(document.querySelector('mark')!), false);
        assert.equal(clicks, 0, '同级或更高级标题结束作用域后，旧章节按钮不能被点击');
      },
    );
  });
}

test('revealFoldScope 先展开 details，再批量展开包含 Highlight 的父子标题，跳过结束的小节', async () => {
  const { revealFoldScope, registerHeadingUnfolder } =
    await import('../../src/utils/readerNavigation.ts');
  await withJsdomDom(
    `<div class="reader-content">
      <h2 id="parent" class="reader-heading" data-heading-level="2" data-section-folded="true">
        <button class="heading-fold-btn">fold</button>父章节
      </h2>
      <h3 id="old-child" class="reader-heading" data-heading-level="3" data-section-folded="true">
        <button class="heading-fold-btn">fold</button>旧小节
      </h3>
      <h3 id="child" class="reader-heading" data-heading-level="3" data-section-folded="true">
        <button class="heading-fold-btn">fold</button>当前小节
      </h3>
      <details><summary>提示</summary><mark style="display:none">target</mark></details>
    </div>`,
    ({ window, document }) => {
      stubRectsByDisplay(window);
      const batches: string[][] = [];
      const mark = document.querySelector('mark') as HTMLElement;
      const parent = document.getElementById('parent') as HTMLElement;
      const child = document.getElementById('child') as HTMLElement;
      const content = document.querySelector('.reader-content')!;
      let clicks = 0;
      content.addEventListener('click', () => clicks++);
      const unregister = registerHeadingUnfolder(content, ids => {
        assert.equal(document.querySelector('details')!.open, true, 'details 必须优先展开');
        batches.push(ids);
        for (const id of ids) document.getElementById(id)!.dataset.sectionFolded = 'false';
        if (parent.dataset.sectionFolded === 'false' && child.dataset.sectionFolded === 'false') {
          mark.style.display = '';
        }
      });
      try {
        assert.equal(revealFoldScope(mark), true);
        assert.deepEqual(batches, [['parent', 'child']]);
        assert.equal(clicks, 0, '导航不能伪造鼠标点击');
        assert.equal(document.getElementById('old-child')!.dataset.sectionFolded, 'true');
      } finally {
        unregister();
      }
    },
  );
});

test('revealFoldScope 同步调用所属协调器一次，并在注销后停止通知', async () => {
  const { revealFoldScope, registerHeadingUnfolder } =
    await import('../../src/utils/readerNavigation.ts');
  await withJsdomDom(
    `<div class="reader-content">
      <h2 class="reader-heading" id="h1" data-section-folded="true">
        <button class="heading-fold-btn">fold</button>Section
      </h2>
      <p style="display:none">body</p>
      <mark data-highlight-id="m1" style="display:none">target</mark>
    </div>`,
    ({ window, document }) => {
      stubRectsByDisplay(window);
      const content = document.querySelector('.reader-content') as HTMLElement;
      const batches: string[][] = [];
      const unregister = registerHeadingUnfolder(content, ids => {
        batches.push(ids);
        const heading = content.querySelector<HTMLElement>('.reader-heading')!;
        let sibling = heading.nextElementSibling as HTMLElement | null;
        while (sibling) {
          if (/^H[1-6]$/i.test(sibling.tagName)) break;
          sibling.style.display = '';
          sibling = sibling.nextElementSibling as HTMLElement | null;
        }
        heading.setAttribute('data-section-folded', 'false');
      });

      const mark = document.querySelector('mark') as HTMLElement;
      assert.equal(revealFoldScope(mark), true, '展开后目标必须变为可见');
      assert.deepEqual(batches, [['h1']]);
      assert.equal(mark.style.display, '', '目标必须被真实展开流程揭示');
      unregister();
      mark.style.display = 'none';
      content.querySelector<HTMLElement>('.reader-heading')!.dataset.sectionFolded = 'true';
      assert.equal(revealFoldScope(mark), false, '注销后不能操作已释放的折叠实例');
      assert.deepEqual(batches, [['h1']]);
    },
  );
});

test('revealFoldScope 未注册协调器时不模拟点击且返回 false', async () => {
  const { revealFoldScope } = await import('../../src/utils/readerNavigation.ts');
  await withJsdomDom(
    `<div class="reader-content">
      <h2 class="reader-heading" id="h1" data-section-folded="true">
        <button class="heading-fold-btn">fold</button>Section
      </h2>
      <mark data-highlight-id="m1" style="display:none">target</mark>
    </div>`,
    ({ window, document }) => {
      stubRectsByDisplay(window);
      const button = document.querySelector('.heading-fold-btn') as HTMLElement;
      let clicks = 0;
      button.addEventListener('click', () => clicks++);
      const mark = document.querySelector('mark') as Element;
      assert.equal(revealFoldScope(mark), false, '目标仍不可见时必须返回 false');
      assert.equal(clicks, 0, '缺少折叠状态所有者时不能用点击作为后备手段');
    },
  );
});

test('B-04 revealFoldScope 不在 .reader-content 内或文档缺失时安全返回 false', async () => {
  const { revealFoldScope } = await import('../../src/utils/readerNavigation.ts');
  // 文档缺失（Node 环境）：直接 false，不抛异常
  assert.equal(revealFoldScope({} as Element), false);

  await withJsdomDom(
    '<div><mark data-highlight-id="m1" style="display:none">x</mark></div>',
    () => {
      const detachedHtml = document.createElement('div');
      detachedHtml.innerHTML = '<mark data-highlight-id="m2" style="display:none">y</mark>';
      const mark = detachedHtml.querySelector('mark') as Element;
      assert.equal(revealFoldScope(mark), false, '找不到 .reader-content 作用域时必须返回 false');
    },
  );
});

test('C-05 resolveWeightedProgress 与 computeProgress 加权公式互逆（章节长度极端）', async () => {
  const { computeProgress, resolveWeightedProgress } =
    await import('../../src/utils/readerNavigation.ts');

  const chapterLengths = [10, 5000, 20, 300];
  const chaptersCount = chapterLengths.length;
  const ratios = [0, 0.25, 0.5, 0.9];

  for (let chapter = 0; chapter < chaptersCount; chapter++) {
    for (const ratio of ratios) {
      // 容器 maxScroll = 500，scrollTop = 500*ratio → chapterLocalPercent = ratio*100
      const container = {
        scrollHeight: 1000,
        clientHeight: 500,
        scrollTop: 500 * ratio,
      } as unknown as HTMLElement;
      const { currentProgress } = computeProgress(
        'epub',
        container,
        chaptersCount,
        chapter,
        chapterLengths,
      );
      const resolved = resolveWeightedProgress(currentProgress, chapterLengths, chaptersCount);
      assert.equal(
        resolved.chapterIndex,
        chapter,
        `加权 percent 必须还原原章节（chapter=${chapter}, ratio=${ratio}）`,
      );
      assert.ok(
        Math.abs(resolved.localRatio * 100 - ratio * 100) < 1,
        `章内比例还原误差必须 < 1%（chapter=${chapter}, ratio=${ratio}）`,
      );
    }
  }
});

test('C-05 resolveWeightedProgress chapterLengths 缺失/不匹配时退回等权逻辑', async () => {
  const { resolveWeightedProgress } = await import('../../src/utils/readerNavigation.ts');

  // 缺失：等权公式（与旧 useBookmarks fallback 一致）
  assert.deepEqual(resolveWeightedProgress(50, undefined, 4), {
    chapterIndex: 2,
    localRatio: 0,
  });
  assert.deepEqual(resolveWeightedProgress(12.5, undefined, 4), {
    chapterIndex: 0,
    localRatio: 0.5,
  });
  assert.deepEqual(resolveWeightedProgress(100, undefined, 4), {
    chapterIndex: 3,
    localRatio: 1,
  });
  // 长度数组与章节数不匹配 → 同样退回等权
  assert.deepEqual(resolveWeightedProgress(37.5, [10, 20], 3), {
    chapterIndex: 1,
    localRatio: 0.125,
  });
  // 加权：边界与端点
  assert.deepEqual(resolveWeightedProgress(0, [10, 20, 30], 3), {
    chapterIndex: 0,
    localRatio: 0,
  });
  assert.deepEqual(resolveWeightedProgress(100, [10, 20, 30], 3), {
    chapterIndex: 2,
    localRatio: 1,
  });
  // 非法输入安全兜底
  assert.deepEqual(resolveWeightedProgress(Number.NaN, undefined, 3), {
    chapterIndex: 0,
    localRatio: 0,
  });
  assert.deepEqual(resolveWeightedProgress(50, [10, 20, 30], 0), {
    chapterIndex: -1,
    localRatio: 0,
  });
});
