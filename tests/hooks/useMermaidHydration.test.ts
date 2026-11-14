import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { useMermaidHydration } from '../../src/hooks/useMermaidHydration.ts';
import {
  clearMermaidCache,
  getCachedMermaidSvg,
  MERMAID_DEFAULT_CALLER_TIMEOUT_MS,
} from '../../src/services/mermaidService.ts';
import { installDomGlobals } from '../helpers/jsdom.ts';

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
  // mermaidService 的模块级串行渲染队列会跨用例推进并读写 document；关闭旧 window
  // 会让后续用例的队列推进失效（实测）。此文件为 C-59 的有记录例外，不 close。
  const domHandle = await installDomGlobals({ closeWindow: false });
  const dom = domHandle.dom;

  if (options.installRic) {
    options.installRic(dom.window, options.ricRecorded ?? []);
  }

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
      // root.unmount 后统一恢复全局并 close window（C-59）。
      domHandle.restore();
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

function captureMermaidTimeouts(t: TestContext): Array<() => void> {
  const timeouts: Array<() => void> = [];
  const realSetTimeout = globalThis.setTimeout;
  t.mock.method(
    globalThis,
    'setTimeout',
    (callback: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      if (ms === MERMAID_DEFAULT_CALLER_TIMEOUT_MS) timeouts.push(() => callback(...args));
      return realSetTimeout(callback, ms, ...args);
    },
  );
  return timeouts;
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

test('[Fix 15/22] onLateSettled 迟到成功恢复当前超时错误卡片', async t => {
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'light' });
  const seam = await installControllableMermaidRender();
  clearMermaidCache();

  const timeouts = captureMermaidTimeouts(t);

  try {
    const container = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(container);

    await harness.hydrateMermaidContainers();

    // 底层渲染仍 pending，手动触发真实服务的调用方超时。
    const lightCall = await waitForRenderCall(seam.calls, 'light');
    assert.equal(timeouts.length, 2);
    timeouts[0]();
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
    // 缓存是确定性信号，因为写缓存在调用 onLateSettled 之前），hook 应用同轮
    // 结果恢复超时卡片。
    lightCall.result.resolve({ svg: svgForTheme('light') });
    await waitFor(
      () => getCachedMermaidSvg('graph TD; A-->B', 'light') !== null,
      'the late settlement to write its SVG into the cache',
    );

    assert.equal(
      container.getAttribute('data-mermaid-rendered'),
      'rendered',
      'a late success must replace its own timeout fallback',
    );
    assert.equal(container.getAttribute('data-mermaid-theme'), 'light');
    assert.ok(body.querySelector('[data-lumi-diagram] svg'));
    assert.match(body.textContent ?? '', /THEME_LIGHT_MARKER/);
    assert.equal(body.querySelector('.lumi-mermaid-retry-btn'), null);
  } finally {
    await seam.restore();
    clearMermaidCache();
    await harness.cleanup();
  }
});

for (const supersession of ['同主题重试', '主题往返', '禁用', '卸载'] as const) {
  test(`[Fix 15/22] 超时后${supersession}不会被旧 onLateSettled 覆盖`, async t => {
    const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'light' });
    const seam = await installControllableMermaidRender();
    const timeouts = captureMermaidTimeouts(t);
    clearMermaidCache();
    try {
      const container = buildMermaidContainer(harness.contentEl.ownerDocument);
      harness.contentEl.appendChild(container);
      await harness.hydrateMermaidContainers();
      const oldCall = await waitForRenderCall(seam.calls, 'light');
      assert.equal(timeouts.length, 2);
      timeouts[0]();
      await waitFor(
        () => container.getAttribute('data-mermaid-rendered') === 'error',
        'the caller timeout fallback',
      );
      const oldId = container.getAttribute('data-mermaid-render-id');
      assert.ok(oldId);

      if (supersession === '同主题重试') {
        container.setAttribute(
          'data-mermaid-code',
          encodeURIComponent('graph TD; Updated-->Retry'),
        );
        container.setAttribute('data-mermaid-rendered', 'false');
        await harness.hydrateMermaidContainers();
      } else if (supersession === '主题往返') {
        await harness.rerender({ enableMermaid: true, theme: 'dark' });
        await harness.rerender({ enableMermaid: true, theme: 'light' });
      } else if (supersession === '禁用') {
        await harness.rerender({ enableMermaid: false, theme: 'light' });
      } else {
        // 把容器移出 React root，验证卸载后仍连接 document 的旧 DOM 也不会被写回。
        container.ownerDocument.body.appendChild(container);
        await harness.unmount();
        assert.equal(container.isConnected, true);
      }
      if (supersession === '同主题重试' || supersession === '主题往返') {
        assert.notEqual(container.getAttribute('data-mermaid-render-id'), oldId);
      }

      // 旧源码晚到缓存不会命中新源码重试；主题往返则先阻塞在暗色请求。
      // 两条路径都能单独观察旧回调是否错误绘制 DOM。
      oldCall.result.resolve({ svg: svgForTheme('light') });
      await waitFor(
        () => getCachedMermaidSvg('graph TD; A-->B', 'light') !== null,
        'the old late render to settle',
      );
      const body = container.querySelector('.lumi-mermaid-body');
      assert.ok(body);
      assert.equal(body.querySelector('[data-lumi-diagram]'), null);
      assert.doesNotMatch(body.textContent ?? '', /THEME_LIGHT_MARKER/);
      if (supersession === '同主题重试') {
        await waitFor(() => seam.calls.length >= 2, 'the current retry to start');
        seam.calls[1].result.resolve({ svg: '<svg><text>CURRENT_RETRY</text></svg>' });
        await waitFor(
          () => container.getAttribute('data-mermaid-rendered') === 'rendered',
          'the current retry to paint',
        );
        assert.equal(
          body.querySelector('[data-lumi-diagram] svg text')?.textContent,
          'CURRENT_RETRY',
        );
      }
    } finally {
      await seam.restore();
      clearMermaidCache();
      await harness.cleanup();
    }
  });
}

test('C-59 mermaid：卸载后 MutationObserver 必须 disconnect，不留观察者', async () => {
  clearMermaidCache();
  const harness = await renderMermaidHarness({ enableMermaid: true });
  const observerCtor = (globalThis as unknown as { MutationObserver: typeof MutationObserver })
    .MutationObserver;
  const originalDisconnect = observerCtor.prototype.disconnect;
  let disconnects = 0;
  observerCtor.prototype.disconnect = function (this: MutationObserver): void {
    disconnects += 1;
    originalDisconnect.call(this);
  };
  try {
    harness.contentEl.appendChild(buildMermaidContainer(harness.contentEl.ownerDocument));
    await harness.unmount();
    assert.ok(disconnects >= 1, '卸载必须 disconnect hook 安装的 MutationObserver');
  } finally {
    observerCtor.prototype.disconnect = originalDisconnect;
    clearMermaidCache();
    await harness.cleanup();
  }
});
