import assert from 'node:assert/strict';
import test from 'node:test';
import { createTtsController, type TtsReaderState } from '@/controllers/ttsController';
import { TtsService } from '@/services/tts';

test('TTS Controller 在 EPUB 自动切章时保留播放，手动切章或会话替换时停止', t => {
  const service = new TtsService();
  const stop = t.mock.method(service, 'stop');
  const reader: TtsReaderState = {
    currentBook: {
      id: 'tts-epub',
      format: 'epub',
      title: 'EPUB',
      fileSize: 1,
      addedAt: 1,
      lastReadAt: 1,
      readingProgress: 0,
    },
    mdParseResult: null,
    epubParseResult: null,
    currentChapterIndex: 0,
    sessionEpoch: 1,
  };
  const controller = createTtsController({
    service,
    getReader: () => reader,
    getProgress: () => 0,
    updateSettings() {},
    selectChapter() {},
  });

  controller.syncLocation(reader);
  assert.equal(stop.mock.callCount(), 1);
  controller.syncLocation({ ...reader, currentChapterIndex: 1, chapterChangeSource: 'tts' });
  assert.equal(stop.mock.callCount(), 1);
  controller.syncLocation({ ...reader, currentChapterIndex: 2, chapterChangeSource: 'user' });
  assert.equal(stop.mock.callCount(), 2);
  controller.syncLocation({
    ...reader,
    currentChapterIndex: 2,
    sessionEpoch: 2,
    chapterChangeSource: 'tts',
  });
  assert.equal(stop.mock.callCount(), 3);
});
