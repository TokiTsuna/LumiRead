// Local repro probe (not a registered test): mirror the MermaidModal part of
// tests/components/modals.a11y.test.ts step by step with timings so the
// 160s stall can be attributed. Delete after investigation.
const t0 = performance.now();
const log = (label: string): void => {
  console.log(`[probe] ${label}: ${Math.round(performance.now() - t0)}ms`);
};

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
const onClose = (): void => {
  closeCalls += 1;
};

const container = dom.window.document.createElement('div');
dom.window.document.body.appendChild(container);
const root = createRoot(container);

const renderModal = (isOpen: boolean): void => {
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
log('rendered open');

const panel = container.querySelector('[role="dialog"]') as HTMLElement;
console.log('[probe] panel?', Boolean(panel), 'activeElement is panel?', dom.window.document.activeElement === panel);
log('panel assertions');

const focusables = Array.from(
  panel.querySelectorAll<HTMLElement>(
    'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
  ),
);
console.log('[probe] focusables:', focusables.length);
const first = focusables[0];
const last = focusables[focusables.length - 1];

last.focus();
await act(async () => {
  last.dispatchEvent(
    new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
  );
});
log(`tab wrap ok? ${dom.window.document.activeElement === first}`);

first.focus();
await act(async () => {
  first.dispatchEvent(
    new dom.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
  );
});
log(`shift+tab wrap ok? ${dom.window.document.activeElement === last}`);

await act(async () => {
  panel.dispatchEvent(
    new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
  );
});
log(`escape closeCalls=${closeCalls}`);

await act(async () => {
  renderModal(false);
  await new Promise(resolve => setTimeout(resolve, 200));
});
log(`closed; dialog present? ${container.querySelector('[role="dialog"]') !== null}; focus restored? ${dom.window.document.activeElement === trigger}`);

await act(async () => {
  root.unmount();
});
log('unmounted');
