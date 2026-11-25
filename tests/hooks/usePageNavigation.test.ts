import 'fake-indexeddb/auto';
import * as React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { UIProvider, type UIContextType } from '@/contexts/UIContext';
import { DeleteConfirmDialog } from '@/components/sidebar/DeleteConfirmDialog';
import { usePageNavigation, type UsePageNavigationResult } from '@/hooks/usePageNavigation';
import { useOptionalUIActions, useUI } from '@/hooks/useUI';
import { createReaderViewportHandle } from '@/types/viewport';
import { dispatchReaderLayoutChange } from '@/utils/readerScroll';
import { createDomHarness } from '../helpers/jsdomHarness';
import { ReadingHotkeys } from '../helpers/readingHotkeys';

const NAVIGATION_KEYS = [
  ['j', 'next'],
  ['J', 'next'],
  ['ArrowRight', 'next'],
  ['ArrowDown', 'next'],
  ['PageDown', 'next'],
  ['k', 'prev'],
  ['K', 'prev'],
  ['ArrowLeft', 'prev'],
  ['ArrowUp', 'prev'],
  ['PageUp', 'prev'],
] as const;

async function mountPageNavigation(connected = true) {
  const harness = await createDomHarness({
    overrides: {
      requestAnimationFrame: undefined,
      cancelAnimationFrame: undefined,
      getComputedStyle: () => ({ columnGap: '40px' }),
    },
  });
  let navigation!: UsePageNavigationResult;
  let ui!: UIContextType;
  const pageWrites: number[] = [];
  const scrollCalls: ScrollToOptions[] = [];

  function PageReader({ enabled }: { enabled: boolean }): React.ReactElement {
    const containerRef = React.useRef<HTMLDivElement>(null);
    const contentRef = React.useRef<HTMLElement>(null);
    const uiActions = useOptionalUIActions();
    navigation = usePageNavigation({ containerRef, contentRef, enabled });
    const registerViewport = uiActions?.registerViewport;
    const { goPrevPage, goNextPage, goToPage } = navigation;
    React.useEffect(() => {
      if (!registerViewport) return;
      return registerViewport(
        createReaderViewportHandle({
          format: 'markdown',
          readingMode: enabled ? 'paginated' : 'scroll',
          containerRef,
          contentRef,
          goPrevPage,
          goNextPage,
          goToPage,
        }),
      );
    }, [registerViewport, enabled, goPrevPage, goNextPage, goToPage]);
    return React.createElement(
      'div',
      {
        id: 'reader-scroll-container',
        'data-reader-viewport': 'true',
        ref: containerRef,
        'data-reading-mode': enabled ? 'paginated' : 'scroll',
      },
      React.createElement('article', { ref: contentRef }),
    );
  }

  function UiProbe(): null {
    ui = useUI();
    return null;
  }

  const render = async (enabled: boolean | null, deleteOpen = false) => {
    const reader = enabled === null ? null : React.createElement(PageReader, { enabled });
    await harness.render(
      connected
        ? React.createElement(
            UIProvider,
            null,
            React.createElement(UiProbe),
            React.createElement(ReadingHotkeys),
            reader,
            React.createElement(DeleteConfirmDialog, {
              open: deleteOpen,
              title: '删除书籍',
              message: '确认删除当前书籍？',
              onConfirm() {},
              onCancel() {},
            }),
          )
        : React.createElement(React.Fragment, null, reader),
    );
  };

  const viewport = () => {
    const element = harness.document.getElementById('reader-scroll-container');
    assert.ok(element);
    return element;
  };

  await render(true);
  const element = viewport();
  let scrollLeft = 0;
  Object.defineProperties(element, {
    clientWidth: { value: 800, configurable: true },
    scrollWidth: { value: 4160, configurable: true },
    clientHeight: { value: 600, configurable: true },
    scrollLeft: {
      get: () => scrollLeft,
      set: (value: number) => {
        pageWrites.push(value);
        scrollLeft = value;
      },
    },
  });
  element.scrollBy = (options?: ScrollToOptions | number) => {
    assert.equal(typeof options, 'object');
    if (typeof options === 'object') scrollCalls.push(options);
  };
  await harness.run(() => harness.window.dispatchEvent(new harness.window.Event('resize')));

  return {
    ...harness,
    render,
    viewport,
    pageWrites,
    scrollCalls,
    navigation: () => navigation,
    ui: () => ui,
    async press(key: string, init: KeyboardEventInit = {}, target: EventTarget = harness.document) {
      const event = new harness.window.KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      });
      await harness.run(() => target.dispatchEvent(event));
      return event;
    },
  };
}

for (const enabled of [true, false]) {
  const mode = enabled ? 'paginated' : 'scroll';
  test(`usePageNavigation 与全局入口同时挂载时 ${mode} 所有导航键只执行一次并遵守模态隔离`, async () => {
    const harness = await mountPageNavigation();
    try {
      await harness.render(enabled);
      const viewport = harness.viewport();
      for (const [key, direction] of NAVIGATION_KEYS) {
        viewport.scrollLeft = 1680;
        harness.pageWrites.length = 0;
        harness.scrollCalls.length = 0;
        assert.equal((await harness.press(key)).defaultPrevented, true, key);
        if (enabled) {
          assert.deepEqual(harness.pageWrites, [direction === 'next' ? 2520 : 840], key);
          assert.deepEqual(harness.scrollCalls, [], key);
        } else {
          const distance = key === 'PageUp' || key === 'PageDown' ? 600 : 120;
          assert.deepEqual(
            harness.scrollCalls,
            [
              {
                top: direction === 'next' ? distance : -distance,
                behavior: 'smooth',
              },
            ],
            key,
          );
          assert.deepEqual(harness.pageWrites, [], key);
        }
      }

      harness.pageWrites.length = 0;
      harness.scrollCalls.length = 0;
      const unregister = await harness.run(() => harness.ui().registerModal('reader-modal'));
      for (const [key] of NAVIGATION_KEYS)
        assert.equal((await harness.press(key)).defaultPrevented, false);
      assert.deepEqual(harness.pageWrites, []);
      assert.deepEqual(harness.scrollCalls, []);
      await harness.run(unregister);

      await harness.render(enabled, true);
      assert.equal(harness.ui().isAnyModalOpen, true);
      const dialog = harness.document.querySelector('[data-confirm-dialog]');
      assert.ok(dialog);
      for (const [key] of NAVIGATION_KEYS) {
        assert.equal((await harness.press(key, {}, dialog)).defaultPrevented, false);
        assert.equal((await harness.press(key)).defaultPrevented, false);
      }
      assert.deepEqual(harness.pageWrites, [], 'DeleteConfirmDialog 不得让背景翻页');
      assert.deepEqual(harness.scrollCalls, [], 'DeleteConfirmDialog 不得让背景滚动');
      await harness.render(enabled);
      assert.equal(harness.ui().isAnyModalOpen, false);
      await harness.press('J');
      assert.equal(enabled ? harness.pageWrites.length : harness.scrollCalls.length, 1);
    } finally {
      await harness.close();
    }
  });
}

test('usePageNavigation 保留列间距和分页边界，切换模式或卸载后注销分页动作', async () => {
  const harness = await mountPageNavigation();
  try {
    assert.equal(harness.navigation().pageCount, 5);
    assert.equal(harness.navigation().pageWidth, 800);
    await harness.run(() => harness.navigation().goToPage(99));
    assert.equal(harness.viewport().scrollLeft, 3360);
    harness.pageWrites.length = 0;
    await harness.press('J');
    assert.deepEqual(harness.pageWrites, [], '末页不得继续前进');
    await harness.run(() => harness.navigation().goToPage(-1));
    harness.pageWrites.length = 0;
    await harness.press('K');
    assert.deepEqual(harness.pageWrites, [], '首页不得继续后退');

    await harness.render(false);
    await harness.run(() => harness.ui().navigatePage('next'));
    assert.deepEqual(harness.pageWrites, [], '滚动模式必须注销分页动作');
    await harness.render(true);
    await harness.press('J');
    assert.deepEqual(harness.pageWrites, [840], '重新启用分页仍只翻一页');
    const viewport = harness.viewport();
    harness.pageWrites.length = 0;
    await harness.render(null);
    await harness.run(() => harness.ui().navigatePage('next'));
    assert.deepEqual(harness.pageWrites, [], 'Viewer 卸载后不得调用旧分页动作');
    assert.equal(viewport.scrollLeft, 840);
    assert.equal((await harness.press('J')).defaultPrevented, false, '无阅读区时不拦截导航键');
  } finally {
    await harness.close();
  }
});

test('独立 usePageNavigation 不安装键盘监听，公开分页动作仍然可用', async () => {
  const harness = await mountPageNavigation(false);
  try {
    for (const [key] of NAVIGATION_KEYS)
      assert.equal((await harness.press(key)).defaultPrevented, false);
    assert.deepEqual(harness.pageWrites, []);
    await harness.run(() => harness.navigation().goNextPage());
    assert.deepEqual(harness.pageWrites, [840]);
    await harness.run(() => harness.navigation().goPrevPage());
    assert.deepEqual(harness.pageWrites, [840, 0]);
  } finally {
    await harness.close();
  }
});

test('usePageNavigation 忽略 [data-tts-active] 属性切换，仅响应 lumi-layout-change 重算页数', async () => {
  const harness = await mountPageNavigation(false);
  try {
    const viewport = harness.viewport();
    const article = viewport.querySelector('article')!;
    let currentScrollWidth = 4160;
    let scrollWidthReads = 0;
    Object.defineProperty(viewport, 'scrollWidth', {
      configurable: true,
      get: () => {
        scrollWidthReads++;
        return currentScrollWidth;
      },
    });

    // 1. 模拟 TTS 切句属性变更与复制按钮 DOM 切换：不应触发分页重算。
    scrollWidthReads = 0;
    const p = harness.document.createElement('p');
    p.textContent = '朗读段落';
    article.appendChild(p);
    p.setAttribute('data-tts-active', 'true');
    p.removeAttribute('data-tts-active');
    await harness.run(async () => {
      await Promise.resolve();
    });
    assert.equal(scrollWidthReads, 0, '属性与子树微小变更不得再由 MutationObserver 触发分页重算');

    // 2. 显式派发 lumi-layout-change（Mermaid / 折叠触发）：立即重新量页。
    currentScrollWidth = 5840;
    await harness.run(() => dispatchReaderLayoutChange(p));
    assert.ok(scrollWidthReads >= 1, 'lumi-layout-change 必须触发重新量页');
    assert.equal(harness.navigation().pageCount, 7);
  } finally {
    await harness.close();
  }
});
