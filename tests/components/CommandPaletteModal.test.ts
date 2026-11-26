import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { CommandPaletteModal } from '@/components/CommandPaletteModal';
import type { CommandEntry } from '@/services/commandRegistry';
import { createDomHarness } from '../helpers/jsdomHarness';

test('命令面板将焦点留在 combobox，键盘更新活动选项并执行它', async () => {
  const app = await createDomHarness();
  const selected: string[] = [];
  const entries: CommandEntry[] = [
    {
      id: 'one',
      kind: 'command',
      label: '打开文件',
      run: () => {
        selected.push('one');
      },
    },
    {
      id: 'two',
      kind: 'outline',
      label: '第二章',
      run: () => {
        selected.push('two');
      },
    },
    {
      id: 'three',
      kind: 'book',
      label: '第三本书',
      run: () => {
        selected.push('three');
      },
    },
  ];
  let closed = 0;
  try {
    await app.render(createElement(CommandPaletteModal, { entries, onClose: () => closed++ }));
    const input = app.document.querySelector<HTMLInputElement>('[role="combobox"]');
    const list = app.document.querySelector('[role="listbox"]');
    assert.ok(input && list);
    const active = () =>
      app.document.getElementById(input.getAttribute('aria-activedescendant') ?? '');
    const press = (key: string, isComposing = false) =>
      app.run(() =>
        input.dispatchEvent(
          new app.window.KeyboardEvent('keydown', { key, isComposing, bubbles: true }),
        ),
      );

    assert.equal(input.getAttribute('aria-controls'), list.id);
    assert.equal(app.document.activeElement, input);
    assert.equal(active()?.getAttribute('aria-selected'), 'true');
    assert.match(active()?.textContent ?? '', /打开文件/);

    await press('End');
    assert.match(active()?.textContent ?? '', /第三本书/);
    await press('ArrowUp');
    assert.match(active()?.textContent ?? '', /第二章/);
    await press('Home');
    await press('ArrowDown');
    assert.match(active()?.textContent ?? '', /第二章/);
    await press('Enter', true);
    assert.deepEqual(selected, []);
    await press('Enter');
    assert.deepEqual(selected, ['two']);
    assert.equal(closed, 1);

    await app.run(() => {
      Object.getOwnPropertyDescriptor(app.window.HTMLInputElement.prototype, 'value')?.set?.call(
        input,
        '@不存在',
      );
      input.dispatchEvent(new app.window.Event('input', { bubbles: true }));
    });
    assert.equal(list.querySelectorAll('[role="option"]').length, 0);
    assert.equal(input.hasAttribute('aria-activedescendant'), false);
    assert.match(app.document.querySelector('[role="status"]')?.textContent ?? '', /没有匹配/);
  } finally {
    await app.close();
  }
});
