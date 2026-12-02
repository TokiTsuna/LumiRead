import assert from 'node:assert/strict';
import test from 'node:test';
import { getBookCoverStyle } from '@/utils/bookCoverStyle';

test('生成式书封以书籍 ID 固定六种色调并保留格式印记', () => {
  const cover = (id: string, format: 'epub' | 'markdown' | 'txt' | 'html' = 'markdown') =>
    getBookCoverStyle({ id, title: '藏书', format });
  const first = cover('book-0');
  assert.equal(first.tone, getBookCoverStyle({ id: 'book-0', title: '改名', format: 'epub' }).tone);
  assert.equal(first.catalogMark.length, 4);
  assert.equal(
    new Set(Array.from({ length: 24 }, (_, index) => cover(`book-${index}`).tone)).size,
    6,
  );
  assert.deepEqual(
    [
      first.formatLabel,
      cover('e', 'epub').formatLabel,
      cover('t', 'txt').formatLabel,
      cover('h', 'html').formatLabel,
    ],
    ['MD', 'EPUB', 'TXT', 'HTML'],
  );
});
