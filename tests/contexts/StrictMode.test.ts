import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { createClockedTest } from '../helpers/async.ts';
const { test, clock } = createClockedTest();
import 'fake-indexeddb/auto';
import { mock } from 'node:test';
import assert from 'node:assert/strict';
import type { ContextType } from 'react';
import type { ReaderSettings } from '../../src/types/reader';
import { installDomGlobals } from '../helpers/jsdom.ts';

async function resetDatabase(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('lumiread_database');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('database delete blocked'));
  });
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(res => {
    resolve = res;
  });
  return { promise, resolve };
}

/**
 * C-60：StrictMode 双挂载语义覆盖。
 *
 * 这些用例在普通（非 StrictMode）渲染下也通过；StrictMode 下 effect 会
 * mount → cleanup → mount，用来锁定生产环境（src/main.tsx 包裹 StrictMode）
 * 才暴露的双加载/双清理行为。
 */
test('C-60 StrictMode：UIProvider 两次加载按“最新一次生效”收敛，陈旧加载不得覆盖 pending 设置或重复写库', async () => {
  await resetDatabase();
  const domHandle = await installDomGlobals();
  const { StorageService, DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');

  const pendingLoads: Deferred<Awaited<ReturnType<typeof StorageService.getSettingsResult>>>[] = [];
  const getSettingsResult = mock.method(StorageService, 'getSettingsResult', () => {
    const deferred = createDeferred<Awaited<ReturnType<typeof StorageService.getSettingsResult>>>();
    pendingLoads.push(deferred);
    return deferred.promise;
  });
  const persistedSettings: ReaderSettings[] = [];
  const saveSettings = mock.method(
    StorageService,
    'saveSettings',
    async (settings: ReaderSettings) => {
      persistedSettings.push(settings);
    },
  );

  let cleanupRoot: (() => Promise<void>) | null = null;
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { UIContext, UIProvider } = await import('../../src/contexts/UIContext.tsx');

    type UiApi = NonNullable<ContextType<typeof UIContext>>;
    let ui!: UiApi;
    const Harness = () => {
      const ctx = React.useContext(UIContext)!;
      ui = ctx;
      // StrictMode 会把该 effect 跑两次；updateSettings 幂等（同一 sepia）。
      // 子 effect 先于 Provider 的加载 effect 执行，确定性地进入 pendingRef。
      React.useEffect(() => {
        ctx.updateSettings({ theme: 'sepia' });
        // 仅挂载时执行一次；依赖有意留空（StrictMode 会双调用，值幂等）。
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return React.createElement('div');
    };

    const container = domHandle.document.createElement('div');
    domHandle.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));
    cleanupRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(UIProvider, null, React.createElement(Harness)),
        ),
      );
    });

    assert.equal(pendingLoads.length, 2, 'StrictMode 双挂载必须发起两次 getSettings');

    // 后一次（仍挂载的）加载先返回 font 21；先一次（已 cleanup）加载后返回旧快照 dark。
    // 若陈旧结果未被忽略，会把 theme 覆盖回 dark、fontSize 覆盖回默认值。
    pendingLoads[1].resolve({
      status: 'ok',
      settings: { ...DEFAULT_SETTINGS, fontSize: 21 },
    });
    await act(async () => {
      await clock.advance(20);
    });
    assert.equal(ui.settings.fontSize, 21, '最新一次加载的值必须先被应用');

    pendingLoads[0].resolve({
      status: 'ok',
      settings: { ...DEFAULT_SETTINGS, theme: 'dark' },
    });
    await act(async () => {
      await clock.advance(20);
    });
    assert.equal(ui.settings.theme, 'sepia', '加载前 pending 的主题必须胜过库中旧值');
    assert.equal(ui.settings.fontSize, 21, '陈旧加载结果不得覆盖已生效设置');

    // 等待 250ms 防抖窗口：只允许一次“用户改动 + 加载基线”的补写。
    await act(async () => {
      await clock.advance(400);
    });
    assert.equal(saveSettings.mock.callCount(), 1, '设置最多只应写库一次，不得重复写');
    assert.deepEqual(persistedSettings[0], { ...DEFAULT_SETTINGS, fontSize: 21, theme: 'sepia' });
  } finally {
    if (cleanupRoot) await cleanupRoot();
    saveSettings.mock.restore();
    getSettingsResult.mock.restore();
    domHandle.restore();
  }
});

test('C-60 StrictMode：ReaderProvider 初始 effect 的模拟 cleanup 不重复书架、不误释放 Blob URL、不写进度', async () => {
  await resetDatabase();
  const domHandle = await installDomGlobals();
  const { StorageService } = await import('../../src/services/storage.ts');

  const bookId = 'strict-mode-reader-book';
  await StorageService.saveBook({
    id: bookId,
    title: 'StrictMode Book',
    format: 'markdown',
    fileSize: 10,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  });

  const getAllBooks = mock.method(StorageService, 'getAllBooks');
  const saveBook = mock.method(StorageService, 'saveBook');
  const revokeObjectURL = mock.method(URL, 'revokeObjectURL', () => {});

  let cleanupRoot: (() => Promise<void>) | null = null;
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { ReaderContext, ReaderProvider } = await import('../../src/contexts/ReaderContext.tsx');

    type ReaderApi = NonNullable<ContextType<typeof ReaderContext>>;
    let reader!: ReaderApi;
    const Harness = () => {
      reader = React.useContext(ReaderContext)!;
      return React.createElement('div');
    };

    const container = domHandle.document.createElement('div');
    domHandle.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));
    cleanupRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(ReaderProvider, null, React.createElement(Harness)),
        ),
      );
      await clock.advance(60);
    });
    await act(async () => {
      await clock.advance(40);
    });

    assert.ok(getAllBooks.mock.callCount() >= 2, 'StrictMode 双挂载必须观察到两次初始 getAllBooks');
    assert.equal(reader.books.length, 1, '双挂载后书架不得出现重复条目');
    assert.deepEqual(
      reader.books.map(book => book.id),
      [bookId],
    );
    assert.equal(revokeObjectURL.mock.callCount(), 0, '初始模拟 cleanup 不得释放任何 Blob URL');
    assert.equal(saveBook.mock.callCount(), 0, '初始模拟 cleanup 不得写入任何书籍/进度');
  } finally {
    if (cleanupRoot) await cleanupRoot();
    revokeObjectURL.mock.restore();
    saveBook.mock.restore();
    getAllBooks.mock.restore();
    domHandle.restore();
  }
});
