import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { createClockedTest } from '../helpers/async.ts';
const { test } = createClockedTest();
import 'fake-indexeddb/auto';
import * as React from 'react';
import { MarkdownViewer } from '../../src/components/MarkdownViewer';
import { ReaderContext } from '../../src/contexts/ReaderContext';
import { ProgressSetContext } from '../../src/contexts/ProgressContext';
import { UIProvider } from '@/contexts/UIContext';
import { ReadingHotkeys } from '../helpers/readingHotkeys';
import { DEFAULT_SETTINGS } from '../../src/services/storage';
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/jsdom';

for (const format of ['markdown', 'txt'] as const) {
  test(`MarkdownViewer ${format} 双栏分页渲染、按钮、键盘和横向进度恢复`, async () => {
    const frames: FrameRequestCallback[] = [];
    const env = await installDomGlobals({
      overrides: {
        requestAnimationFrame: (cb: FrameRequestCallback) => frames.push(cb),
      },
    });
    let finishFonts!: () => void;
    Object.defineProperty(env.document, 'fonts', {
      configurable: true,
      value: {
        ready: new Promise<void>(resolve => {
          finishFonts = resolve;
        }),
      },
    });
    const { createRoot } = await import('react-dom/client');
    const host = env.document.createElement('div');
    env.document.body.append(host);
    const root = trackReactRoot(createRoot(host));
    const progress: number[] = [];
    const value = {
      books: [],
      currentBook: { id: 'book', format },
      pendingAnchor: null,
      setPendingAnchor: () => {},
      setActiveTocId: () => {},
      persistProgress: (p: number) => progress.push(p),
    } as unknown as import('../../src/contexts/ReaderContext').ReaderContextType;
    const render = (readingMode: 'paginated' | 'scroll') =>
      root.render(
        React.createElement(
          ReaderContext.Provider,
          { value },
          React.createElement(
            ProgressSetContext.Provider,
            { value: () => {} },
            React.createElement(
              UIProvider,
              null,
              React.createElement(ReadingHotkeys),
              React.createElement(MarkdownViewer, {
                htmlContent: '<h1 class="reader-heading" id="heading">标题</h1><p>正文</p>',
                settings: { ...DEFAULT_SETTINGS, enableMermaid: false, readingMode },
                initialScrollPosition: '50',
              }),
            ),
          ),
        ),
      );
    const flush = () => {
      const pending = frames.splice(0);
      pending.forEach(cb => cb(0));
    };
    try {
      await React.act(async () => render('paginated'));
      const viewport = host.querySelector<HTMLElement>('#reader-scroll-container')!;
      assert.ok(viewport.classList.contains('epub-page-viewport'));
      assert.ok(viewport.querySelector('article')?.classList.contains('md:columns-2'));
      Object.defineProperties(viewport, {
        clientWidth: { value: 800 },
        scrollWidth: { value: 2400 },
        clientHeight: { value: 600 },
        scrollHeight: { value: 600 },
      });
      await React.act(async () => {
        finishFonts();
        await Promise.resolve();
        await Promise.resolve();
        env.window.dispatchEvent(new env.window.Event('resize'));
        flush();
      });
      assert.equal(viewport.scrollLeft, 800, '恢复横向 50% 进度');
      const next = host.querySelector<HTMLButtonElement>('[aria-label="下一页"]')!;
      const prev = host.querySelector<HTMLButtonElement>('[aria-label="上一页"]')!;
      assert.ok(next && prev);
      await React.act(async () => next.click());
      assert.equal(viewport.scrollLeft, 1600);
      assert.equal(next.disabled, true);
      await React.act(async () => {
        viewport.dispatchEvent(new env.window.Event('scroll'));
        flush();
      });
      assert.equal(progress.at(-1), 100);
      for (const [key, expected] of [
        ['ArrowLeft', 800],
        ['K', 0],
        ['j', 800],
        ['ArrowRight', 1600],
      ] as const) {
        await React.act(async () =>
          env.document.dispatchEvent(
            new env.window.KeyboardEvent('keydown', { key, bubbles: true }),
          ),
        );
        assert.equal(viewport.scrollLeft, expected);
      }
      await React.act(async () => prev.click());
      assert.equal(viewport.scrollLeft, 800);
      await React.act(async () => render('scroll'));
      assert.equal(host.querySelector('[aria-label="下一页"]'), null);
      assert.ok(viewport.classList.contains('overflow-y-auto'));
    } finally {
      await React.act(async () => root.unmount());
      env.restore();
    }
  });
}
