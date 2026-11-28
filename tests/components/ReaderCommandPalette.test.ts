import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, Fragment } from 'react';
import { Header } from '@/components/Header';
import { ReaderCommandPalette } from '@/components/ReaderCommandPalette';
import { AnnotationsContext, type AnnotationsContextType } from '@/contexts/AnnotationsContext';
import { ReaderContext, type ReaderContextType } from '@/contexts/ReaderContext';
import { TTSContext, type TTSContextType } from '@/contexts/TTSContext';
import { UIContext, type UIContextType } from '@/contexts/UIContext';
import { DEFAULT_SETTINGS } from '@/services/storage';
import type { IElectronAPI } from '@/types/electron';
import type { BookMetadata } from '@/types/reader';
import { subscribeToast } from '@/utils/toastBus';
import { flushAsyncWork } from '../helpers/async';
import { createDomHarness, type DomHarness } from '../helpers/jsdomHarness';

const book: BookMetadata = {
  id: 'book-1',
  title: '测试书籍',
  format: 'markdown',
  fileSize: 12,
  addedAt: 0,
  lastReadAt: 0,
  readingProgress: 0,
};

interface PaletteOptions {
  currentBook?: BookMetadata;
  zen?: boolean;
  bookmark?: () => Promise<void>;
  tts?: () => void;
  playing?: boolean;
  showHeader?: boolean;
}

function renderPalette(app: DomHarness, calls: string[], options: PaletteOptions = {}) {
  const ui: Partial<UIContextType> = {
    settings: DEFAULT_SETTINGS,
    isZenMode: options.zen ?? false,
    isTopModal: () => true,
    setIsZenMode: enabled => calls.push(`zen:${enabled}`),
  };
  return app.render(
    createElement(
      UIContext.Provider,
      { value: ui as UIContextType },
      createElement(
        ReaderContext.Provider,
        {
          value: {
            books: [book],
            currentBook: options.currentBook ?? null,
            toc: [],
            resetReaderSession: () => calls.push('shelf'),
          } as unknown as ReaderContextType,
        },
        createElement(
          AnnotationsContext.Provider,
          {
            value:
              options.bookmark || options.showHeader
                ? ({ handleAddBookmark: options.bookmark } as AnnotationsContextType)
                : undefined,
          },
          createElement(
            TTSContext.Provider,
            {
              value: options.tts
                ? ({
                    toggleTts: options.tts,
                    ttsState: { isPlaying: options.playing ?? false },
                  } as TTSContextType)
                : undefined,
            },
            createElement(
              Fragment,
              null,
              options.showHeader ? createElement(Header) : null,
              createElement(ReaderCommandPalette, {
                onClose: () => calls.push('close'),
                onExportNotes: () => {},
                onStartRsvp: () => {},
                onOpenInsights: () => calls.push('insights'),
              }),
            ),
          ),
        ),
      ),
    ),
  );
}

async function searchPalette(app: DomHarness, query: string): Promise<HTMLElement[]> {
  const input = app.document.querySelector<HTMLInputElement>('[role="combobox"]');
  assert.ok(input);
  await app.run(() => {
    Object.getOwnPropertyDescriptor(app.window.HTMLInputElement.prototype, 'value')?.set?.call(
      input,
      query,
    );
    input.dispatchEvent(new app.window.Event('input', { bubbles: true }));
  });
  return Array.from(app.document.querySelectorAll<HTMLElement>('[role="option"]'));
}

async function runCommand(app: DomHarness, query: string, label: string): Promise<void> {
  const results = await searchPalette(app, `> ${query}`);
  assert.deepEqual(
    results.map(item => item.firstElementChild?.textContent),
    [label],
  );
  await app.run(() => results[0].click());
}

test('命令面板按阅读会话、TTS Provider 与 Electron 环境筛选命令，书架仍可打开阅读统计', async t => {
  const app = await createDomHarness();
  t.after(app.close);
  const calls: string[] = [];

  await renderPalette(app, calls, { tts: () => calls.push('tts') });
  for (const query of ['回到书架', '添加当前书签', '语音朗读', '切换窗口置顶']) {
    assert.deepEqual(await searchPalette(app, `> ${query}`), [], query);
  }
  assert.deepEqual(await searchPalette(app, '# 阅读统计'), []);
  await runCommand(app, '热力图', '阅读统计与热力图');
  assert.deepEqual(calls, ['close', 'insights']);

  await renderPalette(app, calls, { currentBook: book });
  assert.deepEqual(await searchPalette(app, '> 语音朗读'), []);
  const bookmarks = await searchPalette(app, '> 添加当前书签');
  assert.equal(bookmarks.length, 1);
  await app.run(() => bookmarks[0].click());
  assert.deepEqual(calls, ['close', 'insights', 'close']);
});

test('命令面板执行返回书架、添加书签与 TTS，并反馈书签写入失败', async t => {
  const app = await createDomHarness();
  t.after(app.close);
  const calls: string[] = [];
  const messages: string[] = [];
  t.after(subscribeToast(message => messages.push(message)));
  const options: PaletteOptions = {
    currentBook: book,
    zen: true,
    bookmark: async () => {
      calls.push('bookmark');
    },
    tts: () => calls.push('tts'),
  };

  await renderPalette(app, calls, options);
  await runCommand(app, '回到书架', '回到书架');
  await runCommand(app, '添加当前书签', '添加当前书签');
  await runCommand(app, '语音朗读', '语音朗读');
  await renderPalette(app, calls, { ...options, playing: true });
  await runCommand(app, '停止朗读', '停止朗读');
  assert.deepEqual(calls, [
    'close',
    'zen:false',
    'shelf',
    'close',
    'bookmark',
    'close',
    'tts',
    'close',
    'tts',
  ]);

  t.mock.method(console, 'error', () => {});
  await renderPalette(app, calls, {
    ...options,
    bookmark: async () => {
      throw new Error('bookmark write failed');
    },
  });
  await runCommand(app, '添加当前书签', '添加当前书签');
  assert.deepEqual(messages, ['保存书签失败，请重试']);
});

test('Electron 置顶命令读取当前状态、同步顶栏并提示 IPC 失败', async t => {
  const app = await createDomHarness();
  t.after(app.close);
  const calls: string[] = [];
  const messages: string[] = [];
  t.after(subscribeToast(message => messages.push(message)));
  let pinned = true;
  let fail = false;
  const api = {
    isElectron: true,
    isAlwaysOnTop: async () => {
      calls.push('read-pin');
      return pinned;
    },
    setAlwaysOnTop: async (next: boolean) => {
      calls.push(`pin:${next}`);
      if (fail) throw new Error('pin failed');
      pinned = next;
      return pinned;
    },
  } satisfies Pick<IElectronAPI, 'isElectron' | 'isAlwaysOnTop' | 'setAlwaysOnTop'>;
  Object.assign(app.window, { electronAPI: api });

  await renderPalette(app, calls, { showHeader: true });
  const pin = () =>
    app.container.querySelector('button[aria-label="窗口置顶"][aria-pressed="true"]');
  assert.ok(pin());
  calls.length = 0;
  await runCommand(app, '切换窗口置顶', '切换窗口置顶');
  assert.deepEqual(calls, ['close', 'read-pin', 'pin:false']);
  assert.equal(pinned, false);
  assert.ok(!pin());

  fail = true;
  t.mock.method(console, 'error', () => {});
  await runCommand(app, '切换窗口置顶', '切换窗口置顶');
  assert.deepEqual(calls.slice(-3), ['close', 'read-pin', 'pin:true']);
  assert.equal(pinned, false);
  assert.deepEqual(messages, ['切换窗口置顶失败，请重试']);
});

test('App 从书架经命令面板打开阅读统计和热力图，并可关闭弹窗', async t => {
  const app = await createDomHarness();
  t.after(app.close);
  const { App } = await import('@/App');
  await app.render(createElement(App));

  await app.run(() =>
    app.window.dispatchEvent(
      new app.window.KeyboardEvent('keydown', { key: 'k', ctrlKey: true, cancelable: true }),
    ),
  );
  await app.run(flushAsyncWork);
  await runCommand(app, '热力图', '阅读统计与热力图');
  await app.run(async () => {
    await import('@/components/ReadingInsightsModal');
    await flushAsyncWork();
  });
  assert.ok(!app.document.querySelector('[data-modal="command-palette"]'));
  const insights = app.document.querySelector('[data-modal="reading-insights"]');
  assert.ok(insights);
  assert.ok(insights.querySelector('figure[aria-label="近 12 周每日阅读热力图"]'));
  const close = insights.querySelector<HTMLButtonElement>('button[aria-label="关闭阅读统计"]');
  assert.ok(close);
  await app.run(() => close.click());
  assert.ok(!app.document.querySelector('[data-modal="reading-insights"]'));
});
