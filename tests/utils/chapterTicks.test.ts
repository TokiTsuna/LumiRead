import test from 'node:test';
import assert from 'node:assert/strict';
import type { EpubChapter, TocItem } from '../../src/types/reader';
import { computeChapterTicks } from '../../src/utils/chapterTicks.ts';

function chapter(id: string, length: number): EpubChapter {
  return { id, title: id, href: `${id}.xhtml`, order: 0, htmlContent: '字'.repeat(length) };
}

test('computeChapterTicks 按 EPUB 章节长度标记起点，并排除首章', () => {
  assert.deepEqual(
    computeChapterTicks([chapter('一', 20), chapter('二', 30), chapter('三', 50)], 100),
    [
      { positionPercent: 20, title: '二' },
      { positionPercent: 50, title: '三' },
    ],
  );
});

test('computeChapterTicks 空目录、单章和不可用总长度均安全处理', () => {
  assert.deepEqual(computeChapterTicks([], 0), []);
  assert.deepEqual(computeChapterTicks([chapter('唯一章', 20)], 20), []);
  for (const totalLength of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(computeChapterTicks([chapter('一', 0), chapter('二', 0)], totalLength), [
      { positionPercent: 50, title: '二' },
    ]);
  }
});

test('computeChapterTicks Markdown/TXT 只按顶层 TOC 均分，不为子节生成刻度', () => {
  const toc: TocItem[] = [
    { id: 'a', title: '一', level: 1, children: [{ id: 'a1', title: '子节', level: 2 }] },
    { id: 'b', title: '二', level: 1 },
    { id: 'c', title: '三', level: 1 },
    { id: 'd', title: '四', level: 1 },
  ];
  assert.deepEqual(computeChapterTicks(toc, 1234), [
    { positionPercent: 25, title: '二' },
    { positionPercent: 50, title: '三' },
    { positionPercent: 75, title: '四' },
  ]);
});

test('computeChapterTicks 保留恰好 1.5% 的间距，抑制过密和靠近终点的刻度', () => {
  assert.deepEqual(
    computeChapterTicks(
      [chapter('一', 1), chapter('密集', 2), chapter('三', 194), chapter('末章', 3)],
      200,
    ),
    [
      { positionPercent: 1.5, title: '三' },
      { positionPercent: 98.5, title: '末章' },
    ],
  );
  assert.deepEqual(computeChapterTicks([chapter('一', 199), chapter('末章', 1)], 200), []);
});
