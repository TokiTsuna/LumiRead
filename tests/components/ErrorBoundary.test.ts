import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { ErrorBoundary } from '../../src/components/ErrorBoundary.tsx';

interface ErrorBoundaryHarness {
  dom: import('jsdom').JSDOM;
  root: ReturnType<(typeof import('react-dom/client'))['createRoot']>;
  container: HTMLElement;
  capturedConsoleErrors: unknown[][];
  boundaryLogs: () => unknown[][];
  act: typeof React.act;
  render: (node: React.ReactNode) => Promise<void>;
  click: (label: string) => Promise<void>;
  text: () => string;
  unmount: () => Promise<void>;
  restore: () => void;
}

/** Install jsdom globals + React root, and narrow console.error capture to componentDidCatch. */
async function createHarness(): Promise<ErrorBoundaryHarness> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>');

  const previousGlobals: Record<string, unknown> = {
    window: (globalThis as { window?: unknown }).window,
    document: (globalThis as { document?: unknown }).document,
    HTMLElement: (globalThis as { HTMLElement?: unknown }).HTMLElement,
    Node: (globalThis as { Node?: unknown }).Node,
    MutationObserver: (globalThis as { MutationObserver?: unknown }).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown })
      .IS_REACT_ACT_ENVIRONMENT,
  };
  (globalThis as { window?: unknown }).window = dom.window;
  (globalThis as { document?: unknown }).document = dom.window.document;
  (globalThis as { HTMLElement?: unknown }).HTMLElement = dom.window.HTMLElement;
  (globalThis as { Node?: unknown }).Node = dom.window.Node;
  (globalThis as { MutationObserver?: unknown }).MutationObserver = dom.window.MutationObserver;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const act = React.act;
  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = createRoot(container);

  const capturedConsoleErrors: unknown[][] = [];
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    capturedConsoleErrors.push(args);
  };

  const text = () => dom.window.document.body.textContent || '';

  return {
    dom,
    root,
    container,
    capturedConsoleErrors,
    // React's defaultOnCaughtError logging does NOT start with this prefix, so
    // this narrows the capture to componentDidCatch's own evidence.
    boundaryLogs: () =>
      capturedConsoleErrors.filter(args => args[0] === '[LumiRead ErrorBoundary]'),
    act,
    render: async node => {
      await act(async () => {
        root.render(node);
      });
    },
    click: async label => {
      const button = Array.from(dom.window.document.querySelectorAll('button')).find(
        candidate => candidate.textContent === label,
      );
      assert.ok(button, `button "${label}" should exist`);
      await act(async () => {
        button.click();
      });
    },
    text,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
    restore: () => {
      console.error = originalConsoleError;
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

async function safeTeardown(harness: ErrorBoundaryHarness): Promise<void> {
  try {
    await harness.unmount();
  } catch {
    // A still-failing subtree may throw on unmount in the test's own failure path.
  }
  harness.restore();
}

test('[B-53] 错误子树被重建：重试后 mountCount===2 且内部状态归零', async () => {
  const harness = await createHarness();
  try {
    let mountCount = 0;
    let allowCrash = true;

    const FlakySubtree = () => {
      // useState initializer runs exactly once per MOUNT (not per render), so this
      // counts real mount/remount cycles: 1 before the crash, 2 after retry.
      const [mountInstance] = React.useState(() => {
        mountCount += 1;
        return mountCount;
      });
      const [shouldCrash, setShouldCrash] = React.useState(false);
      const [count, setCount] = React.useState(0);
      if (shouldCrash && allowCrash) {
        throw new Error('boom');
      }
      return React.createElement(
        'div',
        null,
        React.createElement('span', null, `count:${count}`),
        React.createElement('span', null, `mount:${mountInstance}`),
        React.createElement('button', { onClick: () => setCount(previous => previous + 1) }, '+1'),
        React.createElement('button', { onClick: () => setShouldCrash(true) }, '崩溃'),
      );
    };

    await harness.render(
      React.createElement(ErrorBoundary, null, React.createElement(FlakySubtree)),
    );
    assert.equal(mountCount, 1, '首次挂载计数');

    await harness.click('+1');
    assert.ok(harness.text().includes('count:1'), '内部计数先变为 1');

    await harness.click('崩溃');
    assert.ok(harness.text().includes('界面加载出错了'), '默认 fallback 必须可见');
    assert.ok(harness.text().includes('重试'), '重试按钮必须可见');
    assert.ok(harness.text().includes('重新加载'), '重新加载按钮必须可见');

    allowCrash = false;
    await harness.click('重试');
    assert.ok(harness.text().includes('count:0'), '重挂载后内部状态必须归零');
    assert.ok(harness.text().includes('mount:2'), '重试后的子树必须是第二次挂载实例');
    assert.equal(mountCount, 2, '错误子树必须被卸载并重新挂载，而不是只切换 fallback');
  } finally {
    await safeTeardown(harness);
  }
});

test('[B-53] resetKey 变化清除已捕获错误；resetKey 未变不清除', async () => {
  const harness = await createHarness();
  try {
    let shouldThrow = true;
    const Child = () => {
      if (shouldThrow) {
        throw new Error('reset-key-boom');
      }
      return React.createElement('div', null, '正常内容');
    };
    const renderBoundary = (resetKey: string) =>
      React.createElement(ErrorBoundary, {
        resetKey,
        children: React.createElement(Child),
      });

    await harness.render(renderBoundary('k1'));
    assert.ok(harness.text().includes('界面加载出错了'));

    // Same resetKey: a parent re-render must NOT clear the captured error.
    await harness.render(renderBoundary('k1'));
    assert.ok(harness.text().includes('界面加载出错了'), 'resetKey 未变时不得清除错误');

    // resetKey changed: the captured error is cleared and the fixed subtree renders.
    shouldThrow = false;
    await harness.render(renderBoundary('k2'));
    assert.ok(harness.text().includes('正常内容'), 'resetKey 变化必须清除错误并恢复子树');
  } finally {
    await safeTeardown(harness);
  }
});

test('[B-53] 函数式 fallback 收到 (error, reset)：点击 reset 恢复', async () => {
  const harness = await createHarness();
  try {
    let shouldThrow = true;
    let onErrorError: Error | null = null;
    let fallbackError: Error | null = null;

    const Child = () => {
      if (shouldThrow) {
        throw new Error('fallback-boom');
      }
      return React.createElement('div', null, '子内容已恢复');
    };

    const fallback = (error: Error, reset: () => void) => {
      fallbackError = error;
      return React.createElement(
        'div',
        null,
        React.createElement('span', null, `错误:${error.message}`),
        React.createElement('button', { onClick: reset }, '恢复'),
      );
    };

    await harness.render(
      React.createElement(ErrorBoundary, {
        fallback,
        onError: (error: Error) => {
          onErrorError = error;
        },
        children: React.createElement(Child),
      }),
    );

    assert.ok(harness.text().includes('错误:fallback-boom'), '函数式 fallback 必须收到 error');
    assert.ok((fallbackError as Error | null) instanceof Error, 'fallback 参数必须是 Error');
    assert.equal(fallbackError, onErrorError, 'fallback 与 onError 必须收到同一个 Error 实例');

    shouldThrow = false;
    await harness.click('恢复');
    assert.ok(harness.text().includes('子内容已恢复'), '函数式 fallback 的 reset 必须清除错误');
  } finally {
    await safeTeardown(harness);
  }
});

test("[B-53] onError 收到 error 与 errorInfo；日志收窄到 '[LumiRead ErrorBoundary]' 前缀", async () => {
  const harness = await createHarness();
  try {
    const thrown = new Error('log-boom');
    const onErrorCalls: Array<{ error: Error; info: React.ErrorInfo }> = [];

    const Child = () => {
      throw thrown;
    };

    await harness.render(
      React.createElement(ErrorBoundary, {
        onError: (error: Error, info: React.ErrorInfo) => {
          onErrorCalls.push({ error, info });
        },
        children: React.createElement(Child),
      }),
    );

    assert.equal(onErrorCalls.length, 1, 'onError 必须恰好调用一次');
    assert.equal(onErrorCalls[0].error, thrown);
    const errorInfo = onErrorCalls[0].info;
    assert.equal(typeof errorInfo.componentStack, 'string');
    assert.ok((errorInfo.componentStack ?? '').length > 0, 'errorInfo 必须带 componentStack');

    // Narrowed capture: only componentDidCatch's own prefixed log counts. React's
    // defaultOnCaughtError logs are captured too but are filtered out here — this
    // is why the old `capturedErrors.length > 0` assertion was vacuous.
    const boundaryLogs = harness.boundaryLogs();
    assert.equal(
      boundaryLogs.length,
      1,
      "componentDidCatch 必须以 '[LumiRead ErrorBoundary]' 前缀记录一次",
    );
    assert.equal(boundaryLogs[0][1], thrown);
    assert.equal(
      (boundaryLogs[0][2] as React.ErrorInfo | undefined)?.componentStack,
      errorInfo.componentStack,
    );
    assert.ok(
      harness.capturedConsoleErrors.length > boundaryLogs.length,
      'React 自身的错误日志也被捕获，因此只能按前缀收窄',
    );
  } finally {
    await safeTeardown(harness);
  }
});
