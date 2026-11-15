import assert from 'node:assert/strict';
import test from 'node:test';
import * as React from 'react';
import { ReaderContext, ReaderProvider } from '@/contexts/ReaderContext';
import { useReader } from '@/hooks/useReader';
import { useElectronBridge } from '@/hooks/useElectronBridge';
import type { ElectronFilePayload, IElectronAPI } from '@/types/electron';
import { subscribeToast } from '@/utils/toastBus';
import { renderHookWithAct } from '../helpers/renderHook';
import { flushAsyncWork } from '../helpers/async';
import 'fake-indexeddb/auto';

test('useElectronBridge 订阅打开文件、转发 payload、失败提示并在卸载时取消订阅', async t => {
  let listener: ((payload: ElectronFilePayload) => void) | undefined;
  const unsubscribe = t.mock.fn(() => {
    listener = undefined;
  });
  const onOpenFile = t.mock.fn<IElectronAPI['onOpenFile']>(callback => {
    listener = callback;
    return unsubscribe;
  });
  const failure = new Error('Cannot open file');
  const openFilePayload = t.mock.fn(async (_payload: ElectronFilePayload) => {});
  const messages: string[] = [];
  const stopToasts = subscribeToast(message => messages.push(message));
  const errors = t.mock.method(console, 'error', () => {});
  function ReaderBoundary({ children }: { children?: React.ReactNode }) {
    const reader = useReader();
    return React.createElement(
      ReaderContext.Provider,
      {
        value: { ...reader, openFilePayload },
      },
      children,
    );
  }
  const electronAPI: IElectronAPI = {
    isElectron: true,
    platform: 'win32',
    minimizeWindow() {},
    maximizeWindow() {},
    closeWindow() {},
    isWindowMaximized: async () => false,
    onWindowStateChange: () => () => {},
    openNativeFileDialog: async () => null,
    openExternal: async () => {},
    onOpenFile,
  };
  const hook = await renderHookWithAct(useElectronBridge, {
    initialProps: undefined,
    windowOverrides: { electronAPI },
    wrapper: children =>
      React.createElement(
        ReaderProvider,
        null,
        React.createElement(ReaderBoundary, null, children),
      ),
  });
  try {
    await hook.act(flushAsyncWork);
    assert.equal(onOpenFile.mock.callCount(), 1);
    assert.ok(listener);
    const payload: ElectronFilePayload = {
      name: 'reader.md',
      content: '# Reader',
      isBinary: false,
    };
    await hook.act(() => listener?.(payload));
    assert.equal(openFilePayload.mock.callCount(), 1);
    assert.equal(openFilePayload.mock.calls[0].arguments[0], payload);
    assert.deepEqual(messages, []);

    openFilePayload.mock.mockImplementation(async () => {
      throw failure;
    });
    await hook.act(() => listener?.(payload));
    assert.equal(openFilePayload.mock.callCount(), 2);
    assert.deepEqual(messages, ['打开文件失败，请重试']);
    assert.equal(errors.mock.calls[0].arguments[1], failure);
    await hook.unmount();
    assert.equal(unsubscribe.mock.callCount(), 1);
    assert.equal(listener, undefined);
  } finally {
    await hook.close();
    stopToasts();
  }
});

test('useElectronBridge 在浏览器没有 electronAPI 时可以挂载和卸载', async () => {
  const hook = await renderHookWithAct(useElectronBridge, {
    initialProps: undefined,
    wrapper: children => React.createElement(ReaderProvider, null, children),
  });
  try {
    await hook.act(flushAsyncWork);
    assert.equal(hook.harness.window.electronAPI, undefined);
  } finally {
    await hook.close();
  }
});
