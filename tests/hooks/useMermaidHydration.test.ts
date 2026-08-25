import test from 'node:test';
import assert from 'node:assert/strict';

interface RicOptions {
  timeout?: number;
}

interface MermaidHarness {
  contentEl: HTMLElement;
  unmount: () => Promise<void>;
  cleanup: () => Promise<void>;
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

async function renderMermaidHarness(options: {
  enableMermaid: boolean;
  installRic?: (win: unknown, recorded: RicOptions[]) => void;
  ricRecorded?: RicOptions[];
}): Promise<MermaidHarness> {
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

  let contentEl: HTMLElement | null = null;
  const Harness = () => {
    const ref = React.useRef<HTMLElement | null>(null);
    useMermaidHydration({
      contentRef: ref,
      settings: { enableMermaid: options.enableMermaid, theme: 'swiss-light' },
    });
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
