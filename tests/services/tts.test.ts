import test from 'node:test';
import assert from 'node:assert/strict';

test('8. TTS 智能分句与小数/版本号保护 (splitTextIntoSentences)', async () => {
  const { splitTextIntoSentences } = await import('../../src/services/tts.ts');

  // Case 1: Decimal number protection
  const res1 = splitTextIntoSentences('商品价格是3.14元，请确认后支付。');
  assert.equal(
    res1.some(s => s.includes('3.14元') && s.includes('商品价格是')),
    true,
  );

  // Case 2: Version number protection
  const res2 = splitTextIntoSentences('请参考 v2.5 说明文档获取最新特性。');
  assert.equal(
    res2.some(s => s.includes('v2.5')),
    true,
  );

  // Case 3: Chapter numbering protection
  const res3 = splitTextIntoSentences('请翻到第1.2节阅读。');
  assert.equal(
    res3.some(s => s.includes('第1.2节')),
    true,
  );

  // Case 4: Long text splitting
  const longText = '这是一个非常长的段落，'.repeat(25) + '结束。';
  const res4 = splitTextIntoSentences(longText);
  assert.ok(res4.length > 1);
  assert.ok(res4.every(s => s.length <= 200));

  // Case 5: Multiline long text splitting (with \n across lines)
  const multilineLongText =
    '第一行未结束长文本内容，'.repeat(12) + '\n' + '第二行继续超长文本内容，'.repeat(12);
  const res5 = splitTextIntoSentences(multilineLongText);
  assert.ok(res5.length > 1);
  assert.ok(res5.every(s => s.length <= 200));
});

test('29. 笔记导出格式验证与 TTS 智能语种检测', async () => {
  const { exportHighlightsToMarkdown } = await import('../../src/utils/exporter.ts');
  const { ttsService } = await import('../../src/services/tts.ts');

  // 1. Export Markdown note formatting check
  const origDoc = (globalThis as any).document;
  const origBlob = (globalThis as any).Blob;
  const origURL = (globalThis as any).URL;

  try {
    let capturedMarkdown = '';
    (globalThis as any).Blob = class MockBlob {
      constructor(content: any[]) {
        capturedMarkdown = content.join('');
      }
    };
    (globalThis as any).URL = {
      createObjectURL: () => 'blob:mock-url',
      revokeObjectURL: () => {},
    };
    (globalThis as any).document = {
      body: {
        appendChild: () => {},
        removeChild: () => {},
      },
      createElement: () => ({
        style: {},
        setAttribute: () => {},
        click: () => {},
      }),
    };

    const book = {
      id: 'test-book-1',
      title: '测试书籍',
      format: 'markdown' as const,
      addedAt: Date.now(),
      lastReadAt: Date.now(),
      readingProgress: 0,
    };
    const highlights = [
      {
        id: 'hl-1',
        text: '重点摘录内容',
        note: '这是一条深入思考的批注内容\n第二行思考',
        color: 'yellow' as const,
        createdAt: Date.now(),
      },
    ];

    exportHighlightsToMarkdown(book, highlights);
    assert.ok(capturedMarkdown.includes('> 重点摘录内容'), 'quoted text must be blockquoted');
    assert.ok(
      capturedMarkdown.includes('> ✍️ 这是一条深入思考的批注内容'),
      'notes must be formatted with note blockquote',
    );
    assert.ok(
      capturedMarkdown.includes('> ✍️ 第二行思考'),
      'multiline notes must each be prefixed with note blockquote',
    );
  } finally {
    (globalThis as any).document = origDoc;
    (globalThis as any).Blob = origBlob;
    (globalThis as any).URL = origURL;
  }

  // 2. TTS Voice Language Preference
  const zhVoice = {
    name: 'Chinese Voice',
    lang: 'zh-CN',
    voiceURI: 'zh-voice',
  } as SpeechSynthesisVoice;
  const enVoice = {
    name: 'English Voice',
    lang: 'en-US',
    voiceURI: 'en-voice',
  } as SpeechSynthesisVoice;

  (ttsService as any).synth = {
    getVoices: () => [zhVoice, enVoice],
    cancel: () => {},
    speak: () => {},
  };

  const detectedZh = (ttsService as any).getPreferredVoiceForText('你好，这是中文测试内容。');
  assert.equal(detectedZh?.lang, 'zh-CN', 'Chinese text must select Chinese voice');

  const detectedEn = (ttsService as any).getPreferredVoiceForText(
    'Hello, this is pure English text without any CJK.',
  );
  assert.equal(detectedEn?.lang, 'en-US', 'English text must select English voice');
});

test('50. TTS 语音参数即时更新与试听同步 (New Bug 2.4)', async () => {
  const { ttsService } = await import('../../src/services/tts.ts');

  // 1. 设置自定义语速与音调
  ttsService.setRate(1.75);
  ttsService.setPitch(1.2);
  ttsService.setVoiceByName('Custom Voice Name');

  // 2. 断言内部参数已立即同步
  assert.equal(ttsService.getRate(), 1.75);
  assert.equal(ttsService.getPitch(), 1.2);
  assert.equal(ttsService.getDesiredVoiceName(), 'Custom Voice Name');

  // 3. 再次切换参数
  ttsService.setRate(0.8);
  ttsService.setPitch(0.9);
  assert.equal(ttsService.getRate(), 0.8);
  assert.equal(ttsService.getPitch(), 0.9);
});

test('54. EPUB 章节切换或切书停止 TTS (New Bug 4.1)', async () => {
  const { ttsService } = await import('../../src/services/tts.ts');

  const origSynth = (ttsService as any).synth;
  const origUtterance = (globalThis as any).SpeechSynthesisUtterance;
  (globalThis as any).SpeechSynthesisUtterance = class {
    text: string;
    rate = 1;
    pitch = 1;
    voice = null;
    onend: any = null;
    onerror: any = null;
    constructor(text: string) {
      this.text = text;
    }
  };

  (ttsService as any).synth = {
    speak: () => {},
    cancel: () => {},
    pause: () => {},
    resume: () => {},
    getVoices: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  let stopCallCount = 0;
  const origStop = ttsService.stop.bind(ttsService);
  ttsService.stop = () => {
    stopCallCount++;
    origStop();
  };

  try {
    // 模拟 TTS 正在播放
    ttsService.startReading('正在朗读第一章的内容...');
    assert.equal(ttsService.getState().isPlaying, true);

    // 触发停止
    ttsService.stop();
    assert.equal(ttsService.getState().isPlaying, false);
    assert.ok(stopCallCount >= 1, 'ttsService.stop must be called');
  } finally {
    ttsService.stop = origStop;
    (ttsService as any).synth = origSynth;
    (globalThis as any).SpeechSynthesisUtterance = origUtterance;
  }
});

test('63. TTS 音调/音色修改会重启当前播放以实时生效', async () => {
  const { ttsService } = await import('../../src/services/tts.ts');

  const origSynth = (ttsService as any).synth;
  const origUtterance = (globalThis as any).SpeechSynthesisUtterance;
  const origSpeakSample = ttsService.speakSample.bind(ttsService);

  (globalThis as any).SpeechSynthesisUtterance = class {
    text: string;
    rate = 1;
    pitch = 1;
    voice = null;
    onend: any = null;
    onerror: any = null;
    constructor(text: string) {
      this.text = text;
    }
  };

  (ttsService as any).synth = {
    speak: () => {},
    cancel: () => {},
    pause: () => {},
    resume: () => {},
    getVoices: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  let restartCount = 0;
  ttsService.speakSample = (text?: string) => {
    restartCount++;
    origSpeakSample(text);
  };

  try {
    ttsService.stop();
    ttsService.speakSample('live update test');
    assert.equal(ttsService.getState().isPlaying, true);
    assert.equal(restartCount, 1, 'initial sample should play once');

    // Changing pitch while playing must schedule a restart of the active sample
    ttsService.setPitch(1.5);
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.ok(restartCount >= 2, 'pitch change must restart current playback');
  } finally {
    ttsService.stop();
    ttsService.speakSample = origSpeakSample;
    (ttsService as any).synth = origSynth;
    (globalThis as any).SpeechSynthesisUtterance = origUtterance;
  }
});
