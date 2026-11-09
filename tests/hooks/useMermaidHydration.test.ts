import test from 'node:test';
import assert from 'node:assert/strict';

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
  (globalThis as { IS_REACT_ACT_ENVIRONMENT: unknown }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 1;
  (globalThis as { cancelAnimationFrame: unknown }).cancelAnimationFrame = () => {};

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { useMermaidHydration } = await import('../../src/hooks/useMermaidHydration.ts');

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
  const { clearMermaidCache } = await import('../../src/services/mermaidService.ts');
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
  const { clearMermaidCache } = await import('../../src/services/mermaidService.ts');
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
