import test from 'node:test';
import assert from 'node:assert/strict';
import type { EpubChapter, TocItem } from '../../src/types/reader';
import { computeChapterTicks } from '../../src/utils/chapterTicks.ts';
import { clearEpubPlainTextCache, getEpubPlainTextCacheStats } from '../../src/utils/htmlUtils.ts';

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

test('computeChapterTicks 剥离 50KB 内联 SVG，第 1 章仅占约 1% 权重且随缓存清理失效', () => {
  clearEpubPlainTextCache();
  const bigSvg = `<svg>${'<rect width="10" height="10"/>'.repeat(2000)}</svg>`;
  assert.ok(bigSvg.length > 50 * 1024);

  const twoChapters: EpubChapter[] = [
    {
      id: 'c1',
      title: '第一章',
      href: 'c1.xhtml',
      order: 0,
      htmlContent: `${bigSvg}<p>十个正文字符测试</p>`,
    },
    {
      id: 'c2',
      title: '第二章',
      href: 'c2.xhtml',
      order: 1,
      htmlContent: `<p>${'字'.repeat(1000)}</p>`,
    },
  ];
  // 第 1 章纯文本仅 8/1008 ≈ 0.79%（改 10 字符为 10/1010 ≈ 0.99%），不应在 >95% 处产生伪刻度。
  const twoChaptersTenChars: EpubChapter[] = [
    { ...twoChapters[0], htmlContent: `${bigSvg}<p>${'字'.repeat(10)}</p>` },
    twoChapters[1],
  ];
  assert.deepEqual(
    computeChapterTicks(twoChaptersTenChars, 1010, { bookId: 'svg-two-chapters' }),
    [],
  );

  // 三章场景：第 1 章（10 字 + 50KB SVG）占 1%，第 2 章占 49%，第 3 章刻度落在 50%。
  const threeChapters: EpubChapter[] = [
    {
      id: 's1',
      title: '第一章',
      href: 's1.xhtml',
      order: 0,
      htmlContent: `${bigSvg}<p>${'字'.repeat(10)}</p>`,
    },
    {
      id: 's2',
      title: '第二章',
      href: 's2.xhtml',
      order: 1,
      htmlContent: `<p>${'字'.repeat(490)}</p>`,
    },
    {
      id: 's3',
      title: '第三章',
      href: 's3.xhtml',
      order: 2,
      htmlContent: `<p>${'字'.repeat(500)}</p>`,
    },
  ];
  assert.deepEqual(computeChapterTicks(threeChapters, 1000, { bookId: 'svg-three-chapters' }), [
    { positionPercent: 50, title: '第三章' },
  ]);

  // 缓存命中期间修改同 bookId+chapterId 的 HTML 仍沿用旧权重；clearEpubPlainTextCache 后重新解析。
  const statsBeforeMutate = getEpubPlainTextCacheStats().entries;
  assert.ok(statsBeforeMutate >= 3);
  const mutated: EpubChapter[] = [
    { ...threeChapters[0], htmlContent: `<p>${'字'.repeat(300)}</p>` },
    { ...threeChapters[1], htmlContent: `<p>${'字'.repeat(200)}</p>` },
    threeChapters[2],
  ];
  assert.deepEqual(computeChapterTicks(mutated, 1000, { bookId: 'svg-three-chapters' }), [
    { positionPercent: 50, title: '第三章' },
  ]);

  clearEpubPlainTextCache();
  assert.deepEqual(computeChapterTicks(mutated, 1000, { bookId: 'svg-three-chapters' }), [
    { positionPercent: 30, title: '第二章' },
    { positionPercent: 50, title: '第三章' },
  ]);
});
