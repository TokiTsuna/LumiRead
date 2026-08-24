import test from 'node:test';
import assert from 'node:assert/strict';

test('useEpubScrollProgress resets initial-scroll state when switching to a new book with the same chapter index', async () => {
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
    for (const [key, value] of Object.entries(previousGlobals)) {
      if (value === undefined) {
        delete (globalThis as any)[key];
      } else {
        (globalThis as any)[key] = value;
      }
    }
  }
});
