import { createDomHarness, trackReactRoot } from '../helpers/jsdomHarness.ts';
import { flushAsyncWork } from '../helpers/async.ts';
import { installDomGlobals } from '../helpers/jsdom.ts';
import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { JSDOM } from 'jsdom';
import type { Root } from 'react-dom/client';
import type { UIContextType } from '../../src/contexts/UIContext';
import type { AnnotationsContextType } from '@/contexts/AnnotationsContext';
import type { TTSContextType } from '../../src/contexts/TTSContext';
import type { TextSelectionData } from '../../src/types/reader';
import { createReaderViewportHandle } from '../../src/types/viewport';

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
  setDeleteDialogOpen: (open: boolean) => Promise<void>;
  unmount: () => Promise<void>;
  cleanup: () => Promise<void>;
}

/** 不依赖真实语音合成，播放状态由测试手动切换。 */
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
  const dom = (
    await installDomGlobals({
      globals: false,
      html:
        '<!doctype html><html><body><div id="root"></div>' +
        '<div id="reader-scroll-container"></div>' +
        '<button id="tts-button" type="button">button</button>' +
        '<textarea></textarea></body></html>',
      ...{ url: 'http://localhost/' },
    })
  ).dom;

  const engine = createFakeSynthesisEngine();
  Object.defineProperty(dom.window, 'speechSynthesis', { configurable: true, value: engine });

  // 设置更新不能反复拆装全局监听，统计注册次数以保护这一行为。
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
  const { DeleteConfirmDialog } = await import('../../src/components/sidebar/DeleteConfirmDialog');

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
  let setDeleteDialogOpen!: (open: boolean) => void;

  function Harness() {
    const [deleteDialogOpen, setOpen] = React.useState(false);
    setDeleteDialogOpen = setOpen;
    useHotkeys();
    uiValue = useUI();
    ttsValue = useTTS();
    React.useEffect(() => {
      const handle = createReaderViewportHandle({
        format: 'markdown',
        readingMode: 'scroll',
        containerRef: { current: scrollContainer },
        contentRef: { current: null },
      });
      return uiValue.registerViewport(handle);
    }, []);
    return React.createElement(DeleteConfirmDialog, {
      open: deleteDialogOpen,
      title: '删除书籍',
      message: '确认删除当前书籍？',
      onConfirm: () => setOpen(false),
      onCancel: () => setOpen(false),
    });
  }

  const errors: string[] = [];
  dom.window.addEventListener('error', event => {
    errors.push(event.message);
    event.preventDefault();
  });

  const root: Root = trackReactRoot(createRoot(dom.window.document.getElementById('root')!));
  await React.act(async () => {
    root.render(React.createElement(AppProviders, null, React.createElement(Harness)));
  });
  await React.act(async () => {
    await flushAsyncWork();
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
    async setDeleteDialogOpen(open) {
      await React.act(async () => setDeleteDialogOpen(open));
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
      unregister = harness
        .ui()
        .registerModal('settings-test', () => harness.ui().setIsSettingsOpen(false));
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

test('没有弹窗时 Escape 清空选区并让聚焦的输入框失焦', async () => {
  const harness = await mountHotkeysHarness();
  try {
    const selection = {
      text: 'esc-selection',
      rect: { top: 1, bottom: 2, left: 3, width: 4, height: 5 } as unknown as DOMRect,
    } satisfies TextSelectionData;

    await harness.React.act(async () => {
      harness.ui().setTextSelection(selection);
    });
    const textarea = harness.dom.window.document.querySelector('textarea')!;
    textarea.focus();
    assert.equal(harness.dom.window.document.activeElement, textarea);

    await harness.press('Escape', {}, textarea);
    assert.equal(harness.ui().textSelection, null, 'Escape 必须清空文字选区');
    assert.notEqual(
      harness.dom.window.document.activeElement,
      textarea,
      '输入框内按 Escape 必须先失焦',
    );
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

test('Ctrl/⌘+D 拦截浏览器默认行为，仅在可阅读时添加书签并提示保存失败', async t => {
  const app = await createDomHarness();
  t.after(app.close);
  const React = await import('react');
  const { UIProvider } = await import('@/contexts/UIContext');
  const { AnnotationsContext } = await import('@/contexts/AnnotationsContext');
  const { useUIActions } = await import('@/hooks/useUI');
  const { useHotkeys } = await import('@/hooks/useHotkeys');
  const { subscribeToast } = await import('@/utils/toastBus');

  let ui!: ReturnType<typeof useUIActions>;
  function Hotkeys() {
    ui = useUIActions();
    useHotkeys();
    return React.createElement('textarea');
  }

  const render = (annotations?: AnnotationsContextType) =>
    app.render(
      React.createElement(
        UIProvider,
        null,
        React.createElement(
          AnnotationsContext.Provider,
          { value: annotations },
          React.createElement(Hotkeys),
        ),
      ),
    );

  let saved = 0;
  let fail = false;
  const annotations = {
    handleAddBookmark: async () => {
      if (fail) throw new Error('bookmark write failed');
      saved++;
    },
  } as AnnotationsContextType;
  const messages: string[] = [];
  t.after(subscribeToast(message => messages.push(message)));
  const press = async (init: KeyboardEventInit, key = 'd') => {
    const event = new app.window.KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    await app.run(() => app.container.querySelector('textarea')!.dispatchEvent(event));
    return event.defaultPrevented;
  };

  await render();
  const unregisterViewport = ui.registerViewport(
    createReaderViewportHandle({
      format: 'markdown',
      readingMode: 'scroll',
      containerRef: { current: app.container },
      contentRef: { current: null },
    }),
  );
  assert.equal(await press({ ctrlKey: true }), true, '无 AnnotationsProvider 时仍拦截');
  await render(annotations);
  assert.equal(await press({ ctrlKey: true }), true);
  assert.equal(await press({ metaKey: true }, 'D'), true);
  assert.equal(saved, 2);

  assert.equal(await press({ ctrlKey: true, repeat: true }), true);
  assert.equal(await press({ ctrlKey: true, shiftKey: true }), false);
  assert.equal(await press({}), false);
  const unregisterModal = await app.run(() => ui.registerModal('bookmark-test'));
  assert.equal(await press({ metaKey: true }), true, '模态打开时仍拦截');
  await app.run(unregisterModal);
  assert.equal(saved, 2);

  await app.run(() => ui.setIsBossVeilOpen(true));
  assert.equal(await press({ ctrlKey: true }), true, '老板键遮罩打开时仍拦截');
  assert.equal(saved, 2);
  await app.run(() => ui.setIsBossVeilOpen(false));

  fail = true;
  t.mock.method(console, 'error', () => {});
  assert.equal(await press({ ctrlKey: true }), true);
  assert.deepEqual(messages, ['保存书签失败，请重试']);
  fail = false;

  unregisterViewport();
  assert.equal(await press({ metaKey: true }), true, '书架上仍拦截');
  assert.equal(saved, 2);
});

test('滚动模式所有阅读导航键每次只滚动一次，PageUp/PageDown 按视口高度移动', async () => {
  const harness = await mountHotkeysHarness();
  try {
    const reader = harness.dom.window.document.getElementById('reader-scroll-container')!;
    Object.defineProperty(reader, 'clientHeight', { value: 600 });
    for (const [key, top] of [
      ['j', 120],
      ['J', 120],
      ['ArrowRight', 120],
      ['ArrowDown', 120],
      ['PageDown', 600],
      ['k', -120],
      ['K', -120],
      ['ArrowLeft', -120],
      ['ArrowUp', -120],
      ['PageUp', -600],
    ] as const) {
      harness.scrollCalls.length = 0;
      assert.equal((await harness.press(key)).defaultPrevented, true, key);
      assert.deepEqual(harness.scrollCalls, [{ top, behavior: 'smooth' }], key);
    }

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
    const unregister = harness.ui().registerViewport(
      createReaderViewportHandle({
        format: 'markdown',
        readingMode: 'paginated',
        containerRef: { current: reader },
        contentRef: { current: null },
        goPrevPage: () => directions.push('prev'),
        goNextPage: () => directions.push('next'),
      }),
    );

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

    let unregisterModal = () => {};
    await harness.React.act(async () => {
      unregisterModal = harness.ui().registerModal('pagination-modal');
    });
    for (const key of [
      'j',
      'J',
      'k',
      'K',
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'PageUp',
      'PageDown',
    ]) {
      assert.equal((await harness.press(key)).defaultPrevented, false);
    }
    assert.equal(directions.length, 10, '模态、输入框与修饰键均不得翻页');
    assert.deepEqual(harness.scrollCalls, []);
    assert.deepEqual(harness.errors, []);
    await harness.React.act(async () => unregisterModal());
    unregister();
    await harness.press('J');
    assert.equal(directions.length, 10, '注销后不得调用旧 Viewer 的分页动作');
    assert.deepEqual(harness.scrollCalls, [], '分页动作缺席时不得回退为纵向滚动');
  } finally {
    await harness.cleanup();
  }
});

for (const readingMode of ['paginated', 'scroll'] as const) {
  test(`${readingMode} 阅读导航在注册模态和 DeleteConfirmDialog 打开期间完全隔离`, async () => {
    const harness = await mountHotkeysHarness();
    const keys = [
      'j',
      'J',
      'k',
      'K',
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'PageUp',
      'PageDown',
    ];
    try {
      const reader = harness.dom.window.document.getElementById('reader-scroll-container')!;
      reader.dataset.readingMode = readingMode;
      const pages: string[] = [];
      harness.ui().registerViewport(
        createReaderViewportHandle({
          format: 'markdown',
          readingMode,
          containerRef: { current: reader },
          contentRef: { current: null },
          goPrevPage: () => pages.push('prev'),
          goNextPage: () => pages.push('next'),
        }),
      );
      for (const modalId of ['settings', 'help', 'mermaid', 'other-modal']) {
        let unregister = () => {};
        await harness.React.act(async () => {
          unregister = harness.ui().registerModal(modalId);
        });
        for (const key of keys) assert.equal((await harness.press(key)).defaultPrevented, false);
        assert.deepEqual(pages, [], modalId);
        assert.deepEqual(harness.scrollCalls, [], modalId);
        await harness.React.act(async () => unregister());
      }
      await harness.setDeleteDialogOpen(true);
      assert.equal(harness.ui().isAnyModalOpen, true);
      const dialog =
        harness.dom.window.document.querySelector<HTMLElement>('[data-confirm-dialog]')!;
      assert.ok(dialog);
      for (const key of keys) {
        await harness.press(key, {}, dialog.querySelector('button')!);
        await harness.press(key);
      }
      assert.deepEqual(pages, [], '删除确认期间不得翻页');
      assert.deepEqual(harness.scrollCalls, [], '删除确认期间不得滚动');
      await harness.setDeleteDialogOpen(false);
      assert.equal(harness.ui().isAnyModalOpen, false);
      await harness.press('J');
      if (readingMode === 'paginated') assert.deepEqual(pages, ['next']);
      else assert.deepEqual(harness.scrollCalls, [{ top: 120, behavior: 'smooth' }]);
    } finally {
      await harness.cleanup();
    }
  });
}

test('分页动作只分发给活跃 Viewer，旧注册的清理不会移除新注册', async () => {
  const harness = await mountHotkeysHarness();
  try {
    const reader = harness.dom.window.document.getElementById('reader-scroll-container')!;
    reader.dataset.readingMode = 'paginated';
    const pages: string[] = [];
    const oldRegistration = harness.ui().registerViewport(
      createReaderViewportHandle({
        format: 'markdown',
        readingMode: 'paginated',
        containerRef: { current: reader },
        contentRef: { current: null },
        goPrevPage: () => pages.push('old-prev'),
        goNextPage: () => pages.push('old-next'),
      }),
    );
    const activeRegistration = harness.ui().registerViewport(
      createReaderViewportHandle({
        format: 'markdown',
        readingMode: 'paginated',
        containerRef: { current: reader },
        contentRef: { current: null },
        goPrevPage: () => pages.push('active-prev'),
        goNextPage: () => pages.push('active-next'),
      }),
    );
    oldRegistration();
    await harness.press('J');
    await harness.press('K');
    assert.deepEqual(pages, ['active-next', 'active-prev']);
    activeRegistration();
    await harness.press('J');
    assert.deepEqual(pages, ['active-next', 'active-prev']);
    assert.deepEqual(harness.scrollCalls, []);
  } finally {
    await harness.cleanup();
  }
});

test('m 独立切换书架侧栏、F11 切换全屏', async () => {
  const harness = await mountHotkeysHarness();
  try {
    assert.equal(harness.ui().isShelfSidebarOpen, false, '初始书架侧栏为收起状态');
    await harness.press('m');
    assert.equal(harness.ui().isShelfSidebarOpen, true, 'm 必须展开书架侧栏');
    await harness.press('M');
    assert.equal(harness.ui().isShelfSidebarOpen, false, 'M 与 m 行为一致');
    assert.equal(harness.ui().isSidebarOpen, true, '阅读侧栏保留原开合状态');

    const beforeModifier = harness.ui().isShelfSidebarOpen;
    const metaM = await harness.press('m', { metaKey: true });
    assert.equal(harness.ui().isShelfSidebarOpen, beforeModifier, 'Cmd+M 不得切换侧栏');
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

test('竖排左键下一页、右键上一页，弹窗暂停翻页', async () => {
  const harness = await mountHotkeysHarness();
  try {
    const pages: string[] = [];
    harness.ui().registerViewport(
      createReaderViewportHandle({
        format: 'markdown',
        readingMode: 'paginated',
        writingMode: 'vertical-rl',
        containerRef: { current: harness.dom.window.document.body },
        contentRef: { current: null },
        goNextPage: () => pages.push('next'),
        goPrevPage: () => pages.push('prev'),
      }),
    );
    await harness.press('ArrowLeft');
    await harness.press('ArrowRight');
    await harness.setDeleteDialogOpen(true);
    await harness.press('ArrowLeft');
    assert.deepEqual(pages, ['next', 'prev']);
  } finally {
    await harness.cleanup();
  }
});
