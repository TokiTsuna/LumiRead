import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { BookMetadataModal } from '@/components/BookMetadataModal';
import type { BookMetadata, BookMetadataPatch } from '@/types/reader';
import { createDomHarness } from '../helpers/jsdomHarness';

const book: BookMetadata = {
  id: 'book',
  title: '旧书名',
  author: '旧作者',
  format: 'epub',
  fileSize: 1,
  addedAt: 1,
  lastReadAt: 1,
  readingProgress: 25,
};

test('书籍资料弹窗校验标签并仅保存改过的元数据', async () => {
  const dom = await createDomHarness();
  const saved: [string, BookMetadataPatch][] = [];
  let closed = 0;
  try {
    await dom.render(
      createElement(BookMetadataModal, {
        book,
        onClose: () => closed++,
        onSave: async (id, patch) => {
          saved.push([id, patch]);
          return true;
        },
      }),
    );
    const dialog = dom.document.querySelector('[role="dialog"]');
    assert.ok(dialog);
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.equal(
      dom.document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent,
      '编辑书籍资料',
    );
    const title = dialog.querySelector<HTMLInputElement>('[name="title"]');
    const tags = dialog.querySelector<HTMLTextAreaElement>('[name="tags"]');
    const status = dialog.querySelector<HTMLSelectElement>('[name="readingStatus"]');
    const pinned = dialog.querySelector<HTMLInputElement>('[name="pinned"]');
    const save = dialog.querySelector<HTMLButtonElement>('[type="submit"]');
    assert.ok(title && tags && status && pinned && save);
    assert.equal(title.value, '旧书名');
    assert.equal(status.value, '');
    title.value = ' 新书名 ';
    tags.value = '书'.repeat(41);
    await dom.run(() => save.click());
    assert.match(dialog.querySelector('[role="alert"]')?.textContent ?? '', /40/);
    assert.deepEqual(saved, []);

    tags.value = '历史， 阅读\n历史';
    pinned.checked = true;
    status.value = 'finished';
    await dom.run(() => save.click());
    assert.deepEqual(saved, [
      [
        'book',
        { title: '新书名', tags: ['历史', '阅读'], pinned: true, readingStatus: 'finished' },
      ],
    ]);
    assert.equal(closed, 1);
  } finally {
    await dom.close();
  }
});
