import { createClockedTest } from '../helpers/async.ts';
const { test, clock } = createClockedTest();
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createDomHarness, mockFocusableLayout } from '../helpers/jsdomHarness';
import {
  FOCUSABLE_SELECTOR,
  getFocusableElements,
  useModalFocusTrap,
} from '@/hooks/useModalFocusTrap';

test('getFocusableElements 排除禁用、aria-hidden 和没有布局盒的控件', async () => {
  const harness = await createDomHarness();
  mockFocusableLayout(harness.document);
  try {
    assert.ok(FOCUSABLE_SELECTOR.includes('a[href]'));
    assert.ok(FOCUSABLE_SELECTOR.includes('button:not([disabled])'));
    assert.ok(FOCUSABLE_SELECTOR.includes('textarea:not([disabled])'));
    assert.ok(FOCUSABLE_SELECTOR.includes('input:not([disabled])'));
    assert.ok(FOCUSABLE_SELECTOR.includes('select:not([disabled])'));
    assert.ok(FOCUSABLE_SELECTOR.includes('[tabindex]:not([tabindex="-1"])'));

    const container = harness.document.createElement('div');
    container.innerHTML = `
      <a id="link-ok" href="#section">链接</a>
      <a id="link-no-href">无链接锚点</a>
      <button id="btn-ok" type="button">可用按钮</button>
      <button id="btn-disabled" type="button" disabled>禁用按钮</button>
      <button id="btn-hidden" type="button" aria-hidden="true">隐藏按钮</button>
      <div data-test-no-layout><button id="btn-no-layout">无布局盒</button></div>
      <button id="btn-invisible" style="visibility: hidden">不可见按钮</button>
      <textarea id="textarea-ok"></textarea>
      <textarea id="textarea-disabled" disabled></textarea>
      <input id="input-ok" type="text" />
      <input id="input-disabled" type="text" disabled />
      <select id="select-ok"><option>A</option></select>
      <select id="select-disabled" disabled><option>B</option></select>
      <div id="tab-zero" tabindex="0">可聚焦容器</div>
      <div id="tab-zero-disabled" tabindex="0" disabled>禁用属性节点</div>
      <div id="tab-zero-hidden" tabindex="0" aria-hidden="true">隐藏节点</div>
      <div id="tab-neg" tabindex="-1">仅编程聚焦</div>
    `;
    harness.document.body.append(container);

    const ids = getFocusableElements(container).map(el => el.id);
    assert.deepEqual(ids, [
      'link-ok',
      'btn-ok',
      'textarea-ok',
      'input-ok',
      'select-ok',
      'tab-zero',
    ]);
  } finally {
    await harness.close();
  }
});

test('useModalFocusTrap 在无可用子元素时阻止 Tab 逃逸，并正确回退 initialFocusRef 与跳过已断连原焦点', async () => {
  const harness = await createDomHarness();
  try {
    const React = await import('react');

    const trigger = harness.document.createElement('button');
    trigger.type = 'button';
    trigger.textContent = '触发按钮';
    const outside = harness.document.createElement('button');
    outside.type = 'button';
    outside.textContent = '外部按钮';
    harness.document.body.append(trigger, outside);
    trigger.focus();

    function EmptyModal({ isOpen, useInitialRef }: { isOpen: boolean; useInitialRef: boolean }) {
      const panelRef = React.useRef<HTMLDivElement>(null);
      const missingInitialRef = React.useRef<HTMLButtonElement>(null);
      const { handleDialogKeyDown } = useModalFocusTrap({
        isOpen,
        modalId: 'empty-modal',
        panelRef,
        initialFocusRef: useInitialRef ? missingInitialRef : undefined,
      });

      if (!isOpen) return null;
      return React.createElement(
        'div',
        {
          ref: panelRef,
          role: 'dialog',
          'aria-modal': 'true',
          tabIndex: -1,
          onKeyDown: handleDialogKeyDown,
        },
        React.createElement('button', { type: 'button', disabled: true }, '唯一禁用按钮'),
        React.createElement('button', { type: 'button', 'aria-hidden': 'true' }, '隐藏按钮'),
      );
    }

    await harness.render(React.createElement(EmptyModal, { isOpen: true, useInitialRef: true }));
    const panel = harness.container.querySelector<HTMLElement>('[role="dialog"]')!;
    assert.ok(panel);
    assert.equal(
      harness.document.activeElement === panel,
      true,
      'initialFocusRef.current 为空时必须回退聚焦 panelRef',
    );

    let tabEvent!: KeyboardEvent;
    await harness.run(() => {
      tabEvent = new harness.window.KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      panel.dispatchEvent(tabEvent);
    });
    assert.equal(tabEvent.defaultPrevented, true, '无可用子控件时 Tab 必须 preventDefault');
    assert.equal(harness.document.activeElement === panel, true, 'Tab 后焦点仍锁定在面板');

    let shiftTabEvent!: KeyboardEvent;
    await harness.run(() => {
      shiftTabEvent = new harness.window.KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      panel.dispatchEvent(shiftTabEvent);
    });
    assert.equal(
      shiftTabEvent.defaultPrevented,
      true,
      '无可用子控件时 Shift+Tab 必须 preventDefault',
    );
    assert.equal(harness.document.activeElement === panel, true);

    let enterEvent!: KeyboardEvent;
    await harness.run(() => {
      enterEvent = new harness.window.KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      });
      panel.dispatchEvent(enterEvent);
    });
    assert.equal(enterEvent.defaultPrevented, false, '非 Tab 键不应被焦点陷阱拦截');

    // 移除原触发元素后再关闭，确认不会把焦点归还到已断连的节点。
    trigger.remove();
    outside.focus();
    await harness.render(React.createElement(EmptyModal, { isOpen: false, useInitialRef: false }));
    assert.equal(
      harness.document.activeElement === trigger,
      false,
      '原触发节点已从文档移除时不得归还焦点到断连节点',
    );
  } finally {
    await harness.close();
  }
});

test('useModalFocusTrap 在焦点偏离面板外部时 Tab/Shift+Tab 拉回首尾元素，并在 UIProvider 下维护注册生命周期', async () => {
  const harness = await createDomHarness();
  mockFocusableLayout(harness.document);
  try {
    const React = await import('react');
    const { UIProvider } = await import('@/contexts/UIContext');
    const { useUI } = await import('@/hooks/useUI');

    const outside = harness.document.createElement('button');
    outside.type = 'button';
    outside.textContent = '外部';
    harness.document.body.append(outside);
    outside.focus();

    let uiApi!: import('@/contexts/UIContext').UIContextType;

    function TrapModal({ isOpen }: { isOpen: boolean }) {
      uiApi = useUI();
      const panelRef = React.useRef<HTMLDivElement>(null);
      const firstRef = React.useRef<HTMLButtonElement>(null);
      const { handleDialogKeyDown } = useModalFocusTrap({
        isOpen,
        modalId: 'custom-trap',
        panelRef,
        initialFocusRef: firstRef,
      });

      if (!isOpen) return null;
      return React.createElement(
        'div',
        {
          ref: panelRef,
          role: 'dialog',
          'aria-modal': 'true',
          tabIndex: -1,
          onKeyDown: handleDialogKeyDown,
        },
        React.createElement('button', { ref: firstRef, type: 'button' }, '首个'),
        React.createElement('button', { type: 'button' }, '末个'),
      );
    }

    const renderWithProvider = (isOpen: boolean) =>
      harness.render(
        React.createElement(UIProvider, null, React.createElement(TrapModal, { isOpen })),
      );

    await renderWithProvider(false);
    await harness.run(() => clock.advance(40));
    assert.equal(uiApi.isAnyModalOpen, false);

    await renderWithProvider(true);
    assert.equal(uiApi.isAnyModalOpen, true);
    const buttons = Array.from(harness.container.querySelectorAll('button'));
    assert.equal(harness.document.activeElement === buttons[0], true, 'initialFocusRef 生效');

    // 模拟外部元素意外获得焦点，从面板上触发 Tab/Shift+Tab 时仍能拉回内部首尾控件。
    const panel = harness.container.querySelector<HTMLElement>('[role="dialog"]')!;
    outside.focus();
    await harness.run(() => {
      panel.dispatchEvent(
        new harness.window.KeyboardEvent('keydown', {
          key: 'Tab',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    assert.equal(harness.document.activeElement === buttons[0], true);

    outside.focus();
    await harness.run(() => {
      panel.dispatchEvent(
        new harness.window.KeyboardEvent('keydown', {
          key: 'Tab',
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    assert.equal(harness.document.activeElement === buttons[1], true);

    await renderWithProvider(false);
    assert.equal(uiApi.isAnyModalOpen, false);
    assert.equal(harness.document.activeElement === outside, true, '关闭后焦点归还外部触发元素');
  } finally {
    await harness.close();
  }
});
