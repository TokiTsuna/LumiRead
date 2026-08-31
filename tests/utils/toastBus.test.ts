import test from 'node:test';
import assert from 'node:assert/strict';

test('101. [第五轮] toastBus 发布/订阅与幂等退订', async () => {
  const { showToast, subscribeToast } = await import('../../src/utils/toastBus.ts');

  const received: string[] = [];
  const unsubscribe = subscribeToast(msg => received.push(msg));

  showToast('第一条');
  showToast('第二条');
  assert.deepEqual(received, ['第一条', '第二条'], 'subscriber receives messages in order');

  // 幂等退订：多次调用不抛错，且不再接收
  unsubscribe();
  unsubscribe();
  showToast('退订后');
  assert.equal(received.length, 2, 'unsubscribed listener must not receive further messages');

  // 单个监听者抛异常不阻断其余监听者
  const errors: string[] = [];
  const restoreError = console.error;
  console.error = () => {};
  try {
    const boom = subscribeToast(() => {
      throw new Error('listener boom');
    });
    const healthy = subscribeToast(msg => errors.push(msg));
    showToast('隔离测试');
    assert.deepEqual(errors, ['隔离测试'], 'healthy listener still receives despite faulty one');
    boom();
    healthy();
  } finally {
    console.error = restoreError;
  }
});
