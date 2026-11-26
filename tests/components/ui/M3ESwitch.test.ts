import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, useState } from 'react';
import { M3ESwitch } from '@/components/ui/M3ESwitch';
import { createDomHarness } from '../../helpers/jsdomHarness';

test('M3ESwitch renders 52x32 track, Check/X glyphs, spring classes, and toggles without inline styles', async () => {
  const harness = await createDomHarness();
  try {
    const changes: boolean[] = [];

    function SwitchHarness() {
      const [checked, setChecked] = useState(false);
      return createElement(
        'div',
        null,
        createElement('span', { id: 'switch-label' }, '开关标签'),
        createElement('span', { id: 'switch-desc' }, '开关说明'),
        createElement(M3ESwitch, {
          checked,
          onCheckedChange: next => {
            changes.push(next);
            setChecked(next);
          },
          'aria-labelledby': 'switch-label',
          'aria-describedby': 'switch-desc',
        }),
      );
    }

    await harness.render(createElement(SwitchHarness));
    const button = harness.container.querySelector<HTMLButtonElement>('button[role="switch"]')!;
    assert.ok(button);
    assert.equal(button.type, 'button');
    assert.equal(button.getAttribute('aria-checked'), 'false');
    assert.equal(button.getAttribute('aria-labelledby'), 'switch-label');
    assert.equal(button.getAttribute('aria-describedby'), 'switch-desc');
    assert.equal(button.classList.contains('h-8'), true);
    assert.equal(button.classList.contains('w-[52px]'), true);

    const thumb = button.querySelector<HTMLElement>('[data-switch-thumb="true"]')!;
    assert.ok(thumb);
    assert.equal(thumb.classList.contains('size-4'), true);
    assert.equal(thumb.classList.contains('group-active/switch:size-7'), true);
    assert.equal(thumb.classList.contains('ease-m3e-spatial-fast'), true);
    assert.ok(button.querySelector('[data-switch-icon="x"]'));
    assert.equal(button.querySelector('[data-switch-icon="check"]'), null);
    assert.equal(harness.container.querySelector('[style]'), null);

    await harness.run(() => button.click());
    assert.deepEqual(changes, [true]);
    assert.equal(button.getAttribute('aria-checked'), 'true');
    assert.equal(thumb.classList.contains('size-6'), true);
    assert.ok(button.querySelector('[data-switch-icon="check"]'));
    assert.equal(button.querySelector('[data-switch-icon="x"]'), null);
    assert.equal(harness.container.querySelector('[style]'), null);

    await harness.run(() => button.click());
    assert.deepEqual(changes, [true, false]);
    assert.equal(button.getAttribute('aria-checked'), 'false');
  } finally {
    await harness.close();
  }
});

test('M3ESwitch disabled blocks interaction and preserves aria-checked', async () => {
  const harness = await createDomHarness();
  try {
    let calls = 0;
    await harness.render(
      createElement(M3ESwitch, {
        checked: true,
        disabled: true,
        'aria-label': '禁用开关',
        onCheckedChange: () => {
          calls += 1;
        },
      }),
    );

    const button = harness.container.querySelector<HTMLButtonElement>('button[role="switch"]')!;
    assert.equal(button.disabled, true);
    assert.equal(button.getAttribute('aria-checked'), 'true');
    await harness.run(() => button.click());
    assert.equal(calls, 0);
  } finally {
    await harness.close();
  }
});
