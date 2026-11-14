import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/jsdom.ts';

test('[M28] 用户在恢复定时器触发前主动滚动时恢复被取消，不被拽回保存位置', async () => {
  const domHandle = await installDomGlobals();
  const dom = domHandle.dom;

  const originalSetTimeout = globalThis.setTimeout;
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useEpubScrollProgress } = await import('../../src/hooks/useEpubScrollProgress.ts');

    const chapters = [
      {
        id: 'a1',
        title: 'A1',
        href: 'a1.xhtml',
        htmlContent: '<p>' + 'a'.repeat(1000) + '</p>',
        order: 0,
      },
    ];

    const Harness = ({ initialLocation }: { initialLocation?: string }) => {
      const containerRef = React.useRef<HTMLElement | null>(null);
      useEpubScrollProgress({
        containerRef,
        chapters,
        currentChapterIndex: 0,
        onScrollProgress: () => {},
        persistProgress: () => {},
        initialLocation,
      });
      return React.createElement('div', { ref: containerRef });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(Harness, { initialLocation: '50' }));
    });
    const el = container.firstElementChild as HTMLElement;
    Object.defineProperty(el, 'clientHeight', { value: 100, configurable: true });
    Object.defineProperty(el, 'scrollHeight', { value: 600, configurable: true });

    // 用户在 120ms 恢复定时器触发前主动滚动到 80%
    el.scrollTop = 400;
    await act(async () => {
      el.dispatchEvent(new dom.window.Event('scroll'));
    });

    await new Promise(resolve => originalSetTimeout(resolve, 200));
    assert.equal(
      el.scrollTop,
      400,
      '用户已在恢复前主动滚动：恢复必须取消，不得把视图拽回保存位置 50%',
    );

    // 对照：换一本"无用户滚动"的书，恢复应正常执行。
    // 注意：组件类型不同会触发 React 重建 DOM，须重新查询新节点并重设尺寸属性。
    const chaptersB = [
      {
        id: 'b1',
        title: 'B1',
        href: 'b1.xhtml',
        htmlContent: '<p>' + 'b'.repeat(2000) + '</p>',
        order: 0,
      },
    ];
    const HarnessB = () => {
      const containerRef = React.useRef<HTMLElement | null>(null);
      useEpubScrollProgress({
        containerRef,
        chapters: chaptersB,
        currentChapterIndex: 0,
        onScrollProgress: () => {},
        persistProgress: () => {},
        initialLocation: '80',
      });
      return React.createElement('div', { ref: containerRef });
    };
    await act(async () => {
      root.render(React.createElement(HarnessB));
    });
    const elB = container.firstElementChild as HTMLElement;
    Object.defineProperty(elB, 'clientHeight', { value: 100, configurable: true });
    Object.defineProperty(elB, 'scrollHeight', { value: 1100, configurable: true });
    await new Promise(resolve => originalSetTimeout(resolve, 200));
    assert.equal(elB.scrollTop, 800, '无用户滚动时恢复必须照常执行到 80%');

    await act(async () => {
      root.unmount();
    });
  } finally {
    domHandle.restore();
  }
});

test('useEpubScrollProgress resets initial-scroll state when switching to a new book with the same chapter index', async () => {
  const domHandle = await installDomGlobals();
  const dom = domHandle.dom;

  const originalSetTimeout = globalThis.setTimeout;
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useEpubScrollProgress } = await import('../../src/hooks/useEpubScrollProgress.ts');

    const chaptersA = [
      {
        id: 'a1',
        title: 'A1',
        href: 'a1.xhtml',
        htmlContent: '<p>' + 'a'.repeat(1000) + '</p>',
        order: 0,
      },
    ];
    const chaptersB = [
      {
        id: 'b1',
        title: 'B1',
        href: 'b1.xhtml',
        htmlContent: '<p>' + 'b'.repeat(2000) + '</p>',
        order: 0,
      },
    ];

    let currentInitialLocation = '50';

    const Harness = () => {
      const containerRef = React.useRef<HTMLElement | null>(null);
      useEpubScrollProgress({
        containerRef,
        chapters: currentInitialLocation === '50' ? chaptersA : chaptersB,
        currentChapterIndex: 0,
        onScrollProgress: () => {},
        persistProgress: () => {},
        initialLocation: currentInitialLocation,
      });
      return React.createElement('div', { ref: containerRef });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(Harness));
    });
    const el = container.firstElementChild as HTMLElement;
    Object.defineProperty(el, 'clientHeight', { value: 100, configurable: true });
    Object.defineProperty(el, 'scrollHeight', { value: 600, configurable: true });

    await new Promise(resolve => originalSetTimeout(resolve, 150));
    assert.equal(el.scrollTop, 250, 'first book should restore to 50% scroll');

    // Simulate user scrolling in the old book before opening a new book.
    el.scrollTop = 500;

    // Switch to a new book (new chapters array) but keep currentChapterIndex 0.
    currentInitialLocation = '80';
    Object.defineProperty(el, 'scrollHeight', { value: 1100, configurable: true });
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    await new Promise(resolve => originalSetTimeout(resolve, 150));
    assert.equal(el.scrollTop, 800, 'new book must restore to its own 80% scroll position');

    await act(async () => {
      root.unmount();
    });
  } finally {
    domHandle.restore();
  }
});

function makeEpubChapters(lengths: number[]) {
  return lengths.map((length, index) => ({
    id: `chapter-${index}`,
    title: `Chapter ${index}`,
    href: `chapter-${index}.xhtml`,
    // 权重取纯文本长度，直接构造无标签字符即可与目标权重严格相等。
    htmlContent: 'x'.repeat(length),
    order: index,
  }));
}

test('B-47 EPUB 加权总进度：0/50/100% 与章节切换写入 (progress, "0", chapterIndex)', async () => {
  const domHandle = await installDomGlobals();
  const dom = domHandle.dom;

  interface RafEntry {
    id: number;
    callback: (time: number) => void;
  }
  const rafQueue: RafEntry[] = [];
  let nextRafId = 0;
  (globalThis as any).requestAnimationFrame = (callback: (time: number) => void) => {
    const id = ++nextRafId;
    rafQueue.push({ id, callback });
    return id;
  };
  (globalThis as any).cancelAnimationFrame = (id: number) => {
    const index = rafQueue.findIndex(entry => entry.id === id);
    if (index >= 0) rafQueue.splice(index, 1);
  };
  const flushRaf = () => {
    while (rafQueue.length > 0) {
      const batch = rafQueue.splice(0);
      for (const entry of batch) entry.callback(0);
    }
  };

  let cleanupRoot: (() => Promise<void>) | null = null;
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useEpubScrollProgress } = await import('../../src/hooks/useEpubScrollProgress.ts');

    // 章节权重 1000 / 3000 / 1000：第 2 章占全书 60%，不能退化为等分公式。
    const chapters = makeEpubChapters([1000, 3000, 1000]);
    const progressCalls: number[] = [];
    const persistCalls: Array<{ progress: number; location?: string; chapterIndex?: number }> = [];

    const Harness = ({ chapterIndex }: { chapterIndex: number }) => {
      const containerRef = React.useRef<HTMLElement | null>(null);
      useEpubScrollProgress({
        containerRef,
        chapters,
        currentChapterIndex: chapterIndex,
        onScrollProgress: progress => progressCalls.push(progress),
        persistProgress: (progress, location, index) =>
          persistCalls.push({ progress, location, chapterIndex: index }),
      });
      return React.createElement('div', { ref: containerRef });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    cleanupRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };
    await act(async () => {
      root.render(React.createElement(Harness, { chapterIndex: 0 }));
    });

    const el = container.firstElementChild as HTMLElement;
    Object.defineProperty(el, 'clientHeight', { value: 100, configurable: true });
    Object.defineProperty(el, 'scrollHeight', { value: 1100, configurable: true });
    const scrollTo = (top: number) => {
      el.scrollTop = top;
      el.dispatchEvent(new dom.window.Event('scroll'));
      flushRaf();
    };
    const switchChapter = async (chapterIndex: number) => {
      await act(async () => {
        root.render(React.createElement(Harness, { chapterIndex }));
      });
    };

    // 第 1 章 0% → 全书 0%；章内 50% → 全书 10%。
    scrollTo(0);
    scrollTo(500);
    // 切到第 2 章：必须写入 (加权进度, '0', 1) 并归零 scrollTop。
    await switchChapter(1);
    assert.equal(el.scrollTop, 0, '无 pendingAnchor 时切章必须归零 scrollTop');
    // 第 2 章章内 50% → 全书 50%（1000 + 0.5 × 3000 = 2500 / 5000）。
    scrollTo(500);
    // 切到第 3 章：累积 4000/5000 = 80%。
    await switchChapter(2);
    // 第 3 章章内 100% → 全书 100%。
    scrollTo(1000);

    assert.deepEqual(progressCalls, [0, 10, 20, 50, 80, 100], '必须按章节长度加权计算总进度');
    assert.deepEqual(
      persistCalls,
      [
        { progress: 0, location: '0.00', chapterIndex: 0 },
        { progress: 10, location: '50.00', chapterIndex: 0 },
        { progress: 20, location: '0', chapterIndex: 1 },
        { progress: 50, location: '50.00', chapterIndex: 1 },
        { progress: 80, location: '0', chapterIndex: 2 },
        { progress: 100, location: '100.00', chapterIndex: 2 },
      ],
      '章节切换必须写入 (progress, "0", chapterIndex)',
    );
  } finally {
    if (cleanupRoot) await cleanupRoot();
    domHandle.restore();
  }
});

test('B-47 EPUB pendingAnchor 存在时切章不归零 scrollTop；卸载取消 rAF 与恢复定时器', async () => {
  const domHandle = await installDomGlobals();
  const dom = domHandle.dom;

  interface RafEntry {
    id: number;
    callback: (time: number) => void;
  }
  const rafQueue: RafEntry[] = [];
  let nextRafId = 0;
  (globalThis as any).requestAnimationFrame = (callback: (time: number) => void) => {
    const id = ++nextRafId;
    rafQueue.push({ id, callback });
    return id;
  };
  (globalThis as any).cancelAnimationFrame = (id: number) => {
    const index = rafQueue.findIndex(entry => entry.id === id);
    if (index >= 0) rafQueue.splice(index, 1);
  };

  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  interface RecordedTimer {
    id: number;
    cleared: boolean;
  }
  const recordedTimers: RecordedTimer[] = [];
  (globalThis as any).setTimeout = (
    fn: (...args: any[]) => void,
    _ms?: number,
    ...args: any[]
  ): number => {
    const id = recordedTimers.length + 1;
    recordedTimers.push({ id, cleared: false });
    void fn;
    void args;
    return id;
  };
  (globalThis as any).clearTimeout = (id: unknown) => {
    const record = recordedTimers.find(timer => timer.id === id);
    if (record) record.cleared = true;
  };

  let cleanupRoot: (() => Promise<void>) | null = null;
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useEpubScrollProgress } = await import('../../src/hooks/useEpubScrollProgress.ts');

    const chapters = makeEpubChapters([1000, 1000, 1000]);
    const progressCalls: number[] = [];
    let pendingAnchor: string | null = 'hl-anchor-1';

    const Harness = ({ chapterIndex }: { chapterIndex: number }) => {
      const containerRef = React.useRef<HTMLElement | null>(null);
      useEpubScrollProgress({
        containerRef,
        chapters,
        currentChapterIndex: chapterIndex,
        onScrollProgress: progress => progressCalls.push(progress),
        persistProgress: () => {},
        pendingAnchor,
      });
      return React.createElement('div', { ref: containerRef });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    cleanupRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };
    await act(async () => {
      root.render(React.createElement(Harness, { chapterIndex: 0 }));
    });

    const el = container.firstElementChild as HTMLElement;
    Object.defineProperty(el, 'clientHeight', { value: 100, configurable: true });
    Object.defineProperty(el, 'scrollHeight', { value: 1100, configurable: true });

    // 模拟 pendingAnchor 已把视图滚到锚点：切章时不得先归零再跳锚点。
    el.scrollTop = 123;
    await act(async () => {
      root.render(React.createElement(Harness, { chapterIndex: 1 }));
    });
    assert.equal(el.scrollTop, 123, 'pendingAnchor 存在时切章不得把 scrollTop 归零');

    // 对照：pendingAnchor 清空后切章恢复归零行为。
    pendingAnchor = null;
    await act(async () => {
      root.render(React.createElement(Harness, { chapterIndex: 2 }));
    });
    assert.equal(el.scrollTop, 0, 'pendingAnchor 为空时切章必须归零 scrollTop');

    // 带 initialLocation 的新挂载：调度 120ms 恢复定时器；卸载必须取消它与待执行 rAF。
    const restoreChapters = makeEpubChapters([1000]);
    const HarnessWithRestore = () => {
      const containerRef = React.useRef<HTMLElement | null>(null);
      useEpubScrollProgress({
        containerRef,
        chapters: restoreChapters,
        currentChapterIndex: 0,
        onScrollProgress: () => {},
        persistProgress: () => {},
        initialLocation: '50',
      });
      return React.createElement('div', { ref: containerRef });
    };
    const timersBeforeRestoreMount = recordedTimers.length;
    await act(async () => {
      root.render(React.createElement(HarnessWithRestore));
    });
    const restoreTimers = recordedTimers.slice(timersBeforeRestoreMount);
    assert.ok(restoreTimers.length >= 1, 'initialLocation 必须调度初始恢复定时器');

    const restoreEl = container.firstElementChild as HTMLElement;
    restoreEl.dispatchEvent(new dom.window.Event('scroll'));
    assert.equal(rafQueue.length, 1, '滚动事件必须调度一个待执行 rAF');
    await act(async () => {
      root.unmount();
    });
    cleanupRoot = null;
    assert.equal(rafQueue.length, 0, '卸载必须取消待执行的滚动 rAF');
    assert.ok(
      restoreTimers.some(timer => timer.cleared),
      '卸载必须清除待执行的初始恢复定时器',
    );
  } finally {
    if (cleanupRoot) await cleanupRoot();
    (globalThis as any).setTimeout = originalSetTimeout;
    (globalThis as any).clearTimeout = originalClearTimeout;
    domHandle.restore();
  }
});

test('[B-14/B-31] 分页横向轴按 scrollLeft 恢复，且等待 document.fonts.ready', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);

  const previousGlobals = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    HTMLElement: (globalThis as any).HTMLElement,
    Node: (globalThis as any).Node,
    MutationObserver: (globalThis as any).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
    requestAnimationFrame: (globalThis as any).requestAnimationFrame,
    cancelAnimationFrame: (globalThis as any).cancelAnimationFrame,
  };
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as any).requestAnimationFrame = () => 1;
  (globalThis as any).cancelAnimationFrame = () => {};

  let releaseFonts!: () => void;
  const fontsReady = new Promise<void>(resolve => {
    releaseFonts = resolve;
  });
  Object.defineProperty(dom.window.document, 'fonts', {
    value: { ready: fontsReady },
    configurable: true,
  });

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useEpubScrollProgress } = await import('../../src/hooks/useEpubScrollProgress.ts');

    const chapters = [
      {
        id: 'page-1',
        title: 'P1',
        href: 'p1.xhtml',
        htmlContent: '<p>' + 'p'.repeat(1000) + '</p>',
        order: 0,
      },
    ];

    const Harness = () => {
      const containerRef = React.useRef<HTMLElement | null>(null);
      useEpubScrollProgress({
        containerRef,
        chapters,
        currentChapterIndex: 0,
        onScrollProgress: () => {},
        persistProgress: () => {},
        initialLocation: '50',
        scrollAxis: 'horizontal',
      });
      return React.createElement('div', { ref: containerRef });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const el = container.firstElementChild as HTMLElement;
    Object.defineProperty(el, 'clientWidth', { value: 800, configurable: true });
    Object.defineProperty(el, 'scrollWidth', { value: 1800, configurable: true });

    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(el.scrollLeft, 0, '字体未就绪时不得恢复横向翻列位置');

    await act(async () => {
      releaseFonts();
      await fontsReady;
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(
      el.scrollLeft,
      500,
      '字体就绪后按 (scrollWidth - clientWidth) * 50% 恢复到纵向对应百分比（500px）',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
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

test('EPUB 滚动进度按纯文本权重计算：50KB 内联 SVG + 10 字章节权重约 1% 且跨书不串缓存', async () => {
  const domHandle = await installDomGlobals();
  const dom = domHandle.dom;

  interface RafEntry {
    id: number;
    callback: (time: number) => void;
  }
  const rafQueue: RafEntry[] = [];
  let nextRafId = 0;
  (globalThis as any).requestAnimationFrame = (callback: (time: number) => void) => {
    const id = ++nextRafId;
    rafQueue.push({ id, callback });
    return id;
  };
  (globalThis as any).cancelAnimationFrame = (id: number) => {
    const index = rafQueue.findIndex(entry => entry.id === id);
    if (index >= 0) rafQueue.splice(index, 1);
  };
  const flushRaf = () => {
    while (rafQueue.length > 0) {
      const batch = rafQueue.splice(0);
      for (const entry of batch) entry.callback(0);
    }
  };

  let cleanupRoot: (() => Promise<void>) | null = null;
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useEpubScrollProgress } = await import('../../src/hooks/useEpubScrollProgress.ts');
    const { clearEpubPlainTextCache } = await import('../../src/utils/htmlUtils.ts');

    clearEpubPlainTextCache();
    const bigSvg = `<svg>${'<path d="M0 0 L10 10"/>'.repeat(2500)}</svg>`;
    assert.ok(bigSvg.length > 50 * 1024);

    const chapters = [
      {
        id: 'chapter-1',
        title: 'Chapter 1',
        href: 'chapter-1.xhtml',
        htmlContent: `${bigSvg}<p>${'字'.repeat(10)}</p>`,
        order: 0,
      },
      {
        id: 'chapter-2',
        title: 'Chapter 2',
        href: 'chapter-2.xhtml',
        htmlContent: `<p>${'字'.repeat(1000)}</p>`,
        order: 1,
      },
    ];

    const progressCalls: number[] = [];
    let latestWeights: { chapterLengths: number[]; totalBookLength: number } = {
      chapterLengths: [],
      totalBookLength: 0,
    };

    const Harness = ({
      chapterIndex,
      activeChapters,
      bookId,
    }: {
      chapterIndex: number;
      activeChapters: typeof chapters;
      bookId?: string;
    }) => {
      const containerRef = React.useRef<HTMLElement | null>(null);
      const result = useEpubScrollProgress({
        containerRef,
        chapters: activeChapters,
        currentChapterIndex: chapterIndex,
        onScrollProgress: progress => progressCalls.push(progress),
        persistProgress: () => {},
        bookId,
      });
      latestWeights = {
        chapterLengths: result.chapterLengths,
        totalBookLength: result.totalBookLength,
      };
      return React.createElement('div', { ref: containerRef });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    cleanupRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(
        React.createElement(Harness, {
          chapterIndex: 0,
          activeChapters: chapters,
          bookId: 'svg-progress-book',
        }),
      );
    });

    assert.deepEqual(latestWeights.chapterLengths, [10, 1000]);
    assert.equal(latestWeights.totalBookLength, 1010);
    const chapter1WeightRatio = latestWeights.chapterLengths[0] / latestWeights.totalBookLength;
    assert.ok(
      chapter1WeightRatio > 0.005 && chapter1WeightRatio < 0.02,
      `第 1 章权重应约 1%，实际 ${(chapter1WeightRatio * 100).toFixed(2)}%`,
    );

    const el = container.firstElementChild as HTMLElement;
    Object.defineProperty(el, 'clientHeight', { value: 100, configurable: true });
    Object.defineProperty(el, 'scrollHeight', { value: 1100, configurable: true });
    el.scrollTop = 1000;
    el.dispatchEvent(new dom.window.Event('scroll'));
    flushRaf();

    const endOfChapter1 = progressCalls.at(-1)!;
    assert.ok(
      Math.abs(endOfChapter1 - (10 / 1010) * 100) < 0.01,
      `第 1 章读完时总进度应约 0.99%，实际 ${endOfChapter1}`,
    );

    await act(async () => {
      root.render(
        React.createElement(Harness, {
          chapterIndex: 1,
          activeChapters: chapters,
          bookId: 'svg-progress-book',
        }),
      );
    });
    const startOfChapter2 = progressCalls.at(-1)!;
    assert.ok(
      Math.abs(startOfChapter2 - (10 / 1010) * 100) < 0.01,
      `切入第 2 章时总进度应约 0.99% 而非 >95%，实际 ${startOfChapter2}`,
    );

    // 不传 bookId 且复用相同 chapter-1 id/href 的另一本书，不得串用上一本书的权重。
    const otherBookChapters = [
      {
        id: 'chapter-1',
        title: 'Other 1',
        href: 'chapter-1.xhtml',
        htmlContent: `<p>${'字'.repeat(1000)}</p>`,
        order: 0,
      },
      {
        id: 'chapter-2',
        title: 'Other 2',
        href: 'chapter-2.xhtml',
        htmlContent: `<p>${'字'.repeat(1000)}</p>`,
        order: 1,
      },
    ];
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          chapterIndex: 0,
          activeChapters: otherBookChapters,
        }),
      );
    });
    assert.deepEqual(latestWeights.chapterLengths, [1000, 1000]);
  } finally {
    if (cleanupRoot) await cleanupRoot();
    domHandle.restore();
  }
});
