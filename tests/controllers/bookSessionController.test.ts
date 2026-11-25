import assert from 'node:assert/strict';
import test from 'node:test';
import { transitionBookSession, type BookSessionState } from '@/controllers/bookSessionController';
import type { EpubParseResult } from '@/services/epubParser';
import type { EpubBookMetadata, EpubChapter } from '@/types/reader';

const book: EpubBookMetadata = {
  id: 'session-test',
  title: 'EPUB',
  format: 'epub',
  fileSize: 1,
  addedAt: 1,
  lastReadAt: 1,
  readingProgress: 0,
};
const chapters: EpubChapter[] = [0, 1, 2].map(order => ({
  id: String(order),
  title: String(order),
  href: `${order}.xhtml`,
  order,
  htmlContent: '',
}));
const result: EpubParseResult = {
  metadata: book,
  chapters,
  toc: [],
  blobUrls: [],
  activeChapter: chapters[0],
  session: {
    readChapterText: async () => null,
    readChapter: async index => chapters[index],
    retainChapter() {},
    dispose() {},
    onFatalError: () => () => {},
  },
};
const empty: BookSessionState = { document: null, epoch: 0, openSequence: 0 };
const open = () =>
  transitionBookSession(empty, {
    type: 'open',
    commit: { format: 'epub', book, result, chapterIndex: 0, sequence: 1 },
  });

test('BookSessionState 原子提交 EPUB，保留切章来源并丢弃过期章节', () => {
  const opened = open();
  assert.equal(opened.document?.kind, 'epub');
  assert.equal(opened.document?.book, book);
  assert.equal(opened.epoch, 1);
  const automatic = transitionBookSession(opened, {
    type: 'selectChapter',
    index: 1,
    source: 'tts',
  });
  const first = automatic.document;
  assert.ok(first?.kind === 'epub' && first.chapterState === 'loading');
  assert.equal(first.chapterChangeSource, 'tts');

  const manual = transitionBookSession(automatic, {
    type: 'selectChapter',
    index: 2,
    source: 'user',
  });
  const second = manual.document;
  assert.ok(second?.kind === 'epub' && second.chapterState === 'loading');
  assert.equal(second.chapterChangeSource, 'user');
  assert.equal(
    transitionBookSession(manual, { type: 'chapterReady', target: first, chapter: chapters[1] }),
    manual,
  );
  assert.equal(
    transitionBookSession(manual, { type: 'chapterReady', target: second, chapter: chapters[0] }),
    manual,
  );
  const ready = transitionBookSession(manual, {
    type: 'chapterReady',
    target: second,
    chapter: chapters[2],
  });
  assert.ok(ready.document?.kind === 'epub' && ready.document.chapterState === 'ready');
  assert.equal(ready.document.result.activeChapter, chapters[2]);
  assert.equal(ready.document.book, book);
});

test('BookSessionState 支持失败后重试当前 EPUB 章节，关书会使在途章节结果失效', () => {
  const loading = transitionBookSession(open(), {
    type: 'selectChapter',
    index: 1,
    source: 'user',
  });
  const target = loading.document;
  assert.ok(target?.kind === 'epub' && target.chapterState === 'loading');
  const error = new Error('Chapter unavailable');
  const failed = transitionBookSession(loading, { type: 'chapterFailed', target, error });
  assert.ok(failed.document?.kind === 'epub' && failed.document.chapterState === 'error');
  assert.equal(failed.document.error, error);
  const retry = transitionBookSession(failed, { type: 'selectChapter', index: 1, source: 'user' });
  assert.ok(retry.document?.kind === 'epub' && retry.document.chapterState === 'loading');
  const closed = transitionBookSession(retry, { type: 'close' });
  assert.equal(closed.document, null);
  assert.equal(closed.epoch, 2);
  assert.equal(
    transitionBookSession(closed, {
      type: 'chapterReady',
      target: retry.document,
      chapter: chapters[1],
    }),
    closed,
  );
});
