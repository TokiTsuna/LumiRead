import test from 'node:test';
import assert from 'node:assert/strict';
import { SerializedWriteQueue } from '../../src/utils/writeQueue';

test('flush 报告已发生的写入失败且确认后允许恢复', async () => {
  const queue = new SerializedWriteQueue();
  await assert.rejects(
    queue.run(async () => {
      throw new Error('disk full');
    }),
    /disk full/,
  );
  await queue.run(async () => 'later write');
  await assert.rejects(queue.flush(), /disk full/);
  await queue.flush();
});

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

test('[M7] 任务 hang 住时超时 reject 且队列继续前进，后续任务不丢失', async () => {
  const { DEFAULT_WRITE_TASK_TIMEOUT_MS } = await import('../../src/utils/writeQueue.ts');
  assert.equal(DEFAULT_WRITE_TASK_TIMEOUT_MS, 30000);

  const queue = new SerializedWriteQueue({ taskTimeoutMs: 50 });

  // 1. 永不 resolve 的任务：旧实现会让队列永久停摆
  const hangError = await queue
    .run(() => new Promise<string>(() => {}))
    .then(
      () => null,
      (err: Error) => err,
    );
  assert.ok(hangError instanceof Error, 'hang 任务必须被超时 reject 而非永久 pending');
  assert.match(hangError.message, /timed out after 50ms/);

  // 2. 队列未被 hang 任务毒化：后续任务照常执行
  const order: string[] = [];
  await queue.run(async () => {
    order.push('after-hang');
  });
  assert.deepEqual(order, ['after-hang'], '超时任务不得阻塞后续任务');

  // 3. flush() 必须报告之前的超时，不能把失败误报为写入成功。
  await assert.rejects(queue.flush(), /timed out/);

  // 4. 正常任务不受超时包装影响
  const queue2 = new SerializedWriteQueue({ taskTimeoutMs: 500 });
  const v = await queue2.run(async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
    return 'fast-ok';
  });
  assert.equal(v, 'fast-ok', '超时内完成的任务正常返回');

  // 5. 同步抛错的任务同样被 reject 且不破链
  const queue3 = new SerializedWriteQueue({ taskTimeoutMs: 500 });
  const syncErr = await queue3
    .run(() => {
      throw new Error('sync-boom');
    })
    .then(
      () => null,
      (err: Error) => err,
    );
  assert.ok(syncErr instanceof Error);
  assert.equal(syncErr.message, 'sync-boom');
  const afterSync = await queue3.run(() => Promise.resolve('still-alive'));
  assert.equal(afterSync, 'still-alive');
});
