import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore, shallowEqual, useStoreSelector } from '@/state/createStore';
import { renderHookWithAct } from '../helpers/renderHook';

test('Store 实例独立，等值更新与注销订阅都不会通知监听者', () => {
  const first = createStore({ value: 0 });
  const second = createStore({ value: 0 });
  let updates = 0;
  const unsubscribe = first.subscribe(() => updates++);
  first.setState(state => state);
  first.setState(state => ({ value: state.value + 1 }));
  assert.equal(updates, 1);
  assert.equal(first.getState().value, 1);
  assert.equal(second.getState().value, 0);
  unsubscribe();
  first.setState(() => ({ value: 2 }));
  assert.equal(updates, 1);
});

test('useStoreSelector 跳过与所选字段浅相等的快照', async () => {
  const store = createStore({ selected: 1, unrelated: 0 });
  let renders = 0;
  const hook = await renderHookWithAct(() => {
    renders++;
    return useStoreSelector(store, state => ({ selected: state.selected }), shallowEqual);
  });
  try {
    const baseline = renders;
    await hook.act(() => store.setState(state => ({ ...state, unrelated: 1 })));
    assert.equal(renders, baseline);
    await hook.act(() => store.setState(state => ({ ...state, selected: 2 })));
    assert.equal(renders, baseline + 1);
  } finally {
    await hook.close();
  }
});
