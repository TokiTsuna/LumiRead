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

test('Header Electron 有打开书籍时将打印与导出 PDF 合并为 M3ESplitButton 并强化激活态图标', async () => {
  const { createDomHarness } = await import('../helpers/jsdomHarness.ts');
  const harness = await createDomHarness();
  try {
    const React = await import('react');
    const calls: string[] = [];
    const api: import('../../src/types/electron').IElectronAPI = {
      isElectron: true,
      platform: 'win32',
      minimizeWindow: () => {},
      maximizeWindow: () => {},
      closeWindow: () => {},
      isWindowMaximized: async () => false,
      setAlwaysOnTop: async pinned => pinned,
      isAlwaysOnTop: async () => true,
      onWindowStateChange: () => () => {},
      onOpenFile: () => () => {},
      rendererReady: () => {},
      openNativeFileDialog: async () => null,
      exportPdf: async filename => {
        calls.push(`pdf:${filename}`);
        return `${filename}.pdf`;
      },
      readSourceFile: async () => null,
      openDroppedFile: async () => null,
      openExternal: async () => {},
      revealFile: async () => false,
      openInExternalEditor: async () => false,
    };
    Object.assign(harness.window, { electronAPI: api });

    const content = harness.document.createElement('article');
    content.innerHTML = '<p>正文</p>';
    harness.document.body.append(content);

    await harness.render(
      React.createElement(
        UIContext.Provider,
        {
          value: {
            settings: DEFAULT_SETTINGS,
            isSidebarOpen: true,
            isFullscreen: false,
            isZenMode: false,
            getViewport: () => ({
              format: 'markdown',
              readingMode: 'scroll',
              getScrollContainer: () => null,
              getContentElement: () => content,
              scrollToTop: () => {},
              goPrevPage: () => {},
              goNextPage: () => {},
              goToPage: () => {},
              getPageCount: () => 1,
              getCurrentPage: () => 1,
            }),
          } as unknown as UIContextType,
        },
        React.createElement(
          ReaderContext.Provider,
          {
            value: {
              currentBook: {
                id: 'book-1',
                title: '测试书籍',
                format: 'markdown',
                fileSize: 10,
                addedAt: 0,
                lastReadAt: 0,
                readingProgress: 0,
              },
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

    const splitGroup = harness.container.querySelector('[role="group"][aria-label="打印与导出"]')!;
    assert.ok(splitGroup);
    const primaryExport = splitGroup.querySelector<HTMLButtonElement>(
      'button[aria-label="导出 PDF"]',
    )!;
    assert.ok(primaryExport);
    await harness.run(() => primaryExport.click());
    assert.deepEqual(calls, ['pdf:测试书籍']);

    const trigger = splitGroup.querySelector<HTMLButtonElement>('[data-split-trigger="true"]')!;
    await harness.run(() => trigger.click());
    const menu = harness.document.body.querySelector('[role="menu"]')!;
    assert.ok(menu);
    assert.ok(menu.textContent?.includes('打印文档'));

    const sidebarButton = harness.container.querySelector('button[aria-label="Toggle sidebar"]')!;
    assert.equal(sidebarButton.querySelector('svg')?.getAttribute('stroke-width'), '2.4');
    const pinButton = harness.container.querySelector('button[aria-label="窗口置顶"]')!;
    assert.equal(pinButton.querySelector('svg')?.getAttribute('stroke-width'), '2.4');
  } finally {
    await harness.close();
  }
});
