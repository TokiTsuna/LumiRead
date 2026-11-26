import assert from 'node:assert/strict';
import test from 'node:test';
import { countWords, estimateEpubBookWords, estimateReadingMinutes } from '@/utils/readingTime';
import type { EpubChapter } from '@/types/reader';

function chapter(order: number, htmlContent: string, estimatedBytes?: number): EpubChapter {
  return {
    order,
    id: String(order),
    href: `${order}.xhtml`,
    title: 'Chapter',
    htmlContent,
    estimatedBytes,
  };
}

test('阅读估时用统一的汉字与英文词计数，以及可配每分钟字数', () => {
  assert.equal(countWords('中文 English text 𠀀 123'), 6);
  assert.equal(estimateReadingMinutes(0, 300), 0);
  assert.equal(estimateReadingMinutes(301, 300), 2);
  assert.equal(estimateReadingMinutes(301, 600), 1);
});

test('惰性 EPUB 用已加载章节校准字节字数比，未加载章保持惰性', () => {
  const chapters = [chapter(0, '', 100), chapter(1, '', 1000)];
  assert.equal(estimateEpubBookWords(chapters, chapter(0, '字'.repeat(20), 100)), 220);
  assert.equal(estimateEpubBookWords(chapters, chapter(0, '字', 100)), 61);
  assert.equal(estimateEpubBookWords(chapters, chapter(0, '字'.repeat(50), 100)), 400);
  assert.ok(estimateEpubBookWords(chapters) > 0);
  assert.equal(estimateEpubBookWords([chapter(0, '<svg><text>忽略</text></svg>字')]), 1);
});
