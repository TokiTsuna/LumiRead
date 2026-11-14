import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { resolveEpubTocJump, useTocNavigation } from '../../src/hooks/useTocNavigation';
import type { EpubParseResult } from '../../src/services/epubParser';
import type { TocItem, EpubChapter } from '../../src/types/reader';
import { createDomHarness } from '../helpers/jsdomHarness';
import { registerHeadingUnfolder } from '../../src/utils/readerNavigation';

const chapters: EpubChapter[] = [
  { id: 'ch1', title: 'Chapter 1', href: 'OEBPS/ch1.xhtml', htmlContent: '<p>1</p>', order: 0 },
  { id: 'ch2', title: 'Chapter 2', href: 'OEBPS/ch2.xhtml', htmlContent: '<p>2</p>', order: 1 },
];

const epubParseResult: EpubParseResult = {
  metadata: {
    id: 'epub',
    title: 'Book',
    format: 'epub',
    fileSize: 1,
    addedAt: 0,
    lastReadAt: 0,
    readingProgress: 0,
  },
  chapters,
  toc: [],
  blobUrls: [],
};

test('resolveEpubTocJump returns target chapter and decoded hash', () => {
  const item: TocItem = {
    id: 'toc-2',
    title: 'Chapter 2',
    href: 'OEBPS/ch2.xhtml#sec%20tion',
    level: 1,
  };
  const jump = resolveEpubTocJump(item, epubParseResult);

  assert.deepEqual(jump, { chapterIndex: 1, hash: 'sec tion' });
});

test('resolveEpubTocJump returns pure in-chapter hash without changing chapter', () => {
  const item: TocItem = { id: 'toc-anchor', title: 'Anchor', href: '#intro', level: 2 };
  const jump = resolveEpubTocJump(item, epubParseResult);

  assert.deepEqual(jump, { hash: 'intro' });
});

test('resolveEpubTocJump returns null for unknown chapter paths', () => {
  const item: TocItem = {
    id: 'toc-missing',
    title: 'Missing',
    href: 'OEBPS/missing.xhtml',
    level: 1,
  };
  assert.equal(resolveEpubTocJump(item, epubParseResult), null);
});

for (const [format, targetId] of [
  ['txt', 'txt-heading-1'],
  ['txt', 'heading-1'],
  ['markdown', 'heading-1'],
] as const) {
  test(`${format} TOC 点击 ${targetId} 先展开所属折叠章节再滚动，并由 ScrollSpy 更新 activeTocId`, async t => {
    const harness = await createDomHarness();
    try {
      const content = harness.document.createElement('div');
      content.className = 'reader-content';
      content.innerHTML = `<h1 id="parent" class="reader-heading" data-section-folded="true"><button class="heading-fold-btn">展开</button>父章节</h1><h2 class="reader-heading" id="${targetId}" style="display:none">目标章节</h2>`;
      harness.document.body.appendChild(content);
      const heading = content.querySelector('h2')!;
      const events: string[] = [];
      Object.defineProperty(heading, 'getClientRects', {
        value: () => (heading.style.display === 'none' ? [] : [{}]),
      });
      heading.scrollIntoView = options => {
        assert.equal(heading.style.display, '', '滚动前必须展开目标');
        assert.deepEqual(options, { behavior: 'smooth', block: 'start' });
        events.push('scroll');
      };
      const unregister = registerHeadingUnfolder(content, ids => {
        assert.deepEqual(ids, ['parent']);
        content.querySelector('h1')!.dataset.sectionFolded = 'false';
        heading.style.display = '';
        events.push('unfold');
      });
      t.after(unregister);
      const activeTocIds: (string | null)[] = [];
      function Harness() {
        const { selectTocItem } = useTocNavigation({
          currentBook: { ...epubParseResult.metadata, format },
          epubParseResult: null,
          currentChapterIndex: 0,
          setCurrentChapterIndex: () => assert.fail('不得切换 EPUB 章节'),
          setPendingAnchor: () => assert.fail('不得设置 EPUB 锚点'),
          setActiveTocId: id => activeTocIds.push(id),
        });
        return React.createElement(
          'button',
          { onClick: () => selectTocItem({ id: 'toc-1', title: '目标章节', level: 2, targetId }) },
          '目录跳转',
        );
      }
      await harness.render(React.createElement(Harness));
      await harness.run(() => harness.container.querySelector('button')!.click());
      assert.deepEqual(events, ['unfold', 'scroll']);
      assert.deepEqual(activeTocIds, [], '目录定位条必须等 ScrollSpy 到达标题后更新');
    } finally {
      await harness.close();
    }
  });
}
