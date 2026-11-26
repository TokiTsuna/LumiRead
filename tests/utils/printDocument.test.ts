import assert from 'node:assert/strict';
import test from 'node:test';
import { createReaderViewportHandle } from '@/types/viewport';
import { printDocument, registerPrintDiagramHydrator } from '@/utils/printDocument';
import { flushAsyncWork } from '../helpers/async';
import { createDomHarness } from '../helpers/jsdomHarness';

test('打印等待字体并在 Mermaid 水合超时后继续，且停止安排后续图表', async t => {
  const print = t.mock.fn();
  const app = await createDomHarness({ windowOverrides: { print } });
  const fonts = Promise.withResolvers<void>();
  const diagram = Promise.withResolvers<void>();
  try {
    Object.defineProperty(app.document, 'fonts', {
      configurable: true,
      value: { ready: fonts.promise },
    });
    const content = app.document.createElement('article');
    content.innerHTML = '<div class="lumi-mermaid-container"></div>'.repeat(2);
    app.container.append(content);
    const hydrate = t.mock.fn(() => diagram.promise);
    const unregister = registerPrintDiagramHydrator(content, hydrate);
    const viewport = createReaderViewportHandle({
      format: 'markdown',
      readingMode: 'scroll',
      contentRef: { current: content },
      containerRef: { current: app.container },
    });
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const pending = printDocument(() => viewport);
    t.mock.timers.tick(5000);
    await flushAsyncWork();
    assert.equal(print.mock.callCount(), 0);
    assert.equal(hydrate.mock.callCount(), 1);

    fonts.resolve();
    await pending;
    assert.equal(print.mock.callCount(), 1);
    diagram.resolve();
    await flushAsyncWork();
    assert.equal(hydrate.mock.callCount(), 1);
    unregister();
  } finally {
    await app.close();
  }
});
