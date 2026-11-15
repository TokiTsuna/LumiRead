import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { createDomHarness } from '../helpers/jsdomHarness';

test('导航只在目标章节提交后的一帧执行，替换、换书和卸载会取消旧请求', async () => {
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  const harness = await createDomHarness({
    overrides: {
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        frames.set(++nextFrame, callback);
        return nextFrame;
      },
      cancelAnimationFrame: (id: number) => {
        frames.delete(id);
      },
    },
  });
  try {
    const { useReaderNavigation } = await import('@/hooks/useReaderNavigation');
    let api!: ReturnType<typeof useReaderNavigation>;
    let chapter = 0;
    let ready = true;
    let bookId = 'one';
    const calls: string[] = [];
    function Harness() {
      api = useReaderNavigation({ bookId, chapterIndex: chapter, contentReady: ready });
      return React.createElement('article', null, ready ? `chapter ${chapter}` : 'loading');
    }
    const render = () => harness.render(React.createElement(Harness));
    const frame = () =>
      harness.run(() => {
        const callbacks = [...frames.values()];
        frames.clear();
        callbacks.forEach(callback => callback(0));
      });
    await render();
    await harness.run(() => api.navigate(() => calls.push('obsolete'), 1));
    await frame();
    assert.equal(calls.length, 0);
    chapter = 1;
    ready = false;
    await render();
    await frame();
    assert.equal(calls.length, 0, '章节索引改变但正文尚未提交时不能查询旧正文');
    ready = true;
    await render();
    await harness.run(() => api.navigate(() => calls.push(harness.container.textContent ?? ''), 1));
    await frame();
    await frame();
    assert.deepEqual(calls, ['chapter 1'], '仅最新请求执行一次，且读取匹配章节正文');
    await harness.run(() => api.navigate(() => calls.push('wrong book')));
    bookId = 'two';
    await render();
    await frame();
    assert.deepEqual(calls, ['chapter 1']);
    await harness.run(() => api.navigate(() => calls.push('unmounted')));
    await harness.unmount();
    await frame();
    assert.deepEqual(calls, ['chapter 1']);
  } finally {
    await harness.close();
  }
});
