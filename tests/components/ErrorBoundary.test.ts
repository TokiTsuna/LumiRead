import test from 'node:test';
import assert from 'node:assert/strict';

test('ErrorBoundary catches render errors and recovers via retry', async () => {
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

  const originalConsoleError = console.error;
  const capturedErrors: unknown[] = [];
  console.error = (...args: any[]) => {
    capturedErrors.push(args);
  };

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { ErrorBoundary } = await import('../../src/components/ErrorBoundary.tsx');

    let shouldThrow = true;
    const Flaky = () => {
      if (shouldThrow) {
        throw new Error('boom');
      }
      return React.createElement('div', null, 'recovered');
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(ErrorBoundary, null, React.createElement(Flaky)));
    });

    const doc = dom.window.document;
    assert.ok(doc.body.textContent?.includes('界面加载出错了'), 'fallback UI should be visible');
    assert.ok(doc.body.textContent?.includes('重试'), 'retry button should be visible');
    assert.ok(doc.body.textContent?.includes('重新加载'), 'reload button should be visible');
    assert.ok(capturedErrors.length > 0, 'componentDidCatch should log the error');

    shouldThrow = false;
    const retryButton = Array.from(doc.querySelectorAll('button')).find(
      button => button.textContent === '重试',
    );
    assert.ok(retryButton, 'retry button should exist');
    await act(async () => {
      retryButton!.click();
    });

    assert.ok(doc.body.textContent?.includes('recovered'), 'children should render after retry');

    await act(async () => {
      root.unmount();
    });
  } finally {
    console.error = originalConsoleError;
    for (const [key, value] of Object.entries(previousGlobals)) {
      if (value === undefined) {
        delete (globalThis as any)[key];
      } else {
        (globalThis as any)[key] = value;
      }
    }
  }
});
