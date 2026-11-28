import assert from 'node:assert/strict';
import test from 'node:test';
import {
  observeReaderScroll,
  scrollReaderElement,
  scrollReaderToRatio,
  restoreReaderScroll,
  isReaderScrollPending,
  SCROLL_IDLE_FALLBACK_MS,
} from '@/utils/readerScroll';
import { installDomGlobals } from '../helpers/jsdom';
import { installTestClock } from '../helpers/async';

test('滚动到达目标立即结算，缺失 scrollend 时仅由静默兜底结算，清理不会留下旧计时器', async t => {
  const clock = installTestClock(t);
  const env = await installDomGlobals();
  try {
    const container = env.document.createElement('div');
    const target = env.document.createElement('p');
    container.append(target);
    Object.defineProperties(container, {
      scrollHeight: { value: 1000 },
      clientHeight: { value: 200 },
    });
    container.getBoundingClientRect = () => new env.window.DOMRect(0, 0, 400, 200);
    target.getBoundingClientRect = () =>
      new env.window.DOMRect(0, 600 - container.scrollTop, 400, 20);
    target.scrollIntoView = () => {};
    let reports = 0;
    const stop = observeReaderScroll(container, () => {
      reports++;
    });
    scrollReaderElement(target, { behavior: 'smooth', block: 'start' }, container);
    container.scrollTop = 600;
    container.dispatchEvent(new env.window.Event('scroll'));
    assert.equal(isReaderScrollPending(container), false, '实际偏移到达目标即完成');
    assert.equal(reports, 1);
    container.scrollTop = 0;
    scrollReaderElement(target, { behavior: 'smooth', block: 'start' }, container);
    await clock.advance(SCROLL_IDLE_FALLBACK_MS - 1);
    assert.equal(isReaderScrollPending(container), true);
    container.scrollTop = 100;
    container.dispatchEvent(new env.window.Event('scroll'));
    await clock.advance(SCROLL_IDLE_FALLBACK_MS - 1);
    assert.equal(isReaderScrollPending(container), true, '进行中的滚动会延长静默兜底');
    await clock.advance(1);
    assert.equal(isReaderScrollPending(container), false);
    assert.equal(reports, 2);
    scrollReaderElement(target, { behavior: 'smooth', block: 'start' }, container);
    stop();
    await clock.advance(SCROLL_IDLE_FALLBACK_MS);
    assert.equal(reports, 2, '清理后旧兜底不再通知');
  } finally {
    env.restore();
  }
});

test('编程式滚动由 scrollend 结算，用户 wheel/pointerdown/touchstart 立即恢复进度跟踪', async () => {
  const env = await installDomGlobals();
  try {
    const container = env.document.createElement('div');
    const target = env.document.createElement('p');
    container.append(target);
    env.document.body.append(container);
    Object.defineProperties(container, {
      scrollHeight: { value: 1000 },
      clientHeight: { value: 200 },
    });
    container.getBoundingClientRect = () => new env.window.DOMRect(0, 0, 400, 200);
    target.getBoundingClientRect = () => new env.window.DOMRect(0, 600, 400, 20);
    target.scrollIntoView = () => {};
    let reports = 0;
    const stop = observeReaderScroll(container, () => {
      reports++;
    });
    for (const event of ['scrollend', 'wheel', 'pointerdown', 'touchstart']) {
      scrollReaderElement(target, { behavior: 'smooth', block: 'start' }, container);
      assert.equal(isReaderScrollPending(container), true);
      container.scrollTop = 80;
      container.dispatchEvent(new env.window.Event('scroll'));
      const before = reports;
      container.dispatchEvent(new env.window.Event(event));
      assert.equal(isReaderScrollPending(container), false, event);
      container.scrollTop = 120;
      container.dispatchEvent(new env.window.Event('scroll'));
      assert.ok(reports > before, `${event} 后的首个滚动必须可见`);
    }
    stop();
  } finally {
    env.restore();
  }
});

test('恢复等待真实字体就绪，用户输入或新导航令牌使旧恢复失效，无需等待毫秒数', async () => {
  const env = await installDomGlobals();
  let fontsReady: (() => void) | undefined;
  Object.defineProperty(env.document, 'fonts', {
    configurable: true,
    value: {
      ready: new Promise<void>(resolve => {
        fontsReady = resolve;
      }),
    },
  });
  try {
    const container = env.document.createElement('div');
    env.document.body.append(container);
    Object.defineProperties(container, {
      scrollHeight: { value: 1000 },
      clientHeight: { value: 200 },
    });
    const stop = observeReaderScroll(container, () => {});
    let settled = 0;
    const cancel = restoreReaderScroll(container, 0.5, 'vertical', () => {
      settled++;
    });
    container.dispatchEvent(new env.window.Event('wheel'));
    container.scrollTop = 70;
    fontsReady?.();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(container.scrollTop, 70);
    assert.equal(settled, 1);
    cancel();
    const cancelNext = restoreReaderScroll(container, 0.8, 'vertical', () => {});
    scrollReaderToRatio(container, 0.25);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(container.scrollTop, 200, '旧恢复不得覆盖较新的明确跳转');
    cancelNext();
    stop();
  } finally {
    env.restore();
  }
});

test('vertical-rl 按负 scrollLeft 读写真实视口比例', async () => {
  const env = await installDomGlobals();
  try {
    const el = env.document.createElement('div');
    el.dataset.writingMode = 'vertical-rl';
    Object.defineProperties(el, { clientWidth: { value: 300 }, scrollWidth: { value: 1500 } });
    const { createReaderViewportHandle } = await import('@/types/viewport');
    const viewport = createReaderViewportHandle({
      format: 'markdown',
      readingMode: 'scroll',
      writingMode: 'vertical-rl',
      containerRef: { current: el },
      contentRef: { current: null },
    });
    viewport.scrollToRatio(0.75);
    assert.equal(el.scrollLeft, -900);
    assert.equal(viewport.getScrollRatio(), 0.75);
    viewport.scrollByViewport('prev', false);
    assert.equal(el.scrollLeft, -600);
  } finally {
    env.restore();
  }
});

test('attachVerticalWheelScroll 将竖排垂直滚轮转为向左滚动，忽略缩放与横向滚动手势', async () => {
  const env = await installDomGlobals();
  try {
    const el = env.document.createElement('div');
    el.dataset.writingMode = 'vertical-rl';
    Object.defineProperty(el, 'clientWidth', { value: 400 });
    const { attachVerticalWheelScroll } = await import('@/utils/readerScroll');
    const dispose = attachVerticalWheelScroll(el);

    const wheelDown = new env.window.WheelEvent('wheel', {
      deltaY: 120,
      deltaX: 0,
      cancelable: true,
    });
    el.dispatchEvent(wheelDown);
    assert.equal(wheelDown.defaultPrevented, true);
    assert.equal(el.scrollLeft, -120);

    // 按住 Ctrl 缩放时不得拦截滚轮
    const zoomWheel = new env.window.WheelEvent('wheel', {
      deltaY: 120,
      ctrlKey: true,
      cancelable: true,
    });
    el.dispatchEvent(zoomWheel);
    assert.equal(zoomWheel.defaultPrevented, false);
    assert.equal(el.scrollLeft, -120);

    // 触控板横向为主的手势不得改写
    const panWheel = new env.window.WheelEvent('wheel', {
      deltaY: 10,
      deltaX: 80,
      cancelable: true,
    });
    el.dispatchEvent(panWheel);
    assert.equal(panWheel.defaultPrevented, false);
    assert.equal(el.scrollLeft, -120);

    // 切回横排或释放监听后不再劫持
    el.dataset.writingMode = 'horizontal-tb';
    const horizWheel = new env.window.WheelEvent('wheel', { deltaY: 100, cancelable: true });
    el.dispatchEvent(horizWheel);
    assert.equal(horizWheel.defaultPrevented, false);

    dispose();
    el.dataset.writingMode = 'vertical-rl';
    const afterDispose = new env.window.WheelEvent('wheel', { deltaY: 100, cancelable: true });
    el.dispatchEvent(afterDispose);
    assert.equal(afterDispose.defaultPrevented, false);
  } finally {
    env.restore();
  }
});
