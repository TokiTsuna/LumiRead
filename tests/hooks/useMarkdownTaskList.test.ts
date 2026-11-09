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

async function renderTaskListHarness(initialResetKey: string): Promise<{
  container: HTMLElement;
  api: TaskListApi;
  reRenderContent: () => Promise<void>;
  switchResetKey: (key: string) => Promise<void>;
  cleanup: () => Promise<void>;
}> {
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);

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
    return React.createElement('div', {
      key: renderKey,
      ref: contentRef,
      dangerouslySetInnerHTML: { __html: TASK_LIST_HTML },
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
  const bindDelegatedChangeListener = (): void => {
    const contentRoot = container.firstElementChild as HTMLElement | null;
    if (!contentRoot || !api) return;
    contentRoot.addEventListener('change', api.handleTaskChange);
  };
  bindDelegatedChangeListener();

  return {
    container,
    api: api as unknown as TaskListApi,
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
      // 允许 resetKey 清理 effect 跑完
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
      });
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

test('useMarkdownTaskList resetKey 变化后旧任务状态被清空', async () => {
  const harness = await renderTaskListHarness('task-book-5');
  try {
    const firstCheckbox =
      harness.container.querySelectorAll<HTMLInputElement>('.task-list-checkbox')[0]!;
    firstCheckbox.checked = true;
    dispatchBubblingChange(firstCheckbox);

    // 切书：resetKey 变化触发状态清空
    await harness.switchResetKey('task-book-5-next');

    // 重渲染后 restore：旧书的勾选状态不应复活
    await harness.reRenderContent();
    harness.api.restoreTaskState();
    const freshFirst =
      harness.container.querySelectorAll<HTMLInputElement>('.task-list-checkbox')[0]!;
    const freshFirstContent = harness.container.querySelector<HTMLElement>(
      '.task-list-item .task-content',
    )!;
    assert.equal(freshFirst.checked, false, '切书后旧勾选状态必须被清空');
    assert.equal(freshFirstContent.classList.contains('line-through'), false);
  } finally {
    await harness.cleanup();
  }
});
