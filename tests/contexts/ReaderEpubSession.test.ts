import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import React from 'react';
import JSZip from 'jszip';
import { EpubViewer } from '@/components/EpubViewer';
import { useAnnotations } from '@/hooks/useAnnotations';
import { createPurifier } from '@/utils/sanitizeFactory';
import { createAppHarness } from '../helpers/appHarness';
import { flushAsyncWork } from '../helpers/async';

before(createPurifier);

test('ReaderProvider 按需切章、全文搜索与跳转共享会话，换书释放 ZIP 和图片', async t => {
  const app = await createAppHarness();
  const activeOrder = (): number | undefined => app.reader.epubParseResult?.activeChapter?.order;
  const created: string[] = [];
  const revoked: string[] = [];
  t.mock.method(URL, 'createObjectURL', () => {
    const url = `blob:reader-${created.length}`;
    created.push(url);
    return url;
  });
  t.mock.method(URL, 'revokeObjectURL', (url: string) => {
    revoked.push(url);
  });
  app.window.HTMLElement.prototype.scrollIntoView = () => {};
  function Reader() {
    const annotations = useAnnotations();
    return React.createElement(EpubViewer, { activeSearchQuery: annotations.searchQuery });
  }
  const zip = new JSZip();
  zip.file(
    'META-INF/container.xml',
    '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>',
  );
  zip.file(
    'book.opf',
    '<package><manifest><item id="one" href="one.xhtml"/><item id="two" href="two.xhtml"/></manifest><spine><itemref idref="one"/><itemref idref="two"/></spine></package>',
  );
  zip.file('one.xhtml', '<h1>第一章</h1><p>目标甲<img src="one.png"></p>');
  zip.file('two.xhtml', '<h1>第二章</h1><p>目标乙<img src="two.png"></p>');
  zip.file('one.png', new Uint8Array(3));
  zip.file('two.png', new Uint8Array(7));
  const data = await zip.generateAsync({ type: 'uint8array' });
  try {
    await app.render(React.createElement(Reader));
    await app.run(() =>
      app.reader.loadEpubBlob(data, {
        id: 'lazy-reader',
        title: '按需书籍',
        format: 'epub',
        fileSize: data.length,
        readingProgress: 0,
        addedAt: 1,
        lastReadAt: 1,
      }),
    );
    const session = app.reader.epubParseResult?.session;
    assert.ok(session);
    const index = app.reader.epubParseResult!.chapters;
    assert.match(app.container.querySelector('article')?.textContent ?? '', /第一章/);
    assert.equal(created.length, 1);
    await app.run(() => {
      app.reader.setCurrentChapterIndex(1);
    });
    for (let turn = 0; turn < 20 && activeOrder() !== 1; turn++) await app.run(flushAsyncWork);
    assert.equal(app.reader.epubParseResult?.activeChapter?.order, 1);
    assert.match(app.container.querySelector('article')?.textContent ?? '', /第二章/);
    assert.equal(app.reader.epubParseResult?.chapters, index, '切章不能重建或填满章节索引');
    assert.deepEqual(
      index.map(chapter => chapter.htmlContent),
      ['', ''],
    );
    assert.deepEqual(revoked, ['blob:reader-0']);
    await app.run(() => {
      app.annotations.setSearchQuery('目标');
      app.annotations.handleSearch('目标');
    });
    for (let turn = 0; turn < 20 && app.annotations.isSearching; turn++)
      await app.run(flushAsyncWork);
    assert.equal(app.annotations.searchTotal, 2);
    assert.equal(created.length, 2, '搜索未打开章节不得解压图片');
    await app.run(() => {
      app.annotations.handleSelectSearchResult(app.annotations.searchResults[0]);
    });
    for (let turn = 0; turn < 20 && activeOrder() !== 0; turn++) await app.run(flushAsyncWork);
    assert.equal(app.reader.epubParseResult?.activeChapter?.order, 0);
    assert.equal(app.container.querySelector('mark.search-highlight')?.textContent, '目标');
    await app.run(() => {
      app.reader.loadMarkdownContent('# 切换书籍', {
        id: 'other',
        title: 'Other',
        format: 'markdown',
        fileSize: 10,
        readingProgress: 0,
        addedAt: 1,
        lastReadAt: 1,
      });
    });
    await assert.rejects(session.readChapter(0), /关闭/);
    assert.deepEqual(new Set(revoked), new Set(created));
  } finally {
    await app.close();
  }
});
