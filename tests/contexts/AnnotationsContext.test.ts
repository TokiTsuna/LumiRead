import assert from 'node:assert/strict';
import test from 'node:test';
import { StorageService } from '@/services/storage';
import type { BookMetadata, TextSelectionData } from '@/types/reader';
import { createAppHarness } from '../helpers/appHarness';
import { flushAsyncWork } from '../helpers/async';

test('AnnotationsProvider 从 A 书切换到 B 书自动清空划词选区，不能在 B 书保存 A 的 Highlight', async () => {
  const app = await createAppHarness();
  const bookA: BookMetadata = {
    id: 'A',
    title: 'Book A',
    format: 'markdown',
    fileSize: 10,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
  const bookB: BookMetadata = { ...bookA, id: 'B', title: 'Book B' };
  try {
    await StorageService.saveBook({ ...bookA, rawContent: '# Book A\n\nOnly in A' });
    await StorageService.saveBook({ ...bookB, rawContent: '# Book B\n\nOnly in B' });
    await app.render();
    await app.run(() => app.reader.loadMarkdownContent('# Book A\n\nOnly in A', bookA));
    const selection: TextSelectionData = {
      text: 'Only in A',
      rect: new app.window.DOMRect(10, 20, 100, 20),
    };
    await app.run(() => app.ui.setTextSelection(selection));
    assert.equal(app.ui.textSelection, selection);
    await app.run(() => app.ui.updateSettings({ fontSize: 22 }));
    assert.equal(app.ui.textSelection, selection, '同书设置更新不能清空正在操作的选区');
    await app.run(() => app.reader.loadMarkdownContent('# Book B\n\nOnly in B', bookB));
    await app.run(flushAsyncWork);
    assert.equal(app.reader.currentBook?.id, 'B');
    assert.equal(app.ui.textSelection, null);
    assert.equal(await app.run(() => app.annotations.handleAddHighlight('yellow')), false);
    assert.deepEqual(await StorageService.getHighlights('B'), []);
    assert.deepEqual(await StorageService.getHighlights('A'), []);

    await app.run(() => app.ui.setTextSelection({ ...selection, text: 'Only in B' }));
    assert.equal(await app.run(() => app.annotations.handleAddHighlight('green')), true);
    const saved = await StorageService.getHighlights('B');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].text, 'Only in B');
    assert.equal(saved[0].bookId, 'B');
  } finally {
    await app.close();
  }
});
