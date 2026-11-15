import assert from 'node:assert/strict';
import test from 'node:test';
import { useMarkdownBookState } from '@/hooks/useMarkdownBookState';
import { renderHookWithAct } from '../helpers/renderHook';

const isString = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number';

for (const serialized of ['{broken', '{}', '[["task", "true"]]', '[[3, true]]']) {
  test(`useMarkdownBookState 损坏或不符合任务结构的 JSON 恢复为空 Map：${serialized}`, async t => {
    t.mock.method(console, 'warn', () => {});
    const hook = await renderHookWithAct(() => useMarkdownBookState('tasks', 'book', isString));
    try {
      hook.harness.window.localStorage.setItem('lumiread:tasks:book', serialized);
      assert.deepEqual(Array.from(hook.result.current.getState()), []);
      await hook.act(() => {
        hook.result.current.getState().set('task', true);
        hook.result.current.persistState();
      });
      assert.equal(
        hook.harness.window.localStorage.getItem('lumiread:tasks:book'),
        '[["task",true]]',
      );
    } finally {
      await hook.close();
    }
  });
}

test('useMarkdownBookState 接受 256KB 边界，超过限制的已存 JSON 不解析并回退空 Map', async t => {
  t.mock.method(console, 'warn', () => {});
  const hook = await renderHookWithAct(bookId => useMarkdownBookState('tasks', bookId, isString), {
    initialProps: 'boundary',
  });
  try {
    const overhead = JSON.stringify([['', true]]).length;
    const key = 'x'.repeat(256 * 1024 - overhead);
    const atLimit = JSON.stringify([[key, true]]);
    assert.equal(atLimit.length, 256 * 1024);
    hook.harness.window.localStorage.setItem('lumiread:tasks:boundary', atLimit);
    assert.equal(hook.result.current.getState().get(key), true);
    hook.harness.window.localStorage.setItem(
      'lumiread:tasks:oversized',
      JSON.stringify([[`${key}x`, true]]),
    );
    await hook.rerender('oversized');
    assert.equal(hook.result.current.getState().size, 0);
  } finally {
    await hook.close();
  }
});

test('useMarkdownBookState 不写入超过 256KB 的 Map，但换书再返回仍保留内存修改', async t => {
  t.mock.method(console, 'warn', () => {});
  const hook = await renderHookWithAct(bookId => useMarkdownBookState('tasks', bookId, isString), {
    initialProps: 'A',
  });
  try {
    const key = 'x'.repeat(256 * 1024);
    await hook.act(() => {
      hook.result.current.getState().set(key, true);
      hook.result.current.persistState();
    });
    assert.equal(hook.harness.window.localStorage.getItem('lumiread:tasks:A'), null);
    await hook.rerender('B');
    assert.equal(hook.result.current.getState().size, 0);
    await hook.rerender('A');
    assert.equal(hook.result.current.getState().get(key), true);
  } finally {
    await hook.close();
  }
});

test('useMarkdownBookState setItem 抛 QuotaExceededError 后各书内存 Map 仍可读写', async t => {
  t.mock.method(console, 'warn', () => {});
  const hook = await renderHookWithAct(bookId => useMarkdownBookState('folds', bookId, isNumber), {
    initialProps: 'A',
  });
  try {
    const writes = t.mock.method(hook.harness.window.Storage.prototype, 'setItem', () => {
      throw new hook.harness.window.DOMException('Storage full', 'QuotaExceededError');
    });
    await hook.act(() => {
      hook.result.current.getState().set(1, true);
      hook.result.current.persistState();
    });
    assert.equal(writes.mock.callCount(), 1);
    assert.equal(hook.result.current.getState().get(1), true);
    await hook.rerender('B');
    assert.equal(hook.result.current.getState().size, 0);
    await hook.act(() => {
      hook.result.current.getState().set(2, true);
      hook.result.current.persistState();
    });
    await hook.rerender('A');
    assert.deepEqual(Array.from(hook.result.current.getState()), [[1, true]]);
    await hook.act(() => {
      hook.result.current.getState().set(1, false);
      hook.result.current.persistState();
    });
    await hook.rerender('B');
    assert.deepEqual(Array.from(hook.result.current.getState()), [[2, true]]);
    await hook.rerender('A');
    assert.deepEqual(Array.from(hook.result.current.getState()), [[1, false]]);
    assert.equal(writes.mock.callCount(), 3);
  } finally {
    await hook.close();
  }
});
