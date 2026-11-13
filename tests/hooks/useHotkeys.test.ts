import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { JSDOM } from 'jsdom';
import type { Root } from 'react-dom/client';
import type { UIContextType } from '../../src/contexts/UIContext';
import type { TTSContextType } from '../../src/contexts/TTSContext';
import type { TextSelectionData } from '../../src/types/reader';

interface ScrollCall {
  top: number;
  behavior?: ScrollBehavior;
}

interface HotkeysHarness {
  dom: JSDOM;
  React: typeof import('react');
  ui: () => UIContextType;
  tts: () => TTSContextType;
  errors: string[];
  scrollCalls: ScrollCall[];
  exitFullscreenCalls: () => number;
  keydownListeners: () => { added: number; removed: number };
  setFullscreenElement: (element: Element | null) => void;
  press: (key: string, init?: KeyboardEventInit, target?: EventTarget) => Promise<KeyboardEvent>;
  stopTts: () => Promise<void>;
  unmount: () => Promise<void>;
  cleanup: () => Promise<void>;
}

/** B-43 风格假引擎：不需要真实语音合成，停在「正在播放」状态由测试手动切换。 */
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

/** 渲染真实 AppProviders + useHotkeys，并暴露 UIContext/TTSContext 供断言。 */
async function mountHotkeysHarness(): Promise<HotkeysHarness> {
  const { JSDOM: JSDOMClass } = await import('jsdom');
  const dom = new JSDOMClass(
    '<!doctype html><html><body><div id="root"></div>' +
      '<div id="reader-scroll-container"></div>' +
      '<button id="tts-button" type="button">button</button>' +
      '<textarea></textarea></body></html>',
  );

  const engine = createFakeSynthesisEngine();
  Object.defineProperty(dom.window, 'speechSynthesis', { configurable: true, value: engine });

  // 统计 useHotkeys 的 keydown 监听注册次数（C-31 性能回归）。
  const keydownListenerCounts = { added: 0, removed: 0 };
  const originalWindowAdd = dom.window.addEventListener;
  const originalWindowRemove = dom.window.removeEventListener;
  dom.window.addEventListener = function (
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (type === 'keydown') keydownListenerCounts.added++;
    return originalWindowAdd.call(dom.window, type as never, listener as never, options as never);
  } as unknown as typeof dom.window.addEventListener;
  dom.window.removeEventListener = function (
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ) {
    if (type === 'keydown') keydownListenerCounts.removed++;
    return originalWindowRemove.call(
      dom.window,
      type as never,
      listener as never,
      options as never,
    );
  } as unknown as typeof dom.window.removeEventListener;

  const scrollCalls: ScrollCall[] = [];
  const scrollContainer = dom.window.document.getElementById('reader-scroll-container')!;
  (scrollContainer as unknown as { scrollBy: (options: ScrollToOptions) => void }).scrollBy =
    options => {
      scrollCalls.push({ top: options.top ?? 0, behavior: options.behavior });
    };

  // jsdom 未实现 Fullscreen API：提供可断言的桩。
  let fullscreenElement: Element | null = null;
  let exitFullscreenCalls = 0;
  Object.defineProperty(dom.window.document, 'fullscreenElement', {
    configurable: true,
    get: () => fullscreenElement,
  });
  (
    dom.window.document.documentElement as unknown as {
      requestFullscreen: () => Promise<void>;
    }
  ).requestFullscreen = () => Promise.resolve();
  (dom.window.document as unknown as { exitFullscreen: () => Promise<void> }).exitFullscreen =
    () => {
      exitFullscreenCalls++;
      return Promise.resolve();
    };

  const globals = {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
    SpeechSynthesisUtterance: FakeUtterance,
  };
  const previous = new Map(
    Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }

  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { AppProviders } = await import('../../src/contexts/AppProviders');
  const { useHotkeys } = await import('../../src/hooks/useHotkeys');
  const { useUI } = await import('../../src/hooks/useUI');
  const { useTTS } = await import('../../src/hooks/useTTS');
  const { ttsService } = await import('../../src/services/tts');

  // 全量套件里 ttsService 单例在 DOM 安装前就已构造（synth=null），并在文件间
  // 共享；这里注入假引擎，让 startReading 能驱动真实 TTS 状态机。
  const serviceInternals = ttsService as unknown as {
    synth: ReturnType<typeof createFakeSynthesisEngine> | null;
  };
  const originalSynth = serviceInternals.synth;
  serviceInternals.synth = engine;

  let uiValue!: UIContextType;
  let ttsValue!: TTSContextType;
  let unmounted = false;

  function Harness() {
    useHotkeys();
    uiValue = useUI();
    ttsValue = useTTS();
    return null;
  }

  const errors: string[] = [];
  dom.window.addEventListener('error', event => {
    errors.push(event.message);
    event.preventDefault();
  });

  const root: Root = createRoot(dom.window.document.getElementById('root')!);
  await React.act(async () => {
    root.render(React.createElement(AppProviders, null, React.createElement(Harness)));
  });
  await React.act(async () => {
    await new Promise(resolve => setTimeout(resolve, 100));
  });

  const unmount = async () => {
    if (unmounted) return;
    unmounted = true;
    await React.act(async () => root.unmount());
  };

  return {
    dom,
    React,
    errors,
    scrollCalls,
    ui: () => uiValue,
    tts: () => ttsValue,
    exitFullscreenCalls: () => exitFullscreenCalls,
    keydownListeners: () => ({ ...keydownListenerCounts }),
    setFullscreenElement(element) {
      fullscreenElement = element;
    },
    async press(key, init, target) {
      let event!: KeyboardEvent;
      await React.act(async () => {
        event = new dom.window.KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
          ...init,
        });
        (target ?? dom.window.document).dispatchEvent(event);
        // 让 toggleFullscreen 等 Promise 链在同一 act 内结算。
        await Promise.resolve();
      });
      return event;
    },
    async stopTts() {
      await React.act(async () => {
        ttsService.stop();
      });
    },
    unmount,
    async cleanup() {
      await unmount();
      ttsService.stop();
      serviceInternals.synth = originalSynth;
      dom.window.addEventListener = originalWindowAdd;
      dom.window.removeEventListener = originalWindowRemove;
      dom.window.close();
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}

test('阅读快捷键接受 document 目标并在输入框和注册模态打开时保持隔离', async () => {
  const harness = await mountHotkeysHarness();
  try {
    const initialTheme = harness.ui().settings.theme;
    await harness.press('t');
    assert.deepEqual(harness.errors, []);
    assert.notEqual(harness.ui().settings.theme, initialTheme);

    const afterToggle = harness.ui().settings.theme;
    const ctrlT = await harness.press('t', { ctrlKey: true });
    assert.equal(harness.ui().settings.theme, afterToggle, 'Ctrl+T 不得循环主题');
    assert.equal(ctrlT.defaultPrevented, false, '被忽略的修饰键组合不得 preventDefault');
    const textarea = harness.dom.window.document.querySelector('textarea')!;
    await harness.press('t', {}, textarea);
    assert.equal(harness.ui().settings.theme, afterToggle, '输入框内的字符快捷键必须被忽略');

    // B-33：模态隔离改由 UIContext 的注册表驱动，不再依赖 [data-modal] DOM 查询。
    let unregister = () => {};
    await harness.React.act(async () => {
      unregister = harness.ui().registerModal('settings-test');
    });
    await harness.press('t');
    assert.equal(harness.ui().settings.theme, afterToggle, '模态注册期间普通快捷键必须被隔离');
    assert.equal(harness.ui().isAnyModalOpen, true);

    // 模态打开时非 Escape 的导航/侧栏键同样必须隔离。
    const scrollsBeforeModal = harness.scrollCalls.length;
    const sidebarBeforeModal = harness.ui().isSidebarOpen;
    await harness.press('j');
    await harness.press('m');
    assert.equal(harness.scrollCalls.length, scrollsBeforeModal, '模态打开时 j 不得滚动阅读区');
    assert.equal(harness.ui().isSidebarOpen, sidebarBeforeModal, '模态打开时 m 不得切换侧栏');

    // Escape 仍然放行：模态打开时 Escape 可以关闭设置面板。
    await harness.React.act(async () => {
      harness.ui().setIsSettingsOpen(true);
    });
    await harness.press('Escape');
    assert.equal(harness.ui().isSettingsOpen, false, '模态打开时 Escape 仍必须放行');

    // 注销后恢复：普通快捷键重新生效。
    await harness.React.act(async () => {
      unregister();
    });
    assert.equal(harness.ui().isAnyModalOpen, false);
    const beforeRestore = harness.ui().settings.theme;
    await harness.press('t');
    assert.notEqual(harness.ui().settings.theme, beforeRestore, '注销模态后快捷键必须恢复');
  } finally {
    await harness.cleanup();
  }
});

test('C-31：UI 设置变化不重建 keydown 监听，t 仍能循环主题', async () => {
  const harness = await mountHotkeysHarness();
  try {
    const before = harness.keydownListeners();
    assert.equal(before.added, 1, 'useHotkeys 只应注册一个 window keydown 监听');
    assert.equal(before.removed, 0);

    // 任意设置变化都会让旧实现的 cycleTheme 换身份并重建 keydown effect。
    await harness.React.act(async () => {
      harness.ui().updateSettings({ fontSize: 17 });
    });
    await harness.React.act(async () => {
      harness.ui().updateSettings({ theme: 'sepia' });
    });
    assert.deepEqual(
      harness.keydownListeners(),
      before,
      '设置变化不得重建 window keydown 监听（cycleTheme 必须经 ref 调用）',
    );

    // ref 换新后快捷键行为仍正确。
    const themeBefore = harness.ui().settings.theme;
    await harness.press('t');
    assert.notEqual(harness.ui().settings.theme, themeBefore, 't 仍必须循环主题');
    assert.deepEqual(harness.errors, []);
  } finally {
    await harness.cleanup();
  }
});

test('Escape 关闭 Settings/Help、清空选区并让聚焦的输入框失焦', async () => {
  const harness = await mountHotkeysHarness();
  try {
    const selection = {
      text: 'esc-selection',
      rect: { top: 1, bottom: 2, left: 3, width: 4, height: 5 } as unknown as DOMRect,
    } satisfies TextSelectionData;

    await harness.React.act(async () => {
      harness.ui().setTextSelection(selection);
      harness.ui().setIsSettingsOpen(true);
      harness.ui().setIsHelpOpen(true);
    });
    const textarea = harness.dom.window.document.querySelector('textarea')!;
    textarea.focus();
    assert.equal(harness.dom.window.document.activeElement, textarea);

    const escapeEvent = await harness.press('Escape', {}, textarea);
    assert.equal(harness.ui().isSettingsOpen, false, 'Escape 必须关闭 Settings');
    assert.equal(harness.ui().isHelpOpen, false, 'Escape 必须关闭 Help');
    assert.equal(harness.ui().textSelection, null, 'Escape 必须清空文字选区');
    assert.notEqual(
      harness.dom.window.document.activeElement,
      textarea,
      '输入框内按 Escape 必须先失焦',
    );
    assert.equal(escapeEvent.defaultPrevented, true, '有模态需要关闭时 Escape 必须 preventDefault');
    assert.deepEqual(harness.errors, []);
  } finally {
    await harness.cleanup();
  }
});

test('Ctrl/Cmd+F 每次只发出一次聚焦请求，输入框聚焦时仍生效，模态注册期间不请求', async () => {
  const harness = await mountHotkeysHarness();
  try {
    const requestBefore = harness.ui().searchFocusRequest;
    const textarea = harness.dom.window.document.querySelector('textarea')!;
    textarea.focus();
    const ctrlF = await harness.press('f', { ctrlKey: true }, textarea);
    assert.equal(
      harness.ui().searchFocusRequest,
      requestBefore + 1,
      'Ctrl+F 每次按键只应发出一次聚焦请求（不能因双监听器重复处理）',
    );
    assert.equal(ctrlF.defaultPrevented, true, 'Ctrl+F 必须阻止浏览器默认查找');
    assert.equal(harness.ui().sidebarTab, 'search');
    assert.equal(harness.ui().isSidebarOpen, true);

    // Cmd+F（macOS meta 键）行为一致。
    const metaF = await harness.press('f', { metaKey: true });
    assert.equal(harness.ui().searchFocusRequest, requestBefore + 2, 'Cmd+F 同样只请求一次');
    assert.equal(metaF.defaultPrevented, true);

    await harness.press('f', { ctrlKey: true });
    assert.equal(harness.ui().searchFocusRequest, requestBefore + 3, '连续按键不应叠加请求');

    let unregister = () => {};
    await harness.React.act(async () => {
      unregister = harness.ui().registerModal('mermaid-test');
    });
    const whileModal = harness.ui().searchFocusRequest;
    await harness.press('f', { ctrlKey: true });
    assert.equal(harness.ui().searchFocusRequest, whileModal, '模态注册期间 Ctrl+F 必须被隔离');

    await harness.React.act(async () => {
      unregister();
    });
    await harness.press('f', { ctrlKey: true });
    assert.equal(harness.ui().searchFocusRequest, whileModal + 1, '注销后 Ctrl+F 恢复单次请求');
    assert.deepEqual(harness.errors, []);
  } finally {
    await harness.cleanup();
  }
});

test('j/k/Arrow 滚动阅读容器 ±120，修饰键组合被忽略', async () => {
  const harness = await mountHotkeysHarness();
  try {
    const down = await harness.press('j');
    assert.deepEqual(harness.scrollCalls, [{ top: 120, behavior: 'smooth' }]);
    assert.equal(down.defaultPrevented, true);

    await harness.press('k');
    assert.deepEqual(harness.scrollCalls, [
      { top: 120, behavior: 'smooth' },
      { top: -120, behavior: 'smooth' },
    ]);

    await harness.press('ArrowDown');
    assert.deepEqual(harness.scrollCalls.slice(-1), [{ top: 120, behavior: 'smooth' }]);
    await harness.press('ArrowUp');
    assert.deepEqual(harness.scrollCalls.slice(-1), [{ top: -120, behavior: 'smooth' }]);

    // 大写字母与无修饰键的语义一致。
    await harness.press('J');
    assert.deepEqual(harness.scrollCalls.slice(-1), [{ top: 120, behavior: 'smooth' }]);

    const callsBeforeModifiers = harness.scrollCalls.length;
    const ctrlJ = await harness.press('j', { ctrlKey: true });
    const altDown = await harness.press('ArrowDown', { altKey: true });
    const metaK = await harness.press('k', { metaKey: true });
    assert.equal(
      harness.scrollCalls.length,
      callsBeforeModifiers,
      'Ctrl/Alt/Meta 组合键不得滚动阅读区',
    );
    assert.equal(ctrlJ.defaultPrevented, false);
    assert.equal(altDown.defaultPrevented, false);
    assert.equal(metaK.defaultPrevented, false);
    assert.deepEqual(harness.errors, []);
  } finally {
    await harness.cleanup();
  }
});

test('分页模式 J/K、方向键与 PageUp/PageDown 只触发一次分页导航并遵守隔离规则', async () => {
  const harness = await mountHotkeysHarness();
  try {
    const { document } = harness.dom.window;
    const reader = document.getElementById('reader-scroll-container')!;
    reader.dataset.readingMode = 'paginated';
    const directions: string[] = [];
    const prev = document.createElement('button');
    prev.setAttribute('aria-label', '上一页');
    prev.addEventListener('click', () => directions.push('prev'));
    const next = document.createElement('button');
    next.setAttribute('aria-label', '下一页');
    next.addEventListener('click', () => directions.push('next'));
    reader.parentElement!.append(prev, next);

    for (const key of ['j', 'J', 'ArrowRight', 'ArrowDown', 'PageDown']) {
      const event = await harness.press(key);
      assert.equal(event.defaultPrevented, true, key);
    }
    for (const key of ['k', 'K', 'ArrowLeft', 'ArrowUp', 'PageUp']) {
      const event = await harness.press(key);
      assert.equal(event.defaultPrevented, true, key);
    }
    assert.deepEqual(directions, [
      'next',
      'next',
      'next',
      'next',
      'next',
      'prev',
      'prev',
      'prev',
      'prev',
      'prev',
    ]);
    assert.deepEqual(harness.scrollCalls, [], '分页按键不得执行纵向滚动');

    next.disabled = true;
    await harness.press('ArrowDown');
    prev.disabled = true;
    await harness.press('K');
    assert.equal(directions.length, 10, '分页边界不得触发禁用按钮');
    next.disabled = false;
    prev.disabled = false;

    const textarea = document.querySelector('textarea')!;
    for (const key of ['J', 'K', 'ArrowDown', 'PageUp']) {
      assert.equal((await harness.press(key, { ctrlKey: true })).defaultPrevented, false);
      assert.equal((await harness.press(key, { altKey: true })).defaultPrevented, false);
      assert.equal((await harness.press(key, { metaKey: true })).defaultPrevented, false);
      assert.equal((await harness.press(key, {}, textarea)).defaultPrevented, false);
    }
    const consumedByViewer = (event: Event) => event.preventDefault();
    document.addEventListener('keydown', consumedByViewer);
    await harness.press('J');
    document.removeEventListener('keydown', consumedByViewer);
    assert.equal(directions.length, 10, 'Viewer 已处理的按键不得再次翻页');

    await harness.React.act(async () => {
      harness.ui().registerModal('pagination-modal');
    });
    for (const key of ['J', 'K', 'ArrowDown', 'PageDown']) {
      assert.equal((await harness.press(key)).defaultPrevented, false);
    }
    assert.equal(directions.length, 10, '模态、输入框与修饰键均不得翻页');
    assert.deepEqual(harness.scrollCalls, []);
    assert.deepEqual(harness.errors, []);
  } finally {
    await harness.cleanup();
  }
});

test('m 切换侧栏、F11 切换全屏', async () => {
  const harness = await mountHotkeysHarness();
  try {
    assert.equal(harness.ui().isSidebarOpen, true, '初始侧栏为打开状态');
    await harness.press('m');
    assert.equal(harness.ui().isSidebarOpen, false, 'm 必须切换侧栏');
    await harness.press('M');
    assert.equal(harness.ui().isSidebarOpen, true, 'M 与 m 行为一致');

    const beforeModifier = harness.ui().isSidebarOpen;
    const metaM = await harness.press('m', { metaKey: true });
    assert.equal(harness.ui().isSidebarOpen, beforeModifier, 'Cmd+M 不得切换侧栏');
    assert.equal(metaM.defaultPrevented, false);

    const f11 = await harness.press('F11');
    assert.equal(f11.defaultPrevented, true, 'F11 必须阻止浏览器默认行为');
    assert.equal(harness.ui().isFullscreen, true, 'F11 必须进入全屏状态');

    harness.setFullscreenElement(harness.dom.window.document.documentElement);
    await harness.press('F11');
    assert.equal(harness.exitFullscreenCalls(), 1, '已全屏时 F11 必须调用 exitFullscreen');
    assert.equal(harness.ui().isFullscreen, false, '退出全屏后状态必须同步');
    assert.deepEqual(harness.errors, []);
  } finally {
    await harness.cleanup();
  }
});

test('空格按 TTS 状态暂停/恢复，repeat/修饰键/交互元素/模态下被忽略', async () => {
  const harness = await mountHotkeysHarness();
  try {
    await harness.React.act(async () => {
      const { ttsService } = await import('../../src/services/tts');
      ttsService.startReading('第一句。第二句。');
    });
    assert.equal(harness.tts().ttsState.isPlaying, true, 'TTS 必须处于播放状态');
    assert.equal(harness.tts().ttsState.isPaused, false);

    await harness.press(' ');
    assert.equal(harness.tts().ttsState.isPaused, true, '播放中空格必须暂停');
    assert.equal(harness.tts().ttsState.isPlaying, true, '暂停不移除播放状态');

    await harness.press(' ');
    assert.equal(harness.tts().ttsState.isPaused, false, '暂停中空格必须恢复');

    // 长按产生的 repeat 事件不得反复切换。
    await harness.press(' ', { repeat: true });
    assert.equal(harness.tts().ttsState.isPaused, false, 'repeat 空格必须被忽略');
    await harness.press(' ', { ctrlKey: true });
    assert.equal(harness.tts().ttsState.isPaused, false, 'Ctrl+空格必须被忽略');

    // 焦点在按钮等交互元素上时空格保留原生激活语义。
    const button = harness.dom.window.document.getElementById('tts-button')!;
    await harness.press(' ', {}, button);
    assert.equal(harness.tts().ttsState.isPaused, false, '交互元素上的空格不得触发 TTS');

    // 模态注册期间空格同样隔离。
    let unregister = () => {};
    await harness.React.act(async () => {
      unregister = harness.ui().registerModal('space-modal');
    });
    await harness.press(' ');
    assert.equal(harness.tts().ttsState.isPaused, false, '模态打开时空格不得触发 TTS');
    await harness.React.act(async () => {
      unregister();
    });

    await harness.stopTts();
    await harness.press(' ');
    assert.equal(harness.tts().ttsState.isPaused, false, '未播放时空格应保持无操作');
    assert.deepEqual(harness.errors, []);
  } finally {
    await harness.cleanup();
  }
});

test('卸载后移除 keydown 监听：主题不再变化', async () => {
  const harness = await mountHotkeysHarness();
  try {
    const themeBeforeUnmount = harness.ui().settings.theme;
    await harness.unmount();
    harness.dom.window.document.dispatchEvent(
      new harness.dom.window.KeyboardEvent('keydown', { key: 't', bubbles: true }),
    );
    assert.equal(
      harness.ui().settings.theme,
      themeBeforeUnmount,
      '卸载后派发 t 不得再触发主题循环',
    );
    assert.deepEqual(harness.errors, []);
  } finally {
    await harness.cleanup();
  }
});
