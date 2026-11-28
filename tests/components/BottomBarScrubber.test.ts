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

test('BottomBarScrubber edge 形态渲染全宽 3px 贴边细轨，支持悬停/键盘预览展开与零内联样式', async () => {
  const harness = await createDomHarness();
  try {
    const { BottomBarScrubber } = await import('@/components/BottomBarScrubber');
    const commits: number[] = [];
    await harness.render(
      createElement(BottomBarScrubber, {
        variant: 'edge',
        value: 20,
        ticks: [{ positionPercent: 50, title: '第二章' }],
        getChapterTitle: percent => (percent < 50 ? '第一章' : '第二章'),
        onCommit: percent => {
          commits.push(percent);
        },
      }),
    );

    const slider = harness.container.querySelector<HTMLElement>('[role="slider"]')!;
    assert.ok(slider.classList.contains('w-full'));
    assert.ok(slider.classList.contains('h-3'));
    assert.equal(slider.classList.contains('w-28'), false);
    assert.equal(slider.classList.contains('sm:w-44'), false);
    assert.equal(slider.classList.contains('rounded-full'), false);

    const track = slider.querySelector<SVGGElement>('[data-scrubber-track="true"]')!;
    const handle = slider.querySelector<SVGPathElement>('[data-scrubber-handle="true"]')!;
    const gapMask = slider.querySelector<SVGPathElement>('[data-scrubber-gap-mask="true"]')!;
    assert.ok(track);
    assert.ok(handle);
    assert.ok(gapMask);
    assert.ok(track.classList.contains('scale-y-50'));
    assert.ok(track.classList.contains('duration-m3e-spatial-fast'));
    assert.ok(track.classList.contains('ease-m3e-spatial-fast'));
    assert.ok(track.classList.contains('group-hover/scrubber:scale-y-100'));
    assert.ok(track.classList.contains('group-focus-visible/scrubber:scale-y-100'));
    assert.ok(handle.classList.contains('opacity-0'));
    assert.ok(handle.classList.contains('group-hover/scrubber:opacity-100'));
    assert.ok(handle.classList.contains('group-focus-visible/scrubber:opacity-100'));
    assert.ok(gapMask.classList.contains('opacity-0'));
    assert.ok(slider.querySelector('.fill-m3e-container-highest\\/80'));
    assert.ok(slider.querySelector('.fill-m3e-primary'));
    assert.equal(slider.querySelector('svg rect[x]')?.getAttribute('x'), '50%');
    assert.equal(harness.container.querySelector('[style]'), null);

    slider.getBoundingClientRect = () => new harness.window.DOMRect(0, 0, 400, 12);
    slider.setPointerCapture = () => {};
    const key = (k: string) =>
      harness.run(() => {
        slider.dispatchEvent(
          new harness.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }),
        );
      });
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

    await key('End');
    assert.equal(slider.getAttribute('aria-valuenow'), '100');
    assert.equal(slider.getAttribute('aria-valuetext'), '第二章 · 100%');
    assert.ok(track.classList.contains('scale-y-100'));
    assert.ok(handle.classList.contains('opacity-100'));
    assert.ok(gapMask.classList.contains('opacity-100'));
    const previewEl = slider.querySelector<HTMLElement>('[data-scrubber-preview="true"]')!;
    assert.ok(previewEl);
    assert.equal(previewEl.textContent, '第二章 · 100%');
    assert.ok(previewEl.parentElement?.classList.contains('z-50'));
    assert.ok(previewEl.parentElement?.classList.contains('inset-x-3'));
    assert.equal(harness.container.querySelector('[style]'), null);

    await key('Escape');
    assert.equal(slider.getAttribute('aria-valuenow'), '20');
    assert.equal(slider.querySelector('[data-scrubber-preview="true"]'), null);
    assert.deepEqual(commits, []);

    await key('ArrowRight');
    await key('Enter');
    assert.deepEqual(commits, [21]);

    await pointer('pointerdown', 100);
    await pointer('pointermove', 300);
    assert.equal(slider.getAttribute('aria-valuetext'), '第二章 · 75%');
    assert.deepEqual(commits, [21]);
    await pointer('pointerup', 300);
    assert.deepEqual(commits, [21, 75]);
    assert.equal(harness.container.querySelector('[style]'), null);
  } finally {
    await harness.close();
  }
});
