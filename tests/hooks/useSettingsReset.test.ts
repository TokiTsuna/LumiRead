import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import * as React from 'react';
import { useSettingsReset } from '@/hooks/useSettingsReset';
import { useUI } from '@/hooks/useUI';
import { UIProvider } from '@/contexts/UIContext';
import { DEFAULT_SETTINGS } from '@/services/storage';
import { renderHookWithAct } from '../helpers/renderHook';
import { flushAsyncWork, installTestClock } from '../helpers/async';
import { serializedWriteQueue } from '@/utils/writeQueue';

test('useSettingsReset 调用回调并显示提示，连续恢复从最后一次计时两秒', async t => {
  const clock = installTestClock(t);
  const reset = t.mock.fn();
  const hook = await renderHookWithAct(() => useSettingsReset(reset));
  try {
    assert.equal(hook.result.current.resetToast, false);
    await hook.act(() => hook.result.current.handleReset());
    assert.equal(reset.mock.callCount(), 1);
    assert.equal(hook.result.current.resetToast, true);
    await hook.act(() => clock.advance(1000));
    await hook.act(() => hook.result.current.handleReset());
    assert.equal(reset.mock.callCount(), 2);
    await hook.act(() => clock.advance(1999));
    assert.equal(hook.result.current.resetToast, true);
    await hook.act(() => clock.advance(1));
    assert.equal(hook.result.current.resetToast, false);
  } finally {
    await hook.close();
  }
});

test('useSettingsReset 未传回调时恢复 UIProvider 默认设置', async () => {
  const hook = await renderHookWithAct(() => ({ reset: useSettingsReset(), ui: useUI() }), {
    initialProps: undefined,
    wrapper: children => React.createElement(UIProvider, null, children),
  });
  try {
    await hook.act(flushAsyncWork);
    await hook.act(() => hook.result.current.ui.updateSettings({ fontSize: 30, theme: 'dark' }));
    assert.equal(hook.result.current.ui.settings.fontSize, 30);
    await hook.act(() => hook.result.current.reset.handleReset());
    assert.deepEqual(hook.result.current.ui.settings, DEFAULT_SETTINGS);
    assert.equal(hook.result.current.reset.resetToast, true);
  } finally {
    await hook.close();
    await serializedWriteQueue.flush();
  }
});

test('useSettingsReset 卸载会清除未结束的提示计时器', async t => {
  const clock = installTestClock(t);
  const hook = await renderHookWithAct(() => useSettingsReset(() => {}));
  try {
    await hook.act(() => hook.result.current.handleReset());
    const clearTimer = t.mock.method(globalThis, 'clearTimeout');
    await hook.unmount();
    assert.equal(clearTimer.mock.callCount(), 1);
    await clock.advance(2000);
  } finally {
    await hook.close();
  }
});
