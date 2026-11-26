import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, useState } from 'react';
import { M3ESlider, getDiscreteStepCount } from '@/components/ui/M3ESlider';
import { SettingSlider } from '@/components/settings/SettingSlider';
import { createDomHarness } from '../../helpers/jsdomHarness';

test('getDiscreteStepCount identifies 1..12 even steps and rejects larger ranges', () => {
  assert.equal(getDiscreteStepCount(0, 4, 0.5), 8);
  assert.equal(getDiscreteStepCount(0.5, 1.5, 0.1), 10);
  assert.equal(getDiscreteStepCount(0, 12, 1), 12);
  assert.equal(getDiscreteStepCount(12, 36, 1), null);
  assert.equal(getDiscreteStepCount(0.5, 2.5, 0.1), null);
  assert.equal(getDiscreteStepCount(10, 10, 1), null);
  assert.equal(getDiscreteStepCount(0, 10, 0), null);
});

test('M3ESlider renders dual-track SVG gap mask, capsule handle, stop dot, and discrete ticks without inline styles', async () => {
  const harness = await createDomHarness();
  try {
    const changes: number[] = [];

    function DiscreteProbe() {
      const [value, setValue] = useState(2);
      return createElement(M3ESlider, {
        id: 'discrete-slider',
        value,
        min: 0,
        max: 4,
        step: 0.5,
        valueText: `+${value} px`,
        'aria-label': '字间距',
        onChange: next => {
          changes.push(next);
          setValue(next);
        },
      });
    }

    await harness.render(createElement(DiscreteProbe));
    const input = harness.container.querySelector<HTMLInputElement>('input[type="range"]')!;
    assert.equal(input.id, 'discrete-slider');
    assert.equal(input.getAttribute('aria-valuetext'), '+2 px');
    assert.ok(harness.container.querySelector('[data-slider-gap-mask="true"]'));
    assert.ok(harness.container.querySelector('[data-slider-inactive-track="true"]'));
    assert.ok(harness.container.querySelector('[data-slider-active-track="true"]'));

    const handle = harness.container.querySelector('[data-slider-handle="true"]')!;
    assert.equal(handle.getAttribute('width'), '8');
    assert.equal(handle.getAttribute('height'), '24');
    assert.ok(harness.container.querySelector('[data-slider-stop-dot="true"]'));
    assert.equal(
      harness.container.querySelector('[data-slider-tooltip="true"]')?.textContent,
      '+2 px',
    );
    // 0..4 step 0.5 => 8 intervals => 9 tick dots.
    assert.equal(harness.container.querySelectorAll('[data-slider-tick="true"]').length, 9);
    assert.equal(harness.container.querySelector('[style]'), null);

    const nativeValue = Object.getOwnPropertyDescriptor(
      harness.window.HTMLInputElement.prototype,
      'value',
    )?.set;
    assert.ok(nativeValue);
    await harness.run(() => {
      nativeValue.call(input, '3.5');
      input.dispatchEvent(new harness.window.Event('input', { bubbles: true }));
      input.dispatchEvent(new harness.window.Event('change', { bubbles: true }));
    });
    assert.deepEqual(changes, [3.5]);
    assert.equal(
      harness.container.querySelector('[data-slider-tooltip="true"]')?.textContent,
      '+3.5 px',
    );
    assert.equal(harness.container.querySelector('[style]'), null);

    // Continuous slider (>12 steps) omits discrete ticks while preserving stop dot.
    await harness.render(
      createElement(SettingSlider, {
        label: '正文字号大小',
        value: 18,
        min: 12,
        max: 36,
        step: 1,
        unit: ' px',
        onChange: () => {},
      }),
    );
    assert.equal(harness.container.querySelectorAll('[data-slider-tick="true"]').length, 0);
    assert.ok(harness.container.querySelector('[data-slider-stop-dot="true"]'));
    assert.equal(harness.container.querySelector('[style]'), null);
  } finally {
    await harness.close();
  }
});
