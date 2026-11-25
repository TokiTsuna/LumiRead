import test from 'node:test';
import assert from 'node:assert/strict';

import { serializedWriteQueue } from '../../src/utils/writeQueue.ts';
import { settleQueueFailureForBarrier } from '../../src/contexts/ReaderContext.tsx';
import { subscribeToast } from '../../src/utils/toastBus.ts';

test('纯进度屏障不消费 libraryWriteQueue 已记录的失败', async () => {
  await serializedWriteQueue.flush().catch(() => {});
  try {
    await assert.rejects(
      serializedWriteQueue.run(async () => {
        throw new Error('unrelated Bookmark write failed');
      }),
      /unrelated Bookmark/,
    );
    await serializedWriteQueue.flushBarrier();
    await assert.rejects(serializedWriteQueue.flush(), /unrelated Bookmark/);
  } finally {
    await serializedWriteQueue.flush().catch(() => {});
  }
});

/**
 * C-67：flushPendingProgress 只做等待屏障，不得用 .catch(reportWriteFailure)
 * 消费全局写队列里“来源无关”的 failure，否则高亮/书签/整书保存失败后的
 * pagehide/换书会被误报为「阅读进度保存失败」。
 *
 * 真实实现里进度写失败由 run(writePendingProgress).catch(reportWriteFailure)
 * 上报一次；这里直接验证导出的屏障函数：零 toast、失败只被消费一次。
 */
test('C-67 全局写队列失败被 flush 屏障静默消费一次，不误报阅读进度失败', async () => {
  const toasts: string[] = [];
  const unsubscribe = subscribeToast(message => toasts.push(message));
  try {
    // 1) 模拟高亮/书签写失败：任务自身已上报（此处 catch 模拟调用方），
    //    但队列会记录最近一次 failure。
    await serializedWriteQueue
      .run(() => Promise.reject(new Error('highlight write failed')))
      .catch(() => {});

    // 2) 进度 flush 屏障到达（pagehide/换书场景）：必须不抛错、不弹 toast。
    await settleQueueFailureForBarrier();
    assert.deepEqual(toasts, [], 'flush 屏障不得把高亮/书签失败误报成阅读进度失败');

    // 3) failure 已被恰好消费一次：第二次屏障不再抛错也不提示。
    await settleQueueFailureForBarrier();
    assert.deepEqual(toasts, [], '队列 failure 只应被消费一次，不重复上报');

    // 4) 再来一次失败（如整书保存失败）同样被静默消费。
    await serializedWriteQueue
      .run(() => Promise.reject(new Error('book save failed')))
      .catch(() => {});
    await settleQueueFailureForBarrier();
    assert.deepEqual(toasts, [], '整书保存失败也不得被 flush 屏障误报成进度失败');
  } finally {
    unsubscribe();
  }
});
