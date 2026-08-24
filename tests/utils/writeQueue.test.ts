import test from 'node:test';
import assert from 'node:assert/strict';
import { SerializedWriteQueue } from '../../src/utils/writeQueue';

test('SerializedWriteQueue runs tasks strictly in order', async () => {
  const queue = new SerializedWriteQueue();
  const order: string[] = [];

  const first = queue.run(async () => {
    order.push('1-start');
    await new Promise(resolve => setTimeout(resolve, 10));
    order.push('1-end');
  });
  const second = queue.run(async () => {
    order.push('2');
  });

  await Promise.all([first, second]);
  assert.deepEqual(order, ['1-start', '1-end', '2']);
});

test('SerializedWriteQueue isolates task errors and keeps the chain alive', async () => {
  const queue = new SerializedWriteQueue();

  await queue.run(() => Promise.reject(new Error('boom'))).catch(() => {});
  const value = await queue.run(() => Promise.resolve('ok'));

  assert.equal(value, 'ok');
});
