// Local probe: does a failing assert on a jsdom node hang / explode?
const { JSDOM } = await import('jsdom');
const assert = (await import('node:assert/strict')).default;

const dom = new JSDOM('<!doctype html><html><body><button>hi</button></body></html>');
const el = dom.window.document.body.firstElementChild;
console.log('[probe] element ready');
try {
  assert.equal(el, null, 'expected null');
  console.log('[probe] assertion unexpectedly passed');
} catch (err) {
  console.log('[probe] assertion threw as expected:', (err as Error).constructor.name);
  const message = (err as Error).message;
  console.log('[probe] message length:', message.length);
}
console.log('[probe] done');
