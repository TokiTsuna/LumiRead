import test from 'node:test';
import assert from 'node:assert/strict';

test('useMarkdownScrollProgress re-attempts initial scroll restore when content changes before the timer fires', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);

  const previousGlobals = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    HTMLElement: (globalThis as any).HTMLElement,
    Node: (globalThis as any).Node,
    MutationObserver: (globalThis as any).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
  };
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  const originalSetTimeout = globalThis.setTimeout;
  let restoreTimerScheduledCount = 0;

  try {
    (globalThis as any).setTimeout = (
      fn: (...args: any[]) => void,
      ms?: number,
      ...args: any[]
    ) => {
      if (ms === 100) {
        restoreTimerScheduledCount++;
      }
      return originalSetTimeout(fn as any, ms as any, ...args);
    };

    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMarkdownScrollProgress } =
      await import('../../src/hooks/useMarkdownScrollProgress.ts');

    const containerRef: { current: HTMLElement | null } = { current: null };
    const contentRef: { current: HTMLElement | null } = { current: null };
    let contentVersion = 'initial-html';

    const Harness = () => {
      useMarkdownScrollProgress({
        containerRef,
        contentRef,
        onScrollProgress: () => {},
        persistProgress: () => {},
        onActiveHeadingChange: () => {},
        initialScrollPosition: '50',
        contentVersion,
      });
      return React.createElement('div', {
        ref: (el: HTMLElement | null) => {
          containerRef.current = el;
        },
      });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const el = containerRef.current!;
    Object.defineProperty(el, 'clientHeight', { value: 100, configurable: true });
    Object.defineProperty(el, 'scrollHeight', { value: 600, configurable: true });
    assert.equal(restoreTimerScheduledCount, 1, 'initial content schedules one restore timer');

    // Simulate highlight/search injection changing the rendered content before
    // the first 100ms restore timer fires.
    contentVersion = 'after-highlight-injection';
    Object.defineProperty(el, 'scrollHeight', { value: 1000, configurable: true });

    await act(async () => {
      root.render(React.createElement(Harness));
    });

    assert.equal(
      restoreTimerScheduledCount,
      2,
      'content change before the timer fires must schedule a fresh restore attempt',
    );

    await new Promise(resolve => originalSetTimeout(resolve, 150));

    // The fresh attempt uses the updated scrollHeight: (1000 - 100) * 50% = 450.
    assert.equal(
      el.scrollTop,
      450,
      'restore should use the updated scrollHeight after content changes',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    (globalThis as any).setTimeout = originalSetTimeout;
    for (const [key, value] of Object.entries(previousGlobals)) {
      if (value === undefined) {
        delete (globalThis as any)[key];
      } else {
        (globalThis as any)[key] = value;
      }
    }
  }
});

interface JsdomEnv {
  dom: any;
  restore(): void;
  sleep(ms: number): Promise<void>;
}

/** 为单个用例安装 jsdom + React act 所需全局，返回恢复句柄。 */
async function setupJsdomEnv(): Promise<JsdomEnv> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);
  const keys = [
    'window',
    'document',
    'HTMLElement',
    'Node',
    'MutationObserver',
    'IS_REACT_ACT_ENVIRONMENT',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'ResizeObserver',
  ];
  const previous: Record<string, unknown> = {};
  for (const key of keys) previous[key] = (globalThis as any)[key];
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as any).requestAnimationFrame = (cb: (time: number) => void) =>
    setTimeout(() => cb(0), 0);
  (globalThis as any).cancelAnimationFrame = () => {};
  return {
    dom,
    sleep: (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
    restore: () => {
      for (const key of keys) {
        if (previous[key] === undefined) {
          delete (globalThis as any)[key];
        } else {
          (globalThis as any)[key] = previous[key];
        }
      }
    },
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
    const root = createRoot(container);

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
    await env.sleep(180);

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
        },
      });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const el = containerRef.current!;
    Object.defineProperty(el, 'clientHeight', { value: 100, configurable: true });
    Object.defineProperty(el, 'scrollHeight', { value: 1100, configurable: true });

    await env.sleep(180);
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
    callback: (entries: Array<{ contentRect: { width: number; height: number } }>) => void;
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
        React.createElement('div', {
          ref: (el: HTMLElement | null) => {
            contentRef.current = el;
          },
        }),
      );
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const contentEl = contentRef.current!;
    const originalQuerySelectorAll = contentEl.querySelectorAll.bind(contentEl);
    let headingCacheBuilds = 0;
    (contentEl as any).querySelectorAll = (selector: string) => {
      if (selector === '.reader-heading') headingCacheBuilds += 1;
      return originalQuerySelectorAll(selector);
    };

    const observer = MockResizeObserver.instances[0];
    assert.ok(observer, 'ResizeObserver must observe the content element');
    assert.equal(observer.observed[0], contentEl);

    const buildsAfterMount = headingCacheBuilds;
    // 一次突发：连续三次不同尺寸（折叠/字体/图片加载的典型时序）
    observer.callback([{ contentRect: { width: 500, height: 100 } }]);
    observer.callback([{ contentRect: { width: 500, height: 160 } }]);
    observer.callback([{ contentRect: { width: 500, height: 220 } }]);
    await env.sleep(220);
    assert.equal(
      headingCacheBuilds,
      buildsAfterMount + 1,
      '120ms 防抖窗口内的一次突发只允许重建一次标题位置缓存',
    );

    // 尺寸与上一次相同的通知直接跳过
    observer.callback([{ contentRect: { width: 500, height: 220 } }]);
    await env.sleep(220);
    assert.equal(
      headingCacheBuilds,
      buildsAfterMount + 1,
      'contentRect 宽高未变化的重复通知不得触发重建',
    );

    // 保留 contentVersion 主动重建路径
    contentVersion = 'after-content-change';
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    assert.equal(
      headingCacheBuilds,
      buildsAfterMount + 2,
      'contentVersion 变化必须立即重建标题位置缓存',
    );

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
    const root = createRoot(container);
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
    await env.sleep(80);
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

