import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomGlobals, cleanupDomEnvironments } from './jsdom.ts';
import { renderHookWithAct } from './renderHook.ts';
import { trackReactRoot } from './jsdomHarness.ts';

test('DOM 装置精确恢复访问器、缺失属性、窗口覆盖和原型补丁，并关闭窗口', async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const host = {};
  Object.defineProperty(host, 'value', { get: () => 7, configurable: true });
  const descriptor = Object.getOwnPropertyDescriptor(host, 'value');
  const alertCalls: unknown[] = [];
  const env = await installDomGlobals({
    globals: [
      'window',
      'document',
      'Element',
      'Range',
      'KeyboardEvent',
      'MouseEvent',
      'localStorage',
    ],
    overrides: { alert: (message: unknown) => alertCalls.push(message) },
  });
  const prototype = env.window.Range.prototype;
  try {
    assert.equal(globalThis.Range, env.window.Range);
    assert.equal(globalThis.Element, env.window.Element);
    assert.equal(globalThis.KeyboardEvent, env.window.KeyboardEvent);
    assert.equal(globalThis.MouseEvent, env.window.MouseEvent);
    env.window.alert('message');
    assert.deepEqual(alertCalls, ['message']);
    env.patch(host, { value: 9, added: true });
    env.patch(prototype, { testOnlyMeasure: () => 1 });
    Reflect.set(globalThis, '__lumireadTestOnlyGlobal', true);
    assert.equal(Reflect.get(host, 'value'), 9);
  } finally {
    env.restore();
  }
  assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, 'window'), before);
  assert.deepEqual(Object.getOwnPropertyDescriptor(host, 'value'), descriptor);
  assert.equal(Object.hasOwn(host, 'added'), false);
  assert.equal(Object.hasOwn(prototype, 'testOnlyMeasure'), false);
  assert.equal(Object.hasOwn(globalThis, '__lumireadTestOnlyGlobal'), false);
  assert.equal(env.window.document, undefined);
  env.restore();
});

test('DOM 装置按需清理全局，并将注入的 localStorage 同步到 window 和全局', async () => {
  const outer = await installDomGlobals();
  const storage = outer.window.localStorage;
  const originalElement = Object.getOwnPropertyDescriptor(globalThis, 'Element');
  try {
    const inner = await installDomGlobals({
      clearGlobals: ['Element'],
      overrides: { localStorage: storage },
    });
    try {
      assert.equal(Object.hasOwn(globalThis, 'Element'), false);
      assert.equal(inner.window.localStorage, storage);
      assert.equal(globalThis.localStorage, storage);
      inner.window.localStorage.setItem('shared-fixture', 'preserved');
    } finally {
      inner.restore();
    }
    assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, 'Element'), originalElement);
    assert.equal(storage.getItem('shared-fixture'), 'preserved');
  } finally {
    outer.restore();
  }
});

test('renderHookWithAct 更新真实 hook 状态、重渲染参数，并在收尾时卸载 effect 和窗口', async () => {
  const React = await import('react');
  let cleanups = 0;
  const hook = await renderHookWithAct(
    (multiplier: number) => {
      const [count, setCount] = React.useState(1);
      React.useEffect(
        () => () => {
          cleanups++;
        },
        [],
      );
      return { value: count * multiplier, increment: () => setCount(count => count + 1) };
    },
    { initialProps: 2 },
  );
  try {
    assert.equal(hook.result.current.value, 2);
    await hook.act(() => hook.result.current.increment());
    assert.equal(hook.result.current.value, 4);
    await hook.rerender(3);
    assert.equal(hook.result.current.value, 6);
    await hook.unmount();
    assert.equal(cleanups, 1);
    assert.equal(hook.harness.window.document, undefined);
  } finally {
    await hook.close();
  }
});

test('DOM 收尾在调用方提前退出时关闭剩余的 hook root 与窗口', async () => {
  const hook = await renderHookWithAct(() => 'mounted');
  try {
    assert.equal(hook.result.current, 'mounted');
  } finally {
    await cleanupDomEnvironments();
  }
  assert.equal(hook.harness.window.document, undefined);
});

test('DOM 恢复会先卸载手工 root 的 effect，再关闭窗口', async () => {
  const env = await installDomGlobals();
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  let subscriptions = 0;
  function Probe() {
    React.useEffect(() => {
      subscriptions++;
      return () => {
        subscriptions--;
      };
    }, []);
    return null;
  }
  try {
    const host = env.document.createElement('div');
    env.document.body.append(host);
    const root = trackReactRoot(createRoot(host));
    await React.act(async () => root.render(React.createElement(Probe)));
    assert.equal(subscriptions, 1);
  } finally {
    env.restore();
  }
  assert.equal(subscriptions, 0);
  assert.equal(env.window.document, undefined);
});

test('renderHookWithAct 在 hook 初始化抛错时自动还原全局并关闭窗口', async t => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'window');
  t.mock.method(console, 'error', () => {});
  await assert.rejects(
    renderHookWithAct(() => {
      throw new Error('hook initialization failed');
    }),
    /hook initialization failed/,
  );
  assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, 'window'), before);
});
