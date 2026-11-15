import assert from 'node:assert/strict';
import test from 'node:test';
import * as React from 'react';
import { DropZone } from '@/components/DropZone';
import { subscribeToast } from '@/utils/toastBus';
import { createAppHarness } from '../helpers/appHarness';

test('DropZone dragover 高亮，移入子元素不消高亮，真正离开才清除', async () => {
  const app = await createAppHarness();
  try {
    await app.render(React.createElement(DropZone));
    const zone = app.container.querySelector<HTMLElement>('[role="button"]');
    assert.ok(zone);
    const dragover = new app.window.Event('dragover', { bubbles: true, cancelable: true });
    await app.run(() => zone.dispatchEvent(dragover));
    assert.equal(dragover.defaultPrevented, true);
    assert.equal(zone.classList.contains('border-swiss-red'), true);
    const child = zone.querySelector('h3');
    assert.ok(child);
    const leaveToChild = new app.window.MouseEvent('dragleave', {
      bubbles: true,
      relatedTarget: child,
    });
    await app.run(() => zone.dispatchEvent(leaveToChild));
    assert.equal(zone.classList.contains('border-swiss-red'), true);
    await app.run(() =>
      zone.dispatchEvent(
        new app.window.MouseEvent('dragleave', {
          bubbles: true,
          relatedTarget: app.document.body,
        }),
      ),
    );
    assert.equal(zone.classList.contains('border-swiss-red'), false);
  } finally {
    await app.close();
  }
});

test('DropZone 多文件只打开首个并提示，空 drop 不打开，加载 reject 提示失败', async t => {
  const app = await createAppHarness();
  const messages: string[] = [];
  const stopToasts = subscribeToast(message => messages.push(message));
  const onFileLoaded = t.mock.fn(async (_file: File) => {});
  const failure = new Error('Unreadable file');
  const errors = t.mock.method(console, 'error', () => {});
  try {
    await app.render(React.createElement(DropZone, { onFileLoaded }));
    const zone = app.container.querySelector<HTMLElement>('[role="button"]');
    assert.ok(zone);
    const first = new app.window.File(['first'], 'first.md', { type: 'text/markdown' });
    const second = new app.window.File(['second'], 'second.md', { type: 'text/markdown' });
    const drop = async (files: File[]) => {
      // JSDOM has no DataTransfer constructor; keep the event and File objects native.
      const event = new app.window.Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: { files } });
      await app.run(() => zone.dispatchEvent(event));
      assert.equal(event.defaultPrevented, true);
    };
    await drop([]);
    assert.equal(onFileLoaded.mock.callCount(), 0);
    assert.deepEqual(messages, []);
    await app.run(() => zone.dispatchEvent(new app.window.Event('dragover', { bubbles: true })));
    await drop([first, second]);
    assert.deepEqual(
      onFileLoaded.mock.calls.map(call => call.arguments),
      [[first]],
    );
    assert.equal(zone.classList.contains('border-swiss-red'), false);
    assert.deepEqual(messages, ['一次仅支持打开一个文件，已打开第一个']);
    onFileLoaded.mock.mockImplementation(async () => {
      throw failure;
    });
    await drop([second]);
    assert.deepEqual(onFileLoaded.mock.calls[1].arguments, [second]);
    assert.deepEqual(messages, ['一次仅支持打开一个文件，已打开第一个', '文件读取失败，请重试']);
    assert.equal(errors.mock.calls[0].arguments[1], failure);
  } finally {
    stopToasts();
    await app.close();
  }
});
