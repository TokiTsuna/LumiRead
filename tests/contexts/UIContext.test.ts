import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { ContextType } from 'react';
import type { JSDOM } from 'jsdom';
import type { ReaderSettings, ThemeMode } from '../../src/types/reader';

async function resetDatabase(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('lumiread_database');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('database delete blocked'));
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

type UiApi = NonNullable<
  ContextType<(typeof import('../../src/contexts/UIContext.tsx'))['UIContext']>
>;

/** 安装 jsdom 全局；返回还原函数（必须在 finally 中调用）。 */
async function installDomEnvironment(): Promise<{ dom: JSDOM; restore: () => void }> {
  const { JSDOM: JSDOMClass } = await import('jsdom');
  const dom = new JSDOMClass(`<!doctype html><html><body></body></html>`);

  const previousGlobals = {
    window: (globalThis as { window?: unknown }).window,
    document: (globalThis as { document?: unknown }).document,
    HTMLElement: (globalThis as { HTMLElement?: unknown }).HTMLElement,
    Node: (globalThis as { Node?: unknown }).Node,
    MutationObserver: (globalThis as { MutationObserver?: unknown }).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown })
      .IS_REACT_ACT_ENVIRONMENT,
  };
  (globalThis as { window: unknown }).window = dom.window;
  (globalThis as { document: unknown }).document = dom.window.document;
  (globalThis as { HTMLElement: unknown }).HTMLElement = dom.window.HTMLElement;
  (globalThis as { Node: unknown }).Node = dom.window.Node;
  (globalThis as { MutationObserver: unknown }).MutationObserver = dom.window.MutationObserver;
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    restore: () => {
      for (const [key, value] of Object.entries(previousGlobals)) {
        if (value === undefined) {
          delete (globalThis as Record<string, unknown>)[key];
        } else {
          (globalThis as Record<string, unknown>)[key] = value;
        }
      }
    },
  };
}

async function actWrap(fn: () => Promise<void>): Promise<void> {
  const { act } = (await import('react')).default;
  await act(fn);
}

/**
 * 渲染真实的 UIProvider 并等待初始 IndexedDB 加载完成，返回 context API 与卸载句柄。
 * onMount 在子组件挂载 effect 中执行（先于 UIProvider 的加载 effect）。
 */
async function renderUiProvider(
  dom: JSDOM,
  onMount?: (api: UiApi) => void,
): Promise<{ api: () => UiApi; unmount: () => Promise<void> }> {
  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { UIContext, UIProvider } = await import('../../src/contexts/UIContext.tsx');

  let current: UiApi | null = null;
  const Harness = () => {
    const ctx = React.useContext(UIContext)!;
    current = ctx;
    React.useEffect(() => {
      onMount?.(ctx);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return React.createElement('div');
  };

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(React.createElement(UIProvider, null, React.createElement(Harness)));
    // 等待 fake-indexeddb 宏任务：getSettings resolve → 合并 pending → 首次提交
    await sleep(50);
  });
  await act(async () => {
    await sleep(30);
  });

  return {
    api: () => current as UiApi,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

test('nextThemeInCycle 按固定顺序循环主题', async () => {
  const { nextThemeInCycle } = await import('../../src/contexts/UIContext.tsx');

  assert.equal(nextThemeInCycle('paper'), 'sepia');
  assert.equal(nextThemeInCycle('sepia'), 'dark');
  assert.equal(nextThemeInCycle('dark'), 'forest');
  assert.equal(nextThemeInCycle('forest'), 'amber');
  assert.equal(nextThemeInCycle('amber'), 'paper', '末位主题必须循环回首项');
});

test('nextThemeInCycle 对未知主题回退到 paper', async () => {
  const { nextThemeInCycle } = await import('../../src/contexts/UIContext.tsx');

  assert.equal(nextThemeInCycle('unknown' as ThemeMode), 'paper');
});

test('cycleTheme 在初始设置加载完成前调用：pending 主题不被库中旧值覆盖并最终持久化', async () => {
  await resetDatabase();
  const { StorageService, DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
  // 预存一个与初始 state（paper）不同的主题，制造“加载值覆盖内存值”的场景：
  // 若 pendingRef 未被正确记录，加载完成后主题会变成库中的 dark 而非用户刚切的 sepia。
  await StorageService.saveSettings({ ...DEFAULT_SETTINGS, theme: 'dark' });

  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);

  const previousGlobals = {
    window: (globalThis as { window?: unknown }).window,
    document: (globalThis as { document?: unknown }).document,
    HTMLElement: (globalThis as { HTMLElement?: unknown }).HTMLElement,
    Node: (globalThis as { Node?: unknown }).Node,
    MutationObserver: (globalThis as { MutationObserver?: unknown }).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown })
      .IS_REACT_ACT_ENVIRONMENT,
  };
  (globalThis as { window: unknown }).window = dom.window;
  (globalThis as { document: unknown }).document = dom.window.document;
  (globalThis as { HTMLElement: unknown }).HTMLElement = dom.window.HTMLElement;
  (globalThis as { Node: unknown }).Node = dom.window.Node;
  (globalThis as { MutationObserver: unknown }).MutationObserver = dom.window.MutationObserver;
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT = true;

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { UIContext, UIProvider } = await import('../../src/contexts/UIContext.tsx');

    type UIApi = NonNullable<ContextType<typeof UIContext>>;
    let ui!: UIApi;

    const Harness = ({ onMount }: { onMount?: (mounted: UIApi) => void }) => {
      const ctx = React.useContext(UIContext)!;
      ui = ctx;
      // 子组件 effect 先于 UIProvider 自身 effect 运行：此刻 getSettings 尚未
      // 发起，isLoadedRef 必为 false，“加载完成前切换”的时序是确定性的。
      // 刻意只跑一次的挂载钩子，故不追踪 onMount/ctx 依赖。
      React.useEffect(() => {
        onMount?.(ctx);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return React.createElement('div');
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(
          UIProvider,
          null,
          React.createElement(Harness, {
            onMount: mounted => {
              // 挂载即切换主题（加载完成前）：paper → sepia
              mounted.cycleTheme();
            },
          }),
        ),
      );
      // 等待 fake-indexeddb 宏任务：getSettings resolve → 合并 pending → 持久化
      await new Promise(resolve => setTimeout(resolve, 50));
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 30));
    });

    // 加载完成后：pending 的 sepia 必须胜过库中预存的 dark
    assert.equal(ui.settings.theme, 'sepia');

    // 行为回归保护：切换结果最终持久化到 IndexedDB
    // C-26：持久化改为 250ms 防抖，轮询窗口放大到约 1.6s（20 次 × 20ms 会紧贴防抖边界）。
    let persistedTheme: string | undefined;
    for (let i = 0; i < 80; i++) {
      persistedTheme = (await StorageService.getSettings()).theme;
      if (persistedTheme === 'sepia') break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.equal(persistedTheme, 'sepia', 'cycleTheme 的结果必须被 saveSettings 持久化');

    await act(async () => {
      root.unmount();
    });
  } finally {
    for (const [key, value] of Object.entries(previousGlobals)) {
      if (value === undefined) {
        delete (globalThis as Record<string, unknown>)[key];
      } else {
        (globalThis as Record<string, unknown>)[key] = value;
      }
    }
  }
});

test('isEqualSettings 逐字段判等：等值、键顺序无关、单字段变化', async () => {
  const { isEqualSettings } = await import('../../src/contexts/UIContext.tsx');
  const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');

  assert.equal(isEqualSettings(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS }), true);

  // 显式构造、键顺序与 DEFAULT_SETTINGS 不同，内容相同 → 必须判等。
  const reordered: ReaderSettings = {
    ttsPitch: DEFAULT_SETTINGS.ttsPitch,
    ttsRate: DEFAULT_SETTINGS.ttsRate,
    enableMermaid: DEFAULT_SETTINGS.enableMermaid,
    readingMode: DEFAULT_SETTINGS.readingMode,
    textAlign: DEFAULT_SETTINGS.textAlign,
    maxWidth: DEFAULT_SETTINGS.maxWidth,
    paragraphSpacing: DEFAULT_SETTINGS.paragraphSpacing,
    letterSpacing: DEFAULT_SETTINGS.letterSpacing,
    lineHeight: DEFAULT_SETTINGS.lineHeight,
    fontSize: DEFAULT_SETTINGS.fontSize,
    fontFamily: DEFAULT_SETTINGS.fontFamily,
    theme: DEFAULT_SETTINGS.theme,
  };
  assert.equal(isEqualSettings(DEFAULT_SETTINGS, reordered), true, '键顺序不影响判等');

  assert.equal(
    isEqualSettings(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, fontSize: 19 }),
    false,
    '单个字段变化必须判不等',
  );
  assert.equal(isEqualSettings(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, theme: 'dark' }), false);
  assert.equal(
    isEqualSettings(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, ttsVoice: 'voice-a' }),
    false,
    '可选字段 ttsVoice 出现也必须参与比较',
  );
  assert.equal(
    isEqualSettings(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, ttsVoice: undefined }),
    true,
    'ttsVoice 缺失与显式 undefined 等价',
  );
});

test('连续 updateSettings 在防抖窗口内只落库一次且最终值为最后一次', async () => {
  await resetDatabase();
  const { StorageService, DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
  // 预存一个与最后一次改动不同的字号：让加载基线是真实库值而不是默认值。
  // （最后一次改动 18 恰好等于 DEFAULT_SETTINGS.fontSize，在空库场景会命中
  // “与已持久化值等值”短路，这本身是正确的，但无法验证防抖行为。）
  await StorageService.saveSettings({ ...DEFAULT_SETTINGS, fontSize: 12 });
  const env = await installDomEnvironment();

  // 记录实际发生的写库调用，同时保留真实写入以便校验归档值。
  const originalSaveSettings = StorageService.saveSettings;
  const saveCalls: ReaderSettings[] = [];
  StorageService.saveSettings = (settings: ReaderSettings) => {
    saveCalls.push(settings);
    return originalSaveSettings(settings);
  };

  let harness: Awaited<ReturnType<typeof renderUiProvider>> | null = null;
  try {
    harness = await renderUiProvider(env.dom);
    assert.equal(saveCalls.length, 0, '初始加载不得把库值回写');

    await actWrap(async () => {
      const api = harness!.api();
      api.updateSettings({ fontSize: 16 });
      api.updateSettings({ fontSize: 17 });
      api.updateSettings({ fontSize: 18 });
      await sleep(120);
    });
    assert.equal(saveCalls.length, 0, '250ms 防抖窗口未到前一次都不应落库');

    await actWrap(async () => {
      await sleep(450);
    });
    assert.equal(saveCalls.length, 1, '同一防抖窗口内的连续改动只落库一次');
    assert.equal(saveCalls[0].fontSize, 18, '落库值必须是最后一次改动');
    assert.equal((await StorageService.getSettings()).fontSize, 18, '归档设置取最后一次值');
  } finally {
    if (harness) await harness.unmount();
    StorageService.saveSettings = originalSaveSettings;
    env.restore();
  }
});

test('unload flush 后最后一次改动已持久化', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const env = await installDomEnvironment();

  let harness: Awaited<ReturnType<typeof renderUiProvider>> | null = null;
  try {
    harness = await renderUiProvider(env.dom);

    await actWrap(async () => {
      harness!.api().updateSettings({ fontSize: 21 });
    });
    assert.equal(harness.api().settings.fontSize, 21);

    // 250ms 防抖尚未到期就发生页面卸载：pagehide 必须立即补写未决设置。
    await actWrap(async () => {
      env.dom.window.dispatchEvent(new env.dom.window.Event('pagehide'));
      await sleep(80);
    });

    let persisted = await StorageService.getSettings();
    for (let i = 0; i < 4 && persisted.fontSize !== 21; i++) {
      await sleep(20);
      persisted = await StorageService.getSettings();
    }
    assert.equal(persisted.fontSize, 21, 'pagehide flush 必须立即持久化最后一次改动');
  } finally {
    if (harness) await harness.unmount();
    env.restore();
  }
});

test('B-09 设置读取失败：不冒充已读取、toast 提示且本次修改不落库', async () => {
  await resetDatabase();
  const { StorageService, DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
  const { subscribeToast } = await import('../../src/utils/toastBus.ts');
  const env = await installDomEnvironment();

  const originalGetSettingsResult = StorageService.getSettingsResult;
  const originalSaveSettings = StorageService.saveSettings;
  const toasts: string[] = [];
  const saveCalls: ReaderSettings[] = [];
  const unsubscribeToast = subscribeToast(message => toasts.push(message));
  StorageService.getSettingsResult = async () => ({
    status: 'error' as const,
    settings: DEFAULT_SETTINGS,
    error: new Error('simulated settings read failure'),
  });
  StorageService.saveSettings = async (settings: ReaderSettings) => {
    saveCalls.push(settings);
  };

  let harness: Awaited<ReturnType<typeof renderUiProvider>> | null = null;
  try {
    harness = await renderUiProvider(env.dom);

    assert.deepEqual(toasts, ['设置读取失败，本次修改可能不会保存'], '读取失败必须给出用户可见提示');
    assert.deepEqual(
      harness.api().settings,
      DEFAULT_SETTINGS,
      '读取失败时不得把默认值冒充为“库中已读取”的设置',
    );

    // error 状态下用户仍可调整（内存生效），但不得写库覆盖未知的库中设置。
    await actWrap(async () => {
      harness!.api().updateSettings({ theme: 'dark' });
      await sleep(400);
    });
    assert.equal(harness.api().settings.theme, 'dark', 'error 状态下内存修改仍应应用');
    assert.equal(saveCalls.length, 0, 'error 状态下本次会话不得把设置写回 IndexedDB');
  } finally {
    unsubscribeToast();
    StorageService.getSettingsResult = originalGetSettingsResult;
    StorageService.saveSettings = originalSaveSettings;
    if (harness) await harness.unmount();
    env.restore();
  }
});
