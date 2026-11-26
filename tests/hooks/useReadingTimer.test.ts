import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { useReadingTimer } from '@/hooks/useReadingTimer';
import { getPendingBookReadingSeconds, loadReadingStats } from '@/services/readingStats';
import { createDomHarness } from '../helpers/jsdomHarness';

function Timer({ bookId }: { bookId?: string }) {
  useReadingTimer(bookId, 10);
  return null;
}

test('阅读计时满 60 秒暂停，交互恢复，标签隐藏后停止累加', async t => {
  const harness = await createDomHarness({ pretendToBeVisual: true });
  const date = new Date(2026, 1, 8, 12);
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: date });
  t.mock.method(harness.window, 'setInterval', globalThis.setInterval);
  t.mock.method(harness.window, 'clearInterval', globalThis.clearInterval);
  let hidden = false;
  Object.defineProperty(harness.document, 'hidden', { configurable: true, get: () => hidden });
  const visible = () =>
    harness.document.dispatchEvent(new harness.window.Event('visibilitychange'));
  const input = () => harness.window.dispatchEvent(new harness.window.Event('pointerdown'));
  const dailySeconds = () =>
    Object.values(loadReadingStats(new Date(), harness.window.localStorage)).reduce(
      (a, b) => a + b,
      0,
    );
  try {
    await harness.render(createElement(Timer, { bookId: 'timed-book' }));
    t.mock.timers.tick(90_000);
    assert.equal(dailySeconds(), 60);
    input();
    t.mock.timers.tick(12_000);
    hidden = true;
    visible();
    assert.equal(dailySeconds(), 72);
    t.mock.timers.tick(100_000);
    input();
    assert.equal(dailySeconds(), 72);
    hidden = false;
    visible();
    t.mock.timers.tick(3_000);
    await harness.render(createElement(Timer, {}));
    assert.equal(dailySeconds(), 75);
    assert.equal(getPendingBookReadingSeconds('timed-book'), 85);
  } finally {
    await harness.close();
  }
});
