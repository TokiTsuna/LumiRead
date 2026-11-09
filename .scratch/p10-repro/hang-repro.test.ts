// Local repro: minimal shape of the old MermaidModal test tail (single act with
// sleep, then a failing assertion). Used to locate the process hang. Not registered.
import test from 'node:test';
import assert from 'node:assert/strict';

const t0 = performance.now();
const log = (label: string): void => {
  console.log(`[step] ${label}: ${Math.round(performance.now() - t0)}ms`);
};

process.on('uncaughtException', err => {
  console.log('[uncaught]', (err as Error).message);
});
process.on('unhandledRejection', err => {
  console.log('[unhandledRejection]', String(err));
});

test('[repro] single act + failing assertion after close', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as any).requestAnimationFrame = () => 1;
  (globalThis as any).cancelAnimationFrame = () => {};
  log('jsdom ready');

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { MermaidModal } = await import('../../src/components/MermaidModal.tsx');
    log('modules ready');

    const trigger = dom.window.document.createElement('button');
    trigger.type = 'button';
    trigger.textContent = '放大图表';
    dom.window.document.body.appendChild(trigger);
    trigger.focus();

    let closeCalls = 0;
    const onClose = () => {
      closeCalls += 1;
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    const renderModal = (isOpen: boolean) => {
      root.render(
        React.createElement(MermaidModal, {
          isOpen,
          onClose,
          svgHtml: '<svg xmlns="http://www.w3.org/2000/svg"><text>图表</text></svg>',
          code: 'graph TD; A-->B',
        }),
      );
    };

    await act(async () => {
      renderModal(true);
    });
    log('open act done');
    const panel = container.querySelector('[role="dialog"]') as HTMLElement;
    assert.ok(panel);

    await act(async () => {
      panel.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    log('escape done, closeCalls=' + closeCalls);

    await act(async () => {
      renderModal(false);
      await new Promise(resolve => setTimeout(resolve, 200));
    });
    log('close act done; dialog present=' + String(container.querySelector('[role="dialog"]') !== null));

    // Intentionally failing assertion, exactly like the old test tail.
    assert.equal(container.querySelector('[role="dialog"]'), null, '关闭后对话框应被卸载');
  } finally {
    delete (globalThis as any).window;
    delete (globalThis as any).document;
    log('restored globals');
  }
});
