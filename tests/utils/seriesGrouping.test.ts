import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { DropZone } from '@/components/DropZone';
import type { BookMetadata } from '@/types/reader';
import {
  extractFrontmatterSeries,
  formatSeriesProgressLabel,
  formatSeriesVolumeBadge,
  groupBooksBySeries,
  parseSeriesNumber,
} from '@/utils/seriesGrouping';
import { createPurifier } from '@/utils/sanitizeFactory';
import { createAppHarness } from '../helpers/appHarness';
import { createAnimationFrames } from '../helpers/animationFrames';
import { flushAsyncWork } from '../helpers/async';

function makeBook(patch: Partial<BookMetadata> & { id: string; title: string }): BookMetadata {
  return {
    format: 'epub',
    fileSize: 100,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
    ...patch,
  };
}

test('groupBooksBySeries 按系列聚合、小数卷号升序排序并统计系列进度', () => {
  const input: BookMetadata[] = [
    makeBook({
      id: 'v2-5',
      title: '番外：观星者',
      series: '三体',
      seriesIndex: 2.5,
      readingProgress: 100,
    }),
    makeBook({ id: 'solo', title: '独立散文', readingProgress: 40 }),
    makeBook({
      id: 'v1',
      title: '地球往事',
      series: '三体 ',
      seriesIndex: 1,
      readingProgress: 100,
    }),
    makeBook({ id: 'v-tail', title: '设定集', series: '三体', readingProgress: 20 }),
    makeBook({ id: 'v2', title: '黑暗森林', series: '三体', seriesIndex: 2, readingProgress: 50 }),
  ];

  const entries = groupBooksBySeries(input);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].kind, 'series');
  assert.equal(entries[1].kind, 'book');

  if (entries[0].kind !== 'series') throw new Error('expected series group');
  assert.equal(entries[0].group.name, '三体');
  assert.deepEqual(
    entries[0].group.books.map(b => b.id),
    ['v1', 'v2', 'v2-5', 'v-tail'],
    '同一系列必须按 seriesIndex 升序（含小数 2.5）排列，无序号置后',
  );
  assert.equal(entries[0].group.finishedCount, 2);
  assert.equal(entries[0].group.totalCount, 4);
  assert.equal(formatSeriesProgressLabel(entries[0].group), '本系列进度 2 / 4 册');
  assert.equal(formatSeriesVolumeBadge(input[0]), '三体 #2.5');
  assert.equal(formatSeriesVolumeBadge(input[1]), null);
});

test('extractFrontmatterSeries 支持 series / seriesIndex / volume 并拒绝非法序号', () => {
  assert.equal(parseSeriesNumber('2.5'), 2.5);
  assert.equal(parseSeriesNumber(-1), undefined);
  assert.equal(parseSeriesNumber('abc'), undefined);

  assert.deepEqual(extractFrontmatterSeries({ series: '深入理解计算机系统', volume: '2.5' }), {
    series: '深入理解计算机系统',
    seriesIndex: 2.5,
  });
  assert.deepEqual(extractFrontmatterSeries({ series: 'SICP', seriesIndex: 1, volume: 9 }), {
    series: 'SICP',
    seriesIndex: 1,
  });
  assert.deepEqual(extractFrontmatterSeries({ series: '  ', seriesIndex: -3 }), {});
});

test('DropZone 支持按丛书分组视图、卷号升序、系列进度展示与折叠展开', async () => {
  const app = await createAppHarness();
  const books: BookMetadata[] = [
    makeBook({ id: 'b3', title: '死神永生', series: '三体', seriesIndex: 3, readingProgress: 20 }),
    makeBook({ id: 'b1', title: '地球往事', series: '三体', seriesIndex: 1, readingProgress: 100 }),
    makeBook({ id: 'b2', title: '黑暗森林', series: '三体', seriesIndex: 2, readingProgress: 100 }),
    makeBook({ id: 'b0', title: '独立读物', readingProgress: 10 }),
  ];

  try {
    await app.render(createElement(DropZone, { recentBooks: books, onSelectBook: () => {} }));
    const groupToggle = app.container.querySelector<HTMLButtonElement>(
      'button[aria-label="按丛书分组"]',
    )!;
    assert.ok(groupToggle);
    assert.equal(groupToggle.getAttribute('aria-pressed'), 'false');

    await app.run(() => groupToggle.click());
    assert.equal(groupToggle.getAttribute('aria-pressed'), 'true');

    const seriesSection = app.container.querySelector<HTMLElement>('[data-series-group="三体"]')!;
    assert.ok(seriesSection);
    assert.match(seriesSection.textContent ?? '', /已读 2 \/ 3 册 · 73%/);

    const seriesBookButtons = Array.from(
      seriesSection.querySelectorAll<HTMLButtonElement>('ul button[aria-label^="打开《"]'),
    );
    assert.deepEqual(
      seriesBookButtons.map(btn => btn.getAttribute('aria-label')),
      ['打开《地球往事》', '打开《黑暗森林》', '打开《死神永生》'],
    );

    const headerBtn = seriesSection.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    assert.equal(headerBtn.getAttribute('aria-expanded'), 'true');
    await app.run(() => headerBtn.click());
    assert.equal(headerBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(seriesSection.querySelector('ul'), null, '折叠后应隐藏该丛书列表');

    await app.run(() => headerBtn.click());
    assert.equal(headerBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(seriesSection.querySelector('ul'));
  } finally {
    await app.close();
  }
});

test('Markdown 导入管线从 YAML Frontmatter 自动提取 series 与 volume', async () => {
  createPurifier();
  const frames = createAnimationFrames();
  const app = await createAppHarness({
    overrides: frames.overrides,
    windowOverrides: frames.overrides,
  });

  try {
    await app.render();
    const mdBook = makeBook({
      id: 'md-series-1',
      title: '第二卷番外',
      format: 'markdown',
    });
    const markdown = '---\nseries: 现代编译原理\nvolume: 2.5\n---\n\n# 词法分析\n\n正文内容。';

    await app.run(async () => {
      const loading = app.reader.loadMarkdownContent(markdown, mdBook);
      frames.flush();
      frames.flush();
      assert.equal(await loading, true);
      await flushAsyncWork();
    });

    assert.equal(app.reader.currentBook?.series, '现代编译原理');
    assert.equal(app.reader.currentBook?.seriesIndex, 2.5);
  } finally {
    await app.close();
  }
});
