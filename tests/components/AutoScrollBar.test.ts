import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { MAX_AUTO_SCROLL_SPEED, MIN_AUTO_SCROLL_SPEED } from '@/hooks/useAutoScroll';
import { createDomHarness } from '../helpers/jsdomHarness';

test('AutoScrollBar 在分页模式（!canScroll）下不渲染任何节点', async () => {
  const harness = await createDomHarness();
  try {
    const { AutoScrollBar } = await import('@/components/AutoScrollBar');
    for (const isRunning of [false, true]) {
      await harness.render(
        createElement(AutoScrollBar, {
          canScroll: false,
          isRunning,
          speed: 45,
          setSpeed: () => {},
          toggle: () => {},
        }),
      );
      assert.equal(harness.container.childElementCount, 0);
      assert.equal(harness.container.querySelector('button'), null);
    }
  } finally {
    await harness.close();
  }
});

test('AutoScrollBar 闲置态仅渲染单个标准图标按钮且无常驻滑块与内联样式', async () => {
  const harness = await createDomHarness();
  try {
    const { AutoScrollBar } = await import('@/components/AutoScrollBar');
    let toggles = 0;
    await harness.render(
      createElement(AutoScrollBar, {
        canScroll: true,
        isRunning: false,
        speed: 45,
        setSpeed: () => {},
        toggle: () => {
          toggles++;
        },
      }),
    );
    const buttons = harness.container.querySelectorAll('button');
    assert.equal(buttons.length, 1);
    const button = buttons[0];
    assert.equal(button.getAttribute('aria-label'), '自动滚屏');
    assert.equal(button.getAttribute('aria-keyshortcuts'), 'A');
    assert.equal(button.getAttribute('aria-pressed'), 'false');
    assert.equal(button.getAttribute('title'), '启动自动滚屏 (A) · 当前 45 px/s');
    assert.ok(button.classList.contains('size-7'));
    assert.equal(harness.container.querySelector('input[type="range"]'), null);
    assert.equal(harness.container.querySelector('[role="slider"]'), null);
    assert.equal(harness.container.querySelector('[style]'), null);

    await harness.run(() => {
      button.click();
    });
    assert.equal(toggles, 1);
  } finally {
    await harness.close();
  }
});

test('AutoScrollBar 运行态展开 Tonal 胶囊并支持 5 px/s 步进调速与边界钳位', async () => {
  const harness = await createDomHarness();
  try {
    const { AutoScrollBar } = await import('@/components/AutoScrollBar');
    const speeds: number[] = [];
    let toggles = 0;
    await harness.render(
      createElement(AutoScrollBar, {
        canScroll: true,
        isRunning: true,
        speed: 45,
        setSpeed: next => speeds.push(next),
        toggle: () => {
          toggles++;
        },
      }),
    );

    const group = harness.container.querySelector<HTMLElement>(
      '[role="group"][aria-label="自动滚屏控制"]',
    );
    assert.ok(group);
    assert.ok(group.classList.contains('h-7'));
    assert.ok(group.classList.contains('bg-m3e-primary-container'));
    assert.ok(group.classList.contains('text-m3e-on-primary-container'));
    assert.equal(harness.container.querySelector('[style]'), null);

    const pauseBtn = group.querySelector<HTMLButtonElement>('button[aria-label="自动滚屏"]')!;
    const slowerBtn = group.querySelector<HTMLButtonElement>('button[aria-label="减慢滚屏速度"]')!;
    const fasterBtn = group.querySelector<HTMLButtonElement>('button[aria-label="加快滚屏速度"]')!;
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(pauseBtn.getAttribute('aria-keyshortcuts'), 'A');
    assert.equal(pauseBtn.getAttribute('title'), '暂停自动滚屏 (A)');

    await harness.run(() => slowerBtn.click());
    await harness.run(() => fasterBtn.click());
    await harness.run(() => pauseBtn.click());
    assert.deepEqual(speeds, [40, 50]);
    assert.equal(toggles, 1);

    await harness.render(
      createElement(AutoScrollBar, {
        canScroll: true,
        isRunning: true,
        speed: MIN_AUTO_SCROLL_SPEED,
        setSpeed: next => speeds.push(next),
        toggle: () => {},
      }),
    );
    assert.equal(
      harness.container.querySelector<HTMLButtonElement>('button[aria-label="减慢滚屏速度"]')
        ?.disabled,
      true,
    );

    await harness.render(
      createElement(AutoScrollBar, {
        canScroll: true,
        isRunning: true,
        speed: MAX_AUTO_SCROLL_SPEED,
        setSpeed: next => speeds.push(next),
        toggle: () => {},
      }),
    );
    assert.equal(
      harness.container.querySelector<HTMLButtonElement>('button[aria-label="加快滚屏速度"]')
        ?.disabled,
      true,
    );
  } finally {
    await harness.close();
  }
});

test('AutoScrollBar 点击速度值弹出调速 AnchoredPopover，含滑块与快捷预设并在停止时自动关闭', async () => {
  const harness = await createDomHarness();
  try {
    const { AutoScrollBar } = await import('@/components/AutoScrollBar');
    const speeds: number[] = [];
    await harness.render(
      createElement(AutoScrollBar, {
        canScroll: true,
        isRunning: true,
        speed: 45,
        setSpeed: next => speeds.push(next),
        toggle: () => {},
      }),
    );

    const trigger = harness.container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="dialog"]',
    )!;
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(trigger.textContent, '45 px/s');

    await harness.run(() => trigger.click());
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    const dialog = harness.container.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="调节自动滚屏速度"]',
    );
    assert.ok(dialog);

    const range = dialog.querySelector<HTMLInputElement>(
      'input[type="range"][aria-label="自动滚屏速度"]',
    );
    assert.ok(range);
    const presetButtons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).filter(
      btn => ['慢 (30)', '中 (60)', '快 (120)'].includes(btn.textContent ?? ''),
    );
    assert.equal(presetButtons.length, 3);

    await harness.run(() => presetButtons[1].click());
    assert.deepEqual(speeds, [60]);

    await harness.render(
      createElement(AutoScrollBar, {
        canScroll: true,
        isRunning: false,
        speed: 60,
        setSpeed: next => speeds.push(next),
        toggle: () => {},
      }),
    );
    assert.equal(harness.container.querySelector('[role="dialog"]'), null);
    assert.equal(harness.container.querySelector('[style]'), null);

    await harness.render(
      createElement(AutoScrollBar, {
        canScroll: true,
        isRunning: true,
        speed: 60,
        setSpeed: next => speeds.push(next),
        toggle: () => {},
      }),
    );
    assert.equal(harness.container.querySelector('[role="dialog"]'), null);
    assert.equal(harness.container.querySelector('[style]'), null);
  } finally {
    await harness.close();
  }
});
