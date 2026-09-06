import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';

test('阅读快捷键接受 document 目标并在输入框和模态打开时保持隔离', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><div id="root"></div><textarea></textarea>');
  const globals = {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = new Map(
    Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { AppProviders } = await import('../../src/contexts/AppProviders');
  const { useHotkeys } = await import('../../src/hooks/useHotkeys');
  const { useUI } = await import('../../src/hooks/useUI');
  let theme = '';
  function Harness() {
    useHotkeys();
    theme = useUI().settings.theme;
    return null;
  }
  const root = createRoot(dom.window.document.getElementById('root')!);
  const errors: string[] = [];
  dom.window.addEventListener('error', event => {
    errors.push(event.message);
    event.preventDefault();
  });
  try {
    await React.act(async () => {
      root.render(React.createElement(AppProviders, null, React.createElement(Harness)));
    });
    await React.act(async () => {
      await new Promise(resolve => setTimeout(resolve, 100));
    });
    const initialTheme = theme;
    await React.act(async () => {
      dom.window.document.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 't', bubbles: true }),
      );
    });
    assert.deepEqual(errors, []);
    assert.notEqual(theme, initialTheme);
    const afterToggle = theme;
    await React.act(async () => {
      dom.window.document
        .querySelector('textarea')!
        .dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 't', bubbles: true }));
    });
    assert.equal(theme, afterToggle);
    const modal = dom.window.document.createElement('div');
    modal.setAttribute('data-modal', 'true');
    dom.window.document.body.append(modal);
    await React.act(async () => {
      dom.window.document.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 't', bubbles: true }),
      );
    });
    assert.equal(theme, afterToggle);
  } finally {
    await React.act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
