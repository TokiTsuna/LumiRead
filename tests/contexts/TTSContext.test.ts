import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { createDomHarness } from '../helpers/jsdomHarness';
import { TTSContext, TTSProvider, type TTSContextType } from '../../src/contexts/TTSContext';
import { ReaderContext, type ReaderContextType } from '../../src/contexts/ReaderContext';
import { UIContext, type UIContextType } from '../../src/contexts/UIContext';
import { ProgressStateContext } from '../../src/contexts/ProgressContext';
import { DEFAULT_SETTINGS } from '../../src/services/storage';
import { TtsService, ttsService, type TtsSynthesisEngine } from '../../src/services/tts';
import { TtsPlayer } from '../../src/components/TtsPlayer';

class FakeUtterance {
  constructor(public text: string) {}
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
}

async function setup(t: TestContext, format: 'markdown' | 'epub' = 'markdown') {
  const env = await createDomHarness({ overrides: { SpeechSynthesisUtterance: FakeUtterance } });
  const calls: SpeechSynthesisUtterance[] = [];
  let cancelCount = 0;
  const engine: TtsSynthesisEngine = {
    speaking: true,
    pending: false,
    speak: utterance => {
      calls.push(utterance);
    },
    cancel() {
      cancelCount++;
    },
    pause() {},
    resume() {},
    getVoices: () => [],
  };
  const service = new TtsService({ engine });
  // Delegate the public singleton boundary to an isolated engine-backed service.
  t.mock.method(ttsService, 'subscribe', service.subscribe.bind(service));
  t.mock.method(ttsService, 'getState', service.getState.bind(service));
  t.mock.method(ttsService, 'startReading', service.startReading.bind(service));
  t.mock.method(ttsService, 'stop', service.stop.bind(service));
  t.mock.method(ttsService, 'nextSentence', service.nextSentence.bind(service));
  t.mock.method(ttsService, 'prevSentence', service.prevSentence.bind(service));
  let progress = 50;
  let bookId = 'tts-book';
  let context: TTSContextType;
  let navigate: (chapter: number) => void;
  let chapter = 0;
  const chapters = [
    { id: 'one', href: 'one.xhtml', title: '一', htmlContent: '<p>首句。末句。</p>' },
    { id: 'empty', href: 'empty.xhtml', title: '空', htmlContent: '' },
    { id: 'two', href: 'two.xhtml', title: '二', htmlContent: '<p>后句。终句。</p>' },
  ];
  const markdown = { plainText: '第一句。第二句。第三句。第四句。' };
  const epub = { chapters };
  const ui = { settings: DEFAULT_SETTINGS, updateSettings() {} } as unknown as UIContextType;
  function Consumer() {
    context = React.useContext(TTSContext)!;
    return React.createElement(TtsPlayer);
  }
  function Harness() {
    const [currentChapterIndex, setCurrentChapterIndex] = React.useState(0);
    navigate = setCurrentChapterIndex;
    chapter = currentChapterIndex;
    const reader = {
      currentBook: { id: bookId, format, readingProgress: 0 },
      mdParseResult: markdown,
      epubParseResult: epub,
      currentChapterIndex,
      setCurrentChapterIndex,
    } as unknown as ReaderContextType;
    return React.createElement(
      UIContext.Provider,
      { value: ui },
      React.createElement(
        ReaderContext.Provider,
        { value: reader },
        React.createElement(
          ProgressStateContext.Provider,
          { value: progress },
          React.createElement(TTSProvider, null, React.createElement(Consumer)),
        ),
      ),
    );
  }
  const render = () => env.render(React.createElement(Harness));
  const waitForPlayback = async () => {
    await env.run(async () => {
      for (let attempt = 0; attempt < 100 && !service.getState().isPlaying; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
    });
    assert.equal(service.getState().isPlaying, true, '准备完成后应开始朗读');
  };
  await render();
  return {
    env,
    service,
    calls,
    get cancelCount() {
      return cancelCount;
    },
    render,
    waitForPlayback,
    get context() {
      return context;
    },
    setProgress(value: number) {
      progress = value;
    },
    setBookId(value: string) {
      bookId = value;
    },
    navigate: (index: number) => navigate(index),
    get chapter() {
      return chapter;
    },
    close: async () => {
      await env.close();
      service.stop();
    },
  };
}

test('TTS 默认按实时阅读进度起读，显式起点优先且 100% 不越界', async t => {
  const harness = await setup(t);
  try {
    await harness.env.run(() => harness.context.startReading('甲。乙。丙。丁。'));
    assert.equal(harness.context.ttsState.currentSentenceIndex, 2);
    await harness.env.run(() => harness.context.startReading('甲。乙。丙。丁。', 0));
    assert.equal(harness.context.ttsState.currentSentence, '甲。');
    harness.setProgress(100);
    await harness.render();
    await harness.env.run(() => harness.context.startReading('甲。乙。丙。丁。'));
    assert.equal(harness.context.ttsState.currentSentenceIndex, 3);
  } finally {
    await harness.close();
  }
});

test('TTS 停止后记住精确句子，播放器按钮从新的屏幕阅读进度重新锚定', async t => {
  const harness = await setup(t);
  try {
    await harness.env.run(() => harness.context.toggleTts());
    await harness.waitForPlayback();
    assert.equal(harness.context.ttsState.currentSentenceIndex, 2);
    await harness.env.run(() => harness.context.nextSentence());
    await harness.env.run(() => harness.context.stop());
    await harness.env.run(() => harness.context.toggleTts());
    assert.equal(harness.context.ttsState.currentSentenceIndex, 3, '同一位置重启应记住第四句');
    harness.setProgress(25);
    await harness.render();
    await harness.env.run(() =>
      harness.env.container
        .querySelector<HTMLButtonElement>('[aria-label="从当前屏幕位置开始读"]')!
        .click(),
    );
    await harness.waitForPlayback();
    assert.equal(harness.context.ttsState.currentSentenceIndex, 1);
  } finally {
    await harness.close();
  }
});

test('TTS EPUB 按章节内进度起读、跳过空章并连续换章，手动换章停止', async t => {
  const harness = await setup(t, 'epub');
  try {
    harness.setProgress(25);
    await harness.render();
    await harness.env.run(() => harness.context.toggleTts());
    await harness.waitForPlayback();
    assert.equal(harness.context.ttsState.currentSentence, '末句。');
    assert.equal(harness.context.readingPosition?.chapterIndex, 0);
    const cancelsBeforeCrossing = harness.cancelCount;
    await harness.env.run(() => harness.calls.at(-1)!.onend?.({} as SpeechSynthesisEvent));
    assert.equal(harness.chapter, 2);
    assert.equal(harness.context.ttsState.isPlaying, true);
    assert.equal(harness.context.readingPosition?.chapterIndex, 2);
    assert.equal(harness.context.readingPosition?.sentenceIndex, 0);
    assert.equal(harness.context.ttsState.currentSentence, '后句。');
    assert.equal(harness.context.ttsState.totalSentences, 4);
    assert.equal(harness.cancelCount, cancelsBeforeCrossing + 1, '自动翻章只有正常切句的 cancel');
    await harness.env.run(() => harness.context.prevSentence());
    assert.equal(harness.chapter, 0, '上一句也应自动返回上一章');
    assert.equal(harness.context.ttsState.isPlaying, true);
    await harness.env.run(() => harness.navigate(2));
    assert.equal(harness.context.ttsState.isPlaying, false, '用户手动换章停止朗读');
  } finally {
    await harness.close();
  }
});

test('TTS EPUB 从中间章节开始自动跳过空章，读到书尾才自然结束', async t => {
  const harness = await setup(t, 'epub');
  try {
    harness.setProgress(0);
    await harness.render();
    await harness.env.run(() => harness.navigate(1));
    await harness.env.run(() => harness.context.toggleTts());
    await harness.waitForPlayback();
    assert.equal(harness.chapter, 2, '空章起读后画面自动跟随第一个有文本的章节');
    assert.equal(harness.context.ttsState.currentSentence, '后句。');
    assert.equal(harness.context.ttsState.totalSentences, 2);
    await harness.env.run(() => harness.calls.at(-1)!.onend?.({} as SpeechSynthesisEvent));
    assert.equal(harness.context.ttsState.currentSentence, '终句。');
    assert.equal(harness.context.ttsState.isPlaying, true);
    await harness.env.run(() => harness.calls.at(-1)!.onend?.({} as SpeechSynthesisEvent));
    assert.equal(harness.chapter, 2);
    assert.equal(harness.context.ttsState.isPlaying, false);
    assert.equal(harness.context.ttsState.progress, 100);
    assert.equal(harness.context.readingPosition, null);
  } finally {
    await harness.close();
  }
});

test('TTS EPUB 自动翻章后切换书籍，即使章节索引相同也必须停止', async t => {
  const harness = await setup(t, 'epub');
  try {
    harness.setProgress(25);
    await harness.render();
    await harness.env.run(() => harness.context.toggleTts());
    await harness.waitForPlayback();
    await harness.env.run(() => harness.calls.at(-1)!.onend?.({} as SpeechSynthesisEvent));
    assert.equal(harness.chapter, 2);
    assert.equal(harness.context.ttsState.isPlaying, true);
    harness.setBookId('another-epub');
    await harness.render();
    assert.equal(harness.chapter, 2);
    assert.equal(harness.context.ttsState.isPlaying, false);
    assert.equal(harness.context.readingPosition, null);
  } finally {
    await harness.close();
  }
});

test('TTS EPUB 切句时用户同时手动跳章，不得被自动跟随拉回', async t => {
  const harness = await setup(t, 'epub');
  try {
    harness.setProgress(25);
    await harness.render();
    await harness.env.run(() => harness.context.toggleTts());
    await harness.waitForPlayback();
    await harness.env.run(() => {
      harness.calls.at(-1)!.onend?.({} as SpeechSynthesisEvent);
      harness.navigate(1);
    });
    assert.equal(harness.chapter, 1);
    assert.equal(harness.context.ttsState.isPlaying, false);
    assert.equal(harness.context.readingPosition, null);
  } finally {
    await harness.close();
  }
});

test('TTS 准备期间停止或换书不会迟到出声', async t => {
  const harness = await setup(t);
  try {
    await harness.env.run(() => {
      harness.context.toggleTts();
      harness.context.stop();
    });
    await harness.env.run(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    assert.equal(harness.calls.length, 0);
    await harness.env.run(() => harness.context.toggleTts());
    harness.setBookId('another-book');
    await harness.render();
    await harness.env.run(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    assert.equal(harness.context.ttsState.isPlaying, false);
    assert.equal(harness.context.isPreparingText, false);
  } finally {
    await harness.close();
  }
});
