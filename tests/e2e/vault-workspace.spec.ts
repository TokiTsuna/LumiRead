import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  createIsolatedUserDataDir,
  launchLumiRead,
  removeUserDataDir,
  type LumiReadAppHandle,
} from './helpers/electronApp';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJ1sAAAAASUVORK5CYII=';

async function choosePath(
  handle: LumiReadAppHandle,
  filePath: string,
  type: 'openDirectory' | 'openFile',
): Promise<void> {
  await handle.app.evaluate(
    ({ dialog }, target) => {
      dialog.showOpenDialog = (async (_window: unknown, options: { properties?: string[] }) => {
        if (!options.properties?.includes(target.type))
          throw new Error(`Unexpected native dialog for ${target.type}`);
        return { canceled: false, filePaths: [target.filePath] };
      }) as typeof dialog.showOpenDialog;
    },
    { filePath, type },
  );
}

test('Vault 文件树打开笔记，解析上级图片和链接，并热刷新新增文件', async () => {
  const root = createIsolatedUserDataDir('lumiread-vault-e2e-');
  try {
    for (const dir of ['notes', 'attachments', '.obsidian']) await mkdir(join(root, dir));
    await writeFile(
      join(root, 'notes', 'Start.md'),
      '# Vault Home\n\n![Vault image](../attachments/pic.png)\n\n[[Wiki Destination]]\n\n[Relative destination](../Relative.md)',
    );
    await writeFile(join(root, 'notes', 'Wiki Destination.md'), '# Wiki Target');
    await writeFile(join(root, 'Relative.md'), '# Relative Target');
    await writeFile(join(root, '.obsidian', 'Hidden.md'), '# Hidden');
    await writeFile(join(root, 'attachments', 'pic.png'), Buffer.from(PNG, 'base64'));
    const handle = await launchLumiRead();
    try {
      const { page } = handle;
      await choosePath(handle, root, 'openDirectory');
      await page.getByRole('button', { name: 'Toggle sidebar' }).click();
      await page.getByRole('tab', { name: '文件', exact: true }).click();
      await page.getByRole('button', { name: '打开文件夹' }).click();
      const tree = page.getByRole('list', { name: 'Vault 文件' });
      await expect(tree.getByRole('button', { name: '.obsidian' })).toHaveCount(0);
      await tree.getByRole('button', { name: 'notes', exact: true }).click();
      await tree.getByRole('button', { name: 'Start.md' }).click();
      const content = page.locator('.reader-content');
      await expect(content.getByRole('heading', { name: /Vault Home/ })).toBeVisible();
      const image = content.getByRole('img', { name: 'Vault image' });
      await expect(image).toHaveAttribute(
        'src',
        /^lumiread-asset:\/\/md\/[a-f0-9]{64}\/attachments\/pic\.png$/,
      );
      await expect
        .poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
        .toBe(1);

      await content.getByRole('link', { name: 'Wiki Destination' }).click();
      await expect(content.getByRole('heading', { name: /Wiki Target/ })).toBeVisible();
      await tree.getByRole('button', { name: 'Start.md' }).click();
      await content.getByRole('link', { name: 'Relative destination' }).click();
      await expect(content.getByRole('heading', { name: /Relative Target/ })).toBeVisible();

      await writeFile(join(root, 'notes', 'New.md'), '# Added while reading');
      await expect(tree.getByRole('button', { name: 'New.md' })).toBeVisible();
      await expect(content.getByRole('heading', { name: /Relative Target/ })).toBeVisible();
      await handle.assertNoRuntimeErrors();

      await page.reload();
      await page.getByRole('button', { name: 'Toggle sidebar' }).click();
      await page.getByRole('tab', { name: '文件', exact: true }).click();
      await expect(tree.getByRole('button', { name: 'Relative.md' })).toBeVisible();
      await page.getByRole('button', { name: '关闭文件夹' }).click();
      await expect(tree).toHaveCount(0);
    } finally {
      await handle.close();
    }
  } finally {
    removeUserDataDir(root);
  }
});

test('MHTML 通过原生文件对话框和 Worker 打开，复用大纲和搜索且没有 CSP 报错', async () => {
  const root = createIsolatedUserDataDir('lumiread-mhtml-e2e-');
  try {
    const archive = join(root, 'Archive.mhtml');
    await writeFile(
      archive,
      [
        'MIME-Version: 1.0',
        'Content-Type: multipart/related; boundary="fixture"',
        '',
        '--fixture',
        'Content-Type: text/html; charset=utf-8',
        'Content-Transfer-Encoding: quoted-printable',
        '',
        '<h1>Archived Page</h1><p>Offline archive phrase.</p>',
        '<img alt=3D"Saved image" src=3D"cid:picture">',
        '<img alt=3D"Remote image" src=3D"https://archive.invalid/pic.png">',
        '<style>body { background: url(https://archive.invalid/bg.png); }</style>',
        '--fixture',
        'Content-Type: image/png',
        'Content-Transfer-Encoding: base64',
        'Content-ID: <picture>',
        '',
        PNG,
        '--fixture--',
        '',
      ].join('\r\n'),
    );
    const handle = await launchLumiRead();
    try {
      const { page } = handle;
      await choosePath(handle, archive, 'openFile');
      await page.getByRole('button', { name: '选取本地文件', exact: true }).click();
      const content = page.locator('.reader-content');
      await expect(content.getByRole('heading', { name: 'Archived Page' })).toBeVisible();
      await expect(page.getByRole('tabpanel', { name: '大纲' })).toContainText('Archived Page');
      const image = content.getByRole('img', { name: 'Saved image' });
      await expect
        .poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
        .toBe(1);
      await expect(content.locator('img[alt="Remote image"]')).not.toHaveAttribute('src');

      await page.getByRole('tab', { name: '搜索' }).click();
      const search = page.getByRole('searchbox', { name: '搜索文档全文' });
      await search.fill('Offline archive phrase');
      await search.press('Enter');
      await expect(content.locator('[data-search-index]').first()).toHaveText(
        'Offline archive phrase',
      );
      await expect(page.getByRole('list', { name: '搜索结果' }).locator('mark')).toHaveText(
        'Offline archive phrase',
      );
      await handle.assertNoRuntimeErrors();
    } finally {
      await handle.close();
    }
  } finally {
    removeUserDataDir(root);
  }
});
