import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { createClockedTest } from '../helpers/async.ts';
const { test, clock } = createClockedTest();
import { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { useMermaidHydration } from '../../src/hooks/useMermaidHydration.ts';
import {
  clearMermaidCache,
  getCachedMermaidSvg,
  MERMAID_DEFAULT_CALLER_TIMEOUT_MS,
  renderMermaidSvgSafe,
} from '../../src/services/mermaidService.ts';
import { installDomGlobals } from '../helpers/jsdom.ts';
import { createPurifier } from '../../src/utils/sanitizeFactory.ts';

import type { MermaidLook } from '@/schemas/reader';

type MermaidTheme = 'paper' | 'sepia' | 'dark';

interface RenderSettings {
  enableMermaid: boolean;
  theme: string;
  contentVersion?: string;
  mermaidLook?: MermaidLook;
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
  // Give the shared sanitizer a durable document before per-test windows are closed.
  createPurifier();
  const domHandle = await installDomGlobals({});
  const dom = domHandle.dom;

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;

  let settings: RenderSettings = {
    enableMermaid: options.enableMermaid,
    theme: options.theme ?? 'paper',
  };

  let contentEl: HTMLElement | null = null;
  let hydrate: (() => Promise<void>) | null = null;
  const Harness = () => {
    const ref = React.useRef<HTMLElement | null>(null);
    const hydration = useMermaidHydration({
      contentRef: ref,
      settings,
      contentVersion: settings.contentVersion,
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
  const root = trackReactRoot(createRoot(container));
  await act(async () => {
    root.render(React.createElement(Harness));
  });

  let unmounted = false;
  return {
    contentEl: contentEl as unknown as HTMLElement,
    rerender: async (next: RenderSettings) => {
      settings = next;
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
      // Restore globals after unmount so pending cleanup still has its document.
      domHandle.restore();
    },
  };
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
  look: MermaidLook;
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
 * mermaidService resolves its default
 * renderFn at call time as `mermaid.render(id, code)`, so replacing that method
 * on mermaid's default export makes the global serialized queue hand back a
 * manually settled promise per request. Read its scoped configuration at dispatch.
 */
async function installControllableMermaidRender(): Promise<MermaidRenderSeam> {
  const { default: mermaid } = await import('mermaid');
  const mermaidObj: { render: MermaidRenderFn } = mermaid;
  const originalRender = mermaidObj.render;
  const calls: PendingMermaidRenderCall[] = [];

  mermaidObj.render = (id: string, code: string) => {
    const config = mermaid.mermaidAPI.getConfig();
    const background = config.themeVariables?.background;
    const theme = config.themeVariables?.darkMode
      ? 'dark'
      : background === '#efe6d0'
        ? 'sepia'
        : 'paper';
    const look = config.look === 'handDrawn' ? 'handDrawn' : 'classic';
    const result = createDeferred<{ svg: string }>();
    calls.push({ id, code, theme, look, result });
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
      await clock.advance(0);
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
    await clock.advance(15);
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

test('Mermaid 新正文版本在绘制前水合，搜索文本节点变动不触发全量扫描', async () => {
  const harness = await renderMermaidHarness({ enableMermaid: false, theme: 'paper' });
  try {
    const container = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(container);
    await clock.advance(120);
    assert.equal(container.getAttribute('data-mermaid-rendered'), 'false');

    await harness.rerender({ enableMermaid: false, theme: 'paper', contentVersion: 'chapter-1' });
    assert.equal(container.getAttribute('data-mermaid-rendered'), 'disabled');
    const body = container.querySelector('.lumi-mermaid-body');
    assert.ok(body);
    const disabledPlaceholder = body.firstElementChild;
    const paragraph = harness.contentEl.ownerDocument.createElement('p');
    paragraph.textContent = '搜索正文';
    harness.contentEl.appendChild(paragraph);
    await harness.rerender({ enableMermaid: false, theme: 'paper', contentVersion: 'chapter-1' });
    await clock.advance(120);
    assert.equal(body.firstElementChild, disabledPlaceholder);
  } finally {
    await harness.cleanup();
  }
});

test('Mermaid 折叠阈值取 SVG 的实际高度，超过 560px 才标记大图', async t => {
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'paper' });
  clearMermaidCache();
  try {
    const doc = harness.contentEl.ownerDocument;
    const view = doc.defaultView!;
    t.mock.method(view.SVGElement.prototype, 'getBoundingClientRect', function (this: SVGElement) {
      return new view.DOMRect(
        0,
        0,
        300,
        Number(this.closest<HTMLElement>('.lumi-mermaid-container')?.dataset.testHeight),
      );
    });
    const cards = [560, 561].map(height => {
      const card = buildMermaidContainer(doc);
      card.dataset.testHeight = String(height);
      harness.contentEl.appendChild(card);
      return card;
    });
    const code = 'graph TD; A-->B';
    await renderMermaidSvgSafe(code, 'paper', {
      renderFn: async () => ({ svg: '<svg width="300" height="800"><text>A</text></svg>' }),
    });
    await harness.hydrateMermaidContainers();
    assert.equal(cards[0].hasAttribute('data-mermaid-large'), false);
    assert.equal(cards[1].hasAttribute('data-mermaid-large'), true);
    assert.equal(
      cards[1].querySelector('.lumi-mermaid-expand-btn')?.getAttribute('aria-expanded'),
      'false',
    );
  } finally {
    clearMermaidCache();
    await harness.cleanup();
  }
});

test('Mermaid 正文未变时保留渲染中的请求与已水合 SVG 实例', async () => {
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'paper' });
  const seam = await installControllableMermaidRender();
  clearMermaidCache();
  try {
    const container = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(container);
    await harness.rerender({ enableMermaid: true, theme: 'paper', contentVersion: 'chapter-1' });
    const call = await waitForRenderCall(seam.calls, 'paper');
    const renderId = container.getAttribute('data-mermaid-render-id');
    for (let update = 0; update < 3; update++) {
      const mark = harness.contentEl.ownerDocument.createElement('mark');
      mark.textContent = '搜索命中';
      harness.contentEl.appendChild(mark);
      await harness.rerender({ enableMermaid: true, theme: 'paper', contentVersion: 'chapter-1' });
      mark.remove();
    }
    assert.equal(container.getAttribute('data-mermaid-render-id'), renderId);
    assert.equal(seam.calls.length, 1);
    call.result.resolve({ svg: svgForTheme('paper') });
    await waitFor(
      () => container.getAttribute('data-mermaid-rendered') === 'rendered',
      'the original render to paint',
    );
    const svg = container.querySelector('[data-lumi-diagram] svg');
    assert.ok(svg);
    await harness.rerender({ enableMermaid: true, theme: 'paper', contentVersion: 'chapter-1' });
    await harness.hydrateMermaidContainers();
    assert.equal(container.querySelector('[data-lumi-diagram] svg'), svg);
    assert.equal(seam.calls.length, 1);
  } finally {
    await seam.restore();
    clearMermaidCache();
    await harness.cleanup();
  }
});
test('渲染中切换主题后最终 SVG 为新主题', async () => {
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'paper' });
  const seam = await installControllableMermaidRender();
  clearMermaidCache();

  try {
    const container = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(container);

    await harness.hydrateMermaidContainers();
    // Let the original request enter the serialized renderer before switching themes.
    await clock.advance(20);

    const lightCall = await waitForRenderCall(seam.calls, 'paper');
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
    lightCall.result.resolve({ svg: svgForTheme('paper') });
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

test('渲染中禁用后不出现 SVG', async () => {
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'paper' });
  const seam = await installControllableMermaidRender();
  clearMermaidCache();

  try {
    const container = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(container);

    await harness.hydrateMermaidContainers();
    await clock.advance(20);

    const lightCall = await waitForRenderCall(seam.calls, 'paper');

    await harness.rerender({ enableMermaid: false, theme: 'paper' });
    assert.equal(
      container.getAttribute('data-mermaid-rendered'),
      'disabled',
      'disabling mermaid must replace the loading placeholder immediately',
    );

    // 禁用之后旧渲染才结算：结果必须被丢弃，不得把 SVG 写回禁用占位。
    lightCall.result.resolve({ svg: svgForTheme('paper') });
    await clock.advance(150);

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

test('渲染 loading 占位后成功注入 SVG wrapper', async () => {
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'paper' });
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

    const lightCall = await waitForRenderCall(seam.calls, 'paper');
    lightCall.result.resolve({ svg: svgForTheme('paper') });
    await waitFor(
      () => container.getAttribute('data-mermaid-rendered') === 'rendered',
      'the light render to paint the container',
    );

    const wrapper = body.querySelector<HTMLElement>('[data-lumi-diagram].mermaid-svg-container');
    assert.ok(wrapper, 'success must inject a [data-lumi-diagram].mermaid-svg-container wrapper');
    const svg = wrapper.querySelector('svg');
    assert.ok(svg, 'the wrapper must contain the rendered SVG');
    assert.match(svg.textContent ?? '', /THEME_LIGHT_MARKER/);
    assert.equal(container.getAttribute('data-mermaid-theme'), 'paper');
  } finally {
    await seam.restore();
    clearMermaidCache();
    await harness.cleanup();
  }
});

test('渲染失败注入错误占位与 .lumi-mermaid-retry-btn', async () => {
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'paper' });
  const seam = await installControllableMermaidRender();
  clearMermaidCache();

  try {
    const container = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(container);

    await harness.hydrateMermaidContainers();

    const call = await waitForRenderCall(seam.calls, 'paper');
    assert.equal(call.code, 'graph TD; A-->B');
    call.result.reject(new Error('bad syntax'));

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

test('已 rendered 后切换主题会重新渲染为新主题', async () => {
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'paper' });
  const seam = await installControllableMermaidRender();
  clearMermaidCache();

  try {
    const container = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(container);

    await harness.hydrateMermaidContainers();
    const lightCall = await waitForRenderCall(seam.calls, 'paper');
    lightCall.result.resolve({ svg: svgForTheme('paper') });
    await waitFor(
      () => container.getAttribute('data-mermaid-rendered') === 'rendered',
      'the light render to paint the container',
    );

    const body = container.querySelector<HTMLElement>('.lumi-mermaid-body');
    assert.ok(body, 'rendered container must keep its body element');
    assert.match(body.textContent ?? '', /THEME_LIGHT_MARKER/);
    assert.equal(container.getAttribute('data-mermaid-theme'), 'paper');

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

test('onLateSettled 迟到成功恢复当前超时错误卡片', async t => {
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'paper' });
  const seam = await installControllableMermaidRender();
  clearMermaidCache();

  const timeouts = captureMermaidTimeouts(t);

  try {
    const container = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(container);

    await harness.hydrateMermaidContainers();

    // 底层渲染仍 pending，手动触发真实服务的调用方超时。
    const lightCall = await waitForRenderCall(seam.calls, 'paper');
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
    lightCall.result.resolve({ svg: svgForTheme('paper') });
    await waitFor(
      () => getCachedMermaidSvg('graph TD; A-->B', 'paper') !== null,
      'the late settlement to write its SVG into the cache',
    );

    assert.equal(
      container.getAttribute('data-mermaid-rendered'),
      'rendered',
      'a late success must replace its own timeout fallback',
    );
    assert.equal(container.getAttribute('data-mermaid-theme'), 'paper');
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
  test(`超时后${supersession}不会被旧 onLateSettled 覆盖`, async t => {
    const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'paper' });
    const seam = await installControllableMermaidRender();
    const timeouts = captureMermaidTimeouts(t);
    clearMermaidCache();
    try {
      const container = buildMermaidContainer(harness.contentEl.ownerDocument);
      harness.contentEl.appendChild(container);
      await harness.hydrateMermaidContainers();
      const oldCall = await waitForRenderCall(seam.calls, 'paper');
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
        await harness.rerender({ enableMermaid: true, theme: 'paper' });
      } else if (supersession === '禁用') {
        await harness.rerender({ enableMermaid: false, theme: 'paper' });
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
      oldCall.result.resolve({ svg: svgForTheme('paper') });
      await waitFor(
        () => getCachedMermaidSvg('graph TD; A-->B', 'paper') !== null,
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

test('Mermaid 主题与 look 分别水合，返回已缓存组合时同步恢复', async () => {
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'paper' });
  const seam = await installControllableMermaidRender();
  clearMermaidCache();
  try {
    const container = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(container);
    const render = async (theme: MermaidTheme, look: MermaidLook, marker: string) => {
      await harness.rerender({ enableMermaid: true, theme, mermaidLook: look });
      await harness.hydrateMermaidContainers();
      await waitFor(
        () => seam.calls.at(-1)?.theme === theme && seam.calls.at(-1)?.look === look,
        marker,
      );
      seam.calls.at(-1)!.result.resolve({ svg: `<svg><text>${marker}</text></svg>` });
      await waitFor(() => container.dataset.mermaidRendered === 'rendered', marker);
      assert.equal(container.dataset.mermaidTheme, theme);
      assert.equal(container.dataset.mermaidLook, look);
      assert.equal(container.querySelector('svg text')?.textContent, marker);
    };

    await render('paper', 'classic', 'PAPER');
    await render('sepia', 'classic', 'SEPIA');
    await render('sepia', 'handDrawn', 'SEPIA SKETCH');
    await harness.rerender({ enableMermaid: true, theme: 'paper', mermaidLook: 'classic' });
    assert.equal(container.dataset.mermaidRendered, 'rendered');
    assert.equal(container.querySelector('svg text')?.textContent, 'PAPER');
    assert.equal(seam.calls.length, 3);
    const svg = container.querySelector('svg');
    await harness.rerender({ enableMermaid: true, theme: 'paper', mermaidLook: 'classic' });
    assert.equal(container.querySelector('svg'), svg);
  } finally {
    await seam.restore();
    clearMermaidCache();
    await harness.cleanup();
  }
});

test('视口外 Mermaid 容器延迟至 IntersectionObserver 相交才渲染', async () => {
  const observed: Element[] = [];
  let triggerIntersect!: (target: Element, isIntersecting: boolean) => void;
  class MockIntersectionObserver {
    private callback: IntersectionObserverCallback;
    constructor(callback: IntersectionObserverCallback) {
      this.callback = callback;
      triggerIntersect = (target, isIntersecting) => {
        this.callback(
          [{ target, isIntersecting } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver,
        );
      };
    }
    observe(target: Element) {
      observed.push(target);
    }
    unobserve() {}
    disconnect() {}
  }

  const prevIO = (globalThis as Record<string, unknown>).IntersectionObserver;
  (globalThis as Record<string, unknown>).IntersectionObserver = MockIntersectionObserver;
  const harness = await renderMermaidHarness({ enableMermaid: true, theme: 'paper' });
  const seam = await installControllableMermaidRender();
  clearMermaidCache();
  try {
    const container = buildMermaidContainer(harness.contentEl.ownerDocument);
    harness.contentEl.appendChild(container);

    await harness.rerender({ enableMermaid: true, theme: 'paper', contentVersion: 'lazy-1' });
    assert.equal(observed.includes(container), true, '容器必须注册到 IntersectionObserver');
    assert.equal(seam.calls.length, 0, '未进入视口前不得启动 Mermaid 渲染');
    assert.equal(container.getAttribute('data-mermaid-rendered'), 'false');

    // 非相交回调不触发渲染
    triggerIntersect(container, false);
    assert.equal(seam.calls.length, 0);

    // 进入视口后才水合渲染
    triggerIntersect(container, true);
    const call = await waitForRenderCall(seam.calls, 'paper');
    call.result.resolve({ svg: svgForTheme('paper') });
    await waitFor(
      () => container.getAttribute('data-mermaid-rendered') === 'rendered',
      'lazy diagram to render after intersection',
    );
    assert.ok(container.querySelector('[data-lumi-diagram] svg'));
  } finally {
    await seam.restore();
    clearMermaidCache();
    await harness.cleanup();
    if (prevIO === undefined) delete (globalThis as Record<string, unknown>).IntersectionObserver;
    else (globalThis as Record<string, unknown>).IntersectionObserver = prevIO;
  }
});
