import test from 'node:test';
import assert from 'node:assert/strict';

interface JsdomEnv {
  dom: InstanceType<(typeof import('jsdom'))['JSDOM']>;
  restore(): void;
}

async function setupJsdomEnv(): Promise<JsdomEnv> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);
  const keys = [
    'window',
    'document',
    'HTMLElement',
    'HTMLDivElement',
    'HTMLButtonElement',
    'Node',
    'Element',
    'MutationObserver',
    'IS_REACT_ACT_ENVIRONMENT',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ];
  const previous: Record<string, unknown> = {};
  for (const key of keys) previous[key] = (globalThis as Record<string, unknown>)[key];

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).HTMLDivElement = dom.window.HTMLDivElement;
  (globalThis as Record<string, unknown>).HTMLButtonElement = dom.window.HTMLButtonElement;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    restore: () => {
      for (const key of keys) {
        if (previous[key] === undefined) {
          delete (globalThis as Record<string, unknown>)[key];
        } else {
          (globalThis as Record<string, unknown>)[key] = previous[key];
        }
      }
    },
  };
}

type TtsStateShape = {
  isPlaying: boolean;
  isPaused: boolean;
  currentText: string;
  progress: number;
  currentSentence: string;
};

test('[C-22] TTS 播放条退出期保持挂载 200ms 并带 data-exiting，到期后才卸载', async () => {
  const env = await setupJsdomEnv();
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { TtsPlayer } = await import('../../src/components/TtsPlayer.tsx');
    const { TTSContext } = await import('../../src/contexts/TTSContext.tsx');
    const { UIContext } = await import('../../src/contexts/UIContext.tsx');

    type TTSContextValue = import('../../src/contexts/TTSContext.tsx').TTSContextType;
    type UIContextValue = import('../../src/contexts/UIContext.tsx').UIContextType;

    const ttsValue = {} as unknown as TTSContextValue;
    const uiValue = { settings: { ttsRate: 1 } } as unknown as UIContextValue;

    const playingState: TtsStateShape = {
      isPlaying: true,
      isPaused: false,
      currentText: '正在朗读的文本',
      progress: 12,
      currentSentence: '正在朗读的文本',
    };
    const stoppedState: TtsStateShape = {
      isPlaying: false,
      isPaused: false,
      currentText: '',
      progress: 0,
      currentSentence: '',
    };

    const container = env.dom.window.document.createElement('div');
    env.dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    const renderPlayer = (ttsState: TtsStateShape) =>
      root.render(
        React.createElement(
          TTSContext.Provider,
          { value: ttsValue },
          React.createElement(
            UIContext.Provider,
            { value: uiValue },
            React.createElement(TtsPlayer, {
              ttsState: ttsState as unknown as import('../../src/services/tts.ts').TtsState,
              onTogglePlayPause: () => {},
              onPrev: () => {},
              onNext: () => {},
              onStop: () => {},
              rate: 1,
              onChangeRate: () => {},
            }),
          ),
        ),
      );

    await act(async () => {
      renderPlayer(playingState);
    });
    const player = container.querySelector('.tts-player');
    assert.ok(player, '播放中必须渲染 TTS 播放条');
    assert.equal(player!.getAttribute('data-open'), 'true');
    assert.equal(player!.getAttribute('data-exiting'), null);

    // 停止朗读：退出过渡期（200ms）内必须仍挂载并标记退出态。
    await act(async () => {
      renderPlayer(stoppedState);
    });
    const exiting = container.querySelector('.tts-player');
    assert.ok(exiting, '停止朗读的瞬间必须仍挂载（供 200ms 淡出动画）');
    assert.equal(exiting!.getAttribute('data-exiting'), 'true', '退出期必须带 data-exiting');
    assert.equal(exiting!.getAttribute('data-open'), null);

    // 150ms < 200ms：仍应挂载（旧的 120ms 会在此时已卸载）。
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 150));
    });
    assert.ok(container.querySelector('.tts-player'), '200ms 退出动画期间不得提前卸载');

    // 超过 200ms 后卸载。
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 120));
    });
    assert.equal(container.querySelector('.tts-player'), null, '退出动画结束后必须卸载');

    await act(async () => {
      root.unmount();
    });
  } finally {
    env.restore();
  }
});
