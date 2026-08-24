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
