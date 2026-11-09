// Local repro probe (not a registered test): investigate why usePresence's exit
// timer never unmounts MermaidModal in the a11y test. Delete after investigation.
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

const realSetTimeout = globalThis.setTimeout;
let timerCount = 0;
(globalThis as any).setTimeout = ((fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
  timerCount += 1;
  console.log(`[probe] setTimeout #${timerCount} ms=${String(ms)} stack=${new Error().stack?.split('\n')[2]?.trim()}`);
  return realSetTimeout(fn, ms, ...args);
}) as typeof setTimeout;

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

const onClose = (): void => {};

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
log(`rendered open; panel? ${container.querySelector('[role="dialog"]') !== null}`);

await act(async () => {
  renderModal(false);
  await new Promise(resolve => realSetTimeout(resolve, 200));
});
const panelAfter = container.querySelector('[role="dialog"]');
log(`after 200ms: panel? ${panelAfter !== null} data-exiting=${panelAfter?.getAttribute('data-exiting') ?? 'n/a'} activeElement=${dom.window.document.activeElement?.tagName}`);

for (const wait of [300, 1000, 3000]) {
  await act(async () => {
    await new Promise(resolve => realSetTimeout(resolve, wait));
  });
  const p = container.querySelector('[role="dialog"]');
  log(`after +${wait}ms: panel? ${p !== null} data-exiting=${p?.getAttribute('data-exiting') ?? 'n/a'} activeElement=${dom.window.document.activeElement?.tagName}`);
}

await act(async () => {
  root.unmount();
});
log('unmounted');
