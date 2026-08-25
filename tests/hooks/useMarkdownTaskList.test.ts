import test from 'node:test';
import assert from 'node:assert/strict';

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

async function renderTaskListHarness(initialResetKey: string): Promise<{
  container: HTMLElement;
  api: TaskListApi;
  reRenderContent: () => Promise<void>;
  switchResetKey: (key: string) => Promise<void>;
  cleanup: () => Promise<void>;
}> {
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
    requestAnimationFrame: (globalThis as { requestAnimationFrame?: unknown })
      .requestAnimationFrame,
    cancelAnimationFrame: (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame,
  };
  (globalThis as { window: unknown }).window = dom.window;
  (globalThis as { document: unknown }).document = dom.window.document;
  (globalThis as { HTMLElement: unknown }).HTMLElement = dom.window.HTMLElement;
  (globalThis as { Node?: unknown }).Node = dom.window.Node;
  (globalThis as { MutationObserver?: unknown }).MutationObserver = dom.window.MutationObserver;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT: unknown }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 1;
  (globalThis as { cancelAnimationFrame: unknown }).cancelAnimationFrame = () => {};

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { useMarkdownTaskList } = await import('../../src/hooks/useMarkdownTaskList.ts');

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

  return {
    container,
    api: api as unknown as TaskListApi,
    reRenderContent: async () => {
      await act(async () => {
        bumpRenderKey!(k => k + 1);
      });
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

/** 以真实 change 事件驱动 handleTaskChange（模拟调用方的事件委托绑定）。 */
function dispatchTaskChange(harness: { container: HTMLElement; api: TaskListApi }, index: number) {
  const checkbox =
    harness.container.querySelectorAll<HTMLInputElement>('.task-list-checkbox')[index]!;
  checkbox.addEventListener('change', harness.api.handleTaskChange);
  checkbox.dispatchEvent(new (checkbox.ownerDocument!.defaultView ?? window).Event('change'));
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
    dispatchTaskChange(harness, 0);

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
    dispatchTaskChange(harness, 0);
    assert.equal(firstContent.classList.contains('line-through'), true, 'sanity：勾选后有删除线');

    firstCheckbox.checked = false;
    dispatchTaskChange(harness, 0);
    assert.equal(firstContent.classList.contains('line-through'), false, '取消勾选必须移除删除线');
    assert.equal(firstContent.classList.contains('opacity-60'), false, '取消勾选必须移除淡化样式');
  } finally {
    await harness.cleanup();
  }
});

test('useMarkdownTaskList 非 task-list-checkbox 的 change 事件被忽略', async () => {
  const harness = await renderTaskListHarness('task-book-3');
  try {
    const plainCheckbox = harness.container.querySelector<HTMLInputElement>('.plain-checkbox')!;
    plainCheckbox.addEventListener('change', harness.api.handleTaskChange);

    plainCheckbox.checked = true;
    plainCheckbox.dispatchEvent(
      new (plainCheckbox.ownerDocument!.defaultView ?? window).Event('change'),
    );

    // 无异常且无副作用：restore 后普通 checkbox 状态不受管理
    harness.api.restoreTaskState();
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
    dispatchTaskChange(harness, 0);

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
    dispatchTaskChange(harness, 0);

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
