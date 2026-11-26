import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { VaultTab } from '@/components/sidebar/VaultTab';
import { createVaultController } from '@/controllers/vaultController';
import { documentRelativeReference } from '@/utils/vaultPaths';
import { createDomHarness } from '../helpers/jsdomHarness';

test('VaultTab 展开目录、虚拟化并筛选文件', async () => {
  const dom = await createDomHarness();
  const controller = createVaultController(() => ({
    openNativeFolderDialog: async () => ({ id: 'test', name: 'Notes', realPath: '/notes' }),
    listVaultTree: async () => ({
      entries: [
        { kind: 'directory', path: 'Docs' },
        ...Array.from({ length: 100 }, (_, index) => ({
          kind: 'file' as const,
          path: `Docs/Note ${index}.md`,
        })),
      ],
      truncated: false,
      expandedWatchOnly: false,
    }),
  }));
  try {
    await dom.render(createElement(VaultTab, { controller, onOpenFile: async () => {} }));
    await dom.run(() => controller.choose());
    const directory = dom.container.querySelector<HTMLButtonElement>('button[aria-expanded]');
    assert.ok(directory);
    assert.equal(dom.container.querySelectorAll('[data-virtual-row]').length, 1);
    await dom.run(() => directory.click());
    assert.ok(dom.container.querySelectorAll('[data-virtual-row]').length < 25);
    const input = dom.container.querySelector('input')!;
    await dom.run(() => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set?.call(
        input,
        'Note 99',
      );
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    assert.match(dom.container.textContent ?? '', /Note 99\.md/);
    assert.doesNotMatch(dom.container.textContent ?? '', /Note 1\.md/);
  } finally {
    await dom.close();
  }
});

test('Vault 文档相对路径仅在授权根内规范化', () => {
  assert.equal(
    documentRelativeReference('../attachments/pic.png', 'notes/A.md')?.encodedPath,
    'attachments/pic.png',
  );
  assert.equal(documentRelativeReference('../attachments/pic.png'), null);
  assert.equal(documentRelativeReference('../../pic.png', 'notes/A.md'), null);
  assert.equal(documentRelativeReference('%2e%2e/pic.png', 'notes/A.md'), null);
});
