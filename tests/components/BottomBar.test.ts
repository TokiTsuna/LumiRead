import test from 'node:test';
import assert from 'node:assert/strict';
import { BottomBar } from '../../src/components/BottomBar';
import { ReaderContext, type ReaderContextType } from '../../src/contexts/ReaderContext';
import { UIContext, type UIContextType } from '../../src/contexts/UIContext';
import { ProgressStateContext } from '../../src/contexts/ProgressContext';
import { DEFAULT_SETTINGS } from '../../src/services/storage';
import type { BookMetadata, EpubChapter, TocItem } from '../../src/types/reader';
import { clearEpubPlainTextCache, getEpubPlainTextCacheStats } from '../../src/utils/htmlUtils';
import { createDomHarness } from '../helpers/jsdomHarness';

const book: BookMetadata = {
  id: 'ticks-book',
  title: '刻度测试',
  format: 'markdown',
  fileSize: 1,
  addedAt: 0,
  lastReadAt: 0,
  readingProgress: 0,
};
const toc: TocItem[] = [
  {
    id: 'a',
    title: '第一章',
    level: 1,
    children: [{ id: 'a1', targetId: 'heading-a1', title: '第一章子节', level: 2 }],
  },
  { id: 'b', title: '第二章', level: 1 },
];

test('BottomBar 按顶层 TOC 显示章节序号，阅读剩余时间随进度归零且不写内联样式', async () => {
  const harness = await createDomHarness();
  try {
    const React = await import('react');
    const reader = {
      currentBook: book,
      toc,
      activeTocId: 'heading-a1',
      currentChapterIndex: 1,
      mdParseResult: { wordCount: 6000, readingTimeMinutes: 20 },
      epubParseResult: null,
    } as unknown as ReaderContextType;
    const ui = { settings: DEFAULT_SETTINGS } as UIContextType;
    for (const [progress, minutes] of [
      [0, 20],
      [50, 10],
      [100, 0],
      [120, 0],
      [-20, 20],
    ]) {
      await harness.render(
        React.createElement(
          UIContext.Provider,
          { value: ui },
          React.createElement(
            ReaderContext.Provider,
            { value: reader },
            React.createElement(
              ProgressStateContext.Provider,
              { value: progress },
              React.createElement(BottomBar),
            ),
          ),
        ),
      );
      assert.ok(harness.container.textContent?.includes('章节 1 / 2'));
      assert.ok(harness.container.textContent?.includes(`剩余约 ${minutes} 分钟`));
      assert.equal(harness.container.querySelector('svg title')?.textContent, '第二章');
      assert.equal(harness.container.querySelector('svg rect[x]')?.getAttribute('x'), '50%');
      assert.equal(harness.container.querySelector('[style]'), null);
    }
  } finally {
    await harness.close();
  }
});

test('BottomBar 左侧进度预览使用 z-50，底栏移除 z-20 且渲染无内联样式', async () => {
  const harness = await createDomHarness();
  try {
    const React = await import('react');
    const reader = {
      currentBook: book,
      toc,
      activeTocId: 'a',
      currentChapterIndex: 0,
      mdParseResult: { wordCount: 6000, readingTimeMinutes: 20 },
      epubParseResult: null,
    } as unknown as ReaderContextType;
    await harness.render(
      React.createElement(
        UIContext.Provider,
        { value: { settings: DEFAULT_SETTINGS } as UIContextType },
        React.createElement(
          ReaderContext.Provider,
          { value: reader },
          React.createElement(
            ProgressStateContext.Provider,
            { value: 0 },
            React.createElement(BottomBar),
          ),
        ),
      ),
    );

    const footer = harness.container.querySelector('footer');
    assert.ok(footer);
    const scrubber = footer.querySelector('[role="slider"]');
    assert.ok(scrubber);
    scrubber.getBoundingClientRect = () => new harness.window.DOMRect(0, 0, 400, 12);
    await harness.run(() => {
      scrubber.dispatchEvent(
        new harness.window.PointerEvent('pointermove', { bubbles: true, clientX: 40 }),
      );
    });

    const preview = scrubber.querySelector('[data-scrubber-preview="true"]');
    assert.ok(preview);
    assert.ok(preview.parentElement?.classList.contains('z-50'));
    assert.ok(footer.classList.contains('relative'));
    assert.equal(footer.classList.contains('z-20'), false);
    assert.equal(harness.container.querySelector('[style]'), null);
  } finally {
    await harness.close();
  }
});

test('BottomBar EPUB 按正文权重标记刻度，使用当前章节索引并估算剩余阅读时间', async () => {
  const harness = await createDomHarness();
  try {
    const React = await import('react');
    const chapters: EpubChapter[] = [
      { id: 'a', title: '第一章', href: 'a.xhtml', htmlContent: '字'.repeat(1500), order: 0 },
      { id: 'b', title: '第二章', href: 'b.xhtml', htmlContent: '字'.repeat(4500), order: 1 },
    ];
    const reader = {
      currentBook: { ...book, format: 'epub' },
      toc: [],
      activeTocId: 'b.xhtml',
      currentChapterIndex: 1,
      mdParseResult: null,
      epubParseResult: { chapters },
    } as unknown as ReaderContextType;
    await harness.render(
      React.createElement(
        UIContext.Provider,
        { value: { settings: DEFAULT_SETTINGS } as UIContextType },
        React.createElement(
          ReaderContext.Provider,
          { value: reader },
          React.createElement(
            ProgressStateContext.Provider,
            { value: 25 },
            React.createElement(BottomBar),
          ),
        ),
      ),
    );
    assert.ok(harness.container.textContent?.includes('章节 2 / 2'));
    assert.ok(harness.container.textContent?.includes('剩余约 15 分钟'));
    assert.equal(harness.container.querySelector('svg rect[x]')?.getAttribute('x'), '25%');
  } finally {
    await harness.close();
  }
});

test('BottomBar EPUB 忽略 50KB 内联 SVG 对权重与阅读时长的膨胀并复用纯文本缓存', async () => {
  clearEpubPlainTextCache();
  const harness = await createDomHarness();
  try {
    const React = await import('react');
    const bigSvg = `<svg>${'<path d="M0 0 L10 10"/>'.repeat(2500)}</svg>`;
    assert.ok(bigSvg.length > 50 * 1024);

    // 两章：第 1 章 50KB SVG + 10 字，第 2 章 1000 字 -> 第 1 章仅占 ~1%，不会在 >95% 生成刻度。
    const twoChapters: EpubChapter[] = [
      {
        id: 'ch-1',
        title: '第一章',
        href: 'ch-1.xhtml',
        htmlContent: `${bigSvg}<p>${'字'.repeat(10)}</p>`,
        order: 0,
      },
      {
        id: 'ch-2',
        title: '第二章',
        href: 'ch-2.xhtml',
        htmlContent: `<p>${'字'.repeat(1000)}</p>`,
        order: 1,
      },
    ];
    const twoChapterReader = {
      currentBook: { ...book, id: 'svg-two-chapters-book', format: 'epub' },
      toc: [],
      activeTocId: 'ch-1.xhtml',
      currentChapterIndex: 0,
      mdParseResult: null,
      epubParseResult: { chapters: twoChapters },
    } as unknown as ReaderContextType;
    await harness.render(
      React.createElement(
        UIContext.Provider,
        { value: { settings: DEFAULT_SETTINGS } as UIContextType },
        React.createElement(
          ReaderContext.Provider,
          { value: twoChapterReader },
          React.createElement(
            ProgressStateContext.Provider,
            { value: 0 },
            React.createElement(BottomBar),
          ),
        ),
      ),
    );
    assert.equal(harness.container.querySelectorAll('svg rect[x]').length, 0);
    // 总字数 1010 -> ceil(1010 / 300) = 4 分钟（若含 50KB SVG 会被算成 170+ 分钟）。
    assert.ok(harness.container.textContent?.includes('剩余约 4 分钟'));
    assert.equal(getEpubPlainTextCacheStats().entries, 2);

    // 三章：第 1 章 50KB SVG + 10 字，第 2 章 490 字，第 3 章 500 字 -> 第 3 章刻度落在 50%。
    const threeChapters: EpubChapter[] = [
      twoChapters[0],
      {
        id: 'ch-2',
        title: '第二章',
        href: 'ch-2.xhtml',
        htmlContent: `<p>${'字'.repeat(490)}</p>`,
        order: 1,
      },
      {
        id: 'ch-3',
        title: '第三章',
        href: 'ch-3.xhtml',
        htmlContent: `<p>${'字'.repeat(500)}</p>`,
        order: 2,
      },
    ];
    const threeChapterReader = {
      currentBook: { ...book, id: 'svg-three-chapters-book', format: 'epub' },
      toc: [],
      activeTocId: 'ch-1.xhtml',
      currentChapterIndex: 0,
      mdParseResult: null,
      epubParseResult: { chapters: threeChapters },
    } as unknown as ReaderContextType;
    await harness.render(
      React.createElement(
        UIContext.Provider,
        { value: { settings: DEFAULT_SETTINGS } as UIContextType },
        React.createElement(
          ReaderContext.Provider,
          { value: threeChapterReader },
          React.createElement(
            ProgressStateContext.Provider,
            { value: 0 },
            React.createElement(BottomBar),
          ),
        ),
      ),
    );
    const tick = harness.container.querySelector('svg rect[x]');
    assert.equal(tick?.getAttribute('x'), '50%');
    assert.equal(harness.container.querySelector('svg title')?.textContent, '第三章');
  } finally {
    await harness.close();
  }
});

test('BottomBar 在单章或无章节目录时隐藏章节计数，并允许通过进度百分比按钮打开快速跳转', async () => {
  const harness = await createDomHarness();
  try {
    const React = await import('react');
    const singleChapterToc: TocItem[] = [{ id: 'only', title: '唯一章', level: 1 }];
    for (const [tocList, progress] of [
      [[], 0],
      [singleChapterToc, 49],
    ] as const) {
      const reader = {
        currentBook: { ...book, id: `single-${progress}` },
        toc: tocList,
        activeTocId: null,
        currentChapterIndex: 0,
        mdParseResult: { wordCount: 1200, readingTimeMinutes: 4 },
        epubParseResult: null,
      } as unknown as ReaderContextType;
      await harness.render(
        React.createElement(
          UIContext.Provider,
          {
            value: {
              settings: DEFAULT_SETTINGS,
              getViewport: () => ({ readingMode: 'scroll' }),
            } as unknown as UIContextType,
          },
          React.createElement(
            ReaderContext.Provider,
            { value: reader },
            React.createElement(
              ProgressStateContext.Provider,
              { value: progress },
              React.createElement(BottomBar),
            ),
          ),
        ),
      );

      const scrubber = harness.container.querySelector<HTMLElement>('[role="slider"]')!;
      assert.ok(scrubber.classList.contains('w-full'));
      assert.ok(scrubber.classList.contains('h-3'));
      assert.equal(harness.container.textContent?.includes('章节 1 / 1'), false);
      assert.equal(harness.container.textContent?.includes('快速跳转'), false);
      assert.equal(harness.container.querySelector('[style]'), null);

      const goToButton = harness.container.querySelector<HTMLButtonElement>(
        'button[aria-haspopup="dialog"][aria-keyshortcuts="Control+G Meta+G"]',
      )!;
      assert.ok(goToButton);
      assert.equal(goToButton.textContent, `${progress}%`);

      await harness.run(() => goToButton.click());
      const dialog = harness.container.querySelector<HTMLElement>(
        '[role="dialog"][aria-label="快速跳转"]',
      );
      assert.ok(dialog);
      assert.ok(dialog.classList.contains('z-50'));
      assert.equal(harness.container.querySelector('footer')?.contains(dialog), false);
    }
  } finally {
    await harness.close();
  }
});
