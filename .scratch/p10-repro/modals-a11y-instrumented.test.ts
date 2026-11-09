// Local repro copy of tests/components/modals.a11y.test.ts with step logs, to
// locate the infinite loop. Not registered. Delete after investigation.
import test from 'node:test';
import assert from 'node:assert/strict';

const t0 = performance.now();
const log = (label: string): void => {
  console.log(`[step] ${label}: ${Math.round(performance.now() - t0)}ms`);
};

interface JsdomHarness {
  dom: import('jsdom').JSDOM;
  restore: () => void;
}

async function setupJsdom(): Promise<JsdomHarness> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);

  const previousGlobals: Record<string, unknown> = {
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

  return {
    dom,
    restore: () => {
      for (const [key, value] of Object.entries(previousGlobals)) {
        if (value === undefined) {
          delete (globalThis as any)[key];
        } else {
          (globalThis as any)[key] = value;
        }
      }
    },
  };
}

function makeMockUi(settings: unknown): any {
  return {
    settings,
    updateSettings: async () => {},
    resetSettings: async () => {},
    cycleTheme: () => {},
    sidebarTab: 'toc',
    setSidebarTab: () => {},
    isSidebarOpen: true,
    setIsSidebarOpen: () => {},
    setSidebarOpen: () => {},
    isSettingsOpen: true,
    setIsSettingsOpen: () => {},
    setSettingsOpen: () => {},
    isHelpOpen: false,
    setIsHelpOpen: () => {},
    setHelpOpen: () => {},
    isFullscreen: false,
    setIsFullscreen: () => {},
    toggleFullscreen: () => {},
    textSelection: null,
    setTextSelection: () => {},
    searchFocusRequest: 0,
    requestSearchFocus: () => {},
    registerModal: () => () => {},
    isAnyModalOpen: true,
  };
}

function focusables(panel: Element): HTMLElement[] {
  return Array.from(
    panel.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
}

function dispatchTab(dom: import('jsdom').JSDOM, target: Element, shiftKey = false): void {
  target.dispatchEvent(
    new dom.window.KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey,
      bubbles: true,
      cancelable: true,
    }),
  );
}

test('[local] first test imports settings modal graph', async () => {
  log('test1 start');
  const { dom, restore } = await setupJsdom();
  log('test1 jsdom ready');
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { UIContext } = await import('../../src/contexts/UIContext.tsx');
    const { SettingsModal } = await import('../../src/components/SettingsModal.tsx');
    const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
    log('test1 modules ready');

    const trigger = dom.window.document.createElement('button');
    trigger.type = 'button';
    trigger.textContent = '打开设置';
    dom.window.document.body.appendChild(trigger);
    trigger.focus();

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    log('test1 before render act');
    await act(async () => {
      root.render(
        React.createElement(
          UIContext.Provider,
          { value: makeMockUi(DEFAULT_SETTINGS) },
          React.createElement(SettingsModal, { isOpen: true, onClose: () => {} }),
        ),
      );
    });
    log('test1 after render act');
    const panel = container.querySelector('[role="dialog"]');
    assert.ok(panel);
    const elements = focusables(panel);
    log('test1 focusables ' + elements.length);
    await act(async () => {
      root.unmount();
    });
    log('test1 unmounted');
    assert.equal(dom.window.document.activeElement, trigger);
  } finally {
    restore();
    log('test1 restored');
  }
});

test('[local] mermaid modal flows', async () => {
  log('test2 start');
  const { dom, restore } = await setupJsdom();
  log('test2 jsdom ready');
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    log('test2 before import MermaidModal');
    const { MermaidModal } = await import('../../src/components/MermaidModal.tsx');
    log('test2 modules ready');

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

    log('test2 before render act');
    await act(async () => {
      renderModal(true);
    });
    log('test2 after render act');

    const panel = container.querySelector('[role="dialog"]') as HTMLElement;
    assert.ok(panel);
    assert.equal(dom.window.document.activeElement, panel);
    log('test2 initial focus ok');

    const elements = focusables(panel);
    const first = elements[0];
    const last = elements[elements.length - 1];
    last.focus();
    log('test2 before tab act');
    await act(async () => {
      dispatchTab(dom, last);
    });
    log('test2 tab wrapped=' + String(dom.window.document.activeElement === first));

    first.focus();
    await act(async () => {
      dispatchTab(dom, first, true);
    });
    log('test2 shift-tab wrapped=' + String(dom.window.document.activeElement === last));

    await act(async () => {
      panel.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    log('test2 escape closeCalls=' + closeCalls);

    log('test2 before close act');
    await act(async () => {
      renderModal(false);
      await new Promise(resolve => setTimeout(resolve, 200));
    });
    log(
      'test2 after close act; dialog present=' +
        String(container.querySelector('[role="dialog"]') !== null) +
        ' focusRestored=' +
        String(dom.window.document.activeElement === trigger),
    );

    await act(async () => {
      root.unmount();
    });
    log('test2 unmounted');
  } finally {
    restore();
    log('test2 restored');
  }
});
