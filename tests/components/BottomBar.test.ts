import test from 'node:test';
import assert from 'node:assert/strict';
import { BottomBar } from '../../src/components/BottomBar';
import { ReaderContext, type ReaderContextType } from '../../src/contexts/ReaderContext';
import { UIContext, type UIContextType } from '../../src/contexts/UIContext';
import { ProgressStateContext } from '../../src/contexts/ProgressContext';
import { DEFAULT_SETTINGS } from '../../src/services/storage';
import type { BookMetadata, EpubChapter, TocItem } from '../../src/types/reader';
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
