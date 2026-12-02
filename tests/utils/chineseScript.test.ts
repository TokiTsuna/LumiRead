import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as React from 'react';
import { App } from '@/App';
import { ReaderStoreContext } from '@/contexts/ReaderContext';
import { DEFAULT_SETTINGS, StorageService } from '@/services/storage';
import type { BookMetadata } from '@/types/reader';
import { convertScript } from '@/utils/chineseScript';
import { createPurifier } from '@/utils/sanitizeFactory';
import { libraryWriteQueue, settingsWriteQueue } from '@/utils/writeQueue';
import { createAnimationFrames } from '../helpers/animationFrames';
import { createClockedTest, flushAsyncWork } from '../helpers/async';
import { createDomHarness } from '../helpers/jsdomHarness';

const { test } = createClockedTest();

function getMountedContext<T>(container: HTMLElement, context: React.Context<T | undefined>): T {
  interface FiberNode {
    type?: unknown;
    memoizedProps?: { value?: unknown };
    child?: FiberNode | null;
    sibling?: FiberNode | null;
  }
  const rootKey = Object.keys(container).find(key => key.startsWith('__reactContainer$'));
  assert.ok(rootKey, 'React root must be mounted');
  const root = (Reflect.get(container, rootKey) as { stateNode: { current: FiberNode | null } })
    .stateNode.current;
  const stack: FiberNode[] = root ? [root] : [];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.type === context && node.memoizedProps?.value !== undefined) {
      return node.memoizedProps.value as T;
    }
    if (node.sibling) stack.push(node.sibling);
    if (node.child) stack.push(node.child);
  }
  throw new Error('Mounted Provider scope not found');
}

test('最长词组保留皇后并区分乾湿、干部与软件，UTF-16 偏移稳定', () => {
  const simplified = '🙂皇后后来用软件记录干湿，干部保持干燥。';
  const traditional = '🙂皇后後來用軟體記錄乾濕，幹部保持乾燥。';
  assert.equal(convertScript(simplified, 's2t'), traditional);
  assert.equal(convertScript(traditional, 't2s'), simplified);
  assert.equal(convertScript(traditional, 's2t'), traditional);
  assert.equal(simplified.length, traditional.length);
});

test('扩展一对多歧义短语精确转换并保持双向与 UTF-16 长度不变', () => {
  const simplified =
    '以后皇后白发出发，看手表代表山谷与谷物、台风与舞台、白云与不知所云、北斗与战斗，其余游刃有余。';
  const traditional =
    '以後皇后白髮出發，看手錶代表山谷與穀物、颱風與舞台、白雲與不知所云、北斗與戰鬥，其餘游刃有餘。';
  assert.equal(convertScript(simplified, 's2t'), traditional);
  assert.equal(convertScript(traditional, 't2s'), simplified);
  assert.equal(simplified.length, traditional.length);
});

test('App 将 scriptConversion 与 writingMode 透传到正文 Viewer 并在切换后还原原文', async () => {
  await Promise.all([libraryWriteQueue.flush(), settingsWriteQueue.flush()]);
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('lumiread_database');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Test database deletion blocked'));
  });
  createPurifier();
  const frames = createAnimationFrames();
  const dom = await createDomHarness({
    overrides: frames.overrides,
    windowOverrides: frames.overrides,
  });

  try {
    await import('@/utils/chineseScript');
    await StorageService.saveSettings({
      ...DEFAULT_SETTINGS,
      scriptConversion: 's2t',
      writingMode: 'vertical-rl',
    });
    const book: BookMetadata = {
      id: 'script-app-test',
      title: '繁简与竖排测试',
      format: 'markdown',
      fileSize: 64,
      addedAt: 1,
      lastReadAt: 1,
      readingProgress: 0,
    };
    await StorageService.saveBook(book);

    await dom.render(React.createElement(App));
    await dom.run(flushAsyncWork);
    const reader = getMountedContext(dom.container, ReaderStoreContext);

    await dom.run(async () => {
      let done = false;
      const loading = reader.actions
        .loadMarkdownContent('# 技术选型结论\n\n后来使用软件。', book)
        .finally(() => {
          done = true;
        });
      for (let i = 0; i < 30 && !done; i++) {
        await flushAsyncWork();
        frames.flush();
      }
      assert.equal(await loading, true);
      await flushAsyncWork();
    });

    const viewport = dom.container.querySelector<HTMLElement>('[data-reader-viewport="true"]')!;
    const content = dom.container.querySelector<HTMLElement>('.reader-content')!;
    assert.ok(viewport && content, '打开书籍后应挂载正文阅读容器');
    assert.equal(viewport.getAttribute('data-writing-mode'), 'vertical-rl');
    assert.equal(content.classList.contains('reader-content--vertical'), true);
    assert.match(content.textContent ?? '', /技術選型結論/);
    assert.match(content.textContent ?? '', /後來使用軟體/);

    const settingsBtn = dom.container.querySelector<HTMLButtonElement>('[title="排版与阅读设置"]')!;
    await dom.run(() => settingsBtn.click());
    const scriptChoices = Array.from(
      dom.document.querySelectorAll<HTMLButtonElement>(
        '[role="group"][aria-label="繁简转换"] button',
      ),
    );
    assert.equal(
      scriptChoices.find(button => button.textContent === '转为繁体')?.getAttribute('aria-pressed'),
      'true',
    );
    const original = scriptChoices.find(button => button.textContent === '保留原文');
    assert.ok(original);
    await dom.run(async () => {
      original.click();
      await flushAsyncWork();
    });

    assert.match(content.textContent ?? '', /技术选型结论/);
    assert.match(content.textContent ?? '', /后来使用软件/);
  } finally {
    await dom.unmount();
    await Promise.all([libraryWriteQueue.flushBarrier(), settingsWriteQueue.flushBarrier()]);
    await dom.close();
  }
});
