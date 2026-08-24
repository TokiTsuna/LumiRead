import test from 'node:test';
import assert from 'node:assert/strict';

test('useEpubNavigation clears a stale pendingAnchor when navigating cross-chapter without a hash', async () => {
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

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useEpubNavigation } = await import('../../src/hooks/useEpubNavigation.ts');

    const chapters = [
      { id: 'ch0', title: 'Ch0', href: 'OEBPS/ch0.xhtml', htmlContent: '<p>zero</p>', order: 0 },
      { id: 'ch1', title: 'Ch1', href: 'OEBPS/ch1.xhtml', htmlContent: '<p>one</p>', order: 1 },
    ];

    let changedTo: number | null = null;

    const Harness = () => {
      const containerRef = React.useRef<HTMLElement | null>(null);
      const contentRef = React.useRef<HTMLElement | null>(null);
      const [pendingAnchor, setPendingAnchor] = React.useState<string | null>('stale-anchor');

      useEpubNavigation({
        containerRef,
        contentRef,
        chapters,
        currentChapter: chapters[0],
        currentChapterIndex: 0,
        onChapterChange: index => {
          changedTo = index;
        },
        pendingAnchor,
        setPendingAnchor,
      });

      return React.createElement(
        'div',
        { ref: containerRef },
        React.createElement(
          'div',
          { ref: contentRef },
          React.createElement('a', { href: 'OEBPS/ch1.xhtml' }, 'next chapter'),
          React.createElement('span', { 'data-testid': 'anchor-state' }, pendingAnchor ?? 'NULL'),
        ),
      );
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const anchor = container.querySelector('a')!;
    await act(async () => {
      anchor.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    });

    assert.equal(changedTo, 1, 'cross-chapter navigation must fire onChapterChange');
    assert.equal(
      container.querySelector('[data-testid="anchor-state"]')!.textContent,
      'NULL',
      'stale pending anchor must be cleared when navigating without a hash',
    );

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

test('useEpubNavigation scrolls to an anchor whose id contains percent-escape-looking text only once', async () => {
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
  (globalThis as any).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as any).cancelAnimationFrame = (id: number) => clearTimeout(id);

  const originalScrollIntoView = dom.window.HTMLElement.prototype.scrollIntoView;
  const scrolledIds: string[] = [];
  dom.window.HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    scrolledIds.push(this.id);
  };

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useEpubNavigation } = await import('../../src/hooks/useEpubNavigation.ts');

    const chapters = [
      {
        id: 'ch0',
        title: 'Ch0',
        href: 'OEBPS/ch0.xhtml',
        htmlContent: '<div id="100%25">target</div>',
        order: 0,
      },
    ];

    const Harness = () => {
      const containerRef = React.useRef<HTMLElement | null>(null);
      const contentRef = React.useRef<HTMLElement | null>(null);
      const [pendingAnchor, setPendingAnchor] = React.useState<string | null>('100%25');

      useEpubNavigation({
        containerRef,
        contentRef,
        chapters,
        currentChapter: chapters[0],
        currentChapterIndex: 0,
        onChapterChange: () => {},
        pendingAnchor,
        setPendingAnchor,
      });

      return React.createElement(
        'div',
        { ref: containerRef },
        React.createElement('div', {
          ref: contentRef,
          dangerouslySetInnerHTML: { __html: chapters[0].htmlContent },
        }),
      );
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 30));
    });

    assert.deepEqual(scrolledIds, ['100%25'], 'anchor must be decoded exactly once');

    await act(async () => {
      root.unmount();
    });
  } finally {
    dom.window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    for (const [key, value] of Object.entries(previousGlobals)) {
      if (value === undefined) {
        delete (globalThis as any)[key];
      } else {
        (globalThis as any)[key] = value;
      }
    }
  }
});
