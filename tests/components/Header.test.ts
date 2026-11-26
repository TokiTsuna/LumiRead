import test from 'node:test';
import assert from 'node:assert/strict';
import { Header } from '../../src/components/Header';
import { ReaderContext } from '../../src/contexts/ReaderContext';
import { DEFAULT_SETTINGS } from '../../src/services/storage';
import { UIContext, type UIContextType } from '../../src/contexts/UIContext';
import {
  AnnotationsContext,
  type AnnotationsContextType,
} from '../../src/contexts/AnnotationsContext';
import { TTSContext, type TTSContextType } from '../../src/contexts/TTSContext';

for (const platform of ['web', 'darwin', 'win32', 'linux']) {
  test('Header ' + platform + ' 窗口控制按平台显示并调用对应动作', async () => {
    const { createDomHarness } = await import('../helpers/jsdomHarness.ts');
    const harness = await createDomHarness();
    let unsubscribed = false;
    try {
      const React = await import('react');
      const calls: string[] = [];
      let emitWindowState: (maximized: boolean) => void = () => {};
      if (platform !== 'web') {
        const api: import('../../src/types/electron').IElectronAPI = {
          isElectron: true,
          platform,
          minimizeWindow: () => calls.push('minimize'),
          maximizeWindow: () => calls.push('maximize'),
          closeWindow: () => calls.push('close'),
          isWindowMaximized: async () => false,
          setAlwaysOnTop: async pinned => {
            calls.push('pin');
            return pinned;
          },
          isAlwaysOnTop: async () => false,
          onWindowStateChange: callback => {
            emitWindowState = callback;
            return () => {
              unsubscribed = true;
            };
          },
          onOpenFile: () => () => {},
          rendererReady: () => {},
          openNativeFileDialog: async () => null,
          exportPdf: async () => null,
          readSourceFile: async () => null,
          openDroppedFile: async () => null,
          openExternal: async () => {},
          revealFile: async () => false,
          openInExternalEditor: async () => false,
        };
        Object.assign(harness.window, { electronAPI: api });
      }
      const renderHeader = (isFullscreen: boolean) =>
        harness.render(
          React.createElement(
            UIContext.Provider,
            {
              value: {
                settings: DEFAULT_SETTINGS,
                isSidebarOpen: true,
                isFullscreen,
                toggleFullscreen: () => calls.push('fullscreen'),
              } as unknown as UIContextType,
            },
            React.createElement(
              ReaderContext.Provider,
              {
                value: {
                  currentBook: null,
                } as unknown as import('../../src/contexts/ReaderContext').ReaderContextType,
              },
              React.createElement(
                AnnotationsContext.Provider,
                { value: {} as AnnotationsContextType },
                React.createElement(
                  TTSContext.Provider,
                  { value: { ttsState: { isPlaying: false } } as TTSContextType },
                  React.createElement(Header),
                ),
              ),
            ),
          ),
        );
      await renderHeader(false);
      const controls = Array.from(
        harness.container.querySelectorAll<HTMLButtonElement>('button'),
      ).filter(button => /窗口|全屏/.test(button.getAttribute('aria-label') ?? ''));
      assert.deepEqual(
        controls.map(button => button.getAttribute('aria-label')),
        platform === 'web'
          ? ['进入全屏']
          : platform === 'darwin'
            ? ['窗口置顶']
            : ['窗口置顶', '最小化窗口', '最大化窗口', '关闭窗口'],
      );
      for (const control of controls) await harness.run(() => control.click());
      assert.deepEqual(
        calls,
        platform === 'web'
          ? ['fullscreen']
          : platform === 'darwin'
            ? ['pin']
            : ['pin', 'minimize', 'maximize', 'close'],
      );
      if (platform !== 'web') {
        assert.equal(
          harness.container.querySelector('[aria-label="窗口置顶"]')?.getAttribute('aria-pressed'),
          'true',
        );
      }
      if (platform === 'web') {
        await renderHeader(true);
        assert.ok(harness.container.querySelector('[aria-label="退出全屏"]'));
      } else if (platform === 'darwin') {
        assert.ok(harness.container.querySelector('header')?.classList.contains('pl-24'));
      } else {
        await harness.run(() => emitWindowState(true));
        assert.ok(harness.container.querySelector('[aria-label="还原窗口"]'));
      }
    } finally {
      await harness.close();
    }
    if (platform !== 'web') assert.equal(unsubscribed, true);
  });
}
