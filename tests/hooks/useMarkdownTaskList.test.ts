import test from 'node:test';
import assert from 'node:assert/strict';

import { JSDOM } from 'jsdom';
import React from 'react';

import { useMarkdownTaskList } from '../../src/hooks/useMarkdownTaskList';

/** Task-list DOM exactly as emitted by the markdownParser task-list renderer. */
const TASK_LIST_HTML = `
  <ul>
    <li class="task-list-item">
      <input type="checkbox" class="task-list-checkbox" />
      <div class="task-content">任务一：阅读第一章</div>
    </li>
    <li class="task-list-item">
      <input type="checkbox" class="task-list-checkbox" />
      <div class="task-content">任务二：整理笔记</div>
    </li>
  </ul>
  <input type="checkbox" class="plain-checkbox" />
`;

interface TaskListApi {
  restoreTaskState(): void;
  handleTaskChange(e: Event): void;
}

interface TaskStateSnapshot {
  checked: boolean[];
  contentClasses: string[];
}

/**
 * C-58：与生产委托一致地记录所有任务 checkbox 的勾选态与 .task-content 的
 * class 快照。任何非任务 change 都不得改动其中任何一项。
 */
function snapshotTaskState(container: HTMLElement): TaskStateSnapshot {
  const checkboxes = Array.from(
    container.querySelectorAll<HTMLInputElement>('.task-list-checkbox'),
  );
  const contents = Array.from(
    container.querySelectorAll<HTMLElement>('.task-list-item .task-content'),
  );
  return {
    checked: checkboxes.map(cb => cb.checked),
    contentClasses: contents.map(el => el.className),
  };
}

async function renderTaskListHarness(
  initialResetKey: string,
  options: { storage?: Storage; restoreInLayout?: boolean; html?: string } = {},
): Promise<{
  container: HTMLElement;
  storage: Storage;
  api: TaskListApi;
  reRenderContent: () => Promise<void>;
  switchResetKey: (key: string) => Promise<void>;
  cleanup: () => Promise<void>;
}> {
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`, {
    url: 'https://lumiread.test',
  });
  if (options.storage)
    Object.defineProperty(dom.window, 'localStorage', { value: options.storage });

  const previousGlobals = {
    window: (globalThis as { window?: unknown }).window,
    document: (globalThis as { document?: unknown }).document,
    HTMLElement: (globalThis as { HTMLElement?: unknown }).HTMLElement,
    Node: (globalThis as { Node?: unknown }).Node,
    MutationObserver: (globalThis as { MutationObserver?: unknown }).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown })
      .IS_REACT_ACT_ENVIRONMENT,
    requestAnimationFrame: (globalThis as { requestAnimationFrame?: unknown })
      .requestAnimationFrame,
    cancelAnimationFrame: (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame,
  };
  (globalThis as { window: unknown }).window = dom.window;
  (globalThis as { document: unknown }).document = dom.window.document;
  (globalThis as { HTMLElement: unknown }).HTMLElement = dom.window.HTMLElement;
  (globalThis as { Node?: unknown }).Node = dom.window.Node;
  (globalThis as { MutationObserver?: unknown }).MutationObserver = dom.window.MutationObserver;
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 1;
  (globalThis as { cancelAnimationFrame: unknown }).cancelAnimationFrame = () => {};

  // react-dom 在模块加载时缓存 DOM 事件能力探测（isInputEventSupported）；顶层静态
  // import 会在测试注册阶段（尚无 window/document）执行，导致整个进程退回旧版
  // onChange polyfill，后续测试文件的 input 事件不再更新 React 状态（P9 C-18/C-46）。
  // 必须等 JSDOM 全局安装完成后再动态导入。
  const { createRoot } = await import('react-dom/client');

  const { act } = React;

  let api: TaskListApi | null = null;
  let bumpRenderKey: ((updater: (k: number) => number) => void) | null = null;
  let setResetKeyState: ((k: string) => void) | null = null;
  const Harness = ({ resetKey }: { resetKey: string }) => {
    const contentRef = React.useRef<HTMLElement | null>(null);
    const [renderKey, setRenderKey] = React.useState(0);
    bumpRenderKey = setRenderKey;
    api = useMarkdownTaskList({ contentRef, resetKey });
    const { restoreTaskState } = api;
    React.useLayoutEffect(() => {
      if (options.restoreInLayout) restoreTaskState();
    }, [restoreTaskState]);
    return React.createElement('div', {
      key: renderKey,
      ref: contentRef,
      dangerouslySetInnerHTML: { __html: options.html ?? TASK_LIST_HTML },
    });
  };

  const WrappingHarness = () => {
    const [resetKey, setResetKey] = React.useState(initialResetKey);
    setResetKeyState = setResetKey;
    return React.createElement(Harness, { resetKey });
  };

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(WrappingHarness));
  });

  /**
   * 生产路径由 useMarkdownContentEvents 在内容容器上委托一次 change 监听；
   * 这里同样只在内容根节点绑定一次（内容重渲染后重新绑定到新根节点）。
   */
  let delegatedRoot: HTMLElement | null = null;
  let delegatedHandler: ((event: Event) => void) | null = null;
  const bindDelegatedChangeListener = (): void => {
    if (delegatedRoot && delegatedHandler) {
      delegatedRoot.removeEventListener('change', delegatedHandler);
    }
    const contentRoot = container.firstElementChild as HTMLElement | null;
    if (!contentRoot || !api) return;
    contentRoot.addEventListener('change', api.handleTaskChange);
    delegatedRoot = contentRoot;
    delegatedHandler = api.handleTaskChange;
  };
  bindDelegatedChangeListener();

  return {
    container,
    storage: dom.window.localStorage,
    get api() {
      return api!;
    },
    reRenderContent: async () => {
      await act(async () => {
        bumpRenderKey!(k => k + 1);
      });
      // React 重建了内容根节点：按生产委托方式重新绑定一次（旧节点已丢弃）
      bindDelegatedChangeListener();
    },
    switchResetKey: async key => {
      await act(async () => {
        setResetKeyState!(key);
      });
      bindDelegatedChangeListener();
    },
    cleanup: async () => {
      await act(async () => {
        root.unmount();
      });
      for (const [key, value] of Object.entries(previousGlobals)) {
        if (value === undefined) {
          delete (globalThis as Record<string, unknown>)[key];
        } else {
          (globalThis as Record<string, unknown>)[key] = value;
        }
      }
      dom.window.close();
    },
  };
}

/** 派发会冒泡的 change，模拟浏览器真实行为并走容器委托。 */
function dispatchBubblingChange(element: HTMLElement): void {
  const view = element.ownerDocument!.defaultView ?? window;
  element.dispatchEvent(new view.Event('change', { bubbles: true }));
}

test('useMarkdownTaskList 勾选任务记录状态并应用删除线视觉反馈', async () => {
  const harness = await renderTaskListHarness('task-book-1');
  try {
    const firstCheckbox =
      harness.container.querySelectorAll<HTMLInputElement>('.task-list-checkbox')[0]!;
    const firstContent = harness.container.querySelector<HTMLElement>(
      '.task-list-item .task-content',
    )!;

    assert.equal(firstCheckbox.checked, false, 'sanity：初始未勾选');
    assert.equal(firstContent.classList.contains('line-through'), false);

    firstCheckbox.checked = true;
    dispatchBubblingChange(firstCheckbox);

    assert.equal(firstContent.classList.contains('line-through'), true, '勾选后必须加删除线');
    assert.equal(firstContent.classList.contains('opacity-60'), true, '勾选后必须加淡化样式');
  } finally {
    await harness.cleanup();
  }
});

test('useMarkdownTaskList 取消勾选移除删除线视觉反馈', async () => {
  const harness = await renderTaskListHarness('task-book-2');
  try {
    const firstCheckbox =
      harness.container.querySelectorAll<HTMLInputElement>('.task-list-checkbox')[0]!;
    const firstContent = harness.container.querySelector<HTMLElement>(
      '.task-list-item .task-content',
    )!;

    // 勾选再取消
    firstCheckbox.checked = true;
    dispatchBubblingChange(firstCheckbox);
    assert.equal(firstContent.classList.contains('line-through'), true, 'sanity：勾选后有删除线');

    firstCheckbox.checked = false;
    dispatchBubblingChange(firstCheckbox);
    assert.equal(firstContent.classList.contains('line-through'), false, '取消勾选必须移除删除线');
    assert.equal(firstContent.classList.contains('opacity-60'), false, '取消勾选必须移除淡化样式');
  } finally {
    await harness.cleanup();
  }
});

test('useMarkdownTaskList 非 task-list-checkbox 的 change 事件对所有任务状态零副作用', async () => {
  const harness = await renderTaskListHarness('task-book-3');
  try {
    // 让第一个任务处于已勾选态，才能区分“误清空/误改”与初始未勾选态。
    const taskCheckboxes = Array.from(
      harness.container.querySelectorAll<HTMLInputElement>('.task-list-checkbox'),
    );
    taskCheckboxes[0]!.checked = true;
    dispatchBubblingChange(taskCheckboxes[0]!);

    const before = snapshotTaskState(harness.container);
    assert.deepEqual(before.checked, [true, false], 'sanity：快照反映第一个任务已勾选');
    assert.match(before.contentClasses[0] ?? '', /line-through/, 'sanity：快照含删除线');

    const plainCheckbox = harness.container.querySelector<HTMLInputElement>('.plain-checkbox')!;
    plainCheckbox.checked = true;
    dispatchBubblingChange(plainCheckbox);

    assert.deepEqual(
      snapshotTaskState(harness.container),
      before,
      '普通 checkbox 的 change 不得改动任何任务勾选态或 .task-content 视觉',
    );

    harness.api.restoreTaskState();
    assert.deepEqual(
      snapshotTaskState(harness.container),
      before,
      'restoreTaskState 也不得被普通 checkbox 的 change 影响',
    );
    assert.equal(plainCheckbox.checked, true, '普通 checkbox 状态不受 hook 管理/影响');
  } finally {
    await harness.cleanup();
  }
});

test('useMarkdownTaskList 内容重渲染后 restoreTaskState 恢复勾选与视觉反馈', async () => {
  const harness = await renderTaskListHarness('task-book-4');
  try {
    const firstCheckbox =
      harness.container.querySelectorAll<HTMLInputElement>('.task-list-checkbox')[0]!;
    firstCheckbox.checked = true;
    dispatchBubblingChange(firstCheckbox);

    // 模拟内容重渲染：React 重建 DOM 子树，checkbox 全部回到初始未勾选态
    await harness.reRenderContent();
    const freshFirst =
      harness.container.querySelectorAll<HTMLInputElement>('.task-list-checkbox')[0]!;
    const freshFirstContent = harness.container.querySelector<HTMLElement>(
      '.task-list-item .task-content',
    )!;
    assert.notEqual(freshFirst, firstCheckbox, 'sanity：重渲染后是新 DOM 节点');
    assert.equal(freshFirst.checked, false, 'sanity：重渲染后勾选状态丢失');

    // restore 必须按 DOM 序恢复第一个 checkbox 的勾选与视觉反馈
    harness.api.restoreTaskState();
    assert.equal(freshFirst.checked, true, 'restore 必须恢复勾选状态');
    assert.equal(
      freshFirstContent.classList.contains('line-through'),
      true,
      'restore 必须恢复删除线视觉反馈',
    );
    assert.equal(freshFirstContent.classList.contains('opacity-60'), true);

    // 第二个未勾选过，restore 后保持未勾选
    const freshSecond =
      harness.container.querySelectorAll<HTMLInputElement>('.task-list-checkbox')[1]!;
    const freshSecondContent = harness.container.querySelectorAll<HTMLElement>(
      '.task-list-item .task-content',
    )[1]!;
    assert.equal(freshSecond.checked, false, '未操作过的任务保持未勾选');
    assert.equal(freshSecondContent.classList.contains('line-through'), false);
  } finally {
    await harness.cleanup();
  }
});

test('useMarkdownTaskList 按 BookId 隔离任务勾选，切书返回时在布局恢复阶段保留全部状态', async () => {
  const harness = await renderTaskListHarness('task-book-5', { restoreInLayout: true });
  try {
    const firstCheckbox =
      harness.container.querySelectorAll<HTMLInputElement>('.task-list-checkbox')[0]!;
    firstCheckbox.checked = true;
    dispatchBubblingChange(firstCheckbox);

    await harness.switchResetKey('task-book-5-next');
    assert.deepEqual(snapshotTaskState(harness.container).checked, [false, false]);
    const secondCheckbox =
      harness.container.querySelectorAll<HTMLInputElement>('.task-list-checkbox')[1]!;
    secondCheckbox.checked = true;
    dispatchBubblingChange(secondCheckbox);

    await harness.switchResetKey('task-book-5');
    assert.deepEqual(snapshotTaskState(harness.container).checked, [true, false]);
    assert.match(snapshotTaskState(harness.container).contentClasses[0]!, /line-through/);
    await harness.switchResetKey('task-book-5-next');
    assert.deepEqual(snapshotTaskState(harness.container).checked, [false, true]);
  } finally {
    await harness.cleanup();
  }
});

test('useMarkdownTaskList 重新打开 BookId 从 localStorage 恢复勾选与取消勾选', async () => {
  const html = TASK_LIST_HTML.replaceAll(
    'class="task-list-checkbox"',
    'class="task-list-checkbox" checked',
  );
  const first = await renderTaskListHarness('task-reopen', { html });
  const storage = first.storage;
  try {
    const checkboxes = first.container.querySelectorAll<HTMLInputElement>('.task-list-checkbox');
    checkboxes[0]!.checked = true;
    dispatchBubblingChange(checkboxes[0]!);
    checkboxes[1]!.checked = true;
    dispatchBubblingChange(checkboxes[1]!);
    checkboxes[1]!.checked = false;
    dispatchBubblingChange(checkboxes[1]!);
    assert.notEqual(storage.getItem('lumiread:tasks:task-reopen'), null);
  } finally {
    await first.cleanup();
  }

  const reopened = await renderTaskListHarness('task-reopen', {
    storage,
    html,
    restoreInLayout: true,
  });
  try {
    assert.deepEqual(snapshotTaskState(reopened.container).checked, [true, false]);
    assert.match(snapshotTaskState(reopened.container).contentClasses[0]!, /line-through/);
    assert.doesNotMatch(snapshotTaskState(reopened.container).contentClasses[1]!, /line-through/);
  } finally {
    await reopened.cleanup();
  }
});

for (const failure of ['QuotaExceededError', 'SecurityError']) {
  test(`useMarkdownTaskList ${failure} 时仍可勾选、重建内容与切书返回`, async t => {
    t.mock.method(console, 'warn', () => {});
    const storage: Storage = {
      length: 0,
      clear: () => {},
      key: () => null,
      removeItem: () => {},
      getItem: () => {
        if (failure === 'SecurityError') throw new DOMException('Storage blocked', failure);
        return null;
      },
      setItem: () => {
        throw new DOMException('Storage unavailable', failure);
      },
    };
    const harness = await renderTaskListHarness('task-fallback', {
      storage,
      restoreInLayout: true,
    });
    try {
      const checkbox = harness.container.querySelector<HTMLInputElement>('.task-list-checkbox')!;
      checkbox.checked = true;
      dispatchBubblingChange(checkbox);
      await harness.reRenderContent();
      harness.api.restoreTaskState();
      assert.deepEqual(snapshotTaskState(harness.container).checked, [true, false]);
      await harness.switchResetKey('task-fallback-other');
      assert.deepEqual(snapshotTaskState(harness.container).checked, [false, false]);
      await harness.switchResetKey('task-fallback');
      assert.deepEqual(snapshotTaskState(harness.container).checked, [true, false]);
    } finally {
      await harness.cleanup();
    }
  });
}

for (const [description, serialized] of [
  ['损坏 JSON', '{'],
  ['非法任务索引', '[[-1,true]]'],
  ['错误状态类型', '[[0,"true"]]'],
  ['过大数据', ' '.repeat(256 * 1024 + 1)],
]) {
  test(`useMarkdownTaskList 忽略${description}，仍可保存并重新打开 BookId`, async t => {
    t.mock.method(console, 'warn', () => {});
    const storageDom = new JSDOM('', { url: 'https://lumiread.test' });
    const storage = storageDom.window.localStorage;
    storage.setItem('lumiread:tasks:task-invalid', serialized!);
    const first = await renderTaskListHarness('task-invalid', { storage, restoreInLayout: true });
    try {
      assert.deepEqual(snapshotTaskState(first.container).checked, [false, false]);
      const checkbox = first.container.querySelector<HTMLInputElement>('.task-list-checkbox')!;
      checkbox.checked = true;
      dispatchBubblingChange(checkbox);
    } finally {
      await first.cleanup();
    }
    const reopened = await renderTaskListHarness('task-invalid', {
      storage,
      restoreInLayout: true,
    });
    try {
      assert.deepEqual(snapshotTaskState(reopened.container).checked, [true, false]);
    } finally {
      await reopened.cleanup();
      storageDom.window.close();
    }
  });
}
