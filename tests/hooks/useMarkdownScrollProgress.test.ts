import React from 'react';
import { createDomHarness } from '../helpers/jsdomHarness';
import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { createClockedTest } from '../helpers/async.ts';
const { test, clock } = createClockedTest();
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/jsdom.ts';

test('正文版本改变会取消旧恢复，字体就绪后按已提交正文的最新高度恢复', async () => {
  const dom = await createDomHarness();
  let finishFonts!: () => void;
  Object.defineProperty(dom.document, 'fonts', {
    configurable: true,
    value: {
      ready: new Promise<void>(resolve => {
        finishFonts = resolve;
      }),
    },
  });
  let version = 'first';
  let height = 600;
  const containerRef: { current: HTMLElement | null } = { current: null };
  const contentRef: { current: HTMLElement | null } = { current: null };
  const { useMarkdownScrollProgress } = await import('@/hooks/useMarkdownScrollProgress');
  function Harness() {
    useMarkdownScrollProgress({
      containerRef,
      contentRef,
      initialScrollPosition: '50',
      contentVersion: version,
      onScrollProgress: () => {},
      persistProgress: () => {},
      onActiveHeadingChange: () => {},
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
    version = 'reparsed';
    height = 1000;
    await dom.render(React.createElement(Harness));
    assert.equal(element.scrollTop, 0, '真实字体屏障尚未完成');
    await dom.run(finishFonts);
    assert.equal(element.scrollTop, 450, '恢复使用新正文高度，旧恢复不得覆盖');
  } finally {
    await dom.close();
  }
});

interface JsdomEnv {
  dom: any;
  restore(): void;
  advanceTime(ms: number): Promise<void>;
}

/** 为单个用例安装 jsdom + React act 所需全局，返回恢复句柄（C-59 统一装置）。 */
async function setupJsdomEnv(): Promise<JsdomEnv> {
  const domHandle = await installDomGlobals({
    overrides: {
      // 既有用例依赖“下一 tick 执行”的 rAF 语义；需要可控队列的用例会再覆盖。
      requestAnimationFrame: (cb: (time: number) => void) => setTimeout(() => cb(0), 0),
      cancelAnimationFrame: () => {},
      // 让 ResizeObserver 进入恢复集合：B-24 用例会临时换上 MockResizeObserver。
      ResizeObserver: (globalThis as any).ResizeObserver,
    },
  });
  return {
    dom: domHandle.dom,
    advanceTime: (ms: number) => clock.advance(ms),
    restore: () => domHandle.restore(),
  };
}

test('[B-06] 无初始位置的书首次进度落库后 scrollTop 不被改写', async () => {
  const env = await setupJsdomEnv();
  const { dom } = env;
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMarkdownScrollProgress } =
      await import('../../src/hooks/useMarkdownScrollProgress.ts');

    const containerRef: { current: HTMLElement | null } = { current: null };
    const contentRef: { current: HTMLElement | null } = { current: null };
    const harnessState = {
      initialScrollPosition: undefined as string | undefined,
      contentVersion: 'v1',
    };

    const Harness = () => {
      useMarkdownScrollProgress({
        containerRef,
        contentRef,
        onScrollProgress: () => {},
        persistProgress: () => {},
        onActiveHeadingChange: () => {},
        initialScrollPosition: harnessState.initialScrollPosition,
        contentVersion: harnessState.contentVersion,
      });
      return React.createElement('div', {
        ref: (el: HTMLElement | null) => {
          containerRef.current = el;
        },
      });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));

    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const el = containerRef.current!;
    Object.defineProperty(el, 'clientHeight', { value: 100, configurable: true });
    Object.defineProperty(el, 'scrollHeight', { value: 600, configurable: true });
    // 用户在无保存位置的书里滚动到 50% 位置
    el.scrollTop = 300;

    // 首次进度落库回写 currentLocation 后会作为新的 initialScrollPosition
    // prop 传入（同 key 重渲染，Viewer 不重挂载）。
    harnessState.initialScrollPosition = '50';
    harnessState.contentVersion = 'after-first-progress-save';
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    await env.advanceTime(180);

    assert.equal(
      el.scrollTop,
      300,
      '无初始位置时不得在首次进度落库后按回写的百分比把视图拉回旧位置',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    env.restore();
  }
});

test('[B-06] 有初始位置的书仍恢复到对应百分比', async () => {
  const env = await setupJsdomEnv();
  const { dom } = env;
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMarkdownScrollProgress } =
      await import('../../src/hooks/useMarkdownScrollProgress.ts');

    const containerRef: { current: HTMLElement | null } = { current: null };
    const contentRef: { current: HTMLElement | null } = { current: null };

    const Harness = () => {
      useMarkdownScrollProgress({
        containerRef,
        contentRef,
        onScrollProgress: () => {},
        persistProgress: () => {},
        onActiveHeadingChange: () => {},
        initialScrollPosition: '80',
        contentVersion: 'v1',
      });
      return React.createElement('div', {
        ref: (el: HTMLElement | null) => {
          containerRef.current = el;
          if (el)
            Object.defineProperties(el, {
              clientHeight: { value: 100, configurable: true },
              scrollHeight: { value: 1100, configurable: true },
            });
        },
      });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const el = containerRef.current!;
    Object.defineProperty(el, 'clientHeight', { value: 100, configurable: true });
    Object.defineProperty(el, 'scrollHeight', { value: 1100, configurable: true });

    assert.equal(el.scrollTop, 800, '有保存位置时必须恢复到对应百分比');

    await act(async () => {
      root.unmount();
    });
  } finally {
    env.restore();
  }
});

test('[B-24] ResizeObserver 突发尺寸变化只重建一次标题缓存，相同尺寸跳过', async () => {
  const env = await setupJsdomEnv();
  const { dom } = env;

  class MockResizeObserver {
    static instances: MockResizeObserver[] = [];
    callback: (
      entries: Array<{ target: Element; contentRect: { width: number; height: number } }>,
    ) => void;
    observed: Element[] = [];
    disconnected = false;
    constructor(callback: (entries: any[]) => void) {
      this.callback = callback;
      MockResizeObserver.instances.push(this);
    }
    observe(el: Element): void {
      this.observed.push(el);
    }
    unobserve(): void {}
    disconnect(): void {
      this.disconnected = true;
    }
  }

  try {
    (globalThis as any).ResizeObserver = MockResizeObserver;

    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMarkdownScrollProgress } =
      await import('../../src/hooks/useMarkdownScrollProgress.ts');

    const containerRef: { current: HTMLElement | null } = { current: null };
    const contentRef: { current: HTMLElement | null } = { current: null };
    let contentVersion = 'v1';
    let firstMeasurements = 0;
    let secondMeasurements = 0;
    const heading = (id: string, measure: () => void) =>
      React.createElement(
        'h2',
        {
          className: 'reader-heading',
          id,
          ref: (element: HTMLElement | null) => {
            if (!element) return;
            Object.defineProperties(element, {
              offsetParent: { configurable: true, value: dom.window.document.body },
              offsetHeight: { configurable: true, value: 16 },
            });
            element.getBoundingClientRect = () => {
              measure();
              return new dom.window.DOMRect(0, 10, 160, 16);
            };
          },
        },
        id,
      );

    const Harness = () => {
      useMarkdownScrollProgress({
        containerRef,
        contentRef,
        onScrollProgress: () => {},
        persistProgress: () => {},
        onActiveHeadingChange: () => {},
        contentVersion,
      });
      return React.createElement(
        'div',
        {
          ref: (el: HTMLElement | null) => {
            containerRef.current = el;
          },
        },
        React.createElement(
          'article',
          {
            ref: (el: HTMLElement | null) => {
              contentRef.current = el;
            },
          },
          React.createElement(
            'section',
            { className: 'reader-section' },
            heading('first', () => firstMeasurements++),
          ),
          React.createElement(
            'section',
            { className: 'reader-section' },
            heading('second', () => secondMeasurements++),
          ),
        ),
      );
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const contentEl = contentRef.current!;
    const [first, second] = Array.from(contentEl.children);
    const observer = MockResizeObserver.instances[0];
    assert.ok(observer);
    assert.deepEqual(observer.observed, [contentEl, first, second]);
    const firstAfterMount = firstMeasurements;
    const secondAfterMount = secondMeasurements;
    const resize = (height: number) =>
      observer.callback([{ target: first, contentRect: { width: 500, height } }]);
    resize(100);
    resize(160);
    resize(220);
    await env.advanceTime(0);
    assert.equal(firstMeasurements, firstAfterMount + 1);
    assert.equal(secondMeasurements, secondAfterMount, '尺寸变化只重新测量受影响的分段');

    resize(220);
    await env.advanceTime(0);
    assert.equal(firstMeasurements, firstAfterMount + 1, '相同尺寸不触发测量');

    const autoState = new dom.window.Event('contentvisibilityautostatechange');
    Object.defineProperty(autoState, 'skipped', { value: false });
    second.dispatchEvent(autoState);
    await env.advanceTime(0);
    assert.equal(firstMeasurements, firstAfterMount + 1);
    assert.equal(secondMeasurements, secondAfterMount + 1, '进入视口只刷新对应分段');

    contentVersion = 'after-content-change';
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    assert.equal(firstMeasurements, firstAfterMount + 2);
    assert.equal(secondMeasurements, secondAfterMount + 2);

    await act(async () => {
      root.unmount();
    });
    assert.equal(observer.disconnected, true, 'unmount 必须 disconnect ResizeObserver');
  } finally {
    env.restore();
  }
});

test('[B-30] 回调身份变化不重绑滚动监听，监听始终调用最新回调', async () => {
  const env = await setupJsdomEnv();
  const { dom } = env;
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMarkdownScrollProgress } =
      await import('../../src/hooks/useMarkdownScrollProgress.ts');

    const scrollRegistrations: Array<{ target: unknown; type: string }> = [];
    const eventTargetPrototype = dom.window.EventTarget.prototype;
    const originalAddEventListener = eventTargetPrototype.addEventListener;
    eventTargetPrototype.addEventListener = function (
      this: EventTarget,
      type: string,
      listener: any,
      options?: any,
    ) {
      scrollRegistrations.push({ target: this, type });
      return originalAddEventListener.call(this, type, listener, options);
    };

    const containerRef: { current: HTMLElement | null } = { current: null };
    const contentRef: { current: HTMLElement | null } = { current: null };
    const callbackCalls: string[] = [];

    const Harness = ({ tag }: { tag: string }) => {
      useMarkdownScrollProgress({
        containerRef,
        contentRef,
        onScrollProgress: () => callbackCalls.push(`progress:${tag}`),
        persistProgress: (_progress: number, location?: string) =>
          callbackCalls.push(`persist:${tag}:${location}`),
        onActiveHeadingChange: () => callbackCalls.push(`active:${tag}`),
        contentVersion: 'v1',
      });
      return React.createElement(
        'div',
        {
          ref: (el: HTMLElement | null) => {
            containerRef.current = el;
          },
        },
        React.createElement('div', {
          ref: (el: HTMLElement | null) => {
            contentRef.current = el;
          },
        }),
      );
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));
    await act(async () => {
      root.render(React.createElement(Harness, { tag: 'first' }));
    });

    const el = containerRef.current!;
    const scrollBindings = () =>
      scrollRegistrations.filter(entry => entry.type === 'scroll' && entry.target === el).length;
    assert.equal(scrollBindings(), 1, '挂载时只应绑定一次 scroll 监听');

    // 模拟进度落库后 Context 值重建传入的新回调身份（每次渲染都是新函数）
    await act(async () => {
      root.render(React.createElement(Harness, { tag: 'second' }));
    });
    await act(async () => {
      root.render(React.createElement(Harness, { tag: 'third' }));
    });
    assert.equal(scrollBindings(), 1, '回调身份变化不得解绑/重绑 scroll 监听');

    const originalRequestAnimationFrame = (globalThis as any).requestAnimationFrame;
    (globalThis as any).requestAnimationFrame = (cb: (time: number) => void) =>
      setTimeout(() => cb(0), 0);
    Object.defineProperty(el, 'clientHeight', { value: 100, configurable: true });
    Object.defineProperty(el, 'scrollHeight', { value: 600, configurable: true });
    el.scrollTop = 300;
    await act(async () => {
      el.dispatchEvent(new dom.window.Event('scroll'));
    });
    await env.advanceTime(80);
    (globalThis as any).requestAnimationFrame = originalRequestAnimationFrame;

    assert.ok(
      callbackCalls.includes('persist:third:60.00'),
      `监听必须调用最新回调（实际调用：${JSON.stringify(callbackCalls)}）`,
    );
    assert.ok(callbackCalls.includes('progress:third'), 'onScrollProgress 必须使用最新回调');

    await act(async () => {
      root.unmount();
    });
  } finally {
    env.restore();
  }
});

test('[B-31] 初始滚动恢复等待 document.fonts.ready 后再落到保存百分比', async () => {
  const env = await setupJsdomEnv();
  const { dom } = env;
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMarkdownScrollProgress } =
      await import('../../src/hooks/useMarkdownScrollProgress.ts');

    // 模拟 font-display:swap 尚未完成：恢复定时器触发后必须挂起等待。
    let releaseFonts!: () => void;
    const fontsReady = new Promise<void>(resolve => {
      releaseFonts = resolve;
    });
    Object.defineProperty(dom.window.document, 'fonts', {
      value: { ready: fontsReady },
      configurable: true,
    });

    const containerRef: { current: HTMLElement | null } = { current: null };
    const contentRef: { current: HTMLElement | null } = { current: null };

    const Harness = () => {
      useMarkdownScrollProgress({
        containerRef,
        contentRef,
        onScrollProgress: () => {},
        persistProgress: () => {},
        onActiveHeadingChange: () => {},
        initialScrollPosition: '80',
        contentVersion: 'v1',
      });
      return React.createElement('div', {
        ref: (el: HTMLElement | null) => {
          containerRef.current = el;
        },
      });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const el = containerRef.current!;
    Object.defineProperty(el, 'clientHeight', { value: 100, configurable: true });
    Object.defineProperty(el, 'scrollHeight', { value: 1100, configurable: true });

    await env.advanceTime(180);
    assert.equal(el.scrollTop, 0, 'document.fonts.ready 未完成时不得恢复（避免 swap 后错位）');

    await act(async () => {
      releaseFonts();
      await fontsReady;
    });
    await env.advanceTime(0);
    assert.equal(el.scrollTop, 800, '字体就绪后必须恢复到保存的 80%');

    await act(async () => {
      root.unmount();
    });
  } finally {
    env.restore();
  }
});

test('B-47 可控 rAF：整数节流进度、两位小数持久化、ScrollSpy 与卸载取消 rAF', async () => {
  const env = await setupJsdomEnv();
  const { dom } = env;
  try {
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

    // jsdom 默认 offsetParent=null、getBoundingClientRect 全 0，标题缓存会为空。
    // 渲染前覆写标题几何，缓存才能收录两个标题供 ScrollSpy 判定。
    const headingTops: Record<string, number> = { 'heading-1': 100, 'heading-2': 700 };
    Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetParent', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains('reader-heading') ? dom.window.document.body : null;
      },
    });
    Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains('reader-heading') ? 200 : 0;
      },
    });
    Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains('reader-heading') ? 40 : 0;
      },
    });
    dom.window.Element.prototype.getBoundingClientRect = function (this: Element): DOMRect {
      const top = headingTops[(this as HTMLElement).id] ?? 0;
      return {
        top,
        left: 0,
        right: 200,
        bottom: top + 40,
        width: 200,
        height: 40,
        x: 0,
        y: top,
        toJSON: () => ({}),
      } as DOMRect;
    };

    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMarkdownScrollProgress } =
      await import('../../src/hooks/useMarkdownScrollProgress.ts');

    const containerRef: { current: HTMLElement | null } = { current: null };
    const contentRef: { current: HTMLElement | null } = { current: null };
    const progressCalls: number[] = [];
    const persistCalls: Array<{ progress: number; location?: string }> = [];
    const activeHeadingCalls: string[] = [];

    const Harness = () => {
      useMarkdownScrollProgress({
        containerRef,
        contentRef,
        onScrollProgress: progress => progressCalls.push(progress),
        persistProgress: (progress, location) => persistCalls.push({ progress, location }),
        onActiveHeadingChange: headingId => activeHeadingCalls.push(headingId),
        contentVersion: 'v1',
      });
      return React.createElement(
        'div',
        {
          ref: (el: HTMLElement | null) => {
            containerRef.current = el;
          },
        },
        React.createElement(
          'div',
          {
            ref: (el: HTMLElement | null) => {
              contentRef.current = el;
            },
          },
          React.createElement('h2', { id: 'heading-1', className: 'reader-heading' }, 'One'),
          React.createElement('h2', { id: 'heading-2', className: 'reader-heading' }, 'Two'),
        ),
      );
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const el = containerRef.current!;
    Object.defineProperty(el, 'clientHeight', { value: 100, configurable: true });
    Object.defineProperty(el, 'scrollHeight', { value: 1100, configurable: true });
    const scrollTo = (top: number) => {
      el.scrollTop = top;
      el.dispatchEvent(new dom.window.Event('scroll'));
      flushRaf();
    };

    // 10%：首次触发进度回调（整数档 10）。
    scrollTo(100);
    // 同一帧内的两次滚动只允许一个 rAF；该帧结束时进度 10.3%（整数仍为 10）。
    el.scrollTop = 102;
    el.dispatchEvent(new dom.window.Event('scroll'));
    el.scrollTop = 103;
    el.dispatchEvent(new dom.window.Event('scroll'));
    flushRaf();
    // 10.4% 仍落在同一整数档，进度回调不再触发，但持久化每次 rAF 都执行。
    scrollTo(104);
    // 65%：整数档变化，进度回调再次触发；标题 2 越过 120px 阈值线。
    scrollTo(650);

    assert.deepEqual(progressCalls, [10, 65], '进度通知必须按整数百分比节流');
    assert.deepEqual(
      persistCalls.map(call => call.location),
      ['10.00', '10.30', '10.40', '65.00'],
      '持久化必须每次 rAF 执行并保留两位小数',
    );
    assert.deepEqual(
      persistCalls.map(call => call.progress.toFixed(2)),
      ['10.00', '10.30', '10.40', '65.00'],
      '持久化的进度值必须与两位小数位置一致',
    );
    assert.deepEqual(
      activeHeadingCalls,
      ['heading-1', 'heading-2'],
      'ScrollSpy 必须基于标题缓存触发激活标题变化',
    );

    // 卸载时必须取消待执行的 rAF。
    el.scrollTop = 200;
    el.dispatchEvent(new dom.window.Event('scroll'));
    assert.equal(rafQueue.length, 1, '滚动事件必须恰好调度一个待执行 rAF');
    await act(async () => {
      root.unmount();
    });
    assert.equal(rafQueue.length, 0, '卸载必须取消待执行的 rAF');
  } finally {
    env.restore();
  }
});
