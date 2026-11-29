import assert from 'node:assert/strict';
import test, { before, describe } from 'node:test';
import * as React from 'react';
import { MermaidModal } from '@/components/MermaidModal';
import { createDomHarness, type DomHarness } from '../helpers/jsdomHarness';
import { installTestClock } from '../helpers/async';
import { createPurifier } from '@/utils/sanitizeFactory';
import { collectMermaidGallery } from '@/utils/mermaidGallery';
import { clearMermaidCache, getCachedMermaidSvg } from '@/services/mermaidService';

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

  test('MermaidModal 滚轮保持偏离画布中心的焦点，双击清除平移并切到 1:1', async () => {
    const dom = await createDomHarness();
    try {
      await dom.render(
        React.createElement(MermaidModal, { isOpen: true, onClose: noop, svgHtml, code }),
      );
      const diagram = diagramIn(dom);
      const canvas = diagram.parentElement!;
      canvas.getBoundingClientRect = () => new dom.window.DOMRect(10, 20, 400, 300);
      await dom.run(() =>
        canvas.dispatchEvent(
          new dom.window.WheelEvent('wheel', {
            clientX: 310,
            clientY: 120,
            deltaY: -100,
            cancelable: true,
          }),
        ),
      );
      const transform = diagram.style.transform.match(
        /translate\(([^p]+)px, ([^p]+)px\) scale\(([^)]+)\)/,
      );
      assert.ok(transform);
      const [, x, y, scale] = transform.map(Number);
      assert.ok(Math.abs(x + scale * 100 - 100) < 0.001);
      assert.ok(Math.abs(y - scale * 50 + 50) < 0.001);
      const doubleClick = () =>
        dom.run(() =>
          canvas.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true })),
        );
      await doubleClick();
      assert.equal(diagram.style.transform, 'translate(0px, 0px) scale(1)');
    } finally {
      await dom.close();
    }
  });

  test('MermaidModal 的节点搜索接管 Ctrl+F，循环定位，Escape 先关搜索并移除光环', async () => {
    const dom = await createDomHarness();
    let closed = 0;
    try {
      await dom.render(
        React.createElement(MermaidModal, {
          isOpen: true,
          onClose: () => closed++,
          svgHtml:
            '<svg><text id="one">Gateway</text><text><tspan id="two">Gateway two</tspan></text></svg>',
          code,
        }),
      );
      dom.document.getElementById('one')!.getBoundingClientRect = () =>
        new dom.window.DOMRect(40, 10, 44, 20);
      dom.document.getElementById('two')!.getBoundingClientRect = () =>
        new dom.window.DOMRect(230, 90, 55, 20);
      const shortcut = new dom.window.KeyboardEvent('keydown', {
        key: 'f',
        ctrlKey: true,
        cancelable: true,
      });
      await dom.run(() => dom.window.dispatchEvent(shortcut));
      assert.equal(shortcut.defaultPrevented, true);
      const input = dom.document.querySelector<HTMLInputElement>('[aria-label="搜索图表节点"]')!;
      assert.equal(dom.document.activeElement, input);
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value',
      )!.set!;
      await dom.run(() => {
        setter.call(input, 'gateway');
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });
      const count = () => dom.document.querySelector('output[aria-label="匹配项"]')?.textContent;
      const active = () =>
        dom.document.querySelector('[data-mermaid-search-ring="active"]')?.getAttribute('x');
      assert.equal(count(), '1 / 2');
      assert.equal(active(), '36');
      const press = (key: string, shiftKey = false) =>
        dom.run(() =>
          input.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', {
              key,
              shiftKey,
              bubbles: true,
              cancelable: true,
            }),
          ),
        );
      await press('Enter', true);
      assert.equal(count(), '2 / 2');
      assert.equal(active(), '226');
      await press('Enter');
      assert.equal(count(), '1 / 2');
      await press('Escape');
      assert.equal(closed, 0);
      assert.equal(dom.document.querySelectorAll('[data-mermaid-search-ring]').length, 0);
      assert.equal(input.isConnected, false);
      assert.equal(dom.document.activeElement?.getAttribute('aria-label'), '查找节点');
      await dom.run(() =>
        dom.window.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Escape', cancelable: true }),
        ),
      );
      assert.equal(closed, 1);
    } finally {
      await dom.close();
    }
  });

  test('MermaidModal 画廊按文档顺序显示，方向键加载未水合图并复用 SVG 缓存', async t => {
    const dom = await createDomHarness();
    const lazyCode = 'flowchart LR\nLazy start-->Lazy end';
    try {
      const documentBody = dom.document.createElement('article');
      documentBody.innerHTML = [code, lazyCode]
        .map(
          source =>
            `<div class="lumi-mermaid-container" data-mermaid-code="${encodeURIComponent(source)}"></div>`,
        )
        .join('');
      const gallery = collectMermaidGallery(
        documentBody,
        documentBody.firstElementChild as HTMLElement,
      );
      assert.ok(gallery);
      const mermaid = (await import('mermaid')).default;
      const render = t.mock.method(mermaid, 'render', async () => ({
        svg: '<svg><text>Lazy diagram</text></svg>',
      }));
      clearMermaidCache();
      await dom.render(
        React.createElement(MermaidModal, { isOpen: true, onClose: noop, svgHtml, code, gallery }),
      );
      const counter = () =>
        dom.document.querySelector('output[aria-label="当前图表"]')?.textContent;
      const press = (key: string) =>
        dom.run(() =>
          dom.window.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key, cancelable: true }),
          ),
        );
      assert.equal(counter(), '1 / 2');
      assert.equal(render.mock.callCount(), 0);
      await press('ArrowRight');
      assert.equal(counter(), '2 / 2');
      assert.equal(diagramIn(dom).textContent, 'Lazy diagram');
      assert.match(getCachedMermaidSvg(lazyCode, 'paper') ?? '', /Lazy diagram/);
      await press('ArrowLeft');
      assert.equal(counter(), '1 / 2');
      assert.equal(diagramIn(dom).textContent, 'Diagram A');
      await press('ArrowRight');
      assert.equal(render.mock.callCount(), 1);
    } finally {
      clearMermaidCache();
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
