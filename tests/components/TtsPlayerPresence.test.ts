import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { createClockedTest } from '../helpers/async.ts';
const { test, clock } = createClockedTest();
import { installDomGlobals } from '../helpers/jsdom.ts';
import assert from 'node:assert/strict';

interface JsdomEnv {
  dom: InstanceType<(typeof import('jsdom'))['JSDOM']>;
  restore(): void;
}

async function setupJsdomEnv(): Promise<JsdomEnv> {
  return installDomGlobals();
}

type TtsStateShape = {
  isPlaying: boolean;
  isPaused: boolean;
  currentText: string;
  progress: number;
  currentSentence: string;
};

test('TTS 播放条在 200ms 保持退出态，超过 220ms 后卸载', async () => {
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
    const root = trackReactRoot(createRoot(container));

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

    // 停止朗读：退出过渡期（220ms）内必须仍挂载并标记退出态。
    await act(async () => {
      renderPlayer(stoppedState);
    });
    const exiting = container.querySelector('.tts-player');
    assert.ok(exiting, '停止朗读的瞬间必须仍挂载（供 220ms 淡出动画）');
    assert.equal(exiting!.getAttribute('data-exiting'), 'true', '退出期必须带 data-exiting');
    assert.equal(exiting!.getAttribute('data-open'), null);

    // 200ms < 220ms：仍应挂载（旧的 120ms 会在此时已卸载）。
    await act(async () => {
      await clock.advance(200);
    });
    assert.ok(container.querySelector('.tts-player'), '200ms 退出动画期间不得提前卸载');
    assert.equal(container.querySelector('.tts-player')?.getAttribute('data-exiting'), 'true');

    // 超过 220ms 后卸载。
    await act(async () => {
      await clock.advance(21);
    });
    assert.equal(container.querySelector('.tts-player'), null, '退出动画结束后必须卸载');

    await act(async () => {
      root.unmount();
    });
  } finally {
    env.restore();
  }
});
