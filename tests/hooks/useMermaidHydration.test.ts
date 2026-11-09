import test from 'node:test';
import assert from 'node:assert/strict';
import { useMermaidHydration } from '../../src/hooks/useMermaidHydration.ts';
import { clearMermaidCache, getCachedMermaidSvg } from '../../src/services/mermaidService.ts';

interface RicOptions {
  timeout?: number;
}

type MermaidTheme = 'light' | 'dark';

interface RenderSettings {
  enableMermaid: boolean;
  theme: string;
}

interface MermaidHarness {
  contentEl: HTMLElement;
  rerender: (next: RenderSettings) => Promise<void>;
  hydrateMermaidContainers: () => Promise<void>;
  unmount: () => Promise<void>;
  cleanup: () => Promise<void>;
}

interface MermaidHarnessOptions {
  enableMermaid: boolean;
  theme?: string;
  installRic?: (win: unknown, recorded: RicOptions[]) => void;
  ricRecorded?: RicOptions[];
}

function buildMermaidContainer(doc: Document): HTMLElement {
  const container = doc.createElement('div');
  container.className = 'lumi-mermaid-container';
  container.setAttribute('data-mermaid-code', encodeURIComponent('graph TD; A-->B'));
  container.setAttribute('data-mermaid-rendered', 'false');
  const body = doc.createElement('div');
  body.className = 'lumi-mermaid-body';
  container.appendChild(body);
  return container;
}

async function renderMermaidHarness(options: MermaidHarnessOptions): Promise<MermaidHarness> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);

  if (options.installRic) {
    options.installRic(dom.window, options.ricRecorded ?? []);
  }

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
  (globalThis as { MutationObserver: unknown }).MutationObserver = dom.window.MutationObserver;
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 1;
  (globalThis as { cancelAnimationFrame: unknown }).cancelAnimationFrame = () => {};

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;

  let settings: RenderSettings = {
    enableMermaid: options.enableMermaid,
    theme: options.theme ?? 'swiss-light',
  };

  let contentEl: HTMLElement | null = null;
  let hydrate: (() => Promise<void>) | null = null;
  const Harness = () => {
    const ref = React.useRef<HTMLElement | null>(null);
    const hydration = useMermaidHydration({
      contentRef: ref,
      settings: { enableMermaid: settings.enableMermaid, theme: settings.theme },
    });
    hydrate = hydration.hydrateMermaidContainers;
    return React.createElement('div', {
      ref: (el: HTMLElement | null) => {
        ref.current = el;
        contentEl = el;
      },
    });
  };

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(Harness));
  });

  let unmounted = false;
  return {
    contentEl: contentEl as unknown as HTMLElement,
    rerender: async (next: RenderSettings) => {
      settings = { enableMermaid: next.enableMermaid, theme: next.theme };
      await act(async () => {
        root.render(React.createElement(Harness));
      });
    },
    hydrateMermaidContainers: async () => {
      const run = hydrate;
      if (!run) throw new Error('useMermaidHydration is not mounted');
      await act(async () => {
        await run();
      });
    },
    unmount: async () => {
      if (unmounted) return;
      unmounted = true;
      await act(async () => {
        root.unmount();
      });
    },
    cleanup: async () => {
      if (!unmounted) {
        await act(async () => {
          root.unmount();
        });
        unmounted = true;
      }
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

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
  settled: boolean;
}

function createDeferred<T>(): Deferred<T> {
  let resolvePromise!: (value: T) => void;
  let rejectPromise!: (reason?: unknown) => void;
  const deferred: Deferred<T> = {
    promise: new Promise<T>((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    }),
    resolve: value => {
      deferred.settled = true;
      resolvePromise(value);
    },
    reject: reason => {
      deferred.settled = true;
      rejectPromise(reason);
    },
    settled: false,
  };
  return deferred;
}

type MermaidRenderFn = (id: string, code: string) => Promise<{ svg: string }>;

interface PendingMermaidRenderCall {
  id: string;
  code: string;
  theme: MermaidTheme;
  result: Deferred<{ svg: string }>;
}

interface MermaidRenderSeam {
  calls: PendingMermaidRenderCall[];
  restore: () => Promise<void>;
}

function svgForTheme(theme: MermaidTheme): string {
  const marker = theme === 'dark' ? 'THEME_DARK_MARKER' : 'THEME_LIGHT_MARKER';
  return `<svg xmlns="http://www.w3.org/2000/svg"><text>${marker}</text></svg>`;
}

/**
 * Deterministic render seam (B-19): mermaidService resolves its default
 * renderFn at call time as `mermaid.render(id, code)`, so replacing that method
 * on mermaid's default export makes the global serialized queue hand back a
 * manually settled promise per request. The theme pragma at the start of
 * `code` tells the fake which theme the request was enqueued for.
 */
async function installControllableMermaidRender(): Promise<MermaidRenderSeam> {
  const mermaidMod = (await import('mermaid')) as unknown as {
    default?: { render: MermaidRenderFn };
    render?: MermaidRenderFn;
  };
  const mermaidObj = (mermaidMod.default ?? mermaidMod) as { render: MermaidRenderFn };
  const originalRender = mermaidObj.render;
  const calls: PendingMermaidRenderCall[] = [];

  mermaidObj.render = (id: string, code: string) => {
    const theme: MermaidTheme = /"theme":\s*"dark"/.test(code) ? 'dark' : 'light';
    const result = createDeferred<{ svg: string }>();
    calls.push({ id, code, theme, result });
    return result.promise;
  };

  return {
    calls,
    restore: async () => {
      mermaidObj.render = originalRender;
      // Never strand the global mutex queue: settle anything still pending so
      // the next test starts from a drained queue.
      for (const call of calls) {
        if (!call.result.settled) {
          call.result.resolve({ svg: svgForTheme(call.theme) });
        }
      }
      await sleep(0);
    },
  };
}

async function waitFor(
  predicate: () => boolean,
  description: string,
  timeoutMs = 1000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(15);
  }
  throw new Error(`timed out waiting for ${description}`);
}

async function waitForRenderCall(
  calls: PendingMermaidRenderCall[],
  theme: MermaidTheme,
): Promise<PendingMermaidRenderCall> {
  await waitFor(
    () => calls.some(call => call.theme === theme),
    `a mermaid render call for the ${theme} theme`,
  );
  const call = calls.find(candidate => candidate.theme === theme);
  assert.ok(call, `a mermaid render call for the ${theme} theme must exist`);
  return call;
}

test('[复审-3] useMermaidHydration 的 requestIdleCallback 必须携带 timeout 兜底', async () => {
  const ricRecorded: RicOptions[] = [];
  const harness = await renderMermaidHarness({
    enableMermaid: false,
    ricRecorded,
    installRic: (win, recorded) => {
      const w = win as {
        requestIdleCallback: (cb: () => void, opts?: RicOptions) => number;
        cancelIdleCallback: (id: number) => void;
      };
      w.requestIdleCallback = (cb, opts) => {
        recorded.push(opts ?? {});
        // 立即触发回调本身，验证调度链路最终仍会执行扫描
        setTimeout(cb, 0);
        return 1;
      };
      w.cancelIdleCallback = () => {};
    },
  });

  try {
    // 模拟内容更新：MutationObserver 检测到新增 mermaid 容器 → scheduleScan
    const mermaidEl = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(mermaidEl);

    await sleep(120);

    assert.ok(ricRecorded.length > 0, 'mutation burst must schedule an idle scan');
    for (const opts of ricRecorded) {
      assert.ok(
        typeof opts.timeout === 'number' && opts.timeout > 0,
        `requestIdleCallback must receive a positive timeout fallback, got ${JSON.stringify(opts)}`,
      );
    }
    // 扫描最终执行：禁用态容器被水合为源码展示（data-mermaid-rendered=disabled）
    assert.equal(
      mermaidEl.getAttribute('data-mermaid-rendered'),
      'disabled',
      'idle scan must hydrate the newly added container',
    );
  } finally {
    await harness.cleanup();
  }
});

test('[复审-3] 无 requestIdleCallback 环境退化到 setTimeout 兜底扫描仍能水合', async () => {
  // JSDOM 默认不提供 requestIdleCallback → 退化分支必须兜底
  const harness = await renderMermaidHarness({ enableMermaid: false });

  try {
    const mermaidEl = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(mermaidEl);

    await sleep(120);

    assert.equal(
      mermaidEl.getAttribute('data-mermaid-rendered'),
      'disabled',
      'setTimeout fallback scan must hydrate the container when rIC is unavailable',
    );
  } finally {
    await harness.cleanup();
  }
});

test('[B-19] 渲染中切换主题后最终 SVG 为新主题', async () => {
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'swiss-light' });
  const seam = await installControllableMermaidRender();
  clearMermaidCache();

  try {
    const container = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(container);

    await harness.hydrateMermaidContainers();
    // 让 append 触发的 MutationObserver 去抖扫描在「同主题仍在渲染」状态下跑完
    //（它必须是 no-op，避免主题切换后又多入队一次）。
    await sleep(20);

    const lightCall = await waitForRenderCall(seam.calls, 'light');
    assert.equal(
      container.getAttribute('data-mermaid-rendered'),
      'loading',
      'light render must be in flight before the theme switch',
    );

    await harness.rerender({ enableMermaid: true, theme: 'dark' });
    assert.equal(
      container.getAttribute('data-mermaid-theme'),
      'dark',
      'theme change while loading must re-enqueue for the new theme',
    );

    // 全局串行队列：暗色请求排在未结算的亮色请求之后，先结算亮色让队列推进。
    lightCall.result.resolve({ svg: svgForTheme('light') });
    const darkCall = await waitForRenderCall(seam.calls, 'dark');

    darkCall.result.resolve({ svg: svgForTheme('dark') });
    await waitFor(
      () => container.getAttribute('data-mermaid-rendered') === 'rendered',
      'the dark render to paint the container',
    );

    const body = container.querySelector<HTMLElement>('.lumi-mermaid-body');
    assert.ok(body, 'container must keep its mermaid body element');
    assert.equal(container.getAttribute('data-mermaid-theme'), 'dark');
    assert.equal(container.getAttribute('data-mermaid-rendered'), 'rendered');
    assert.match(body.textContent ?? '', /THEME_DARK_MARKER/);
    assert.doesNotMatch(
      body.textContent ?? '',
      /THEME_LIGHT_MARKER/,
      'the stale light-theme SVG must never be painted',
    );
  } finally {
    await seam.restore();
    clearMermaidCache();
    await harness.cleanup();
  }
});

test('[B-19] 渲染中禁用后不出现 SVG', async () => {
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'swiss-light' });
  const seam = await installControllableMermaidRender();
  clearMermaidCache();

  try {
    const container = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(container);

    await harness.hydrateMermaidContainers();
    await sleep(20);

    const lightCall = await waitForRenderCall(seam.calls, 'light');

    await harness.rerender({ enableMermaid: false, theme: 'swiss-light' });
    assert.equal(
      container.getAttribute('data-mermaid-rendered'),
      'disabled',
      'disabling mermaid must replace the loading placeholder immediately',
    );

    // 禁用之后旧渲染才结算：结果必须被丢弃，不得把 SVG 写回禁用占位。
    lightCall.result.resolve({ svg: svgForTheme('light') });
    await sleep(150);

    const body = container.querySelector<HTMLElement>('.lumi-mermaid-body');
    assert.ok(body, 'disabled placeholder must keep the mermaid body element');
    assert.equal(body.querySelector('svg'), null, 'no SVG may appear once mermaid is disabled');
    assert.match(body.textContent ?? '', /Mermaid 图表已禁用/);
    assert.doesNotMatch(
      body.textContent ?? '',
      /THEME_LIGHT_MARKER/,
      'the stale light-theme SVG must never be painted',
    );
    assert.equal(container.getAttribute('data-mermaid-rendered'), 'disabled');
  } finally {
    await seam.restore();
    clearMermaidCache();
    await harness.cleanup();
  }
});

test('[C-42] 渲染 loading 占位后成功注入 SVG wrapper', async () => {
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'light' });
  const seam = await installControllableMermaidRender();
  clearMermaidCache();

  try {
    const container = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(container);

    // hydrateMermaidContainers() 只负责同步写入 loading 占位与入队，不会等待渲染
    // 结算；因此 await 之后占位已注入，而 seam 控制的渲染仍处于 pending。
    await harness.hydrateMermaidContainers();

    const body = container.querySelector<HTMLElement>('.lumi-mermaid-body');
    assert.ok(body, 'mermaid container must keep its body element');
    assert.equal(container.getAttribute('data-mermaid-rendered'), 'loading');
    assert.match(body.textContent ?? '', /RENDERING DIAGRAM\.\.\./);
    assert.equal(
      body.querySelector('svg'),
      null,
      'no SVG may be painted before the render settles',
    );

    const lightCall = await waitForRenderCall(seam.calls, 'light');
    lightCall.result.resolve({ svg: svgForTheme('light') });
    await waitFor(
      () => container.getAttribute('data-mermaid-rendered') === 'rendered',
      'the light render to paint the container',
    );

    const wrapper = body.querySelector<HTMLElement>('[data-lumi-diagram].mermaid-svg-container');
    assert.ok(wrapper, 'success must inject a [data-lumi-diagram].mermaid-svg-container wrapper');
    const svg = wrapper.querySelector('svg');
    assert.ok(svg, 'the wrapper must contain the rendered SVG');
    assert.match(svg.textContent ?? '', /THEME_LIGHT_MARKER/);
    assert.equal(container.getAttribute('data-mermaid-theme'), 'light');
  } finally {
    await seam.restore();
    clearMermaidCache();
    await harness.cleanup();
  }
});

test('[C-42] 渲染失败注入错误占位与 .lumi-mermaid-retry-btn', async () => {
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'light' });
  const seam = await installControllableMermaidRender();
  clearMermaidCache();

  try {
    const container = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(container);

    await harness.hydrateMermaidContainers();

    // 首次渲染（带 theme pragma）失败后，mermaidService 会去掉 pragma 再回退渲染一次；
    // 回退也失败才会向 hook 返回 { success: false }。
    const pragmaCall = await waitForRenderCall(seam.calls, 'light');
    pragmaCall.result.reject(new Error('bad syntax'));
    await waitFor(() => seam.calls.length >= 2, 'the pragma-free fallback render call');
    const fallbackCall = seam.calls[1];
    assert.ok(fallbackCall, 'the fallback render call must be recorded');
    assert.doesNotMatch(
      fallbackCall.code,
      /%%\{init:/,
      'the fallback render must drop the theme pragma',
    );
    fallbackCall.result.reject(new Error('bad syntax'));

    await waitFor(
      () => container.getAttribute('data-mermaid-rendered') === 'error',
      'the error fallback to be painted',
    );

    const body = container.querySelector<HTMLElement>('.lumi-mermaid-body');
    assert.ok(body, 'error fallback must keep the mermaid body element');
    assert.match(body.textContent ?? '', /图表渲染异常/);
    assert.match(body.textContent ?? '', /bad syntax/);
    const retryBtn = body.querySelector<HTMLButtonElement>('button.lumi-mermaid-retry-btn');
    assert.ok(retryBtn, 'error fallback must expose the manual retry button');
    assert.equal(retryBtn.textContent?.trim(), '重试渲染');
    // 错误占位自身带告警图标 <svg>；这里断言的是没有注入图表 SVG wrapper。
    assert.equal(body.querySelector('[data-lumi-diagram]'), null, 'no diagram SVG may be painted');
    assert.doesNotMatch(body.innerHTML, /THEME_LIGHT_MARKER/);
  } finally {
    await seam.restore();
    clearMermaidCache();
    await harness.cleanup();
  }
});

test('[C-42] 已 rendered 后切换主题会重新渲染为新主题', async () => {
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'light' });
  const seam = await installControllableMermaidRender();
  clearMermaidCache();

  try {
    const container = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(container);

    await harness.hydrateMermaidContainers();
    const lightCall = await waitForRenderCall(seam.calls, 'light');
    lightCall.result.resolve({ svg: svgForTheme('light') });
    await waitFor(
      () => container.getAttribute('data-mermaid-rendered') === 'rendered',
      'the light render to paint the container',
    );

    const body = container.querySelector<HTMLElement>('.lumi-mermaid-body');
    assert.ok(body, 'rendered container must keep its body element');
    assert.match(body.textContent ?? '', /THEME_LIGHT_MARKER/);
    assert.equal(container.getAttribute('data-mermaid-theme'), 'light');

    // 成功渲染（而不是渲染中）之后切换主题：新主题缓存未命中，必须重新入队渲染。
    await harness.rerender({ enableMermaid: true, theme: 'dark' });
    const darkCall = await waitForRenderCall(seam.calls, 'dark');
    assert.equal(container.getAttribute('data-mermaid-rendered'), 'loading');
    assert.equal(container.getAttribute('data-mermaid-theme'), 'dark');

    darkCall.result.resolve({ svg: svgForTheme('dark') });
    await waitFor(
      () => container.getAttribute('data-mermaid-rendered') === 'rendered',
      'the dark render to paint the container',
    );

    assert.match(body.textContent ?? '', /THEME_DARK_MARKER/);
    assert.doesNotMatch(
      body.textContent ?? '',
      /THEME_LIGHT_MARKER/,
      'the stale light-theme SVG must not survive the theme switch',
    );
    assert.equal(container.getAttribute('data-mermaid-theme'), 'dark');
  } finally {
    await seam.restore();
    clearMermaidCache();
    await harness.cleanup();
  }
});

test('[C-42] onLateSettled 迟到成功不得覆盖已 error 的容器', async () => {
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'light' });
  const seam = await installControllableMermaidRender();
  clearMermaidCache();

  // 定时器缩短（不使用 mock timers）：本用例必须命中 mermaidService 真实的
  // 「调用方超时」分支（默认 15000ms）→ hook 收到 { success: false, error:
  // 'render timed out' } 并落错误占位，之后底层渲染才迟到成功走 onLateSettled。
  // t.mock.timers 与 React act / jsdom 调度会互相干扰，因此只把长延时
  // （>=1000ms）压到 15ms；waitFor 的 15ms 轮询与 observer 的 0ms 兜底扫描
  // 保持真实，避免假死。
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((fn: (...args: any[]) => void, ms?: number, ...args: any[]) =>
    realSetTimeout(
      fn,
      ms !== undefined && ms >= 1000 ? 15 : ms,
      ...args,
    )) as unknown as typeof setTimeout;

  try {
    const container = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(container);

    await harness.hydrateMermaidContainers();

    // 渲染仍 pending，但（被缩短的）调用方超时先落错误占位。
    const lightCall = await waitForRenderCall(seam.calls, 'light');
    assert.equal(
      lightCall.result.settled,
      false,
      'the underlying render must still be pending when the caller times out',
    );

    await waitFor(
      () => container.getAttribute('data-mermaid-rendered') === 'error',
      'the caller timeout to paint the error fallback',
    );

    const body = container.querySelector<HTMLElement>('.lumi-mermaid-body');
    assert.ok(body, 'error fallback must keep the mermaid body element');
    assert.match(body.textContent ?? '', /图表渲染异常/);
    assert.match(body.textContent ?? '', /render timed out/);
    assert.equal(body.querySelector('[data-lumi-diagram]'), null);

    // 迟到成功：mermaidService 的 onLateSettled 分支必须真的执行（迟到结果写入
    // 缓存是确定性信号，因为写缓存在调用 onLateSettled 之前），但 hook 里的
    // stale guard 必须丢弃它，容器保持 error。
    lightCall.result.resolve({ svg: svgForTheme('light') });
    await waitFor(
      () => getCachedMermaidSvg('graph TD; A-->B', 'light') !== null,
      'the late settlement to write its SVG into the cache',
    );

    assert.equal(
      container.getAttribute('data-mermaid-rendered'),
      'error',
      'a late success must never overwrite the error fallback',
    );
    assert.equal(container.getAttribute('data-mermaid-theme'), 'light');
    assert.match(body.textContent ?? '', /图表渲染异常/);
    assert.equal(body.querySelector('[data-lumi-diagram]'), null, 'no diagram SVG may be painted');
    assert.doesNotMatch(body.innerHTML, /THEME_LIGHT_MARKER/);
  } finally {
    globalThis.setTimeout = realSetTimeout;
    await seam.restore();
    clearMermaidCache();
    await harness.cleanup();
  }
});
