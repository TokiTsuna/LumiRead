import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { createClockedTest } from '../helpers/async.ts';
const { test, clock } = createClockedTest();
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import type { ContextType } from 'react';
import type { JSDOM } from 'jsdom';
import type { ReaderSettings, ThemeMode } from '../../src/types/reader';
import { installDomGlobals } from '../helpers/jsdom.ts';
import { libraryWriteQueue, settingsWriteQueue } from '../../src/utils/writeQueue';

async function resetDatabase(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('lumiread_database');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('database delete blocked'));
  });
}

type UiApi = NonNullable<
  ContextType<(typeof import('../../src/contexts/UIContext.tsx'))['UIContext']>
>;

/** 安装 jsdom 全局；返回还原函数（必须在 finally 中调用，C-43 统一装置）。 */
async function installDomEnvironment(): Promise<{ dom: JSDOM; restore: () => void }> {
  const domHandle = await installDomGlobals();
  return {
    dom: domHandle.dom,
    restore: () => domHandle.restore(),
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
  const root = trackReactRoot(createRoot(container));

  await act(async () => {
    root.render(React.createElement(UIProvider, null, React.createElement(Harness)));
    // 等待 fake-indexeddb 宏任务：getSettings resolve → 合并 pending → 首次提交
    await clock.advance(50);
  });
  await act(async () => {
    await clock.advance(30);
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

  const domHandle = await installDomGlobals();
  const dom = domHandle.dom;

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
    const root = trackReactRoot(createRoot(container));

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
      await clock.advance(50);
    });
    await act(async () => {
      await clock.advance(30);
    });

    // 加载完成后：pending 的 sepia 必须胜过库中预存的 dark
    assert.equal(ui.settings.theme, 'sepia');

    // 行为回归保护：切换结果最终持久化到 IndexedDB
    // C-26：持久化改为 250ms 防抖，轮询窗口放大到约 1.6s（20 次 × 20ms 会紧贴防抖边界）。
    let persistedTheme: string | undefined;
    for (let i = 0; i < 80; i++) {
      persistedTheme = (await StorageService.getSettings()).theme;
      if (persistedTheme === 'sepia') break;
      await clock.advance(20);
    }
    assert.equal(persistedTheme, 'sepia', 'cycleTheme 的结果必须被 saveSettings 持久化');

    await act(async () => {
      root.unmount();
    });
  } finally {
    domHandle.restore();
  }
});

test('isEqualSettings 防剧透目录切换必须触发设置持久化', async () => {
  const { isEqualSettings } = await import('../../src/contexts/UIContext.tsx');
  const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
  assert.equal(
    isEqualSettings(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, spoilerFreeToc: true }),
    false,
  );
  assert.equal(
    isEqualSettings(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, spoilerFreeToc: undefined }),
    true,
  );
});

test('isEqualSettings 逐字段判等：等值、键顺序无关、单字段变化', async () => {
  const { isEqualSettings } = await import('../../src/contexts/UIContext.tsx');
  const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');

  assert.equal(isEqualSettings(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS }), true);

  // 显式构造、键顺序与 DEFAULT_SETTINGS 不同，内容相同 → 必须判等。
  const reordered: ReaderSettings = {
    readingSpeedCpm: DEFAULT_SETTINGS.readingSpeedCpm,
    ttsPitch: DEFAULT_SETTINGS.ttsPitch,
    ttsRate: DEFAULT_SETTINGS.ttsRate,
    mermaidLook: DEFAULT_SETTINGS.mermaidLook,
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
    isEqualSettings(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, txtHeuristicUnwrap: false }),
    false,
    'TXT 伪断行开关变化必须触发持久化',
  );
  assert.equal(
    isEqualSettings(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, cjkCornerQuotes: true }),
    false,
    '直角引号开关变化必须触发持久化',
  );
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
      await clock.advance(120);
    });
    assert.equal(saveCalls.length, 0, '250ms 防抖窗口未到前一次都不应落库');

    await actWrap(async () => {
      await clock.advance(450);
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

test('ReaderSettings 等待自己的在途写入，但不被 libraryWriteQueue 阻塞', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const env = await installDomEnvironment();
  const originalSaveSettings = StorageService.saveSettings;
  const saved: ReaderSettings[] = [];
  StorageService.saveSettings = async settings => {
    saved.push(settings);
    await originalSaveSettings(settings);
  };
  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  const blocker = settingsWriteQueue.run(() => gate);
  let releaseLibrary!: () => void;
  const libraryGate = new Promise<void>(resolve => {
    releaseLibrary = resolve;
  });
  const libraryBlocker = libraryWriteQueue.run(() => libraryGate);
  let harness: Awaited<ReturnType<typeof renderUiProvider>> | null = null;
  try {
    harness = await renderUiProvider(env.dom);
    await actWrap(async () => {
      harness!.api().updateSettings({ fontSize: 23 });
    });
    await clock.advance(300);
    assert.equal(saved.length, 0, '设置不得绕过在途写入直接落库');
    release();
    await settingsWriteQueue.flush();
    assert.equal(
      (await StorageService.getSettings()).fontSize,
      23,
      '书库任务仍未释放，设置应已提交',
    );
  } finally {
    release();
    releaseLibrary();
    await Promise.all([blocker, libraryBlocker]);
    if (harness) await harness.unmount();
    await settingsWriteQueue.flush();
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
      await clock.advance(80);
    });

    let persisted = await StorageService.getSettings();
    for (let i = 0; i < 4 && persisted.fontSize !== 21; i++) {
      await clock.advance(20);
      persisted = await StorageService.getSettings();
    }
    assert.equal(persisted.fontSize, 21, 'pagehide flush 必须立即持久化最后一次改动');
  } finally {
    if (harness) await harness.unmount();
    env.restore();
  }
});

test('ReaderSettings 在途 B→C→B 写入中旧 B 确认不能清空最后一次 B 的卸载暂存', async () => {
  await resetDatabase();
  const { StorageService } = await import('../../src/services/storage.ts');
  const env = await installDomEnvironment();
  const originalSaveSettings = StorageService.saveSettings;
  let releaseQueue!: () => void;
  let releaseFinal!: () => void;
  let signalFinalStarted!: () => void;
  const queueGate = new Promise<void>(resolve => {
    releaseQueue = resolve;
  });
  const finalGate = new Promise<void>(resolve => {
    releaseFinal = resolve;
  });
  const finalStarted = new Promise<void>(resolve => {
    signalFinalStarted = resolve;
  });
  let calls = 0;
  StorageService.saveSettings = async snapshot => {
    if (++calls === 3) {
      signalFinalStarted();
      await finalGate;
    }
    await originalSaveSettings(snapshot);
  };
  const blocker = settingsWriteQueue.run(() => queueGate);
  let harness: Awaited<ReturnType<typeof renderUiProvider>> | null = null;
  try {
    harness = await renderUiProvider(env.dom);
    for (const fontSize of [21, 28, 21]) {
      await actWrap(async () => {
        harness!.api().updateSettings({ fontSize });
      });
      env.dom.window.dispatchEvent(new env.dom.window.Event('pagehide'));
    }
    releaseQueue();
    await finalStarted;
    assert.equal((await StorageService.getSettings()).fontSize, 28, '最后一笔 B 尚未落库');
    const staged = env.dom.window.localStorage.getItem('lumiread:pending-settings');
    assert.ok(staged, '旧 B 虽与最终快照等值，但中间 C 仍会覆盖它，必须保留兜底');
    assert.equal(JSON.parse(staged).fontSize, 21);
    releaseFinal();
    await settingsWriteQueue.flush();
    assert.equal((await StorageService.getSettings()).fontSize, 21);
    assert.equal(env.dom.window.localStorage.getItem('lumiread:pending-settings'), null);
  } finally {
    if (harness) await harness.unmount();
    releaseQueue();
    releaseFinal();
    await blocker;
    await settingsWriteQueue.flush();
    StorageService.saveSettings = originalSaveSettings;
    env.restore();
  }
});

test('ReaderSettings 加载前再次关闭合并已有暂存与本次改动，卸载不清空暂存', async () => {
  await resetDatabase();
  const { StorageService, DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
  const env = await installDomEnvironment();
  const originalGetSettingsResult = StorageService.getSettingsResult;
  let finishLoad!: (value: Awaited<ReturnType<typeof originalGetSettingsResult>>) => void;
  StorageService.getSettingsResult = () =>
    new Promise(resolve => {
      finishLoad = resolve;
    });
  env.dom.window.localStorage.setItem(
    'lumiread:pending-settings',
    JSON.stringify({ fontSize: 28 }),
  );
  let harness: Awaited<ReturnType<typeof renderUiProvider>> | null = null;
  try {
    harness = await renderUiProvider(env.dom);
    await actWrap(async () => {
      harness!.api().updateSettings({ theme: 'dark' });
      env.dom.window.dispatchEvent(new env.dom.window.Event('beforeunload'));
    });
    await harness.unmount();
    harness = null;
    assert.deepEqual(
      JSON.parse(env.dom.window.localStorage.getItem('lumiread:pending-settings')!),
      { fontSize: 28, theme: 'dark' },
    );
  } finally {
    if (harness) await harness.unmount();
    finishLoad({ status: 'empty', settings: DEFAULT_SETTINGS });
    StorageService.getSettingsResult = originalGetSettingsResult;
    env.restore();
  }
});

for (const action of ['updateSettings', 'resetSettings', 'cycleTheme'] as const) {
  test(`ReaderSettings ${action} 后同一事件立即关闭也同步暂存最新值`, async () => {
    await resetDatabase();
    const { StorageService, DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
    const initial = { ...DEFAULT_SETTINGS, fontSize: 24, theme: 'forest' as const };
    await StorageService.saveSettings(initial);
    const env = await installDomEnvironment();
    let harness: Awaited<ReturnType<typeof renderUiProvider>> | null = null;
    try {
      harness = await renderUiProvider(env.dom);
      await actWrap(async () => {
        const api = harness!.api();
        if (action === 'updateSettings') api.updateSettings({ fontSize: 28 });
        else api[action]();
        env.dom.window.dispatchEvent(new env.dom.window.Event('beforeunload'));
        const staged = env.dom.window.localStorage.getItem('lumiread:pending-settings');
        assert.ok(staged, 'React 提交前就必须同步暂存事件处理函数中的最新值');
        const expected =
          action === 'resetSettings'
            ? DEFAULT_SETTINGS
            : { ...initial, ...(action === 'cycleTheme' ? { theme: 'amber' } : { fontSize: 28 }) };
        assert.deepEqual(JSON.parse(staged), expected);
      });
    } finally {
      if (harness) await harness.unmount();
      await settingsWriteQueue.flush();
      env.restore();
    }
  });
}

for (const eventName of ['beforeunload', 'pagehide', 'unmount']) {
  test(`ReaderSettings ${eventName} 同步暂存在途设置，重启合并且成功落库后清理`, async () => {
    await resetDatabase();
    const { StorageService, DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
    await StorageService.saveSettings({ ...DEFAULT_SETTINGS, fontFamily: 'serif' });
    const env = await installDomEnvironment();
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const blocker = settingsWriteQueue.run(() => gate);
    let harness: Awaited<ReturnType<typeof renderUiProvider>> | null = null;
    try {
      harness = await renderUiProvider(env.dom);
      await actWrap(async () => {
        harness!.api().updateSettings({ fontSize: 21, theme: 'dark' });
      });
      // 防抖已触发，写入仍被前一项阻塞；关窗口仍必须保住这一快照。
      if (eventName === 'unmount') {
        await harness.unmount();
        harness = null;
      } else {
        await clock.advance(300);
        env.dom.window.dispatchEvent(new env.dom.window.Event(eventName));
      }
      const staged = env.dom.window.localStorage.getItem('lumiread:pending-settings');
      assert.ok(staged, '卸载事件返回前必须同步保存待冲刷设置');
      assert.equal(JSON.parse(staged).fontSize, 21);
      assert.equal((await StorageService.getSettings()).fontSize, 18, '在途写入尚未落库');
      if (harness) await harness.unmount();

      harness = await renderUiProvider(env.dom, api => api.updateSettings({ theme: 'forest' }));
      assert.equal(harness.api().settings.fontSize, 21, '恢复上次卸载暂存的字号');
      assert.equal(harness.api().settings.fontFamily, 'serif', '保留库中已有设置');
      assert.equal(harness.api().settings.theme, 'forest', '本次启动的改动优先于暂存设置');
      assert.ok(
        env.dom.window.localStorage.getItem('lumiread:pending-settings'),
        '写库成功前不得清理恢复快照',
      );
      release();
      await clock.advance(300);
      await settingsWriteQueue.flush();
      assert.equal((await StorageService.getSettings()).fontSize, 21);
      assert.equal((await StorageService.getSettings()).theme, 'forest');
      assert.equal(env.dom.window.localStorage.getItem('lumiread:pending-settings'), null);
    } finally {
      if (harness) await harness.unmount();
      release();
      await blocker;
      await settingsWriteQueue.flush();
      env.restore();
    }
  });
}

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
    const staged = JSON.stringify({ fontSize: 28 });
    env.dom.window.localStorage.setItem('lumiread:pending-settings', staged);
    harness = await renderUiProvider(env.dom);

    assert.deepEqual(
      toasts,
      ['设置读取失败，本次修改可能不会保存'],
      '读取失败必须给出用户可见提示',
    );
    assert.deepEqual(
      harness.api().settings,
      DEFAULT_SETTINGS,
      '读取失败时不得把默认值冒充为“库中已读取”的设置',
    );

    // error 状态下用户仍可调整（内存生效），但不得写库覆盖未知的库中设置。
    await actWrap(async () => {
      harness!.api().updateSettings({ theme: 'dark' });
      await clock.advance(400);
    });
    assert.equal(harness.api().settings.theme, 'dark', 'error 状态下内存修改仍应应用');
    assert.equal(saveCalls.length, 0, 'error 状态下本次会话不得把设置写回 IndexedDB');
    env.dom.window.dispatchEvent(new env.dom.window.Event('beforeunload'));
    assert.equal(
      env.dom.window.localStorage.getItem('lumiread:pending-settings'),
      staged,
      '读取失败时保留上次暂存，不用当前默认值覆盖',
    );
  } finally {
    unsubscribeToast();
    StorageService.getSettingsResult = originalGetSettingsResult;
    StorageService.saveSettings = originalSaveSettings;
    if (harness) await harness.unmount();
    env.restore();
  }
});
