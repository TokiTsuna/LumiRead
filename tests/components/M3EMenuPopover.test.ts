import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { M3EMenuPopover } from '@/components/ui/M3EMenuPopover';
import { createDomHarness } from '../helpers/jsdomHarness';

test('M3EMenuPopover filters empty sections and navigates enabled actions and checkboxes', async () => {
  const harness = await createDomHarness();
  try {
    const selected: string[] = [];
    await harness.render(
      createElement(M3EMenuPopover, {
        ariaLabel: '更多阅读操作',
        title: '更多',
        triggerClassName: 'w-9',
        hasActiveIndicator: true,
        sections: [
          { id: 'empty', label: '空分组', items: [] },
          {
            id: 'actions',
            label: '文档操作',
            items: [
              { id: 'print', label: '打印文档', shortcut: 'Ctrl+P', onSelect: () => {} },
              { id: 'pdf', label: '导出 PDF', disabled: true, onSelect: () => {} },
            ],
          },
          {
            id: 'reading',
            label: '阅读选项',
            items: [
              {
                id: 'skim',
                label: '骨架速览',
                kind: 'checkbox',
                checked: true,
                onSelect: () => selected.push('skim'),
              },
              { id: 'ruler', label: '专注标尺', kind: 'checkbox', onSelect: () => {} },
            ],
          },
        ],
      }),
    );

    const trigger = harness.container.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
    assert.equal(trigger.title, '更多');
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.ok(trigger.classList.contains('w-9'));
    assert.ok(trigger.querySelector('.size-1\\.5.rounded-full.bg-m3e-primary[aria-hidden="true"]'));

    const press = (target: HTMLElement, key: string) =>
      harness.run(() =>
        target.dispatchEvent(
          new harness.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
        ),
      );
    await press(trigger, 'ArrowDown');
    const menu = harness.document.body.querySelector<HTMLElement>('[role="menu"]')!;
    assert.equal(menu.parentElement, harness.document.body);
    assert.ok(menu.hasAttribute('data-print-hide'));
    assert.equal(trigger.getAttribute('aria-controls'), menu.id);
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    assert.ok(trigger.classList.contains('rounded-full'));
    assert.doesNotMatch(menu.textContent, /空分组/);
    assert.equal(menu.querySelectorAll('[role="group"]').length, 2);

    const [print, pdf] = menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    const [skim, ruler] = menu.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]');
    assert.match(print.textContent, /Ctrl\+P/);
    assert.equal(print.hasAttribute('aria-checked'), false);
    assert.equal(pdf.disabled, true);
    assert.equal(skim.getAttribute('aria-checked'), 'true');
    assert.equal(ruler.getAttribute('aria-checked'), 'false');
    assert.equal(harness.document.activeElement, print);
    assert.equal(await press(print, 'ArrowDown'), false);
    assert.equal(harness.document.activeElement, skim);
    await press(skim, 'End');
    assert.equal(harness.document.activeElement, ruler);
    await press(ruler, 'Home');
    assert.equal(harness.document.activeElement, print);
    await press(print, 'ArrowUp');
    assert.equal(harness.document.activeElement, ruler);
    await press(ruler, 'ArrowDown');
    assert.equal(harness.document.activeElement, print);
    assert.equal(await press(print, 'Escape'), false);
    assert.equal(menu.isConnected, false);
    assert.equal(harness.document.activeElement, trigger);

    await press(trigger, 'ArrowUp');
    assert.equal(harness.document.activeElement?.textContent, '专注标尺');
    const reopenedSkim = harness.document.body.querySelector<HTMLButtonElement>(
      '[role="menuitemcheckbox"][aria-checked="true"]',
    )!;
    await harness.run(() => reopenedSkim.click());
    assert.deepEqual(selected, ['skim']);
    assert.equal(harness.document.body.querySelector('[role="menu"]'), null);
    assert.equal(harness.document.activeElement, trigger);
  } finally {
    await harness.close();
  }
});

test('M3EMenuPopover repositions on measurement changes and dismisses on external events', async () => {
  let remeasure: () => void = () => assert.fail('ResizeObserver did not start');
  class TestResizeObserver {
    constructor(onResize: () => void) {
      remeasure = onResize;
    }
    observe() {}
    disconnect() {}
  }
  const harness = await createDomHarness({
    overrides: { ResizeObserver: TestResizeObserver },
    windowOverrides: { innerWidth: 320, innerHeight: 240 },
  });
  try {
    await harness.render(
      createElement(M3EMenuPopover, {
        ariaLabel: '更多操作',
        align: 'start',
        sections: [
          { id: 'actions', items: [{ id: 'print', label: '打印文档', onSelect: () => {} }] },
        ],
      }),
    );
    const trigger = harness.container.querySelector<HTMLButtonElement>('button')!;
    trigger.getBoundingClientRect = () => new harness.window.DOMRect(275, 185, 28, 28);
    const menuElement = () => harness.document.body.querySelector<HTMLElement>('[role="menu"]');

    await harness.run(() => trigger.click());
    const menu = menuElement()!;
    Object.defineProperties(menu, {
      offsetWidth: { value: 180 },
      offsetHeight: { value: 70 },
    });
    remeasure();
    assert.equal(menu.style.top, '109px');
    assert.equal(menu.style.left, '132px');

    await harness.run(() => menu.dispatchEvent(new harness.window.Event('scroll')));
    assert.equal(menuElement(), menu);
    await harness.run(() => harness.container.dispatchEvent(new harness.window.Event('scroll')));
    assert.equal(menuElement(), null);

    await harness.run(() => trigger.click());
    await harness.run(() => harness.window.dispatchEvent(new harness.window.Event('resize')));
    assert.equal(menuElement(), null);

    await harness.run(() => trigger.click());
    await harness.run(() =>
      harness.container.dispatchEvent(
        new harness.window.PointerEvent('pointerdown', { bubbles: true }),
      ),
    );
    assert.equal(menuElement(), null);
  } finally {
    await harness.close();
  }
});
