import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { computeSplitMenuPosition, M3ESplitButton } from '@/components/ui/M3ESplitButton';
import { createDomHarness } from '../../helpers/jsdomHarness';

test('computeSplitMenuPosition places below anchor, flips above near bottom, and clamps to viewport', () => {
  const below = computeSplitMenuPosition(
    { top: 40, bottom: 72, left: 200, right: 320 },
    1024,
    768,
    180,
    120,
    'end',
  );
  assert.deepEqual(below, { top: 78, left: 140 });

  const flipped = computeSplitMenuPosition(
    { top: 700, bottom: 732, left: 200, right: 320 },
    1024,
    768,
    180,
    120,
    'end',
  );
  assert.deepEqual(flipped, { top: 574, left: 140 });

  const clampedRight = computeSplitMenuPosition(
    { top: 40, bottom: 72, left: 960, right: 1020 },
    1024,
    768,
    200,
    100,
    'start',
  );
  assert.deepEqual(clampedRight, { top: 78, left: 816 });

  const clampedLeft = computeSplitMenuPosition(
    { top: 40, bottom: 72, left: 2, right: 40 },
    1024,
    768,
    200,
    100,
    'end',
  );
  assert.deepEqual(clampedLeft, { top: 78, left: 8 });
});

test('M3ESplitButton renders 2px seam, morphs trailing trigger on open, and supports keyboard navigation', async () => {
  const harness = await createDomHarness();
  try {
    const calls: string[] = [];
    await harness.render(
      createElement(M3ESplitButton, {
        groupLabel: '打印与导出',
        ariaLabel: '导出 PDF',
        icon: createElement('span', { 'data-icon': 'primary' }),
        onPrimaryClick: () => calls.push('primary'),
        menuLabel: '更多导出选项',
        items: [
          { id: 'pdf', label: '导出 PDF', onSelect: () => calls.push('menu-pdf') },
          {
            id: 'disabled',
            label: '不可用选项',
            disabled: true,
            onSelect: () => calls.push('disabled'),
          },
          {
            id: 'print',
            label: '打印文档',
            shortcut: 'Ctrl+P',
            onSelect: () => calls.push('menu-print'),
          },
        ],
      }),
    );

    const group = harness.container.querySelector<HTMLElement>(
      '[role="group"][aria-label="打印与导出"]',
    )!;
    assert.ok(group);
    assert.equal(group.classList.contains('gap-[2px]'), true);

    const primary = group.querySelector<HTMLButtonElement>('button[aria-label="导出 PDF"]')!;
    assert.equal(primary.classList.contains('rounded-l-full'), true);
    assert.equal(primary.classList.contains('rounded-r-[4px]'), true);
    await harness.run(() => primary.click());
    assert.deepEqual(calls, ['primary']);

    const trigger = group.querySelector<HTMLButtonElement>('[data-split-trigger="true"]')!;
    const chevron = trigger.querySelector<SVGElement>('[data-split-chevron="true"]')!;
    assert.equal(trigger.getAttribute('aria-haspopup'), 'menu');
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(trigger.getAttribute('data-state'), 'closed');
    assert.equal(trigger.classList.contains('rounded-l-[4px]'), true);
    assert.equal(trigger.classList.contains('rounded-r-full'), true);
    assert.equal(chevron.classList.contains('rotate-0'), true);
    assert.equal(harness.document.body.querySelector('[role="menu"]'), null);

    // Open menu via trigger click -> morphs to rounded-full & rotates chevron 180deg.
    await harness.run(() => trigger.click());
    const menu = harness.document.body.querySelector<HTMLElement>('[role="menu"]')!;
    assert.ok(menu);
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(trigger.getAttribute('data-state'), 'open');
    assert.equal(trigger.classList.contains('rounded-full'), true);
    assert.equal(trigger.classList.contains('rounded-r-full'), false);
    assert.equal(chevron.classList.contains('rotate-180'), true);

    const enabledItems = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])'),
    );
    assert.equal(enabledItems.length, 2);
    assert.equal(harness.document.activeElement === enabledItems[0], true);

    // ArrowDown cycles to next enabled item (skipping disabled middle item).
    await harness.run(() => {
      menu.dispatchEvent(
        new harness.window.KeyboardEvent('keydown', {
          key: 'ArrowDown',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    assert.equal(harness.document.activeElement === enabledItems[1], true);

    // Escape closes menu and returns focus to trigger.
    await harness.run(() => {
      menu.dispatchEvent(
        new harness.window.KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    assert.equal(harness.document.body.querySelector('[role="menu"]'), null);
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(trigger.classList.contains('rounded-r-full'), true);
    assert.equal(chevron.classList.contains('rotate-0'), true);
    assert.equal(harness.document.activeElement === trigger, true);

    // Reopen via ArrowUp -> focuses last enabled item; clicking selects it and closes.
    await harness.run(() => {
      trigger.dispatchEvent(
        new harness.window.KeyboardEvent('keydown', {
          key: 'ArrowUp',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    const reopenedMenu = harness.document.body.querySelector<HTMLElement>('[role="menu"]')!;
    const printItem = reopenedMenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')[2];
    assert.equal(harness.document.activeElement === printItem, true);
    await harness.run(() => printItem.click());
    assert.deepEqual(calls, ['primary', 'menu-print']);
    assert.equal(harness.document.body.querySelector('[role="menu"]'), null);
    assert.equal(harness.document.activeElement === trigger, true);

    // Outside pointerdown closes menu.
    await harness.run(() => trigger.click());
    assert.ok(harness.document.body.querySelector('[role="menu"]'));
    await harness.run(() => {
      harness.document.body.dispatchEvent(
        new harness.window.PointerEvent('pointerdown', { bubbles: true }),
      );
    });
    assert.equal(harness.document.body.querySelector('[role="menu"]'), null);
  } finally {
    await harness.close();
  }
});
