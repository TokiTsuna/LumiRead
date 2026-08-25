import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { ContextType } from 'react';
import type { ThemeMode } from '../../src/types/reader';

async function resetDatabase(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('lumiread_database');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('database delete blocked'));
  });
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
  (globalThis as { IS_REACT_ACT_ENVIRONMENT: unknown }).IS_REACT_ACT_ENVIRONMENT = true;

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
    let persistedTheme: string | undefined;
    for (let i = 0; i < 20; i++) {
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
