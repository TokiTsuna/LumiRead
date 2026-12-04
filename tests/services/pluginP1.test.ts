import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'fake-indexeddb/auto';
import { sanitizeAiMarkdown } from '@/plugins/plugin-ai-markdown';
import {
  clearPushReceipts,
  pluginDbExists,
  readPushReceipts,
  storePushReceipts,
  trackPush,
} from '@/plugins/pluginDb';
import { createClipAdapter } from '../../electron/network/clipAdapter';
import { parseDocument } from '@/services/engine/documentWorkerClient';

test('AI Markdown keeps formatting and strips XSS and all image requests', () => {
  const rendered = sanitizeAiMarkdown(
    '**Safe**\n\n[bad](javascript:alert%281%29)\n\n<script>bad()</script>\n\n<img src="//example.com/pixel" onerror="bad()">\n\n![pixel](https://example.com/pixel)',
  );
  assert.match(rendered, /<strong>Safe<\/strong>/);
  assert.doesNotMatch(rendered, /script|onerror|<img|example\.com/i);
});

test('Push receipts open their own database lazily and clear only the selected target', async () => {
  assert.equal(await pluginDbExists(), false);
  await storePushReceipts('obsidian', [{ id: 'highlight-id', fingerprint: 'first note' }]);
  await storePushReceipts('anki', [{ id: 'anki-highlight-id' }]);
  await storePushReceipts('obsidian', [{ id: 'highlight-id', fingerprint: 'edited note' }]);
  assert.deepEqual([...(await readPushReceipts('obsidian'))], [['highlight-id', 'edited note']]);
  const running = Promise.withResolvers<void>();
  const sending = trackPush('obsidian', async () => {
    await running.promise;
    await storePushReceipts('obsidian', [{ id: 'late-receipt' }]);
  });
  assert.equal(
    trackPush('obsidian', async () => 'duplicate'),
    undefined,
  );
  const clearing = clearPushReceipts('obsidian');
  running.resolve();
  await Promise.all([sending, clearing]);
  assert.deepEqual([...(await readPushReceipts('obsidian'))], []);
  assert.deepEqual([...(await readPushReceipts('anki'))], [['anki-highlight-id', undefined]]);
  assert.equal(await pluginDbExists(), true);
});

test('Clipped HTML can be reopened from a sanitized offline copy', async () => {
  const result = await createClipAdapter().collect!(
    {
      url: new URL('https://example.com/reading'),
      mime: 'text/html',
      bytes: new TextEncoder().encode(
        '<h1>Clipped page</h1><p>Offline text</p><img src="/pixel"><img src="https://elsewhere.invalid/a"><script>network()</script>',
      ),
    },
    async () => ({
      mime: 'image/png',
      bytes: Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10),
    }),
  );
  assert.ok(result.kind === 'web-archive');
  const archive = await parseDocument({ format: 'html', source: result.mhtml });
  assert.match(archive.html, /src="data:image\/png;base64,/);
  const reopened = await parseDocument({ format: 'html', source: archive.html });
  assert.match(reopened.html, /src="data:image\/png;base64,/);
  assert.doesNotMatch(reopened.html, /<script|network\(\)|elsewhere\.invalid/);
  assert.match(reopened.plainText, /Clipped page Offline text/);
});
