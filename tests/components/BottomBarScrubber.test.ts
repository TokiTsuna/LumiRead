import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { createDomHarness } from '../helpers/jsdomHarness';

test('BottomBarScrubber previews a chapter until pointer release or keyboard confirmation', async () => {
  const harness = await createDomHarness();
  try {
    const { BottomBarScrubber } = await import('@/components/BottomBarScrubber');
    const commits: number[] = [];
    await harness.render(
      createElement(BottomBarScrubber, {
        value: 12,
        ticks: [],
        getChapterTitle: percent => (percent < 50 ? '第一章' : '第二章'),
        onCommit: percent => {
          commits.push(percent);
        },
      }),
    );
    const slider = harness.container.querySelector<HTMLElement>('[role="slider"]')!;
    assert.ok(slider.querySelector('[data-scrubber-handle="true"]'));
    assert.ok(slider.querySelector('[data-scrubber-gap-mask="true"]'));
    assert.equal(slider.querySelector('circle[r="5.5"]'), null);
    assert.equal(harness.container.querySelector('[style]'), null);
    slider.getBoundingClientRect = () => new harness.window.DOMRect(100, 0, 200, 15);
    slider.setPointerCapture = () => {};
    const pointer = (type: string, clientX: number) =>
      harness.run(() => {
        slider.dispatchEvent(
          new harness.window.PointerEvent(type, {
            bubbles: true,
            pointerId: 1,
            clientX,
            button: 0,
          }),
        );
      });
    const key = (key: string) =>
      harness.run(() => {
        slider.dispatchEvent(
          new harness.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
        );
      });
    await pointer('pointerdown', 120);
    await pointer('pointermove', 250);
    assert.equal(slider.getAttribute('aria-valuetext'), '第二章 · 75%');
    assert.deepEqual(commits, []);
    await pointer('pointerup', 250);
    assert.deepEqual(commits, [75]);
    await key('ArrowRight');
    assert.equal(slider.getAttribute('aria-valuenow'), '13');
    assert.deepEqual(commits, [75]);
    await key('Enter');
    assert.deepEqual(commits, [75, 13]);
    await pointer('pointerdown', 180);
    await pointer('pointercancel', 180);
    assert.equal(slider.getAttribute('aria-valuenow'), '12');
    assert.deepEqual(commits, [75, 13]);
  } finally {
    await harness.close();
  }
});

test('GoToPopover stays open while the reader viewport finishes scrolling', async () => {
  const harness = await createDomHarness();
  try {
    const { GoToPopover } = await import('@/components/GoToPopover');
    const viewport = harness.document.createElement('article');
    const trigger = harness.document.createElement('button');
    harness.container.before(viewport, trigger);
    let closes = 0;
    await harness.render(
      createElement(GoToPopover, {
        anchor: trigger,
        progress: 90,
        chapterCount: 2,
        onJump: () => {},
        onClose: () => {
          closes++;
        },
      }),
    );
    await harness.run(() => viewport.dispatchEvent(new harness.window.Event('scroll')));
    assert.equal(closes, 0);
  } finally {
    await harness.close();
  }
});
