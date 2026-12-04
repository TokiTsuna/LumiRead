import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import { FIXTURE_EPUB, FIXTURE_MD, launchLumiRead } from './helpers/electronApp';

for (const [format, fixture] of [
  ['Markdown', FIXTURE_MD],
  ['EPUB', FIXTURE_EPUB],
]) {
  test(`${format} Ollama summary starts only after confirmation and reaches the reader through Electron SSE`, async () => {
    const received: string[] = [];
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', chunk => chunks.push(chunk));
      request.on('end', () => {
        received.push(String(request.url));
        expect(JSON.parse(Buffer.concat(chunks).toString('utf8'))).toMatchObject({
          model: 'fixture',
          stream: true,
        });
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end(
          'data: {"choices":[{"delta":{"content":"**Local summary**"}}]}\n\ndata: [DONE]\n\n',
        );
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected loopback server');
      const handle = await launchLumiRead({ filePath: fixture });
      try {
        const { app, page } = handle;
        await app.evaluate(({ dialog }) => {
          dialog.showMessageBox = (async () => ({
            response: 1,
            checkboxChecked: false,
          })) as typeof dialog.showMessageBox;
        });
        await expect(page.locator('.reader-content')).toBeVisible();
        await page.getByRole('button', { name: /Reader Settings/i }).click();
        const settings = page.getByRole('dialog', { name: '阅读器设置' });
        await settings.getByRole('tab', { name: '扩展与联网' }).click();
        await settings.getByRole('switch', { name: '启用联网扩展' }).click();
        const disclaimer = page.locator('[data-modal="network-disclaimer"]');
        await disclaimer.getByRole('checkbox').check();
        await disclaimer.getByRole('button', { name: '同意并开启' }).click();
        const ollama = settings.locator('section').filter({
          has: page.getByRole('heading', { name: 'AI 助手 · Ollama', exact: true }),
        });
        await ollama.getByLabel('服务 Origin').fill(`http://127.0.0.1:${address.port}`);
        await ollama.getByLabel('模型', { exact: true }).fill('fixture');
        await ollama.getByRole('button', { name: '保存服务配置' }).click();
        await ollama.getByRole('button', { name: '启用', exact: true }).click();
        await expect(ollama.getByText('已启用', { exact: true })).toBeVisible();
        await settings.getByRole('button', { name: '关闭设置' }).click();
        await expect(page.locator('[data-modal="settings"]')).toHaveCount(0);
        await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
        const palette = page.getByRole('dialog');
        await palette.getByRole('combobox').fill('章节摘要');
        await palette.getByRole('option', { name: /章节摘要.*Ollama/ }).click();
        const inspector = page.getByRole('complementary', { name: /章节摘要.*Ollama/ });
        await expect(inspector.getByRole('button', { name: '发送并生成摘要' })).toBeEnabled();
        expect(received).toEqual([]);
        await inspector.getByRole('button', { name: '发送并生成摘要' }).click();
        await expect(inspector.locator('strong')).toHaveText('Local summary');
        expect(received).toEqual(['/v1/chat/completions']);
        await handle.assertNoRuntimeErrors();
      } finally {
        await handle.close();
      }
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
}
