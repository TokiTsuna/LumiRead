import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { installDomGlobals } from '../helpers/jsdom.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import React from 'react';
import type { JSDOM } from 'jsdom';
import type { Root } from 'react-dom/client';
import { DEFAULT_SETTINGS } from '../../src/services/storage';
import { ttsService } from '../../src/services/tts';
import { useSettingsTts } from '../../src/hooks/useSettingsTts';
import type { UseSettingsTtsResult } from '../../src/hooks/useSettingsTts';
import { UIContext } from '../../src/contexts/UIContext';
import type { UIContextType } from '../../src/contexts/UIContext';
import { ReaderContext } from '../../src/contexts/ReaderContext';
import type { ReaderContextType } from '../../src/contexts/ReaderContext';
import { TTSProvider } from '../../src/contexts/TTSContext';
import type { ReaderSettings } from '../../src/types/reader';

const TEST_VOICE = {
  name: 'LumiRead Test Voice',
  lang: 'zh-CN',
  voiceURI: 'lumiread-test-voice',
  default: false,
  localService: true,
} as SpeechSynthesisVoice;

type SpeechSynthListener = () => void;

interface DomEnvironment {
  dom: JSDOM;
  restore: () => void;
}

/** 安装最小 jsdom 全局（React DOM 必须先于 react-dom/client 动态导入前安装）。 */
async function installDomEnvironment(): Promise<DomEnvironment> {
  const dom = (
    await installDomGlobals({
      globals: false,
      html: '<!doctype html><html><body><div id="root"></div></body></html>',
    })
  ).dom;
  const previous = new Map(
    [
      'window',
      'document',
      'HTMLElement',
      'Element',
      'Node',
      'MutationObserver',
      'IS_REACT_ACT_ENVIRONMENT',
    ].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  const globals: Record<string, unknown> = {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    MutationObserver: dom.window.MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  return {
    dom,
    restore: () => {
      dom.window.close();
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}

/** 引擎实现 1：带 addEventListener/removeEventListener，覆盖监听器分支。 */
function createToggleListenerSynth() {
  const active = new Set<SpeechSynthListener>();
  const counts = { added: 0, removed: 0 };
  const synth = {
    getVoices: () => [TEST_VOICE],
    addEventListener(type: string, listener: SpeechSynthListener) {
      if (type !== 'voiceschanged') return;
      counts.added++;
      active.add(listener);
    },
    removeEventListener(type: string, listener: SpeechSynthListener) {
      if (type !== 'voiceschanged') return;
      counts.removed++;
      active.delete(listener);
    },
    speak() {},
    cancel() {},
    pause() {},
    resume() {},
    speaking: false,
    pending: false,
    onvoiceschanged: null as SpeechSynthListener | null,
  };
  return { synth, counts, active };
}

function attachSynth(dom: JSDOM, synth: object): void {
  Object.defineProperty(dom.window, 'speechSynthesis', { configurable: true, value: synth });
}

interface HookHarness extends DomEnvironment {
  latest: () => UseSettingsTtsResult;
  setOpen: (open: boolean) => Promise<void>;
  unmount: () => Promise<void>;
}

/**
 * C-38 harness：直接渲染 useSettingsTts（不依赖 UIProvider —— 旧的
 * useContext(UIContext) 兜底必须不存在），用真实 open/close prop 驱动。
 */
async function mountHookHarness(
  initialOpen: boolean,
  prepareWindow?: (dom: JSDOM) => void,
): Promise<HookHarness> {
  const env = await installDomEnvironment();
  prepareWindow?.(env.dom);
  const { createRoot } = await import('react-dom/client');

  let latest!: UseSettingsTtsResult;
  let setOpenState!: (open: boolean) => void;
  const Harness = () => {
    const [isOpen, setIsOpen] = React.useState(initialOpen);
    setOpenState = setIsOpen;
    latest = useSettingsTts({ settings: DEFAULT_SETTINGS, isOpen });
    return null;
  };

  const root: Root = trackReactRoot(createRoot(env.dom.window.document.getElementById('root')!));
  await React.act(async () => {
    root.render(React.createElement(Harness));
  });

  return {
    ...env,
    latest: () => latest,
    setOpen: async (open: boolean) => {
      await React.act(async () => setOpenState(open));
    },
    unmount: async () => {
      await React.act(async () => root.unmount());
    },
  };
}

test('C-38：打开时从 ttsService 加载 voices，关闭/重开对称注册 voiceschanged', async () => {
  const { synth, counts, active } = createToggleListenerSynth();
  const getVoicesMock = mock.method(ttsService, 'getVoices', () => [TEST_VOICE]);
  const harness = await mountHookHarness(true, dom => attachSynth(dom, synth));
  try {
    assert.deepEqual(
      harness.latest().voices,
      [TEST_VOICE],
      '打开时 loadVoices 必须把 ttsService 的语音列表写入 state',
    );
    assert.ok(getVoicesMock.mock.calls.length >= 1, '打开时必须调用 ttsService.getVoices');
    assert.equal(counts.added, 1, '打开时注册一次 voiceschanged 监听');
    assert.equal(active.size, 1);

    // 手动触发 voiceschanged：监听器必须仍能刷新语音列表。
    await React.act(async () => {
      for (const listener of active) listener();
    });
    assert.equal(harness.latest().voices.length, 1, 'voiceschanged 后语音列表保持可用');

    await harness.setOpen(false);
    assert.equal(counts.removed, 1, '关闭时必须移除 voiceschanged 监听');
    assert.equal(active.size, 0, '关闭后不得残留 voiceschanged 监听');

    await harness.setOpen(true);
    assert.equal(counts.added, 2, '重新打开时再次注册监听');
    assert.equal(counts.removed, 1);
    assert.equal(active.size, 1, '重开后只有一份监听（不泄漏）');
  } finally {
    await harness.unmount();
    getVoicesMock.mock.restore();
    harness.restore();
  }
  assert.equal(counts.removed, 2, '卸载（打开状态）时必须清理最后一份监听');
  assert.equal(active.size, 0);
});

test('C-38：无 addEventListener 的引擎走 onvoiceschanged 分支且卸载恢复原回调', async () => {
  const previousHandler = () => undefined;
  const fakeSynth = {
    getVoices: () => [TEST_VOICE],
    onvoiceschanged: previousHandler as SpeechSynthListener | null,
    speak() {},
    cancel() {},
    pause() {},
    resume() {},
    speaking: false,
    pending: false,
  };
  const harness = await mountHookHarness(true, dom => attachSynth(dom, fakeSynth));
  try {
    assert.notEqual(
      fakeSynth.onvoiceschanged,
      previousHandler,
      '打开时必须安装 onvoiceschanged 兜底监听',
    );
    await harness.setOpen(false);
    assert.equal(fakeSynth.onvoiceschanged, previousHandler, '关闭时必须恢复原 onvoiceschanged');
    await harness.setOpen(true);
    assert.notEqual(fakeSynth.onvoiceschanged, previousHandler, '重开时重新安装');
  } finally {
    await harness.unmount();
    harness.restore();
  }
  assert.equal(
    fakeSynth.onvoiceschanged,
    previousHandler,
    '卸载时必须把 onvoiceschanged 还原为打开前的值',
  );
});

/**
 * C-38 的关键回归：同步 effect 删除后，Settings 的 settings.ttsRate 仍必须
 * 经 TTSProvider（全局唯一同步点）写入 ttsService。若误删的是 TTSContext 的
 * effect，本用例会失败。
 */
test('C-38：删除同步 effect 后语速改动仍通过 TTSContext 生效', async () => {
  const { synth } = createToggleListenerSynth();
  const env = await installDomEnvironment();
  attachSynth(env.dom, synth);
  let settingsSetter: ((partial: Partial<ReaderSettings>) => void) | null = null;
  let latest!: UseSettingsTtsResult;
  const readerStub = {
    currentBook: null,
    mdParseResult: null,
    epubParseResult: null,
    currentChapterIndex: 0,
  } as unknown as ReaderContextType;

  const Root = () => {
    const [settings, setSettings] = React.useState<ReaderSettings>(DEFAULT_SETTINGS);
    settingsSetter = partial => setSettings(prev => ({ ...prev, ...partial }));
    const uiValue = {
      settings,
      updateSettings: settingsSetter,
    } as unknown as UIContextType;
    const Inner = () => {
      latest = useSettingsTts({ settings, isOpen: true });
      return null;
    };
    return React.createElement(
      UIContext.Provider,
      { value: uiValue },
      React.createElement(
        ReaderContext.Provider,
        { value: readerStub },
        React.createElement(TTSProvider, null, React.createElement(Inner)),
      ),
    );
  };

  try {
    const { createRoot } = await import('react-dom/client');
    const root = trackReactRoot(createRoot(env.dom.window.document.getElementById('root')!));
    await React.act(async () => {
      root.render(React.createElement(Root));
    });

    const initialRate = ttsService.getRate();
    const nextRate = initialRate === 1.5 ? 1.6 : 1.5;
    await React.act(async () => {
      settingsSetter?.({ ttsRate: nextRate });
    });

    assert.equal(
      ttsService.getRate(),
      nextRate,
      '语速变更必须由 TTSProvider 同步到 ttsService（useSettingsTts 不再重复同步）',
    );
    assert.ok(latest, 'useSettingsTts 必须能在没有 UIProvider 兜底的情况下渲染');

    await React.act(async () => root.unmount());
  } finally {
    env.restore();
  }
});
