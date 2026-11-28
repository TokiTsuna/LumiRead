import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { Header } from '../../src/components/Header';
import { ReaderContext, type ReaderContextType } from '../../src/contexts/ReaderContext';
import { DEFAULT_SETTINGS } from '../../src/services/storage';
import { UIContext, type UIContextType } from '../../src/contexts/UIContext';
import {
  AnnotationsContext,
  type AnnotationsContextType,
} from '../../src/contexts/AnnotationsContext';
import { TTSContext, type TTSContextType } from '../../src/contexts/TTSContext';
import type { IElectronAPI } from '../../src/types/electron';
import type { BookMetadata } from '../../src/types/reader';
import { createReaderViewportHandle } from '../../src/types/viewport';
import { createDomHarness, type DomHarness } from '../helpers/jsdomHarness';

const BOOK: BookMetadata = {
  id: 'book-1',
  title: '测试书籍',
  format: 'markdown',
  fileSize: 10,
  addedAt: 0,
  lastReadAt: 0,
  readingProgress: 0,
};

function renderHeader(
  harness: DomHarness,
  currentBook: BookMetadata | null,
  ui: Partial<UIContextType> = {},
): Promise<void> {
  return harness.render(
    createElement(
      UIContext.Provider,
      {
        value: {
          settings: DEFAULT_SETTINGS,
          isSidebarOpen: true,
          isFullscreen: false,
          isZenMode: false,
          ...ui,
        } as UIContextType,
      },
      createElement(
        ReaderContext.Provider,
        { value: { currentBook } as ReaderContextType },
        createElement(
          AnnotationsContext.Provider,
          { value: {} as AnnotationsContextType },
          createElement(
            TTSContext.Provider,
            { value: { ttsState: { isPlaying: false } } as TTSContextType },
            createElement(Header),
          ),
        ),
      ),
    ),
  );
}

function installElectron(harness: DomHarness, platform: string, overrides: Partial<IElectronAPI>) {
  const api: IElectronAPI = {
    isElectron: true,
    platform,
    minimizeWindow: () => {},
    maximizeWindow: () => {},
    closeWindow: () => {},
    isWindowMaximized: async () => false,
    setAlwaysOnTop: async pinned => pinned,
    isAlwaysOnTop: async () => false,
    onWindowStateChange: () => () => {},
    onOpenFile: () => () => {},
    rendererReady: () => {},
    openNativeFileDialog: async () => null,
    exportPdf: async () => null,
    readSourceFile: async () => null,
    openDroppedFile: async () => null,
    openExternal: async () => {},
    revealFile: async () => false,
    openInExternalEditor: async () => false,
    ...overrides,
  };
  Object.assign(harness.window, { electronAPI: api });
}

async function openMoreActions(harness: DomHarness): Promise<HTMLElement> {
  const trigger = harness.container.querySelector<HTMLButtonElement>(
    'button[aria-label="更多操作"]',
  );
  assert.ok(trigger, '更多操作触发器');
  await harness.run(() => trigger.click());
  const menu = harness.document.querySelector<HTMLElement>('[role="menu"][aria-label="更多操作"]');
  assert.ok(menu);
  return menu;
}

function menuItem(menu: HTMLElement, name: string, role = 'menuitem'): HTMLButtonElement {
  const item = Array.from(menu.querySelectorAll<HTMLButtonElement>(`[role="${role}"]`)).find(
    button => button.textContent?.startsWith(name),
  );
  assert.ok(item, name);
  return item;
}

for (const platform of ['web', 'darwin', 'win32', 'linux']) {
  test(`Header ${platform} 基础渲染、原生窗口按钮与更多操作`, async () => {
    const harness = await createDomHarness();
    let unsubscribed = false;
    try {
      const calls: string[] = [];
      let emitWindowState: (maximized: boolean) => void = () => {};
      if (platform !== 'web') {
        let pinned = false;
        installElectron(harness, platform, {
          minimizeWindow: () => calls.push('minimize'),
          maximizeWindow: () => calls.push('maximize'),
          closeWindow: () => calls.push('close'),
          isAlwaysOnTop: async () => pinned,
          setAlwaysOnTop: async next => {
            pinned = next;
            calls.push(`pin:${pinned}`);
            return pinned;
          },
          onWindowStateChange: callback => {
            emitWindowState = callback;
            return () => {
              unsubscribed = true;
            };
          },
        });
      }

      const toggleFullscreen = () => calls.push('fullscreen');
      await renderHeader(harness, null, { toggleFullscreen });
      const header = harness.container.querySelector('header');
      assert.ok(header);
      assert.ok(header.classList.contains('h-12'));
      assert.equal(header.classList.contains('pl-24'), platform === 'darwin');
      assert.ok(header.querySelector('button[aria-label="Toggle sidebar"]'));
      assert.ok(header.querySelector('button[aria-label="Reader Settings"]'));

      const controls = [...header.querySelectorAll<HTMLButtonElement>('button')].filter(button =>
        button.getAttribute('aria-label')?.endsWith('窗口'),
      );
      const hasCustomControls = platform === 'win32' || platform === 'linux';
      assert.deepEqual(
        controls.map(button => button.getAttribute('aria-label')),
        hasCustomControls ? ['最小化窗口', '最大化窗口', '关闭窗口'] : [],
      );
      for (const control of controls) await harness.run(() => control.click());
      assert.deepEqual(calls, hasCustomControls ? ['minimize', 'maximize', 'close'] : []);
      calls.length = 0;

      const menu = await openMoreActions(harness);
      if (platform === 'web') {
        const enter = menuItem(menu, '进入全屏', 'menuitemcheckbox');
        assert.equal(enter.getAttribute('aria-checked'), 'false');
        await harness.run(() => enter.click());
        await renderHeader(harness, null, { isFullscreen: true, toggleFullscreen });
        const exit = menuItem(await openMoreActions(harness), '退出全屏', 'menuitemcheckbox');
        assert.equal(exit.getAttribute('aria-checked'), 'true');
        await harness.run(() => exit.click());
        assert.deepEqual(calls, ['fullscreen', 'fullscreen']);
      } else {
        const pin = menuItem(menu, '窗口置顶', 'menuitemcheckbox');
        assert.equal(pin.getAttribute('aria-checked'), 'false');
        await harness.run(() => pin.click());
        const activePin = 'button[aria-label="窗口置顶"][aria-pressed="true"]';
        const chip = header.querySelector<HTMLButtonElement>(activePin);
        assert.ok(chip);
        assert.ok(chip.querySelector('svg[stroke-width="2.4"]'));
        const reopenedMenu = await openMoreActions(harness);
        const checkedPin = menuItem(reopenedMenu, '窗口置顶', 'menuitemcheckbox');
        assert.equal(checkedPin.getAttribute('aria-checked'), 'true');
        await harness.run(() =>
          reopenedMenu.dispatchEvent(
            new harness.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
          ),
        );
        await harness.run(() => {
          chip.click();
          chip.click();
        });
        assert.equal(header.querySelector(activePin), null);
        const uncheckedPin = menuItem(
          await openMoreActions(harness),
          '窗口置顶',
          'menuitemcheckbox',
        );
        assert.equal(uncheckedPin.getAttribute('aria-checked'), 'false');
        assert.deepEqual(calls, ['pin:true', 'pin:false']);
      }
      if (hasCustomControls) {
        await harness.run(() => emitWindowState(true));
        assert.ok(header.querySelector('[aria-label="还原窗口"]'));
      }
    } finally {
      await harness.close();
    }
    if (platform !== 'web') assert.equal(unsubscribed, true);
  });
}

test('Header Electron 阅读态从更多操作打印或导出 PDF，并强调激活的侧栏图标', async () => {
  const harness = await createDomHarness();
  try {
    const calls: string[] = [];
    installElectron(harness, 'win32', {
      exportPdf: async filename => {
        calls.push(`pdf:${filename}`);
        return `${filename}.pdf`;
      },
      isAlwaysOnTop: async () => true,
    });
    const content = harness.document.createElement('article');
    content.innerHTML = '<p>正文</p>';
    harness.document.body.append(content);

    const viewport = createReaderViewportHandle({
      format: 'markdown',
      readingMode: 'scroll',
      containerRef: { current: null },
      contentRef: { current: content },
    });
    await renderHeader(harness, BOOK, { getViewport: () => viewport });

    const menu = await openMoreActions(harness);
    assert.ok(menuItem(menu, '打印文档'));
    await harness.run(() => menuItem(menu, '导出 PDF').click());
    assert.deepEqual(calls, ['pdf:测试书籍']);
    assert.ok(
      harness.container.querySelector(
        'button[aria-label="Toggle sidebar"] svg[stroke-width="2.4"]',
      ),
    );
    assert.ok(
      harness.container.querySelector('button[aria-label="窗口置顶"][aria-pressed="true"]'),
    );
  } finally {
    await harness.close();
  }
});

test('Header 无书时只显示品牌和通用操作，隐藏返回书架、添加书签及禅模式', async () => {
  const harness = await createDomHarness();
  try {
    await renderHeader(harness, null);
    const { container } = harness;
    assert.ok(container.textContent?.includes('LUMI//READ'));
    for (const label of ['回到书架', 'Add Bookmark', '禅模式', '打开本地文档']) {
      assert.equal(container.querySelector(`button[aria-label="${label}"]`), null, label);
    }
    const menu = await openMoreActions(harness);
    assert.ok(!menu.textContent?.includes('禅模式'));
  } finally {
    await harness.close();
  }
});

test('Header 阅读态保留可拖拽的文档标题，且没有 matchMedia 时仍可访问折叠操作', async () => {
  const harness = await createDomHarness();
  try {
    const calls: string[] = [];
    await renderHeader(harness, BOOK, { toggleZenMode: () => calls.push('zen') });
    const { container } = harness;
    assert.ok(!container.textContent?.includes('LUMI//READ'));
    const title = container.querySelector<HTMLElement>(`[title="${BOOK.title}"]`);
    assert.equal(title?.textContent, BOOK.title);
    assert.ok(title);
    for (let element: HTMLElement | null = title; element; element = element.parentElement) {
      const style = element.style as CSSStyleDeclaration & { WebkitAppRegion?: string };
      assert.notEqual(style.WebkitAppRegion, 'no-drag');
      if (element.tagName === 'HEADER') {
        assert.equal(style.WebkitAppRegion, 'drag');
        break;
      }
    }
    assert.equal(container.querySelector('button[aria-label="回到书架"]')?.textContent, '');

    const menu = await openMoreActions(harness);
    assert.equal(menuItem(menu, '后退阅读位置').disabled, true);
    assert.equal(menuItem(menu, '前进阅读位置').disabled, true);
    await harness.run(() => menuItem(menu, '禅模式', 'menuitemcheckbox').click());
    assert.deepEqual(calls, ['zen']);
  } finally {
    await harness.close();
  }
});

test('Header 骨架速览开启时显示可关闭的激活芯片，并与菜单同步', async () => {
  const harness = await createDomHarness();
  try {
    let skimMode = true;
    const render = () =>
      renderHeader(harness, BOOK, {
        isSkimMode: skimMode,
        toggleSkimMode: () => {
          skimMode = !skimMode;
        },
      });
    await render();
    const selector = 'button[aria-label="骨架速览"][aria-pressed="true"]';
    const chip = harness.container.querySelector<HTMLButtonElement>(selector);
    assert.ok(chip);
    const item = menuItem(await openMoreActions(harness), '骨架速览', 'menuitemcheckbox');
    assert.equal(item.getAttribute('aria-checked'), 'true');
    await harness.run(() => chip.click());
    await render();
    assert.equal(harness.container.querySelector(selector), null);
    assert.equal(item.getAttribute('aria-checked'), 'false');
  } finally {
    await harness.close();
  }
});
