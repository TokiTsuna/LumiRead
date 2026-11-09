// Local repro probe E: find which util.inspect option explodes on the live
// dialog element (assert.equal appears to hang inside its failure message).
import assert from 'node:assert/strict';

const t0 = performance.now();
const log = (label: string): void => {
  console.log(`[step] ${label}: ${Math.round(performance.now() - t0)}ms`);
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

const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = React;
const { MermaidModal } = await import('../../src/components/MermaidModal.tsx');
const { inspect } = await import('node:util');

const trigger = dom.window.document.createElement('button');
trigger.type = 'button';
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
const panel = container.querySelector('[role="dialog"]') as HTMLElement;
await act(async () => {
  panel.dispatchEvent(
    new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
  );
});
await act(async () => {
  renderModal(false);
  await new Promise(resolve => setTimeout(resolve, 200));
});
const dialog = container.querySelector('[role="dialog"]');
log('dialog present=' + String(dialog !== null) + ' closeCalls=' + closeCalls);

log('String(dialog)=' + String(dialog).length);
log('inspect default=' + inspect(dialog).length);
log('inspect depth Infinity=' + inspect(dialog, { depth: Infinity }).length);
const { inspect: insp } = { inspect };
log('before showHidden');
log('inspect showHidden=' + insp(dialog, { showHidden: true }).length);
log('before getters');
log('inspect getters=' + insp(dialog, { getters: true }).length);
log('assert next');
assert.equal(dialog, null, '关闭后对话框应被卸载');
log('done');
