import assert from 'node:assert/strict';
import test, { before, describe } from 'node:test';
import * as React from 'react';
import { MermaidModal } from '@/components/MermaidModal';
import { createDomHarness, type DomHarness } from '../helpers/jsdomHarness';
import { installTestClock } from '../helpers/async';
import { createPurifier } from '@/utils/sanitizeFactory';

const svgHtml = '<svg xmlns="http://www.w3.org/2000/svg"><text>Diagram A</text></svg>';
const code = 'graph TD; A-->B';
const noop = (): void => {};

function diagramIn(dom: DomHarness): HTMLElement {
  const diagram = dom.document.querySelector<HTMLElement>('[data-lumi-diagram]');
  assert.ok(diagram);
  return diagram;
}

describe('MermaidModal 交互', () => {
  // Sanitization outlives individual DOM harnesses, so bind its real document before mounting one.
  before(() => {
    createPurifier();
  });

  test('MermaidModal +、=、-、0 缩放与重置，Ctrl/Meta/Alt 组合让位于浏览器', async () => {
    const dom = await createDomHarness();
    const press = async (key: string, init: KeyboardEventInit = {}) => {
      const event = new dom.window.KeyboardEvent('keydown', { key, cancelable: true, ...init });
      await dom.run(() => dom.window.dispatchEvent(event));
      return event;
    };
    try {
      await dom.render(
        React.createElement(MermaidModal, { isOpen: true, onClose: noop, svgHtml, code }),
      );
      const diagram = diagramIn(dom);
      assert.equal(diagram.style.transform, 'translate(0px, 0px) scale(1)');
      for (const [key, scale] of [
        ['+', 1.25],
        ['=', 1.5],
        ['-', 1.25],
      ] as const) {
        assert.equal((await press(key)).defaultPrevented, true);
        assert.equal(diagram.style.transform, `translate(0px, 0px) scale(${scale})`);
      }
      for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
        for (const key of ['+', '=', '-', '0']) {
          assert.equal((await press(key, modifier)).defaultPrevented, false);
          assert.equal(diagram.style.transform, 'translate(0px, 0px) scale(1.25)');
        }
      }
      assert.equal((await press('0')).defaultPrevented, true);
      assert.equal(diagram.style.transform, 'translate(0px, 0px) scale(1)');
      assert.equal((await press('x')).defaultPrevented, false);
      await dom.unmount();
      assert.equal((await press('+')).defaultPrevented, false, '卸载后必须移除键盘监听');
    } finally {
      await dom.close();
    }
  });

  test('MermaidModal 滚轮缩放限制在 30% 至 500%，阻止页面滚动并在卸载时清理监听', async () => {
    const dom = await createDomHarness();
    try {
      await dom.render(
        React.createElement(MermaidModal, { isOpen: true, onClose: noop, svgHtml, code }),
      );
      const diagram = diagramIn(dom);
      const canvas = diagram.parentElement;
      assert.ok(canvas);
      const wheel = async (deltaY: number) => {
        const event = new dom.window.WheelEvent('wheel', {
          deltaY,
          bubbles: true,
          cancelable: true,
        });
        await dom.run(() => canvas.dispatchEvent(event));
        return event;
      };
      assert.equal((await wheel(-1)).defaultPrevented, true);
      assert.equal(diagram.style.transform, 'translate(0px, 0px) scale(1.15)');
      for (let i = 0; i < 30; i++) await wheel(-1);
      assert.equal(diagram.style.transform, 'translate(0px, 0px) scale(5)');
      assert.match(dom.document.body.textContent ?? '', /500%/);
      for (let i = 0; i < 40; i++) await wheel(1);
      assert.equal(diagram.style.transform, 'translate(0px, 0px) scale(0.3)');
      assert.match(dom.document.body.textContent ?? '', /30%/);
      await dom.unmount();
      assert.equal((await wheel(-1)).defaultPrevented, false);
    } finally {
      await dom.close();
    }
  });

  test('MermaidModal 左键拖拽按坐标增量平移，松开停止，重置和新图表清除位置', async () => {
    const dom = await createDomHarness();
    const render = (svg = svgHtml) =>
      dom.render(
        React.createElement(MermaidModal, {
          isOpen: true,
          onClose: noop,
          svgHtml: svg,
          code,
        }),
      );
    try {
      await render();
      const diagram = diagramIn(dom);
      const canvas = diagram.parentElement;
      assert.ok(canvas);
      const mouse = (target: EventTarget, type: string, x: number, y: number, button = 0) =>
        dom.run(() =>
          target.dispatchEvent(
            new dom.window.MouseEvent(type, {
              clientX: x,
              clientY: y,
              button,
              bubbles: true,
            }),
          ),
        );
      await mouse(canvas, 'mousedown', 10, 20, 2);
      await mouse(dom.window, 'mousemove', 50, 80);
      assert.equal(diagram.style.transform, 'translate(0px, 0px) scale(1)');
      await mouse(canvas, 'mousedown', 10, 20);
      assert.equal(canvas.classList.contains('cursor-grabbing'), true);
      await mouse(dom.window, 'mousemove', 50, 80);
      assert.equal(diagram.style.transform, 'translate(40px, 60px) scale(1)');
      await mouse(dom.window, 'mouseup', 50, 80);
      await mouse(dom.window, 'mousemove', 90, 100);
      assert.equal(diagram.style.transform, 'translate(40px, 60px) scale(1)');
      await mouse(canvas, 'mousedown', 50, 80);
      await mouse(dom.window, 'mousemove', 60, 50);
      await mouse(dom.window, 'mouseup', 60, 50);
      assert.equal(diagram.style.transform, 'translate(50px, 30px) scale(1)');
      await dom.run(() =>
        dom.document.querySelector<HTMLButtonElement>('[title="放大 (+)"]')!.click(),
      );
      await dom.run(() =>
        dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: '0' })),
      );
      assert.equal(diagram.style.transform, 'translate(0px, 0px) scale(1)');
      await mouse(canvas, 'mousedown', 0, 0);
      await mouse(dom.window, 'mousemove', 30, -20);
      await mouse(dom.window, 'mouseup', 30, -20);
      await render('<svg xmlns="http://www.w3.org/2000/svg"><text>Diagram B</text></svg>');
      assert.equal(diagramIn(dom).style.transform, 'translate(0px, 0px) scale(1)');
      assert.equal(diagramIn(dom).textContent, 'Diagram B');
    } finally {
      await dom.close();
    }
  });

  test('MermaidModal 复制按钮写入原始代码，已复制提示在最后一次点击两秒后复原', async t => {
    const clock = installTestClock(t);
    const writeText = t.mock.fn(async (_text: string) => {});
    const dom = await createDomHarness({ overrides: { navigator: { clipboard: { writeText } } } });
    try {
      await dom.render(
        React.createElement(MermaidModal, { isOpen: true, onClose: noop, svgHtml, code }),
      );
      const button = dom.document.querySelector<HTMLButtonElement>(
        '[title="复制 Mermaid 原始代码"]',
      );
      assert.ok(button);
      await dom.run(() => button.click());
      assert.deepEqual(writeText.mock.calls[0].arguments, [code]);
      assert.equal(button.textContent, '已复制');
      await dom.run(() => clock.advance(1000));
      await dom.run(() => button.click());
      assert.equal(writeText.mock.callCount(), 2);
      await dom.run(() => clock.advance(1999));
      assert.equal(button.textContent, '已复制');
      await dom.run(() => clock.advance(1));
      assert.equal(button.textContent, '复制源码');
      await dom.run(() => button.click());
      const clearTimer = t.mock.method(globalThis, 'clearTimeout');
      await dom.unmount();
      assert.ok(clearTimer.mock.callCount() > 0, '卸载取消复制提示计时器');
    } finally {
      await dom.close();
    }
  });
});
