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
    assert.equal(zone.getAttribute('data-drag-active'), 'true');
    assert.equal(zone.classList.contains('border-m3e-primary'), true);
    assert.equal(zone.classList.contains('bg-m3e-primary-container'), true);
    const child = zone.parentElement?.querySelector('p');
    assert.ok(child);
    const leaveToChild = new app.window.MouseEvent('dragleave', {
      bubbles: true,
      relatedTarget: child,
    });
    await app.run(() => zone.dispatchEvent(leaveToChild));
    assert.equal(zone.getAttribute('data-drag-active'), 'true');
    assert.equal(zone.classList.contains('border-m3e-primary'), true);
    assert.equal(zone.classList.contains('bg-m3e-primary-container'), true);
    await app.run(() =>
      zone.dispatchEvent(
        new app.window.MouseEvent('dragleave', {
          bubbles: true,
          relatedTarget: app.document.body,
        }),
      ),
    );
    assert.equal(zone.getAttribute('data-drag-active'), null);
    assert.equal(zone.classList.contains('border-m3e-primary'), false);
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
    assert.equal(zone.getAttribute('data-drag-active'), null);
    assert.equal(zone.classList.contains('border-m3e-primary'), false);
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

test('Electron 下点击或回车激活 DropZone 调用原生文件对话框，Web 环境回退 input[type=file]', async t => {
  const app = await createAppHarness();
  let nativeCalls = 0;
  const original = Object.getOwnPropertyDescriptor(app.window, 'electronAPI');
  try {
    Object.defineProperty(app.window, 'electronAPI', {
      configurable: true,
      value: {
        isElectron: true,
        openNativeFileDialog: async () => {
          nativeCalls++;
          return null;
        },
      },
    });
    await app.render(React.createElement(DropZone));
    const zone = app.container.querySelector<HTMLElement>('[role="button"]');
    const input = app.container.querySelector<HTMLInputElement>('input[type="file"]');
    assert.ok(zone && input);
    const inputClick = t.mock.method(input, 'click', () => {});

    await app.run(() => zone.click());
    assert.equal(nativeCalls, 1, 'Electron 下点击 DropZone 必须走原生文件对话框');
    assert.equal(inputClick.mock.callCount(), 0);

    await app.run(() =>
      zone.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
    );
    assert.equal(nativeCalls, 2, 'Electron 下回车激活 DropZone 必须走原生文件对话框');
    await app.run(() =>
      zone.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: ' ', bubbles: true })),
    );
    assert.equal(nativeCalls, 3, 'Electron 下空格激活 DropZone 必须走原生文件对话框');
    assert.equal(inputClick.mock.callCount(), 0);

    // Web 环境（无 openNativeFileDialog）回退到隐藏 file input。
    Reflect.deleteProperty(app.window, 'electronAPI');
    await app.run(() => zone.click());
    assert.equal(inputClick.mock.callCount(), 1);
  } finally {
    if (original) Object.defineProperty(app.window, 'electronAPI', original);
    else Reflect.deleteProperty(app.window, 'electronAPI');
    await app.close();
  }
});

test('冷启动仅展示 Saga 品牌、拖放入口和两个可打开的内置示例', async () => {
  const app = await createAppHarness();
  const opened: string[] = [];
  try {
    await app.render(
      React.createElement(DropZone, {
        onOpenSampleMd: () => opened.push('markdown'),
        onOpenSampleEpub: () => opened.push('epub'),
      }),
    );
    const heading = app.container.querySelector('h1');
    assert.equal(heading?.textContent, 'LUMI READ');
    assert.equal(heading?.firstElementChild?.getAttribute('viewBox'), '195 220 645 565');
    assert.equal(heading?.querySelectorAll('path').length, 2);
    assert.equal(app.container.querySelector('[aria-label="书架"]'), null);
    assert.doesNotMatch(app.container.textContent ?? '', /离线阅读器|MHTML|本地离线保存/);
    const samples = [
      ...app.container.querySelectorAll<HTMLButtonElement>('[aria-label="内置示例"] button'),
    ];
    assert.equal(samples.length, 2);
    await app.run(() => samples.forEach(button => button.click()));
    assert.deepEqual(opened, ['markdown', 'epub']);
  } finally {
    await app.close();
  }
});
