import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { FocusRulerOverlay } from '@/components/FocusRulerOverlay';
import { settingsWriteQueue } from '@/utils/writeQueue';
import { createAnimationFrames } from '../helpers/animationFrames';
import { createAppHarness } from '../helpers/appHarness';

test('阅读标尺独立响应设置，在下一帧跟随鼠标或方向键，并限制在阅读视口内', async () => {
  const frames = createAnimationFrames();
  const app = await createAppHarness({ windowOverrides: frames.overrides });
  try {
    await app.render(
      createElement(
        'div',
        { id: 'viewport' },
        createElement('input'),
        createElement(FocusRulerOverlay),
      ),
    );
    const viewport = app.container.querySelector<HTMLElement>('#viewport')!;
    viewport.getBoundingClientRect = () => new app.window.DOMRect(0, 100, 640, 200);
    const overlay = () => viewport.querySelector<HTMLElement>('[data-focus-ruler]');
    assert.equal(overlay(), null);
    await app.run(() => app.ui.updateSettings({ focusRulerEnabled: true }));
    const ruler = overlay()!;
    assert.ok(ruler.classList.contains('pointer-events-none'));
    assert.equal(ruler.getAttribute('aria-hidden'), 'true');
    assert.equal(ruler.children.length, 2);
    const top = () => ruler.style.getPropertyValue('--focus-ruler-top');
    assert.equal(top(), '76px');

    const move = (y: number) =>
      viewport.dispatchEvent(
        new app.window.MouseEvent('pointermove', { clientY: y, bubbles: true }),
      );
    move(110);
    move(280);
    assert.equal(top(), '76px');
    frames.flush();
    assert.equal(top(), '152px');

    const press = (target: EventTarget, key: string) =>
      target.dispatchEvent(
        new app.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      );
    assert.equal(press(viewport.querySelector('input')!, 'ArrowUp'), true);
    frames.flush();
    assert.equal(top(), '152px');
    const unregister = await app.run(() => app.ui.registerModal('focus-test'));
    assert.equal(press(app.document.body, 'ArrowUp'), true);
    frames.flush();
    assert.equal(top(), '152px');
    await app.run(unregister);
    assert.equal(press(app.document.body, 'ArrowUp'), false);
    frames.flush();
    assert.equal(top(), '128px');

    await app.run(() => app.ui.updateSettings({ focusRulerHeight: 60, focusRulerDimOpacity: 0 }));
    assert.equal(ruler.style.getPropertyValue('--focus-ruler-height'), '60px');
    assert.equal(ruler.style.getPropertyValue('--focus-ruler-opacity'), '0');
    move(100);
    await app.run(() => app.ui.updateSettings({ focusRulerEnabled: false }));
    assert.equal(overlay(), null);
    assert.equal(press(app.document.body, 'ArrowUp'), true);
    frames.flush();
    assert.equal(top(), '122px', '关闭时取消挂起的帧');
  } finally {
    await app.unmount();
    await settingsWriteQueue.flushBarrier();
    await app.close();
  }
});
