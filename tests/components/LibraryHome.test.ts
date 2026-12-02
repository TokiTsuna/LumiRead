import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { DropZone } from '@/components/DropZone';
import { LibraryTab } from '@/components/sidebar/LibraryTab';
import type { BookMetadata } from '@/types/reader';
import { createAppHarness } from '../helpers/appHarness';

test('书架主页显示所有书，列表切换和交集筛选保留独立的打开按钮', async () => {
  const app = await createAppHarness();
  const selected: string[] = [];
  const books: BookMetadata[] = Array.from({ length: 6 }, (_, index) => ({
    id: `book-${index}`,
    title: `书籍 ${index}`,
    format: index % 2 === 0 ? 'epub' : 'txt',
    fileSize: 1,
    addedAt: index,
    lastReadAt: index,
    readingProgress: index * 10,
    tags: index >= 3 ? ['参考'] : [],
    ...(index === 0 ? { pinned: true, coverUrl: 'data:image/png;base64,AA==' } : {}),
  }));
  const titles = () => [...app.container.querySelectorAll('button[aria-label^="打开《"]')];
  try {
    await app.render(
      createElement(DropZone, { recentBooks: books, onSelectBook: id => selected.push(id) }),
    );
    assert.equal(titles().length, 6);
    assert.equal(titles()[0].getAttribute('aria-label'), '打开《书籍 0》');
    assert.equal(
      titles()[0].closest('li')?.querySelector('img')?.getAttribute('src'),
      books[0].coverUrl,
    );
    const list = app.container.querySelector<HTMLButtonElement>('button[aria-label="列表视图"]');
    const format = app.container.querySelector<HTMLButtonElement>('[aria-label="按格式筛选"]');
    const tags = app.container.querySelector<HTMLButtonElement>('[aria-label="按标签筛选"]');
    const continueReading = () => app.container.querySelector('[aria-label="继续阅读"]');
    assert.ok(list && format && tags && continueReading());
    assert.equal(app.container.querySelector('[data-library-drop-zone], select, details'), null);

    await app.run(() => list.click());
    assert.equal(list.getAttribute('aria-pressed'), 'true');
    await app.run(() => format.click());
    const epub = [
      ...app.document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'),
    ].find(button => button.textContent === 'EPUB');
    assert.ok(epub);
    await app.run(() => epub.click());
    assert.equal(app.document.activeElement, format);
    await app.run(() => tags.click());
    const tag = app.document.querySelector<HTMLInputElement>('[aria-label="筛选标签"] input');
    assert.ok(tag && app.document.activeElement === tag);
    await app.run(() => tag.click());
    await app.run(() =>
      tag.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    );
    assert.equal(app.document.activeElement, tags);
    assert.equal(continueReading(), null);
    assert.deepEqual(
      titles().map(button => button.getAttribute('aria-label')),
      ['打开《书籍 4》'],
    );
    assert.equal(app.container.querySelector('button button'), null);
    await app.run(() => (titles()[0] as HTMLButtonElement).click());
    assert.deepEqual(selected, ['book-4']);
  } finally {
    await app.close();
  }
});

test('出版画廊只展示单轨整数进度，丛书折叠后保留叠封与整体进度', async () => {
  const app = await createAppHarness();
  const books: BookMetadata[] = [0, 28.6, 100, 15.2].map((readingProgress, index) => ({
    id: `volume-${index}`,
    title: `卷 ${index + 1}`,
    format: 'markdown',
    fileSize: 1,
    addedAt: 1,
    lastReadAt: index,
    readingProgress,
    series: '出版画廊',
    seriesIndex: index + 1,
  }));
  try {
    await app.render(createElement(DropZone, { recentBooks: books }));
    const grid = app.container.querySelector('[aria-label="书架书籍"]');
    assert.ok(grid);
    const cards = Array.from(grid.children);
    assert.deepEqual(
      cards.map(card => card.querySelector('progress')?.getAttribute('value')),
      ['15', undefined, '29', undefined],
    );
    assert.match(grid.textContent ?? '', /29%/);
    assert.doesNotMatch(grid.textContent ?? '', /28\.6%/);
    const button = [...app.container.querySelectorAll('button')].find(
      item => item.textContent === '按丛书分组',
    );
    assert.ok(button);
    await app.run(() => button.click());
    const series = app.container.querySelector('[data-series-group="出版画廊"]');
    const collapse = series?.querySelector('button[aria-expanded]');
    assert.ok(series && collapse instanceof app.window.HTMLButtonElement);
    await app.run(() => collapse.click());
    assert.equal(collapse.getAttribute('aria-expanded'), 'false');
    assert.match(collapse.textContent ?? '', /已读 1 \/ 4 册 · 36%/);
    assert.equal(collapse.querySelectorAll('[data-generated-cover]').length, 3);
    assert.equal(series.querySelector('[aria-label="出版画廊 丛书"]'), null);
  } finally {
    await app.close();
  }
});

test('侧栏书架只挂载可见区域，并能搜索窗口外的书籍', async () => {
  const app = await createAppHarness();
  const selected: string[] = [];
  const books: BookMetadata[] = Array.from({ length: 1_000 }, (_, index) => ({
    id: `book-${index}`,
    title: `书籍 ${index}`,
    format: 'txt',
    fileSize: 1,
    addedAt: index,
    lastReadAt: index,
    readingProgress: 0,
  }));
  try {
    await app.render(
      createElement(LibraryTab, {
        books,
        currentBookId: undefined,
        onOpenBook: id => selected.push(id),
        onRequestDeleteBook: () => {},
      }),
    );
    const list = app.container.querySelector('[aria-label="书架书籍"]');
    const search = app.container.querySelector<HTMLInputElement>('[aria-label="搜索书架"]');
    assert.ok(list && search && list.parentElement);
    const total = () => list.querySelectorAll('[data-virtual-row]').length;
    assert.ok(total() < 25);
    assert.equal(list.querySelector('[aria-posinset="1"]')?.getAttribute('aria-setsize'), '1000');
    assert.doesNotMatch(list.textContent ?? '', /书籍 318/);
    await app.run(() => {
      const setValue = Object.getOwnPropertyDescriptor(
        app.window.HTMLInputElement.prototype,
        'value',
      )?.set;
      setValue?.call(search, '318');
      search.dispatchEvent(new app.window.Event('input', { bubbles: true }));
    });
    assert.equal(total(), 1);
    assert.match(list.textContent ?? '', /书籍 318/);
    const open = list.querySelector('button');
    assert.ok(open);
    await app.run(() => open.click());
    assert.deepEqual(selected, ['book-318']);
  } finally {
    await app.close();
  }
});
