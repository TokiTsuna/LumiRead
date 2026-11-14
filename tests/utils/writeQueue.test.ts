import { createClockedTest, flushAsyncWork } from '../helpers/async.ts';
const { test, clock } = createClockedTest();
import assert from 'node:assert/strict';
import { SerializedWriteQueue, WriteTimeoutError } from '../../src/utils/writeQueue';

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
    await flushAsyncWork();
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
  const hangResult = queue
    .run(() => new Promise<string>(() => {}))
    .then(
      () => null,
      (err: Error) => err,
    );
  await flushAsyncWork();
  await clock.advance(50);
  const hangError = await hangResult;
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
    await flushAsyncWork();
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

test('[C-28] 超时后底层任务迟到 resolve 时 flush() 抛 WriteTimeoutError（结果未知）', async () => {
  const queue = new SerializedWriteQueue({ taskTimeoutMs: 30 });
  let resolveLate: (value: string) => void = () => {};
  const lateTask = new Promise<string>(resolve => {
    resolveLate = resolve;
  });

  const runResult = queue
    .run(() => lateTask)
    .then(
      () => null,
      (err: unknown) => err,
    );
  await flushAsyncWork();
  await clock.advance(30);
  const runError = await runResult;
  assert.ok(runError instanceof WriteTimeoutError, '队列层超时必须以 WriteTimeoutError 拒绝');
  assert.match(runError.message, /timed out after 30ms/);

  // 底层任务在超时之后才 resolve（未被取消）：队列不得把它当成写入成功。
  resolveLate('late-success');
  await flushAsyncWork();

  const flushError = await queue.flush().then(
    () => null,
    (err: unknown) => err,
  );
  assert.ok(
    flushError instanceof WriteTimeoutError,
    'flush() 必须抛 WriteTimeoutError，明确告知“结果未知”而不是误报成功',
  );
  assert.match(flushError.message, /result unknown/);
});

test('[C-28] run() 可按任务传入 timeoutMs 覆盖构造函数默认值', async () => {
  // 构造默认很大，单次任务覆盖为极小值 → 以覆盖值为准
  const queue = new SerializedWriteQueue({ taskTimeoutMs: 5000 });
  const hangResult = queue
    .run(() => new Promise<never>(() => {}), { timeoutMs: 30 })
    .then(
      () => null,
      (err: unknown) => err,
    );
  await flushAsyncWork();
  await clock.advance(30);
  const hangError = await hangResult;
  assert.ok(hangError instanceof WriteTimeoutError);
  assert.equal(hangError.timeoutMs, 30);
  assert.match(hangError.message, /timed out after 30ms/);

  // 反向：构造默认很小，单次任务覆盖为较大值 → 慢任务不被误杀
  const queue2 = new SerializedWriteQueue({ taskTimeoutMs: 10 });
  let finish!: (value: string) => void;
  const held = new Promise<string>(resolve => {
    finish = resolve;
  });
  const pending = queue2.run(() => held, { timeoutMs: 500 });
  await flushAsyncWork();
  await clock.advance(40);
  finish('slow-ok');
  const value = await pending;
  assert.equal(value, 'slow-ok');
});
