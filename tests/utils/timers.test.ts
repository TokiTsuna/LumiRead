import test from 'node:test';
import assert from 'node:assert/strict';
import { unrefTimer } from '../../src/utils/timers';
import { SerializedWriteQueue } from '../../src/utils/writeQueue';

test('SerializedWriteQueue pending 写任务的看门狗不阻止 Node 自然退出', async () => {
  const original = globalThis.setTimeout;
  const timers: ReturnType<typeof setTimeout>[] = [];
  globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
    const timer = original(...args);
    timers.push(timer);
    return timer;
  }) as typeof setTimeout;
  try {
    const queue = new SerializedWriteQueue();
    void queue.run(() => new Promise(() => {}));
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(timers.length, 1);
    assert.equal(timers[0].hasRef(), false);
  } finally {
    globalThis.setTimeout = original;
    timers.forEach(clearTimeout);
  }
});

test('unrefTimer 支持 Node Timeout/Interval 与浏览器数字句柄', () => {
  const timeout = setTimeout(() => {}, 120000);
  const interval = setInterval(() => {}, 10000);
  try {
    unrefTimer(timeout);
    unrefTimer(interval);
    assert.equal(timeout.hasRef(), false);
    assert.equal(interval.hasRef(), false);
    assert.doesNotThrow(() => unrefTimer(42 as unknown as ReturnType<typeof setTimeout>));
  } finally {
    clearTimeout(timeout);
    clearInterval(interval);
  }
});
