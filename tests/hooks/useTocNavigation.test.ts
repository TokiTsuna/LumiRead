import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveEpubTocJump } from '../../src/hooks/useTocNavigation';
import type { EpubParseResult } from '../../src/services/epubParser';
import type { TocItem, EpubChapter } from '../../src/types/reader';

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
