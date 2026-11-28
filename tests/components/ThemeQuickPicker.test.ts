import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, useState } from 'react';
import { ThemeQuickPicker } from '@/components/ThemeQuickPicker';
import { UIContext, type UIContextType } from '@/contexts/UIContext';
import { DEFAULT_SETTINGS } from '@/services/storage';
import { THEME_CONFIGS, type ReaderSettings } from '@/types/reader';
import { createDomHarness } from '../helpers/jsdomHarness';

test('ThemeQuickPicker displays five themes and selects one directly through updateSettings', async () => {
  const harness = await createDomHarness();
  try {
    const updates: Partial<ReaderSettings>[] = [];
    function ThemeSettings() {
      const [settings, setSettings] = useState<ReaderSettings>({
        ...DEFAULT_SETTINGS,
        theme: 'sepia',
      });
      const updateSettings: UIContextType['updateSettings'] = patch => {
        updates.push(patch);
        setSettings(current => ({ ...current, ...patch }));
      };
      return createElement(
        UIContext.Provider,
        { value: { settings, updateSettings } as UIContextType },
        createElement(ThemeQuickPicker),
      );
    }

    await harness.render(createElement(ThemeSettings));
    const trigger = harness.container.querySelector<HTMLButtonElement>(
      '[aria-label="Switch Theme: sepia"]',
    )!;
    assert.equal(trigger.title, '外观主题：羊皮纸 (快捷键 T)');
    assert.equal(trigger.textContent, '');
    assert.ok(trigger.querySelector('.lucide-sun'));
    await harness.run(() => trigger.click());
    const menu = harness.document.body.querySelector<HTMLElement>('[role="menu"]')!;
    assert.equal(menu.parentElement, harness.document.body);
    assert.equal(menu.getAttribute('aria-label'), '选择阅读主题');
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
    assert.equal(items.length, 5);
    assert.deepEqual(
      items.map(item => item.textContent),
      THEME_CONFIGS.map(item => item.name + item.desc),
    );
    assert.deepEqual(
      items.map(item => item.getAttribute('aria-checked')),
      ['false', 'true', 'false', 'false', 'false'],
    );
    assert.match(menu.textContent, /快捷键 T 可依次循环切换/);

    await harness.run(() => items[3].click());
    assert.deepEqual(updates, [{ theme: 'forest' }]);
    assert.equal(menu.isConnected, false);
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(harness.document.activeElement, trigger);
    assert.equal(trigger.getAttribute('aria-label'), 'Switch Theme: forest');
    assert.ok(trigger.querySelector('.lucide-moon'));

    const press = (target: Element, key: string) =>
      harness.run(() =>
        target.dispatchEvent(
          new harness.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
        ),
      );
    await press(trigger, 'ArrowUp');
    const reopenedMenu = harness.document.body.querySelector('[role="menu"]')!;
    const radios = reopenedMenu.querySelectorAll('[role="menuitemradio"]');
    assert.equal(harness.document.activeElement, radios[4]);
    await press(radios[4], 'ArrowDown');
    assert.equal(harness.document.activeElement, radios[0]);
    await press(radios[0], 'End');
    assert.equal(harness.document.activeElement, radios[4]);
    await press(radios[4], 'Home');
    assert.equal(harness.document.activeElement, radios[0]);
    await press(radios[0], 'Escape');
    assert.equal(reopenedMenu.isConnected, false);
    assert.equal(harness.document.activeElement, trigger);

    await press(trigger, 'ArrowDown');
    const activeRadio = harness.document.activeElement!;
    assert.equal(activeRadio.getAttribute('role'), 'menuitemradio');
    assert.equal(await press(activeRadio, 'Tab'), true);
    assert.equal(activeRadio.isConnected, false);
  } finally {
    await harness.close();
  }
});
