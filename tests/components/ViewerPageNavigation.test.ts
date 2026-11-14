import 'fake-indexeddb/auto';
import * as React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EpubViewer } from '@/components/EpubViewer';
import { MarkdownViewer } from '@/components/MarkdownViewer';
import { HelpModal } from '@/components/HelpModal';
import { BottomBar } from '@/components/BottomBar';
import { ReaderContext, type ReaderContextType } from '@/contexts/ReaderContext';
import { ProgressSetContext, ProgressStateContext } from '@/contexts/ProgressContext';
import { UIProvider, type UIContextType } from '@/contexts/UIContext';
import { useUI } from '@/hooks/useUI';
import { DEFAULT_SETTINGS } from '@/services/storage';
import { createDomHarness } from '../helpers/jsdomHarness';
import { ReadingHotkeys } from '../helpers/readingHotkeys';

for (const format of ['epub', 'markdown'] as const) {
  test(`${format} Viewer 双栏分页共享键盘翻页、边界、输入与对话框让位及监听清理`, async () => {
    const frames: FrameRequestCallback[] = [];
    const harness = await createDomHarness({
      overrides: {
        requestAnimationFrame: (callback: FrameRequestCallback) => frames.push(callback),
      },
    });
    const flushFrames = () => frames.splice(0).forEach(callback => callback(0));
    const chapter = {
      id: 'one',
      href: 'one.xhtml',
      title: '第一章',
      order: 0,
      htmlContent: '<p>正文</p>',
    };
    const reader = {
      books: [],
      currentBook: { id: 'book', format },
      epubParseResult: { chapters: [chapter] },
      currentChapterIndex: 0,
      setCurrentChapterIndex: () => {},
      setActiveTocId: () => {},
      persistProgress: () => {},
      pendingAnchor: null,
      setPendingAnchor: () => {},
    } as unknown as ReaderContextType;
    let ui!: UIContextType;
    function UiProbe(): null {
      ui = useUI();
      return null;
    }
    const render = (readingMode: 'paginated' | 'scroll', helpOpen = false) => {
      const settings = { ...DEFAULT_SETTINGS, enableMermaid: false, readingMode };
      const viewer =
        format === 'epub'
          ? React.createElement(EpubViewer, { settings })
          : React.createElement(MarkdownViewer, { settings, htmlContent: '<p>正文</p>' });
      return harness.render(
        React.createElement(
          ReaderContext.Provider,
          { value: reader },
          React.createElement(
            ProgressSetContext.Provider,
            { value: () => {} },
            React.createElement(
              UIProvider,
              null,
              React.createElement(UiProbe),
              React.createElement(ReadingHotkeys),
              React.createElement(
                ProgressStateContext.Provider,
                { value: 50 },
                viewer,
                React.createElement(BottomBar),
              ),
              helpOpen ? React.createElement(HelpModal, { isOpen: true }) : null,
            ),
          ),
        ),
      );
    };
    const press = async (
      key: string,
      target: EventTarget = harness.document,
      init: KeyboardEventInit = {},
    ) => {
      const event = new harness.window.KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      });
      await harness.run(() => target.dispatchEvent(event));
      return event;
    };
    try {
      await render('paginated');
      const viewport = harness.container.querySelector<HTMLElement>('#reader-scroll-container')!;
      Object.defineProperties(viewport, {
        clientWidth: { value: 800 },
        scrollWidth: { value: 2400 },
      });
      await harness.run(() => {
        harness.window.dispatchEvent(new harness.window.Event('resize'));
        flushFrames();
      });
      for (const [key, expected] of [
        ['ArrowLeft', 0],
        ['ArrowRight', 800],
        ['j', 1600],
        ['J', 1600],
        ['ArrowLeft', 800],
        ['k', 0],
        ['K', 0],
        ['J', 800],
        ['ArrowDown', 1600],
        ['ArrowUp', 800],
        ['PageDown', 1600],
        ['PageUp', 800],
      ] as const) {
        assert.equal((await press(key)).defaultPrevented, true, `${key} 应阻止默认滚动`);
        assert.equal(viewport.scrollLeft, expected, `${key} 只翻一页且不越界`);
      }

      for (const init of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
        assert.equal((await press('ArrowRight', harness.document, init)).defaultPrevented, false);
        assert.equal(viewport.scrollLeft, 800, '带修饰键的快捷键应让位');
      }
      const prevented = new harness.window.KeyboardEvent('keydown', {
        key: 'ArrowRight',
        bubbles: true,
        cancelable: true,
      });
      prevented.preventDefault();
      await harness.run(() => harness.document.dispatchEvent(prevented));
      assert.equal(viewport.scrollLeft, 800, '已处理的事件不得再次翻页');
      assert.equal((await press('x')).defaultPrevented, false);

      for (const tag of ['input', 'textarea', 'select', 'div']) {
        const control = harness.document.createElement(tag);
        if (tag === 'div') control.setAttribute('contenteditable', 'true');
        harness.document.body.append(control);
        control.focus();
        for (const key of ['ArrowLeft', 'ArrowRight', 'j', 'k']) {
          assert.equal((await press(key, control)).defaultPrevented, false);
          assert.equal(viewport.scrollLeft, 800, `${tag} 内按键不得触发背景翻页`);
        }
        assert.equal((await press('ArrowRight')).defaultPrevented, false);
        assert.equal(viewport.scrollLeft, 800, '焦点仍在输入控件时也让位于文档级按键');
        control.remove();
      }

      for (const modalId of ['settings', 'mermaid', 'other-modal']) {
        const unregister = await harness.run(() => ui.registerModal(modalId));
        assert.equal((await press('ArrowRight')).defaultPrevented, false);
        assert.equal(viewport.scrollLeft, 800, `${modalId} 注册期间应让位`);
        await harness.run(unregister);
      }
      const scrollCalls: ScrollToOptions[] = [];
      Object.defineProperty(viewport, 'scrollTo', {
        value: (options: ScrollToOptions) => {
          scrollCalls.push(options);
          viewport.scrollTop = options.top ?? viewport.scrollTop;
          viewport.scrollLeft = options.left ?? viewport.scrollLeft;
          viewport.dispatchEvent(new harness.window.Event('scroll'));
          flushFrames();
        },
      });
      viewport.scrollTop = 120;
      await harness.run(() =>
        harness.container.querySelector<HTMLButtonElement>('[aria-label="回到顶部"]')!.click(),
      );
      assert.deepEqual(scrollCalls, [{ top: 0, left: 0, behavior: 'smooth' }]);
      assert.equal(viewport.scrollTop, 0);
      assert.equal(viewport.scrollLeft, 0, 'BottomBar 同时回到分页首页');
      assert.equal(
        harness.container.querySelector<HTMLButtonElement>('[aria-label="上一页"]')!.disabled,
        true,
        '回首页后同步更新分页状态',
      );
      await press('ArrowRight');
      await render('paginated', true);
      for (const key of ['ArrowLeft', 'ArrowRight', 'J', 'K']) {
        await press(key, harness.document.activeElement!);
        assert.equal(viewport.scrollLeft, 800, 'HelpModal 打开时不得翻动背景页');
      }

      await render('scroll');
      const scrollViewport = harness.container.querySelector<HTMLElement>(
        '#reader-scroll-container',
      )!;
      const before = scrollViewport.scrollLeft;
      const verticalScrolls: ScrollToOptions[] = [];
      scrollViewport.scrollBy = (options?: ScrollToOptions | number) => {
        assert.equal(typeof options, 'object');
        if (typeof options === 'object') verticalScrolls.push(options);
      };
      assert.equal((await press('ArrowRight')).defaultPrevented, true);
      assert.deepEqual(verticalScrolls, [{ top: 120, behavior: 'smooth' }]);
      assert.equal(scrollViewport.scrollLeft, before, '连续滚动模式不应触发分页动作');

      await render('paginated');
      const remounted = harness.container.querySelector<HTMLElement>('#reader-scroll-container')!;
      if (remounted !== viewport) {
        Object.defineProperties(remounted, {
          clientWidth: { value: 800 },
          scrollWidth: { value: 2400 },
        });
      }
      remounted.scrollLeft = 0;
      await press('ArrowRight');
      assert.equal(remounted.scrollLeft, 800, '重新启用分页后每次按键仍只翻一页');
      await harness.unmount();
      assert.equal((await press('ArrowRight')).defaultPrevented, false, '卸载后必须移除监听');
      assert.equal(remounted.scrollLeft, 800);
    } finally {
      await harness.close();
    }
  });
}
