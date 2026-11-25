import React from 'react';
import { createDomHarness } from '../helpers/jsdomHarness';
import { createAnimationFrames } from '../helpers/animationFrames';
import { scrollReaderElement } from '@/utils/readerScroll';
import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { installTestClock } from '../helpers/async.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/jsdom.ts';

test('EPUB 恢复等待字体，真实滚轮输入使旧恢复失效，换书仍恢复新位置', async () => {
  const frames = createAnimationFrames();
  const dom = await createDomHarness({ overrides: frames.overrides });
  let finishFonts!: () => void;
  let ready = new Promise<void>(resolve => {
    finishFonts = resolve;
  });
  Object.defineProperty(dom.document, 'fonts', { configurable: true, get: () => ({ ready }) });
  const { useEpubScrollProgress } = await import('@/hooks/useEpubScrollProgress');
  let chapters = makeEpubChapters([1000]);
  let location = '50';
  let height = 600;
  const containerRef: { current: HTMLElement | null } = { current: null };
  function Harness() {
    useEpubScrollProgress({
      containerRef,
      chapters,
      currentChapterIndex: 0,
      initialLocation: location,
      onScrollProgress: () => {},
      persistProgress: () => {},
    });
    return React.createElement('div', {
      ref: (element: HTMLElement | null) => {
        containerRef.current = element;
        if (element)
          Object.defineProperties(element, {
            scrollHeight: { value: height, configurable: true },
            clientHeight: { value: 100, configurable: true },
          });
      },
    });
  }
  try {
    await dom.render(React.createElement(Harness));
    const element = containerRef.current!;
    await dom.run(() => {
      element.dispatchEvent(new dom.window.Event('wheel'));
      element.scrollTop = 400;
      element.dispatchEvent(new dom.window.Event('scroll'));
      frames.flush();
      finishFonts();
    });
    assert.equal(element.scrollTop, 400);
    chapters = makeEpubChapters([2000]);
    location = '80';
    height = 1100;
    ready = Promise.resolve();
    await dom.render(React.createElement(Harness));
    assert.equal(element.scrollTop, 800, '相同章节索引换书后立即恢复新书百分比');
    await dom.run(() => {
      frames.flush();
    });
    assert.equal(element.scrollTop, 800, '进度上报不重复恢复');
  } finally {
    await dom.close();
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
    const root = trackReactRoot(createRoot(container));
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
    scrollTo(501);
    assert.equal(progressCalls.length, 2, '同一个整数百分比不重复上报 UI');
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
        { progress: 10.02, location: '50.10', chapterIndex: 0 },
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

test('EPUB 章节就绪后跳转，立即滚轮仍跟踪进度；卸载取消恢复与排队帧', async () => {
  const frames = createAnimationFrames();
  const dom = await createDomHarness({ overrides: frames.overrides });
  const { useEpubScrollProgress } = await import('@/hooks/useEpubScrollProgress');
  const chapters = makeEpubChapters([1000, 1000, 1000]);
  const containerRef: { current: HTMLElement | null } = { current: null };
  let chapter = 0;
  let contentReady = true;
  let pendingAnchor: string | null = 'target';
  const persisted: Array<[number, string?, number?]> = [];
  function Harness() {
    useEpubScrollProgress({
      containerRef,
      chapters,
      currentChapterIndex: chapter,
      contentReady,
      pendingAnchor,
      onScrollProgress: () => {},
      persistProgress: (...args) => persisted.push(args),
    });
    return React.createElement(
      'div',
      { ref: containerRef, id: 'reader-scroll-container' },
      React.createElement('p', null, '正文'),
    );
  }
  try {
    await dom.render(React.createElement(Harness));
    const container = containerRef.current!;
    Object.defineProperties(container, {
      scrollHeight: { value: 1100 },
      clientHeight: { value: 100 },
    });
    container.scrollTop = 123;
    chapter = 1;
    contentReady = false;
    await dom.render(React.createElement(Harness));
    assert.equal(persisted.length, 0, '按需章节未提交时不得写入旧正文位置');
    contentReady = true;
    await dom.render(React.createElement(Harness));
    assert.equal(container.scrollTop, 123, '锚点跳转不先归零');
    const target = container.firstElementChild!;
    target.scrollIntoView = () => {};
    target.getBoundingClientRect = () => new dom.window.DOMRect(0, 700, 100, 20);
    await dom.run(() => {
      scrollReaderElement(target, { behavior: 'smooth', block: 'start' }, container);
      container.dispatchEvent(new dom.window.Event('wheel'));
      container.scrollTop = 500;
      container.dispatchEvent(new dom.window.Event('scroll'));
      frames.flush();
    });
    assert.deepEqual(persisted.at(-1), [50, '50.00', 1], '零额外延迟下记录用户的新章节位置');
    pendingAnchor = null;
    chapter = 2;
    await dom.render(React.createElement(Harness));
    assert.equal(container.scrollTop, 0);
    let finishFonts!: () => void;
    Object.defineProperty(dom.document, 'fonts', {
      configurable: true,
      value: {
        ready: new Promise<void>(resolve => {
          finishFonts = resolve;
        }),
      },
    });
    function Restoring() {
      useEpubScrollProgress({
        containerRef,
        chapters,
        currentChapterIndex: 0,
        initialLocation: '50',
        onScrollProgress: () => {},
        persistProgress: (...args) => persisted.push(args),
      });
      return React.createElement('div', { ref: containerRef });
    }
    await dom.render(React.createElement(Restoring));
    const detached = containerRef.current!;
    Object.defineProperties(detached, {
      scrollHeight: { value: 1100 },
      clientHeight: { value: 100 },
    });
    detached.dispatchEvent(new dom.window.Event('scroll'));
    const count = persisted.length;
    await dom.unmount();
    await dom.run(() => {
      finishFonts();
      frames.flush();
    });
    assert.equal(detached.scrollTop, 0);
    assert.equal(persisted.length, count, '卸载后的恢复和进度帧不得执行');
  } finally {
    await dom.close();
  }
});

test('[B-14/B-31] 分页横向轴按 scrollLeft 恢复，且等待 document.fonts.ready', async t => {
  const clock = installTestClock(t);
  const domEnvironment = await installDomGlobals({
    html: `<!doctype html><html><body></body></html>`,
  });
  const dom = domEnvironment.dom;
  try {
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
      const root = trackReactRoot(createRoot(container));
      await act(async () => {
        root.render(React.createElement(Harness));
      });

      const el = container.firstElementChild as HTMLElement;
      Object.defineProperty(el, 'clientWidth', { value: 800, configurable: true });
      Object.defineProperty(el, 'scrollWidth', { value: 1800, configurable: true });

      await act(async () => clock.advance(200));
      assert.equal(el.scrollLeft, 0, '字体未就绪时不得恢复横向翻列位置');

      await act(async () => {
        releaseFonts();
        await fontsReady;
      });
      await act(async () => clock.advance(0));
      assert.equal(
        el.scrollLeft,
        500,
        '字体就绪后按 (scrollWidth - clientWidth) * 50% 恢复到纵向对应百分比（500px）',
      );

      await act(async () => {
        root.unmount();
      });
    } finally {
      dom.window.close();
      dom.window.close();
    }
  } finally {
    domEnvironment.restore();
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
    const root = trackReactRoot(createRoot(container));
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
