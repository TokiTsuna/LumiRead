import assert from 'node:assert/strict';
import test from 'node:test';
import * as React from 'react';
import { createReaderViewportHandle, type ViewportReadingMode } from '@/types/viewport';
import { ttsService } from '@/services/tts';
import { DEFAULT_SETTINGS } from '@/services/storage';
import { isEqualSettings, parseSettings } from '@/schemas/reader';
import {
  GAMEPAD_INITIAL_DELAY_MS,
  GAMEPAD_REPEAT_INTERVAL_MS,
  useGamepadNavigation,
} from '@/hooks/useGamepadNavigation';
import { createAppHarness } from '../helpers/appHarness';
import { createAnimationFrames } from '../helpers/animationFrames';

function createFakeSynthesisEngine() {
  return {
    speak() {},
    cancel() {},
    pause() {},
    resume() {},
    getVoices: (): SpeechSynthesisVoice[] => [],
    speaking: false,
    pending: false,
    addEventListener() {},
    removeEventListener() {},
    onvoiceschanged: null as (() => void) | null,
  };
}

class FakeUtterance {
  text: string;
  rate = 1;
  pitch = 1;
  voice: SpeechSynthesisVoice | null = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

function makePad(
  index = 0,
  pressedButtons: readonly number[] = [],
  axes: readonly number[] = [0, 0, 0, 0],
  connected = true,
): Gamepad {
  const buttons: GamepadButton[] = Array.from({ length: 17 }, (_, buttonIndex) => {
    const pressed = pressedButtons.includes(buttonIndex);
    return {
      pressed,
      touched: pressed,
      value: pressed ? 1 : 0,
    };
  });
  return {
    axes,
    buttons,
    connected,
    id: `Fake Pad ${index}`,
    index,
    mapping: 'standard',
    timestamp: 0,
    vibrationActuator: null as unknown as Gamepad['vibrationActuator'],
  };
}

async function mountGamepadHarness(initialPads: (Gamepad | null)[] = []) {
  const frames = createAnimationFrames();
  let rafRequested = 0;
  let rafCanceled = 0;
  let pads: (Gamepad | null)[] = [...initialPads];
  let hidden = false;
  let focused = true;
  let nowMs = 10_000;
  let readingMode: ViewportReadingMode = 'paginated';
  const pageCalls: ('prev' | 'next')[] = [];
  const scrollCalls: { top: number; behavior?: ScrollBehavior }[] = [];

  const engine = createFakeSynthesisEngine();
  const fakeNavigator = {
    getGamepads: () => pads,
  };

  const app = await createAppHarness({
    overrides: {
      navigator: fakeNavigator,
      SpeechSynthesisUtterance: FakeUtterance,
    },
    windowOverrides: {
      speechSynthesis: engine,
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        rafRequested++;
        return frames.overrides.requestAnimationFrame(callback);
      },
      cancelAnimationFrame: (id: number) => {
        rafCanceled++;
        frames.overrides.cancelAnimationFrame(id);
      },
    },
  });

  Object.defineProperty(app.document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });
  Object.defineProperty(app.document, 'hasFocus', {
    configurable: true,
    value: () => focused,
  });

  const scrollContainer = app.document.createElement('div');
  Object.defineProperty(scrollContainer, 'clientHeight', { configurable: true, value: 600 });
  (scrollContainer as unknown as { scrollBy: (options: ScrollToOptions) => void }).scrollBy =
    options => {
      scrollCalls.push({ top: options.top ?? 0, behavior: options.behavior });
    };
  app.document.body.appendChild(scrollContainer);

  const serviceInternals = ttsService as unknown as {
    synth: ReturnType<typeof createFakeSynthesisEngine> | null;
  };
  const originalSynth = serviceInternals.synth;
  serviceInternals.synth = engine;

  let ttsState = ttsService.getState();
  const unsubscribeTts = ttsService.subscribe(next => {
    ttsState = next;
  });

  let unregisterViewport: () => void = () => {};

  function Probe(): null {
    useGamepadNavigation({ now: () => nowMs });
    return null;
  }

  await app.render(React.createElement(Probe));

  const registerMode = (mode: ViewportReadingMode) => {
    readingMode = mode;
    unregisterViewport();
    unregisterViewport = app.ui.registerViewport(
      createReaderViewportHandle({
        format: 'markdown',
        readingMode: mode,
        containerRef: { current: scrollContainer },
        contentRef: { current: null },
        goPrevPage: () => pageCalls.push('prev'),
        goNextPage: () => pageCalls.push('next'),
      }),
    );
  };
  registerMode('paginated');

  return {
    app,
    pageCalls,
    scrollCalls,
    ttsState: () => ttsState,
    rafCalls: () => ({ requested: rafRequested, canceled: rafCanceled }),
    setReadingMode: (mode: ViewportReadingMode) => {
      if (readingMode !== mode) registerMode(mode);
    },
    setPads: (nextPads: (Gamepad | null)[]) => {
      pads = [...nextPads];
    },
    connectPad: async (pad: Gamepad) => {
      pads = [pad];
      await app.run(() => {
        app.window.dispatchEvent(new app.window.Event('gamepadconnected'));
      });
    },
    disconnectPad: async (index = 0) => {
      pads = [];
      await app.run(() => {
        const event = new app.window.CustomEvent('gamepaddisconnected');
        Object.defineProperty(event, 'gamepad', { value: { index } });
        app.window.dispatchEvent(event);
      });
    },
    setHidden: async (next: boolean) => {
      hidden = next;
      await app.run(() => {
        app.document.dispatchEvent(new app.window.Event('visibilitychange'));
      });
    },
    setFocused: (next: boolean) => {
      focused = next;
    },
    setNow: (ms: number) => {
      nowMs = ms;
    },
    advanceMs: async (ms: number) => {
      nowMs += ms;
      await app.run(() => {
        frames.flush();
      });
    },
    flushFrame: async () => {
      await app.run(() => {
        frames.flush();
      });
    },
    cleanup: async () => {
      unregisterViewport();
      unsubscribeTts();
      ttsService.stop();
      serviceInternals.synth = originalSynth;
      await app.close();
    },
  };
}

test('未连接手柄或禁用设置时零轮询，插拔与页面隐藏正确启停 rAF', async () => {
  const harness = await mountGamepadHarness([]);
  try {
    assert.equal(harness.rafCalls().requested, 0, '无已连接手柄时绝不能启动 rAF 轮询');

    await harness.connectPad(makePad(0));
    assert.equal(harness.rafCalls().requested, 1, '连接手柄后必须启动 rAF 轮询');

    await harness.flushFrame();
    assert.equal(harness.rafCalls().requested, 2);

    await harness.disconnectPad(0);
    const canceledAfterDisconnect = harness.rafCalls().canceled;
    assert.ok(canceledAfterDisconnect >= 1, '断开最后一只手柄必须立即取消挂起的 rAF');
    const requestedAfterDisconnect = harness.rafCalls().requested;
    await harness.flushFrame();
    assert.equal(harness.rafCalls().requested, requestedAfterDisconnect, '断开后不再继续调度');

    await harness.connectPad(makePad(0));
    assert.equal(harness.rafCalls().requested, requestedAfterDisconnect + 1);

    await harness.setHidden(true);
    assert.ok(harness.rafCalls().canceled > canceledAfterDisconnect, '页面隐藏时必须停止轮询');
    const requestedWhileHidden = harness.rafCalls().requested;
    await harness.flushFrame();
    assert.equal(harness.rafCalls().requested, requestedWhileHidden);

    await harness.setHidden(false);
    assert.equal(harness.rafCalls().requested, requestedWhileHidden + 1, '恢复可见且有手柄时重启');

    await harness.app.run(() => harness.app.ui.updateSettings({ enableGamepad: false }));
    const requestedWhileDisabled = harness.rafCalls().requested;
    await harness.connectPad(makePad(0));
    await harness.flushFrame();
    assert.equal(harness.rafCalls().requested, requestedWhileDisabled, '禁用开关期间不响应连接');

    await harness.app.run(() => harness.app.ui.updateSettings({ enableGamepad: true }));
    assert.equal(
      harness.rafCalls().requested,
      requestedWhileDisabled + 1,
      '重新开启且已有手柄连接时应立即恢复轮询',
    );
  } finally {
    await harness.cleanup();
  }
});

test('手柄标准按键与摇杆在分页、滚动、TTS 与禅模式间映射正确', async () => {
  const harness = await mountGamepadHarness([makePad(0)]);
  try {
    const pressOnce = async (buttons: number[], axes: number[] = [0, 0, 0, 0]) => {
      harness.setPads([makePad(0, buttons, axes)]);
      await harness.flushFrame();
      harness.setPads([makePad(0)]);
      await harness.advanceMs(GAMEPAD_INITIAL_DELAY_MS);
    };

    // 分页模式：D-pad 右(15) / A(0) / RB(5) 下一页；D-pad 左(14) / LB(4) 上一页
    await pressOnce([15]);
    await pressOnce([0]);
    await pressOnce([5]);
    await pressOnce([14]);
    await pressOnce([4]);
    await pressOnce([], [-0.9, 0]);
    await pressOnce([], [0.9, 0]);
    assert.deepEqual(harness.pageCalls, ['next', 'next', 'next', 'prev', 'prev', 'prev', 'next']);

    // 滚动模式：按视口上下翻页滚动
    harness.setReadingMode('scroll');
    await pressOnce([15]);
    await pressOnce([14]);
    assert.deepEqual(harness.scrollCalls, [
      { top: 600, behavior: 'smooth' },
      { top: -600, behavior: 'smooth' },
    ]);

    // Y 键 (buttons[3]) 切换 TTS 播放/暂停
    await harness.app.run(() => {
      ttsService.startReading('第一句。第二句。');
    });
    assert.equal(harness.ttsState().isPlaying, true);
    assert.equal(harness.ttsState().isPaused, false);

    await pressOnce([3]);
    assert.equal(harness.ttsState().isPaused, true, 'Y 键必须暂停正在朗读的 TTS');
    await pressOnce([3]);
    assert.equal(harness.ttsState().isPaused, false, '再次按 Y 键必须恢复 TTS');

    // Start 键 (buttons[9]) 切换禅模式
    assert.equal(harness.app.ui.isZenMode, false);
    await pressOnce([9]);
    assert.equal(harness.app.ui.isZenMode, true, 'Start 键必须进入禅模式');
    await pressOnce([9]);
    assert.equal(harness.app.ui.isZenMode, false, '再次按 Start 键必须退出禅模式');
  } finally {
    await harness.cleanup();
  }
});

test('220ms 首次按压防抖与长按 140ms 连发节流，Y 与 Start 长按不连发', async () => {
  const harness = await mountGamepadHarness([makePad(0)]);
  try {
    // 1. 首次按压立即响应；220ms 内机械抖动抬起再按被忽略；满 220ms 后恢复
    harness.setPads([makePad(0, [15])]);
    await harness.flushFrame();
    assert.deepEqual(harness.pageCalls, ['next']);

    harness.setPads([makePad(0)]);
    await harness.advanceMs(50);
    harness.setPads([makePad(0, [15])]);
    await harness.advanceMs(50);
    assert.equal(harness.pageCalls.length, 1, '220ms 内重复按压必须被去抖拦截');

    harness.setPads([makePad(0)]);
    await harness.advanceMs(120); // 距首次触发共 220ms
    harness.setPads([makePad(0, [15])]);
    await harness.flushFrame();
    assert.equal(harness.pageCalls.length, 2, '超过 220ms 后重新按压应立即触发');

    // 释放并冷却后测试长按连发：先等 220ms 首次延迟，之后每 140ms 连发一次
    harness.setPads([makePad(0)]);
    await harness.advanceMs(300);
    harness.pageCalls.length = 0;

    harness.setPads([makePad(0, [14])]);
    await harness.flushFrame();
    assert.deepEqual(harness.pageCalls, ['prev']);

    await harness.advanceMs(GAMEPAD_INITIAL_DELAY_MS - 1);
    assert.equal(harness.pageCalls.length, 1, '未满 220ms 长按阈值不得连发');

    await harness.advanceMs(1);
    assert.equal(harness.pageCalls.length, 2, '长按满 220ms 触发首次连发');

    await harness.advanceMs(GAMEPAD_REPEAT_INTERVAL_MS - 1);
    assert.equal(harness.pageCalls.length, 2, '未满 140ms 连发间隔不得再次触发');

    await harness.advanceMs(1);
    assert.equal(harness.pageCalls.length, 3, '满 140ms 连发间隔触发下一次翻页');

    await harness.advanceMs(GAMEPAD_REPEAT_INTERVAL_MS);
    assert.equal(harness.pageCalls.length, 4);

    // Y 与 Start 长按不得连发
    harness.setPads([makePad(0, [9])]);
    await harness.advanceMs(0);
    assert.equal(harness.app.ui.isZenMode, true);
    await harness.advanceMs(400);
    await harness.advanceMs(200);
    assert.equal(harness.app.ui.isZenMode, true, 'Start 键长按绝不能反复切换禅模式');

    await harness.app.run(() => {
      ttsService.startReading('测试文本。');
    });
    harness.setPads([makePad(0, [3])]);
    await harness.advanceMs(0);
    assert.equal(harness.ttsState().isPaused, true);
    await harness.advanceMs(400);
    await harness.advanceMs(200);
    assert.equal(harness.ttsState().isPaused, true, 'Y 键长按绝不能反复切换 TTS');
  } finally {
    await harness.cleanup();
  }
});

test('页面失焦、隐藏、模态开启或老板键遮罩开启时拦截手柄输入', async () => {
  const harness = await mountGamepadHarness([makePad(0)]);
  try {
    // 失焦拦截
    harness.setFocused(false);
    harness.setPads([makePad(0, [15, 9])]);
    await harness.flushFrame();
    assert.equal(harness.pageCalls.length, 0, '失焦时不得翻页');
    assert.equal(harness.app.ui.isZenMode, false, '失焦时不得切换禅模式');

    // 恢复焦点后正常响应
    harness.setFocused(true);
    harness.setPads([makePad(0, [15])]);
    await harness.flushFrame();
    assert.equal(harness.pageCalls.length, 1);

    // 模态开启拦截
    harness.setPads([makePad(0)]);
    await harness.advanceMs(GAMEPAD_INITIAL_DELAY_MS);
    const unregisterModal = await harness.app.run(() => harness.app.ui.registerModal('test-modal'));
    harness.setPads([makePad(0, [15, 9])]);
    await harness.flushFrame();
    assert.equal(harness.pageCalls.length, 1, '模态打开时不得翻页');
    assert.equal(harness.app.ui.isZenMode, false, '模态打开时不得切换禅模式');
    await harness.app.run(unregisterModal);

    // 老板键遮罩开启拦截
    harness.setPads([makePad(0)]);
    await harness.advanceMs(GAMEPAD_INITIAL_DELAY_MS);
    await harness.app.run(() => harness.app.ui.setIsBossVeilOpen(true));
    harness.setPads([makePad(0, [15, 9])]);
    await harness.flushFrame();
    assert.equal(harness.pageCalls.length, 1, '老板键遮罩激活时不得翻页');
    assert.equal(harness.app.ui.isZenMode, false, '老板键遮罩激活时不得切换禅模式');

    // 关闭遮罩后恢复响应
    await harness.app.run(() => harness.app.ui.setIsBossVeilOpen(false));
    harness.setPads([makePad(0)]);
    await harness.advanceMs(GAMEPAD_INITIAL_DELAY_MS);
    harness.setPads([makePad(0, [14])]);
    await harness.flushFrame();
    assert.deepEqual(harness.pageCalls, ['next', 'prev']);
  } finally {
    await harness.cleanup();
  }
});

test('enableGamepad 默认开启且向后兼容旧设置判等', () => {
  assert.equal(DEFAULT_SETTINGS.enableGamepad, true);
  assert.deepEqual(parseSettings({ enableGamepad: false }), { enableGamepad: false });
  assert.equal(
    isEqualSettings(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, enableGamepad: undefined }),
    true,
  );
  assert.equal(
    isEqualSettings(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, enableGamepad: false }),
    false,
  );
});
