// Local repro probe (not a registered test): measure cold-import cost of each
// module in the modals.a11y import chain. Delete after investigation.
const t0 = performance.now();
const log = (label: string): void => {
  console.log(`[probe] ${label}: ${Math.round(performance.now() - t0)}ms`);
};

log('start');
await import('react');
log('react');
await import('react-dom/client');
log('react-dom/client');
await import('../../src/services/mermaidService.ts');
log('mermaidService');
await import('../../src/components/MermaidModal.tsx');
log('MermaidModal');
