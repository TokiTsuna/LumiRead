import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { createNavigationCoordinator } from '@/controllers/navigationCoordinator';
import { useNavigationExecutor } from '@/hooks/reader/useNavigationExecutor';
import { selectReaderTocItem } from '@/utils/tocNavigation';
import { registerHeadingUnfolder } from '@/utils/readerNavigation';
import type { EpubParseResult } from '@/services/epubParser';
import type { BookMetadata, EpubChapter } from '@/types/reader';
import { createDomHarness } from '../helpers/jsdomHarness';
import { createAnimationFrames } from '../helpers/animationFrames';

test('竞争导航（Highlight → Search → TOC 连续点击）仅最后一次生效，旧意图全部取消', async () => {
  const frames = createAnimationFrames();
  const harness = await createDomHarness({ overrides: frames.overrides });
  const coordinator = createNavigationCoordinator();
  const scrolled: string[] = [];

  try {
    const contentRef = React.createRef<HTMLDivElement>();
    const containerRef = React.createRef<HTMLDivElement>();
    const book: BookMetadata = {
      id: 'compete-book',
      title: 'Compete',
      format: 'markdown',
      fileSize: 100,
      addedAt: 0,
      lastReadAt: 0,
      readingProgress: 0,
    };

    function Harness() {
      useNavigationExecutor({
        coordinator,
        format: 'markdown',
        bookId: book.id,
        chapterIndex: 0,
        contentReady: true,
        containerRef,
        contentRef,
        primary: true,
      });
      return React.createElement(
        'div',
        { ref: containerRef, 'data-reader-viewport': 'true' },
        React.createElement('article', {
          ref: contentRef,
          className: 'reader-content',
          dangerouslySetInnerHTML: {
            __html:
              '<h2 id="toc-target" class="reader-heading">目录目标</h2>' +
              '<p><mark data-highlight-id="hl-1">高亮</mark></p>' +
              '<p><mark class="search-highlight" data-search-index="3">搜索</mark></p>',
          },
        }),
      );
    }

    await harness.render(React.createElement(Harness));
    harness.window.HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(
        this.id ||
          this.getAttribute('data-highlight-id') ||
          `search-${this.getAttribute('data-search-index')}`,
      );
    };

    // 在同一帧内连续触发 Highlight → Search → TOC，只有最后一次 TOC 生效。
    await harness.run(() => {
      coordinator.dispatch({
        type: 'highlight',
        bookId: book.id,
        highlightId: 'hl-1',
      });
      coordinator.dispatch({
        type: 'search',
        bookId: book.id,
        matchIndex: 3,
      });
      selectReaderTocItem(
        {
          currentBook: book,
          epubParseResult: null,
          currentChapterIndex: 0,
          setCurrentChapterIndex: () => {},
          setPendingAnchor: () => {},
          setActiveTocId: () => {},
          navigation: coordinator,
        },
        { id: 'toc-1', title: '目录目标', level: 2, targetId: 'toc-target' },
      );
    });

    await harness.run(() => frames.flush());
    assert.deepEqual(scrolled, ['toc-target'], '竞争导航中必须仅执行最后一次 TOC 意图');
  } finally {
    await harness.close();
  }
});

test('EPUB 无 hash TOC 跳转清除旧 pendingAnchor 并落到新章节起点', async () => {
  const frames = createAnimationFrames();
  const harness = await createDomHarness({ overrides: frames.overrides });
  const coordinator = createNavigationCoordinator();

  const chapters: EpubChapter[] = [
    { id: 'ch0', title: 'Ch 0', href: 'OEBPS/ch0.xhtml', htmlContent: '<p>0</p>', order: 0 },
    {
      id: 'ch1',
      title: 'Ch 1',
      href: 'OEBPS/ch1.xhtml',
      htmlContent: '<p id="stale-anchor">1</p>',
      order: 1,
    },
  ];
  const book: BookMetadata = {
    id: 'epub-toc-clear',
    title: 'EPUB',
    format: 'epub',
    fileSize: 100,
    addedAt: 0,
    lastReadAt: 0,
    readingProgress: 0,
  };
  const epubParseResult: EpubParseResult = {
    metadata: book,
    chapters,
    toc: [],
    blobUrls: [],
  };

  try {
    let chapter = 0;
    let ready = true;
    const pendingAnchorHistory: (string | null)[] = [];
    const scrolledIntoView: string[] = [];
    const containerRef = React.createRef<HTMLDivElement>();
    const contentRef = React.createRef<HTMLDivElement>();

    function Harness() {
      useNavigationExecutor({
        coordinator,
        format: 'epub',
        bookId: book.id,
        chapterIndex: chapter,
        contentReady: ready,
        containerRef,
        contentRef,
        onPendingAnchorCleared: () => pendingAnchorHistory.push(null),
        primary: true,
      });
      return React.createElement(
        'div',
        { ref: containerRef, 'data-reader-viewport': 'true' },
        React.createElement('article', {
          ref: contentRef,
          className: 'reader-content',
          dangerouslySetInnerHTML: { __html: chapters[chapter].htmlContent },
        }),
      );
    }

    await harness.render(React.createElement(Harness));
    const container = containerRef.current!;
    Object.defineProperties(container, {
      scrollHeight: { value: 1200, configurable: true },
      clientHeight: { value: 400, configurable: true },
    });
    container.scrollTop = 360;
    harness.window.HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolledIntoView.push(this.id);
    };

    // 先产生一个带 hash 的旧意图，紧接着点击无 hash 的 EPUB TOC 项。
    await harness.run(() => {
      coordinator.dispatch({
        type: 'anchor',
        bookId: book.id,
        chapterIndex: 1,
        anchor: 'stale-anchor',
      });
      selectReaderTocItem(
        {
          currentBook: book,
          epubParseResult,
          currentChapterIndex: 0,
          setCurrentChapterIndex: next => {
            chapter = next;
          },
          setPendingAnchor: anchor => pendingAnchorHistory.push(anchor),
          setActiveTocId: () => {},
          navigation: coordinator,
        },
        { id: 'toc-ch1', title: 'Ch 1', href: 'OEBPS/ch1.xhtml', level: 1 },
      );
    });

    assert.equal(pendingAnchorHistory[0], null, '无 hash EPUB TOC 必须立即清除旧 pendingAnchor');
    ready = false;
    await harness.render(React.createElement(Harness));
    await harness.run(() => frames.flush());
    assert.equal(container.scrollTop, 360, '章节正文就绪前不得提前滚动');

    ready = true;
    await harness.render(React.createElement(Harness));
    await harness.run(() => frames.flush());
    assert.equal(container.scrollTop, 0, '无 hash EPUB TOC 必须回到新章节起点');
    assert.deepEqual(scrolledIntoView, [], '旧的 stale-anchor 不得再触发滚动');
  } finally {
    await harness.close();
  }
});

test('跨章节导航在目标章提交后单帧执行，换书/手动切章/卸载自动取消旧意图', async () => {
  const frames = createAnimationFrames();
  const harness = await createDomHarness({ overrides: frames.overrides });
  const coordinator = createNavigationCoordinator();

  try {
    let bookId = 'book-1';
    let chapter = 0;
    let ready = true;
    const scrolled: string[] = [];
    const containerRef = React.createRef<HTMLDivElement>();
    const contentRef = React.createRef<HTMLDivElement>();

    function Harness() {
      useNavigationExecutor({
        coordinator,
        format: 'epub',
        bookId,
        chapterIndex: chapter,
        contentReady: ready,
        containerRef,
        contentRef,
        primary: true,
      });
      return React.createElement(
        'div',
        { ref: containerRef, 'data-reader-viewport': 'true' },
        React.createElement(
          'article',
          { ref: contentRef, className: 'reader-content' },
          React.createElement(
            'mark',
            { className: 'search-highlight', 'data-search-index': String(chapter) },
            ready ? `chapter ${chapter}` : 'loading',
          ),
        ),
      );
    }

    await harness.render(React.createElement(Harness));
    harness.window.HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.textContent ?? '');
    };

    // 跨章请求：目标第 1 章
    await harness.run(() => {
      coordinator.dispatch({ type: 'search', bookId, matchIndex: 1, chapterIndex: 1 });
    });
    await harness.run(() => frames.flush());
    assert.deepEqual(scrolled, []);

    chapter = 1;
    ready = false;
    await harness.render(React.createElement(Harness));
    await harness.run(() => frames.flush());
    assert.deepEqual(scrolled, [], '正文未就绪不得滚动');

    ready = true;
    await harness.render(React.createElement(Harness));
    await harness.run(() => frames.flush());
    assert.deepEqual(scrolled, ['chapter 1']);

    // 换书取消旧意图
    await harness.run(() => {
      coordinator.dispatch({ type: 'search', bookId, matchIndex: 1, chapterIndex: 1 });
    });
    bookId = 'book-2';
    await harness.render(React.createElement(Harness));
    await harness.run(() => frames.flush());
    assert.deepEqual(scrolled, ['chapter 1']);

    // 卸载取消旧意图
    await harness.run(() => {
      coordinator.dispatch({ type: 'search', bookId, matchIndex: 1, chapterIndex: 1 });
    });
    await harness.unmount();
    await harness.run(() => frames.flush());
    assert.deepEqual(scrolled, ['chapter 1']);
  } finally {
    await harness.close();
  }
});

test('脚注跳转先展开折叠作用域再滚动，且不添加导致布局抖动的 p-1 / px-1 类', async t => {
  const frames = createAnimationFrames();
  const harness = await createDomHarness({ overrides: frames.overrides });
  const coordinator = createNavigationCoordinator();

  try {
    const contentRef = React.createRef<HTMLDivElement>();
    const containerRef = React.createRef<HTMLDivElement>();
    const events: string[] = [];

    function Harness() {
      useNavigationExecutor({
        coordinator,
        format: 'markdown',
        bookId: 'fn-book',
        chapterIndex: 0,
        contentReady: true,
        containerRef,
        contentRef,
        primary: true,
      });
      return React.createElement(
        'div',
        { ref: containerRef, 'data-reader-viewport': 'true' },
        React.createElement('article', {
          ref: contentRef,
          className: 'reader-content',
          dangerouslySetInnerHTML: {
            __html:
              '<h2 id="sec-1" class="reader-heading" data-section-folded="true">折叠节</h2>' +
              '<p id="fn-1" style="display:none">脚注正文</p>',
          },
        }),
      );
    }

    await harness.render(React.createElement(Harness));
    const content = contentRef.current!;
    const fnEl = content.querySelector<HTMLElement>('#fn-1')!;
    Object.defineProperty(fnEl, 'getClientRects', {
      value: () => (fnEl.style.display === 'none' ? [] : [{}]),
    });
    fnEl.scrollIntoView = () => {
      assert.equal(fnEl.style.display, '', '脚注滚动前必须已通过 revealFoldScope 展开');
      events.push('scroll');
    };
    const unregister = registerHeadingUnfolder(content, ids => {
      assert.deepEqual(ids, ['sec-1']);
      content.querySelector<HTMLElement>('#sec-1')!.dataset.sectionFolded = 'false';
      fnEl.style.display = '';
      events.push('unfold');
    });
    t.after(unregister);

    await harness.run(() => {
      coordinator.dispatch({
        type: 'footnote',
        bookId: 'fn-book',
        targetId: 'fn-1',
        flashVariant: 'ref',
      });
    });
    await harness.run(() => frames.flush());

    assert.deepEqual(events, ['unfold', 'scroll']);
    assert.equal(fnEl.classList.contains('p-1'), false);
    assert.equal(fnEl.classList.contains('px-1'), false);
  } finally {
    await harness.close();
  }
});
