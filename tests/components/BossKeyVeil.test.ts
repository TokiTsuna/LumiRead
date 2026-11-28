import assert from 'node:assert/strict';
import test from 'node:test';
import * as React from 'react';
import { BossKeyVeil } from '@/components/BossKeyVeil';
import { useHotkeys } from '@/hooks/useHotkeys';
import { parseSettings } from '@/schemas/reader';
import { StorageService } from '@/services/storage';
import { ttsService } from '@/services/tts';
import { createReaderViewportHandle } from '@/types/viewport';
import { settingsWriteQueue } from '@/utils/writeQueue';
import { createAppHarness } from '../helpers/appHarness';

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

async function mountBossVeilHarness() {
  const engine = createFakeSynthesisEngine();
  const scrollCalls: { top: number; behavior?: ScrollBehavior }[] = [];
  let viewerMounts = 0;
  let viewerUnmounts = 0;
  let scrollContainer!: HTMLDivElement;

  const app = await createAppHarness({
    overrides: {
      SpeechSynthesisUtterance: FakeUtterance,
    },
    windowOverrides: {
      speechSynthesis: engine,
    },
  });

  app.document.title = '三体全集 - LumiRead';

  const serviceInternals = ttsService as unknown as {
    synth: ReturnType<typeof createFakeSynthesisEngine> | null;
  };
  const originalSynth = serviceInternals.synth;
  serviceInternals.synth = engine;

  let ttsState = ttsService.getState();
  const unsubscribeTts = ttsService.subscribe(next => {
    ttsState = next;
  });

  function ViewerProbe() {
    useHotkeys();
    const containerRef = React.useRef<HTMLDivElement | null>(null);
    React.useEffect(() => {
      viewerMounts++;
      const node = containerRef.current;
      if (node) {
        scrollContainer = node;
        node.scrollTop = 420;
        (node as unknown as { scrollBy: (options: ScrollToOptions) => void }).scrollBy =
          options => {
            const nextDelta = options.top ?? 0;
            node.scrollTop += nextDelta;
            scrollCalls.push({ top: nextDelta, behavior: options.behavior });
          };
      }
      const unregister = app.ui.registerViewport(
        createReaderViewportHandle({
          format: 'markdown',
          readingMode: 'scroll',
          containerRef,
          contentRef: { current: null },
        }),
      );
      return () => {
        viewerUnmounts++;
        unregister();
      };
    }, []);
    return React.createElement(
      'div',
      { ref: containerRef, 'data-testid': 'viewer-content' },
      '绝密章节正文内容',
    );
  }

  await app.render(
    React.createElement(
      React.Fragment,
      null,
      React.createElement(ViewerProbe),
      React.createElement(BossKeyVeil),
    ),
  );

  const press = async (key: string, init?: KeyboardEventInit) => {
    let event!: KeyboardEvent;
    await app.run(() => {
      event = new app.window.KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      });
      app.document.dispatchEvent(event);
    });
    return event;
  };

  return {
    app,
    scrollCalls,
    ttsState: () => ttsState,
    viewerStats: () => ({ mounts: viewerMounts, unmounts: viewerUnmounts }),
    scrollTop: () => scrollContainer.scrollTop,
    press,
    cleanup: async () => {
      unsubscribeTts();
      ttsService.stop();
      serviceInternals.synth = originalSynth;
      await app.close();
    },
  };
}

test('Ctrl+Shift+H 与 Cmd+Shift+H 瞬隐遮罩并伪装标题，不卸载 Viewer 且保留滚动位置', async t => {
  t.mock.timers.enable({
    apis: ['setInterval', 'Date'],
    now: new Date(2026, 10, 28, 9, 30, 0).getTime(),
  });
  const harness = await mountBossVeilHarness();
  try {
    assert.equal(harness.app.ui.isBossVeilOpen, false);
    assert.equal(harness.app.document.querySelector('[data-boss-veil]'), null);
    assert.deepEqual(harness.viewerStats(), { mounts: 1, unmounts: 0 });
    assert.equal(harness.scrollTop(), 420);

    const openEvent = await harness.press('h', { ctrlKey: true, shiftKey: true });
    assert.equal(openEvent.defaultPrevented, true);
    assert.equal(harness.app.ui.isBossVeilOpen, true);
    assert.equal(harness.app.document.title, 'Focus Clock');

    const veil = harness.app.document.querySelector<HTMLElement>('[data-boss-veil="true"]');
    assert.ok(veil, '必须挂载极简时钟遮罩');
    assert.match(veil.textContent ?? '', /FOCUS SESSION/);
    assert.match(veil.textContent ?? '', /09:30:00/);
    assert.match(veil.textContent ?? '', /ELAPSED\s+00:00/);
    assert.doesNotMatch(veil.textContent ?? '', /三体|绝密章节/);

    await harness.app.run(() => {
      t.mock.timers.tick(5000);
    });
    assert.match(veil.textContent ?? '', /09:30:05/);
    assert.match(veil.textContent ?? '', /ELAPSED\s+00:05/);

    // 长按 repeat 不应反复开关遮罩
    await harness.press('h', { ctrlKey: true, shiftKey: true, repeat: true });
    assert.equal(harness.app.ui.isBossVeilOpen, true);

    // Cmd+Shift+H（大写 H）同样秒回原状态
    const closeEvent = await harness.press('H', { metaKey: true, shiftKey: true });
    assert.equal(closeEvent.defaultPrevented, true);
    assert.equal(harness.app.ui.isBossVeilOpen, false);
    assert.equal(harness.app.document.querySelector('[data-boss-veil]'), null);
    assert.equal(harness.app.document.title, '三体全集 - LumiRead');
    assert.deepEqual(harness.viewerStats(), { mounts: 1, unmounts: 0 }, 'Viewer 不得被卸载重建');
    assert.equal(harness.scrollTop(), 420, '滚动位置必须原封保留');
  } finally {
    await harness.cleanup();
  }
});

test('激活老板键自动暂停正在朗读的 TTS，点击角落隐藏热区退出后保持暂停与会话', async () => {
  const harness = await mountBossVeilHarness();
  try {
    await harness.app.run(() => {
      ttsService.startReading('第一句。第二句。');
    });
    assert.equal(harness.ttsState().isPlaying, true);
    assert.equal(harness.ttsState().isPaused, false);

    await harness.press('h', { ctrlKey: true, shiftKey: true });
    assert.equal(harness.app.ui.isBossVeilOpen, true);
    assert.equal(harness.ttsState().isPlaying, true, '必须保留 TTS 朗读会话');
    assert.equal(harness.ttsState().isPaused, true, '必须自动暂停外放避免社死');

    const exitButton = harness.app.document.querySelector<HTMLButtonElement>(
      '[data-boss-veil-exit="true"]',
    );
    assert.ok(exitButton);
    await harness.app.run(() => {
      exitButton.click();
    });
    assert.equal(harness.app.ui.isBossVeilOpen, false);
    assert.equal(harness.ttsState().isPlaying, true);
    assert.equal(harness.ttsState().isPaused, true);

    // 恢复播放后，即使通过编程接口直接打开遮罩，组件兜底 effect 也必须暂停 TTS
    await harness.app.run(() => {
      ttsService.resume();
    });
    assert.equal(harness.ttsState().isPaused, false);
    await harness.app.run(() => {
      harness.app.ui.setIsBossVeilOpen(true);
    });
    assert.equal(harness.ttsState().isPaused, true);
  } finally {
    await harness.cleanup();
  }
});

test('老板键无视 isAnyModalOpen 优先响应，且遮罩期间屏蔽 Escape 与阅读快捷键', async () => {
  const harness = await mountBossVeilHarness();
  try {
    let modalEscapeCalls = 0;
    const unregisterModal = await harness.app.run(() =>
      harness.app.ui.registerModal('settings-modal', () => {
        modalEscapeCalls++;
      }),
    );
    assert.equal(harness.app.ui.isAnyModalOpen, true);

    // 即使模态已打开，Ctrl+Shift+H 仍必须优先呼出老板键遮罩
    await harness.press('h', { ctrlKey: true, shiftKey: true });
    assert.equal(harness.app.ui.isBossVeilOpen, true);
    assert.ok(harness.app.document.querySelector('[data-boss-veil="true"]'));

    // 遮罩开启期间，Escape / 翻页 / 主题快捷键必须被全部吞掉，不能误关弹窗或破坏状态
    const initialTheme = harness.app.ui.settings.theme;
    await harness.press('Escape');
    await harness.press('j');
    await harness.press('t');
    assert.equal(modalEscapeCalls, 0, '遮罩开启时 Escape 不得关闭底层模态');
    assert.equal(harness.app.ui.isBossVeilOpen, true, 'Escape 不得意外退出老板键遮罩');
    assert.equal(harness.scrollCalls.length, 0, '遮罩开启时 j 不得滚动正文');
    assert.equal(harness.app.ui.settings.theme, initialTheme, '遮罩开启时 t 不得切换主题');

    // 再按一次 Ctrl+Shift+H 退出遮罩并保留底层模态，随后 Escape 恢复正常关闭模态
    await harness.press('h', { ctrlKey: true, shiftKey: true });
    assert.equal(harness.app.ui.isBossVeilOpen, false);
    assert.equal(harness.app.ui.isAnyModalOpen, true);
    await harness.press('Escape');
    assert.equal(modalEscapeCalls, 1);

    await harness.app.run(unregisterModal);
  } finally {
    await harness.cleanup();
  }
});

test('isBossVeilOpen 为瞬态状态，绝不持久化到 IndexedDB 或 localStorage', async () => {
  const harness = await mountBossVeilHarness();
  try {
    await harness.press('h', { ctrlKey: true, shiftKey: true });
    assert.equal(harness.app.ui.isBossVeilOpen, true);

    await settingsWriteQueue.flush();
    const persisted = await StorageService.getSettings();
    assert.equal('isBossVeilOpen' in persisted, false, 'isBossVeilOpen 不得写入 ReaderSettings');
    assert.equal(harness.app.window.localStorage.getItem('lumiread:pending-settings'), null);
    assert.deepEqual(parseSettings({ isBossVeilOpen: true, theme: 'dark' }), { theme: 'dark' });
  } finally {
    await harness.cleanup();
  }
});
