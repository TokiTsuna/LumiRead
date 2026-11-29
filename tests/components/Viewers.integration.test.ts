import assert from 'node:assert/strict';
import test, { before, describe } from 'node:test';
import * as React from 'react';
import { MarkdownViewer } from '@/components/MarkdownViewer';
import { EpubViewer } from '@/components/EpubViewer';
import { useReader } from '@/hooks/useReader';
import { DEFAULT_SETTINGS, StorageService } from '@/services/storage';
import { parseMarkdown } from '@/services/markdownParser';
import {
  clearMermaidCache,
  initMermaidOnce,
  renderMermaidSvgSafe,
} from '@/services/mermaidService';
import { createPurifier } from '@/utils/sanitizeFactory';
import { READER_LAYOUT_CHANGE_EVENT } from '@/utils/readerScroll';
import type { BookMetadata, EpubChapter, Highlight, TextSelectionData } from '@/types/reader';
import { createAppHarness } from '../helpers/appHarness';
import { installTestClock } from '../helpers/async';
import { serializedWriteQueue } from '@/utils/writeQueue';

async function createViewerHarness(overrides: Record<string, unknown> = {}) {
  let frameId = 0;
  const frames = new Map<number, FrameRequestCallback>();
  const app = await createAppHarness({
    overrides: {
      ...overrides,
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        frames.set(++frameId, callback);
        return frameId;
      },
      cancelAnimationFrame: (id: number) => {
        frames.delete(id);
      },
    },
  });
  Object.defineProperties(app.window.HTMLElement.prototype, {
    clientHeight: { configurable: true, get: () => 400 },
    scrollHeight: { configurable: true, get: () => 1400 },
    clientWidth: { configurable: true, get: () => 800 },
    scrollWidth: { configurable: true, get: () => 2400 },
    offsetWidth: { configurable: true, get: () => 800 },
    offsetHeight: { configurable: true, get: () => 400 },
    offsetParent: {
      configurable: true,
      get(this: HTMLElement) {
        return this.parentElement;
      },
    },
  });
  app.window.HTMLElement.prototype.getBoundingClientRect = function () {
    return new app.window.DOMRect(0, this.matches('.reader-heading') ? 40 : 0, 800, 400);
  };
  app.window.Range.prototype.getBoundingClientRect = () => new app.window.DOMRect(10, 20, 120, 24);
  const scrolled: string[] = [];
  app.window.HTMLElement.prototype.scrollIntoView = function () {
    scrolled.push(this.id);
  };
  const flushFrames = () =>
    app.run(() => {
      const pending = Array.from(frames.values());
      frames.clear();
      pending.forEach(callback => callback(0));
    });
  return { app, flushFrames, scrolled };
}

function selectText(
  app: Awaited<ReturnType<typeof createAppHarness>>,
  element: Element,
): Promise<boolean> {
  return app.run(() => {
    const range = app.document.createRange();
    range.selectNodeContents(element);
    const selection = app.window.getSelection();
    assert.ok(selection);
    selection.removeAllRanges();
    selection.addRange(range);
    return element.dispatchEvent(new app.window.MouseEvent('mouseup', { bubbles: true }));
  });
}

describe('双 Viewer 完整挂载', () => {
  before(async () => {
    // The sanitizer needs a document that survives individual harnesses.
    createPurifier();
    // Vite's first dynamic import needs real timers before the tests install their clocks.
    await initMermaidOnce();
  });

  test('MarkdownViewer 真实 Provider 完整挂载：解析内容、props 高亮与搜索、划词、滚动恢复和 Mermaid 弹窗', async t => {
    const clock = installTestClock(t);
    const writeText = t.mock.fn(async (_text: string) => {});
    const { app, flushFrames } = await createViewerHarness({
      navigator: { userAgent: 'LumiRead test', clipboard: { writeText } },
    });
    const book: BookMetadata = {
      id: 'markdown-viewer',
      title: 'Markdown',
      format: 'markdown',
      fileSize: 10,
      addedAt: 1,
      lastReadAt: 1,
      readingProgress: 0,
    };
    const selections: TextSelectionData[] = [];
    const progress: number[] = [];
    const headings: string[] = [];
    const code = 'graph TD; ViewerA-->ViewerB';
    const source =
      '# Props heading\n\nHighlight Search <span id="select-text">Select</span>\n\n```mermaid\n' +
      code +
      '\n```';
    const highlight: Highlight = {
      id: 'markdown-highlight',
      bookId: book.id,
      text: 'Highlight',
      color: 'green',
      createdAt: 1,
    };
    const settings = { ...DEFAULT_SETTINGS, fontSize: 23, maxWidth: 900 };
    function ContextViewer() {
      const reader = useReader();
      return reader.currentBook ? React.createElement(MarkdownViewer) : null;
    }
    try {
      await StorageService.saveBook({ ...book, rawContent: '# Context heading\n\nContext body' });
      await app.render(React.createElement(ContextViewer));
      await app.run(() =>
        app.reader.loadMarkdownContent('# Context heading\n\nContext body', book),
      );
      assert.match(app.container.querySelector('article')?.textContent ?? '', /Context heading/);
      assert.ok(app.reader.mdParseResult);

      const rendered = await renderMermaidSvgSafe(code, 'paper', {
        renderFn: async () => ({
          svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>Viewer diagram</text></svg>',
        }),
      });
      assert.equal(rendered.success, true);
      const parsed = await parseMarkdown(source);
      await app.render(
        React.createElement(MarkdownViewer, {
          htmlContent: parsed.html,
          settings,
          highlights: [highlight],
          activeSearchQuery: 'Search',
          expectedMatchCount: 1,
          initialScrollPosition: '25',
          onTextSelected: selection => {
            selections.push(selection);
            app.ui.setTextSelection(selection);
          },
          onScrollProgress: value => {
            progress.push(value);
          },
          onActiveHeadingChange: heading => {
            headings.push(heading);
          },
        }),
      );
      const content = app.container.querySelector<HTMLElement>('article');
      const viewport = app.container.querySelector<HTMLElement>('#reader-scroll-container');
      assert.ok(content);
      assert.ok(viewport);
      assert.match(content.textContent ?? '', /Props heading/);
      assert.doesNotMatch(content.textContent ?? '', /Context heading/);
      assert.equal(content.style.fontSize, '23px');
      assert.equal(content.parentElement?.style.maxWidth, '900px');
      assert.equal(
        content.querySelector('[data-highlight-id="markdown-highlight"]')?.textContent,
        'Highlight',
      );
      assert.equal(content.querySelectorAll('mark.search-highlight').length, 1);
      assert.equal(content.querySelector('[data-search-index="0"]')?.textContent, 'Search');
      await app.run(() => clock.advance(200));
      await flushFrames();
      assert.equal(viewport.scrollTop, 250, '25% 初始位置必须传递到滚动 Hook');
      await app.run(() => {
        viewport.scrollTop = 500;
        viewport.dispatchEvent(new app.window.Event('scroll'));
      });
      await flushFrames();
      assert.equal(progress.at(-1), 50);
      assert.equal(headings.at(-1), 'heading-0');
      await app.run(() => clock.advance(250));
      await serializedWriteQueue.flush();
      assert.equal((await StorageService.getBookMeta(book.id))?.currentLocation, '50.00');

      const selectable = content.querySelector('#select-text');
      assert.ok(selectable);
      await selectText(app, selectable);
      assert.equal(selections.length, 1);
      assert.equal(selections[0].text, 'Select');
      assert.equal(selections[0].targetId, 'heading-0');
      assert.equal(selections[0].rect.width, 120);
      assert.equal(app.ui.textSelection?.text, 'Select');

      const card = content.querySelector<HTMLElement>('.lumi-mermaid-container');
      const sourceButton = card?.querySelector<HTMLButtonElement>(
        '[data-mermaid-view-action="source"]',
      );
      const diagramButton = card?.querySelector<HTMLButtonElement>(
        '[data-mermaid-view-action="diagram"]',
      );
      const svg = card?.querySelector('.mermaid-svg-container > svg');
      assert.ok(card && sourceButton && diagramButton && svg);
      let layoutChanges = 0;
      card.addEventListener(READER_LAYOUT_CHANGE_EVENT, () => layoutChanges++);
      await app.run(() => sourceButton.click());
      assert.equal(card.dataset.mermaidView, 'source');
      assert.equal(sourceButton.getAttribute('aria-pressed'), 'true');
      assert.equal(card.querySelector('.mermaid-print-source .hljs-keyword')?.textContent, 'graph');
      assert.equal(
        card.querySelector('.lumi-mermaid-header')?.getAttribute('data-lumi-decoration'),
        'true',
      );
      await app.run(() => diagramButton.click());
      assert.equal(card.querySelector('.mermaid-svg-container > svg'), svg);
      assert.equal(layoutChanges, 2);

      const zoom = content.querySelector<HTMLButtonElement>('.lumi-mermaid-zoom-btn');
      assert.ok(zoom);
      await app.run(() => zoom.click());
      assert.ok(app.document.querySelector('[data-modal="mermaid"] [role="dialog"]'));
      assert.equal(
        app.document.querySelector('[data-modal="mermaid"] [data-lumi-diagram] svg')?.textContent,
        'Viewer diagram',
      );
      await app.run(() =>
        app.document.querySelector<HTMLButtonElement>('[title="复制 Mermaid 原始代码"]')!.click(),
      );
      assert.deepEqual(writeText.mock.calls[0].arguments, [code]);
      await app.run(() =>
        app.window.dispatchEvent(
          new app.window.KeyboardEvent('keydown', { key: 'Escape', cancelable: true }),
        ),
      );
      const overlay = app.document.querySelector('[data-modal="mermaid"]');
      assert.equal(overlay?.getAttribute('data-exiting'), 'true');
      assert.equal(
        overlay?.querySelector('[data-lumi-diagram] svg')?.textContent,
        'Viewer diagram',
      );
      await app.run(() => clock.advance(120));
      assert.equal(app.document.querySelector('[data-modal="mermaid"]'), null);
      assert.ok(content.querySelector('[data-highlight-id="markdown-highlight"]'));
    } finally {
      await app.close();
      clearMermaidCache();
    }
  });

  for (const readingMode of ['scroll', 'paginated'] as const) {
    test(`EpubViewer ${readingMode} 真实 Provider 完整挂载：props 注入、划词、跨章链接与 EpubChapterHeader`, async t => {
      const clock = installTestClock(t);
      const { app, flushFrames, scrolled } = await createViewerHarness();
      const book: BookMetadata = {
        id: `epub-viewer-${readingMode}`,
        title: 'EPUB',
        format: 'epub',
        fileSize: 10,
        addedAt: 1,
        lastReadAt: 1,
        readingProgress: 0,
      };
      const chapters: EpubChapter[] = [
        {
          id: 'one',
          href: 'one.xhtml',
          title: '第一章',
          order: 0,
          htmlContent:
            '<p>Alpha Search <span id="select-one">Select</span></p><a href="two.xhtml#destination">Next</a>',
        },
        {
          id: 'two',
          href: 'two.xhtml',
          title: '第二章',
          order: 1,
          htmlContent: '<p id="destination">Beta Search <span id="select-two">Select</span></p>',
        },
      ];
      const highlights: Highlight[] = [
        {
          id: 'first',
          bookId: book.id,
          text: 'Alpha',
          chapterHref: 'one.xhtml',
          color: 'yellow',
          createdAt: 1,
        },
        {
          id: 'wrong-chapter',
          bookId: book.id,
          text: 'Search',
          chapterHref: 'other.xhtml',
          color: 'pink',
          createdAt: 1,
        },
        {
          id: 'second',
          bookId: book.id,
          text: 'Beta',
          chapterHref: 'two.xhtml',
          color: 'blue',
          createdAt: 1,
        },
      ];
      const changes: number[] = [];
      const anchors: (string | null)[] = [];
      const activeToc: string[] = [];
      const selections: TextSelectionData[] = [];
      const progress: number[] = [];
      const settings = { ...DEFAULT_SETTINGS, readingMode, fontSize: 22, maxWidth: 920 };
      function EpubScreen() {
        const [index, setIndex] = React.useState(0);
        const [anchor, setAnchor] = React.useState<string | null>(null);
        return React.createElement(EpubViewer, {
          bookId: book.id,
          chapters,
          currentChapterIndex: index,
          settings,
          onChapterChange: next => {
            changes.push(next);
            setIndex(next);
          },
          pendingAnchor: anchor,
          onPendingAnchorChange: next => {
            anchors.push(next);
            setAnchor(next);
          },
          onActiveTocChange: href => {
            activeToc.push(href);
          },
          onTextSelected: selection => {
            selections.push(selection);
          },
          onScrollProgress: value => {
            progress.push(value);
          },
          highlights,
          activeSearchQuery: 'Search',
          expectedMatchCount: 1,
          initialLocation: '25',
        });
      }
      const header = () => {
        const title = app.container.querySelector('span.truncate');
        assert.ok(title?.parentElement);
        return title.parentElement;
      };
      try {
        await StorageService.saveBook(book);
        await app.render();
        await app.run(() => app.reader.setCurrentBook(book));
        await app.render(React.createElement(EpubScreen));
        assert.equal(header().firstElementChild?.textContent, '第一章');
        assert.equal(header().lastElementChild?.textContent, '1 / 2 节');
        assert.equal(header().style.maxWidth, '920px');
        assert.equal(activeToc.at(-1), 'one.xhtml');
        let content = app.container.querySelector<HTMLElement>('article');
        const viewport = app.container.querySelector<HTMLElement>('#reader-scroll-container');
        assert.ok(content);
        assert.ok(viewport);
        assert.equal(content.style.fontSize, '22px');
        assert.equal(content.querySelector('[data-highlight-id="first"]')?.textContent, 'Alpha');
        assert.equal(content.querySelector('[data-highlight-id="wrong-chapter"]'), null);
        assert.equal(content.querySelector('[data-highlight-id="second"]'), null);
        assert.equal(content.querySelectorAll('mark.search-highlight').length, 1);
        assert.equal(content.querySelector('[data-search-index="0"]')?.textContent, 'Search');
        await app.run(() => clock.advance(200));
        await flushFrames();
        const axis = readingMode === 'paginated' ? 'scrollLeft' : 'scrollTop';
        assert.equal(viewport[axis], readingMode === 'paginated' ? 400 : 250);
        await app.run(() => {
          viewport[axis] = readingMode === 'paginated' ? 800 : 500;
          viewport.dispatchEvent(new app.window.Event('scroll'));
        });
        await flushFrames();
        assert.ok(progress.at(-1)! > 0 && progress.at(-1)! < 50);
        await app.run(() => clock.advance(250));
        await serializedWriteQueue.flush();
        assert.equal((await StorageService.getBookMeta(book.id))?.currentLocation, '50.00');
        const selectable = content.querySelector('#select-one');
        assert.ok(selectable);
        await selectText(app, selectable);
        assert.equal(selections[0].text, 'Select');
        assert.equal(selections[0].chapterHref, 'one.xhtml');
        assert.equal(selections[0].rect.width, 120);

        const link = content.querySelector('a');
        assert.ok(link);
        await app.run(() => link.click());
        await flushFrames();
        assert.deepEqual(changes, [1]);
        assert.equal(
          app.reader.currentChapterIndex,
          0,
          '显式 props 的切章回调应独立于 Context fallback',
        );
        assert.equal(header().firstElementChild?.textContent, '第二章');
        assert.equal(header().lastElementChild?.textContent, '2 / 2 节');
        assert.equal(activeToc.at(-1), 'two.xhtml');
        assert.deepEqual(anchors, ['destination', null]);
        assert.deepEqual(scrolled, ['destination']);
        content = app.container.querySelector<HTMLElement>('article');
        assert.ok(content);
        assert.equal(content.querySelector('[data-highlight-id="first"]'), null);
        assert.equal(content.querySelector('[data-highlight-id="second"]')?.textContent, 'Beta');
        assert.equal(content.querySelectorAll('mark.search-highlight').length, 1);
        const nextSelection = content.querySelector('#select-two');
        assert.ok(nextSelection);
        await selectText(app, nextSelection);
        assert.equal(selections.at(-1)?.chapterHref, 'two.xhtml');
        const previous = Array.from(app.container.querySelectorAll('button')).find(button =>
          button.textContent?.includes('上一节'),
        );
        assert.ok(previous);
        await app.run(() => previous.click());
        assert.deepEqual(changes, [1, 0]);
        assert.equal(header().firstElementChild?.textContent, '第一章');
      } finally {
        await app.close();
      }
    });
  }
});
