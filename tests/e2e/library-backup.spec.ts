import { expect, test, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import type { LibraryBackup } from '../../src/schemas/reader';
import { launchLumiRead, type LumiReadAppHandle } from './helpers/electronApp';

async function addHighlight(page: Page, text: string, note: string): Promise<void> {
  const paragraph = page.locator('.reader-content p').filter({ hasText: text });
  await paragraph.scrollIntoViewIfNeeded();
  await paragraph.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    const rect = range.getBoundingClientRect();
    element.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        clientX: rect.left + 2,
        clientY: rect.top + 2,
      }),
    );
  });
  const toolbar = page.getByRole('toolbar', { name: '选中文字操作工具栏' });
  await toolbar.getByRole('button', { name: '写批注' }).click();
  await toolbar.getByPlaceholder('输入阅读批注与灵感...').fill(note);
  await toolbar.getByRole('button', { name: '保存高亮' }).click();
  await expect(paragraph.locator('mark[data-highlight-id]')).toHaveText(text);
}

async function openBackupTab(page: Page) {
  await page.getByRole('button', { name: 'Reader Settings' }).click();
  const dialog = page.getByRole('dialog', { name: /阅读器设置/ });
  await dialog.getByRole('tab', { name: '数据与备份' }).click();
  return dialog;
}

async function saveNextDownload(
  handle: LumiReadAppHandle,
  path: string,
): Promise<() => Promise<void>> {
  await handle.app.evaluate(({ BrowserWindow }, savePath) => {
    const session = BrowserWindow.getAllWindows()[0].webContents.session;
    const download = { state: 'pending' };
    Object.assign(session, { lumiReadTestDownload: download });
    session.once('will-download', (_event, item) => {
      item.once('done', (_event, state) => {
        download.state = state;
      });
      item.setSavePath(savePath);
    });
  }, path);
  return async () => {
    await expect
      .poll(() =>
        handle.app.evaluate(({ BrowserWindow }) => {
          const session = BrowserWindow.getAllWindows()[0].webContents
            .session as Electron.Session & {
            lumiReadTestDownload: { state: string };
          };
          return session.lumiReadTestDownload.state;
        }),
      )
      .toBe('completed');
  };
}

async function readStoredLibrary(page: Page) {
  return page.evaluate(async () => {
    function result<T>(request: IDBRequest<T>): Promise<T> {
      return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    const db = await result(indexedDB.open('lumiread_database'));
    try {
      const tx = db.transaction(['books', 'bookMeta', 'highlights', 'bookmarks', 'settings']);
      const [payloadIds, metadata, highlights, bookmarks, settings] = await Promise.all([
        result(tx.objectStore('books').getAllKeys()),
        result(tx.objectStore('bookMeta').getAll()),
        result(tx.objectStore('highlights').getAll()),
        result(tx.objectStore('bookmarks').getAll()),
        result(tx.objectStore('settings').get('current')),
      ]);
      const books = metadata.map(({ portableSourceRequired: _portable, ...book }) => book);
      return { books, highlights, bookmarks, settings, payloadIds };
    } finally {
      db.close();
    }
  });
}

test('exports a portable library, restores it in a clean userDataDir and exports notes from both books', async ({}, testInfo) => {
  const firstBook = testInfo.outputPath('portable-first.md');
  const secondBook = testInfo.outputPath('portable-second.md');
  const movedBook = testInfo.outputPath('relocated', basename(firstBook));
  const backupFile = testInfo.outputPath('portable-backup.json');
  const notesFile = testInfo.outputPath('multi-book-notes.json');
  const excerpt = 'A portable excerpt with its own annotation.';
  const firstNote = 'First restored annotation';
  const secondNote = 'Second restored annotation';
  const filler = Array.from(
    { length: 75 },
    (_, index) => `Paragraph ${index} for the reading position.`,
  ).join('\n\n');
  const manuscript = `# Portable first book\n\n${excerpt}\n\n${filler}`;
  await mkdir(dirname(movedBook), { recursive: true });
  await Promise.all([
    writeFile(firstBook, manuscript),
    writeFile(movedBook, manuscript),
    writeFile(secondBook, '# Portable second book\n\nAn excerpt from another book.'),
  ]);

  let backup: LibraryBackup;
  let backupContents: string;
  const source = await launchLumiRead({ filePath: firstBook });
  try {
    const { page } = source;
    await addHighlight(page, excerpt, firstNote);
    const viewport = page.locator('#reader-scroll-container');
    await viewport.evaluate(element => {
      element.scrollTop = Math.round((element.scrollHeight - element.clientHeight) * 0.55);
      element.dispatchEvent(new Event('scroll'));
    });
    await expect
      .poll(async () =>
        Number(await page.getByRole('slider', { name: '阅读进度' }).getAttribute('aria-valuenow')),
      )
      .toBeGreaterThan(30);
    await page.getByRole('button', { name: 'Add Bookmark' }).click();
    await expect.poll(async () => (await readStoredLibrary(page)).bookmarks.length).toBe(1);

    expect(await source.spawnSecondInstance(secondBook)).toBe(0);
    await expect(page.locator('.reader-content h1')).toContainText('Portable second book');
    await addHighlight(page, 'An excerpt from another book.', secondNote);
    await page.getByRole('button', { name: 'Reader Settings' }).click();
    const dialog = page.getByRole('dialog', { name: /阅读器设置/ });
    await dialog.getByRole('tab', { name: '外观与主题' }).click();
    await dialog.getByRole('button', { name: /暗夜深空/ }).click();
    await dialog.getByRole('tab', { name: '数据与备份' }).click();
    const waitForBackup = await saveNextDownload(source, backupFile);
    await dialog.getByRole('button', { name: '导出全库备份' }).click();
    await waitForBackup();
    backupContents = await readFile(backupFile, 'utf8');
    backup = JSON.parse(backupContents);
    expect(backup.books).toHaveLength(2);
    expect(backup.highlights.map(row => row.note)).toEqual(
      expect.arrayContaining([firstNote, secondNote]),
    );
    expect(backup.bookmarks).toHaveLength(1);
    expect(
      backup.books.find(book => book.id === backup.bookmarks[0].bookId)?.readingProgress,
    ).toBeGreaterThan(30);
    expect(backup.settings?.theme).toBe('dark');
    for (const book of backup.books) {
      expect(book).not.toHaveProperty('sourceToken');
      expect(book).not.toHaveProperty('rawContent');
    }
    await source.assertNoRuntimeErrors();
  } finally {
    await source.close();
  }

  const destination = await launchLumiRead();
  try {
    expect(destination.userDataDir).not.toBe(source.userDataDir);
    const { page } = destination;
    await expect(page.getByRole('heading', { name: 'LUMI READ', exact: true })).toBeVisible();
    const dialog = await openBackupTab(page);
    await expect.poll(async () => (await readStoredLibrary(page)).books).toEqual([]);
    await page.evaluate(() => {
      localStorage.setItem('lumiread:pending-settings', '{"theme":"amber"}');
      localStorage.setItem('lumiread:pending-settings-version', 'stale');
      localStorage.setItem('lumiread:pending-progress:stale', 'broken');
    });
    const transfer = await page.evaluateHandle(
      ({ name, contents }) => {
        const data = new DataTransfer();
        data.items.add(new File([contents], name, { type: 'application/json' }));
        return data;
      },
      { name: basename(backupFile), contents: backupContents },
    );
    const dropZone = dialog.locator('[data-settings-backup-drop]');
    await dropZone.dispatchEvent('dragover', { dataTransfer: transfer });
    await dropZone.dispatchEvent('drop', { dataTransfer: transfer });
    await transfer.dispose();
    await expect(dialog.getByText('2 本书 · 2 条高亮 · 1 个书签 · 含设置')).toBeVisible();
    await dialog.getByRole('button', { name: '覆盖导入', exact: true }).click();
    await expect(dialog.getByText(/覆盖将移除备份中缺少的书籍/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: '确认覆盖导入' })).toBeVisible();
    await dialog.getByRole('button', { name: '合并导入', exact: true }).click();
    await dialog.getByRole('button', { name: '确认合并导入' }).click();
    await expect(dialog.getByText('备份已还原', { exact: true })).toBeVisible();
    const { schemaVersion: _version, exportedAt: _exportedAt, ...restoredData } = backup;
    expect(await readStoredLibrary(page)).toEqual({ ...restoredData, payloadIds: [] });
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).filter(key => key.startsWith('lumiread:pending-')),
      ),
    ).toEqual([]);
    await expect(page.locator('body')).toHaveClass(/theme-dark/);
    await dialog.getByRole('button', { name: '关闭设置' }).click();

    await page.getByRole('button', { name: 'Toggle sidebar' }).click();
    await page.getByRole('tab', { name: '书架' }).click();
    await expect(page.locator('aside')).toContainText('portable-first');
    await page
      .locator('aside')
      .getByRole('button', { name: /portable-first/ })
      .first()
      .click();
    await expect(page.getByText('已恢复书籍资料，请使用“打开文件”重新关联原文件')).toBeVisible();
    await expect(page.locator('aside')).toContainText('portable-first');

    await page.getByRole('tab', { name: '笔记' }).click();
    await page.locator('aside').getByRole('button', { name: '导出', exact: true }).click();
    const exportDialog = page.getByRole('dialog', { name: '导出高亮与批注' });
    await expect(exportDialog.getByLabel('导出范围')).toHaveValue('library');
    await exportDialog.getByLabel('导出格式').selectOption('json');
    const waitForNotes = await saveNextDownload(destination, notesFile);
    await exportDialog.getByRole('button', { name: '下载', exact: true }).click();
    await waitForNotes();
    const notes = JSON.parse(await readFile(notesFile, 'utf8'));
    expect(notes.books).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ highlights: [expect.objectContaining({ note: firstNote })] }),
        expect.objectContaining({ highlights: [expect.objectContaining({ note: secondNote })] }),
      ]),
    );

    expect(await destination.spawnSecondInstance(movedBook)).toBe(0);
    await expect(page.locator('.reader-content h1')).toContainText('Portable first book');
    await expect(page.locator('aside')).toContainText(firstNote);
    await expect.poll(async () => (await readStoredLibrary(page)).payloadIds.length).toBe(1);
    await destination.assertNoRuntimeErrors();
  } finally {
    await destination.close();
  }
});
