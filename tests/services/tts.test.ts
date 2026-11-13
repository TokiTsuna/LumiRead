import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  splitTextIntoSentences,
  TtsService,
  ttsService,
  type TtsSynthesisEngine,
} from '../../src/services/tts';
import { exportHighlightsToMarkdown, flushPendingObjectUrls } from '../../src/utils/exporter';

interface FakeEngine extends TtsSynthesisEngine {
  speakCalls: SpeechSynthesisUtterance[];
  pauseCount: number;
  resumeCount: number;
  cancelCount: number;
  speaking: boolean;
  pending: boolean;
}

function createFakeEngine(overrides: Partial<FakeEngine> = {}): FakeEngine {
  const engine: FakeEngine = {
    speakCalls: [],
    pauseCount: 0,
    resumeCount: 0,
    cancelCount: 0,
    speaking: false,
    pending: false,
    speak(utterance) {
      engine.speakCalls.push(utterance);
    },
    cancel() {
      engine.cancelCount++;
    },
    pause() {
      engine.pauseCount++;
    },
    resume() {
      engine.resumeCount++;
    },
    getVoices() {
      return [];
    },
    ...overrides,
  };
  return engine;
}

/**
 * B-43：Node 测试环境没有 SpeechSynthesisUtterance 构造器。
 * 用最小替身记录回调，便于手动派发外部取消/结束事件。
 */
function installUtteranceStub(): () => void {
  const original = (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
  class FakeUtterance {
    text: string;
    rate = 1;
    pitch = 1;
    voice: unknown = null;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((event: { error: string }) => void) | null = null;
    constructor(text: string) {
      this.text = text;
    }
  }
  (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = FakeUtterance;
  return () => {
    (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = original;
  };
}

test('[S6] 外部取消的 utterance 触发恢复而非死锁，连续恢复超限后彻底停止', () => {
  const restoreUtterance = installUtteranceStub();
  const engine = createFakeEngine();
  const service = new TtsService({ engine });

  try {
    // 1. 开始朗读（三句话），首句 speak 一次
    service.startReading('第一句话。第二句话。第三句话。');
    assert.equal(service.getState().isPlaying, true);
    assert.equal(engine.speakCalls.length, 1);

    // 2. 模拟外部取消：当前 utterance 收到 canceled 错误（requestId 仍匹配）。
    //    旧实现直接 return，状态机死锁在 isPlaying；新实现必须重播当前句。
    const first = engine.speakCalls[0] as unknown as {
      text: string;
      onerror: (e: unknown) => void;
    };
    first.onerror({ error: 'canceled' });
    assert.equal(service.getState().isPlaying, true, '外部取消后仍应处于播放态（恢复）');
    assert.equal(engine.speakCalls.length, 2, '外部取消必须触发当前句重播');
    assert.ok(
      (engine.speakCalls[1] as unknown as { text: string }).text.includes('第一句话'),
      '重播的应是当前句',
    );

    // 3. onstart 成功后恢复计数清零
    const replay = engine.speakCalls[1] as unknown as { onstart: () => void };
    replay.onstart();
    assert.equal(
      (service as unknown as { consecutiveRecoveries: number }).consecutiveRecoveries,
      0,
    );

    // 4. 连续外部取消达到上限：不再重试，彻底停止。
    //    onstart 已清零计数；每次错误消耗一次恢复（重播），上限 3 次，
    //    第 4 次错误时计数已达上限 → stop()。
    const speakCountBefore = engine.speakCalls.length;
    const cancelLatestUtterance = (): void => {
      const synthesized = engine.speakCalls[engine.speakCalls.length - 1] as unknown as {
        onerror: (e: unknown) => void;
      };
      synthesized.onerror({ error: 'interrupted' });
    };
    cancelLatestUtterance();
    cancelLatestUtterance();
    cancelLatestUtterance();
    assert.equal(engine.speakCalls.length - speakCountBefore, 3, '前三次外部取消各重播一次');
    assert.equal(service.getState().isPlaying, true, '三次重试内仍保持播放态');
    cancelLatestUtterance();
    assert.equal(
      service.getState().isPlaying,
      false,
      '连续恢复超过上限（3 次）后必须彻底停止，避免无限重试',
    );

    // 5. 暂停状态下的外部取消不得触发重播（由 resume() 处理边界）
    service.startReading('另一段话。继续。');
    const baselineAfterStart = engine.speakCalls.length;
    assert.ok(baselineAfterStart >= 1);
    service.pause();
    const pausedUtterance = engine.speakCalls[engine.speakCalls.length - 1] as unknown as {
      onerror: (e: unknown) => void;
    };
    pausedUtterance.onerror({ error: 'canceled' });
    assert.equal(
      engine.speakCalls.length,
      baselineAfterStart,
      '暂停中的外部取消不应立即重播（保持暂停，由 resume 处理）',
    );
    assert.equal(service.getState().isPaused, true);
  } finally {
    service.stop();
    restoreUtterance();
  }
});

test('[S6] 看门狗：引擎静默死亡超阈值后恢复一次，连续恢复达上限后停止 (B-43)', t => {
  const restoreUtterance = installUtteranceStub();
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: 1_000_000 });
  const engine = createFakeEngine();
  const service = new TtsService({ engine });

  try {
    service.startReading('第一句话。第二句话。');
    assert.equal(engine.speakCalls.length, 1);

    // +10s：距上次 utterance 活动 10s，未超过 15s 阈值 → 不恢复
    t.mock.timers.tick(10_000);
    assert.equal(engine.speakCalls.length, 1, '阈值内的句间空隙不得误触发恢复');

    // +20s：静默 20s > 15s → 恢复 #1
    t.mock.timers.tick(10_000);
    assert.equal(engine.speakCalls.length, 2, '静默死亡超过阈值后必须恢复播放');

    // 连续恢复 #2、#3
    t.mock.timers.tick(20_000);
    assert.equal(engine.speakCalls.length, 3);
    t.mock.timers.tick(20_000);
    assert.equal(engine.speakCalls.length, 4);

    // 达到 3 次上限后再静默 → 彻底停止，不再无限重试
    t.mock.timers.tick(20_000);
    assert.equal(service.getState().isPlaying, false, '连续恢复达到上限后必须停止');
  } finally {
    service.stop();
    restoreUtterance();
  }
});

test('[S6] 心跳开关：开启时每 10s pause+resume，关闭后看门狗仍能恢复 (C-11)', t => {
  const restoreUtterance = installUtteranceStub();
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: 2_000_000 });

  const heartbeatEngine = createFakeEngine({ speaking: true, pending: true });
  const silentEngine = createFakeEngine({ speaking: true, pending: true });
  const withHeartbeat = new TtsService({ engine: heartbeatEngine });
  const withoutHeartbeat = new TtsService({
    engine: silentEngine,
    enableLegacyKeepAlive: false,
  });

  try {
    withHeartbeat.startReading('长句子。');
    withoutHeartbeat.startReading('长句子。');
    t.mock.timers.tick(10_000);

    // 心跳开启：长单句播放时每个 10s 周期都 pause()+resume() 一次
    assert.ok(heartbeatEngine.pauseCount >= 1, '心跳开启时必须触发 pause()');
    assert.ok(heartbeatEngine.resumeCount >= 1, '心跳开启时必须触发 resume()');
    // 心跳关闭：不得再调用 pause()/resume()
    assert.equal(silentEngine.pauseCount, 0, '关闭心跳后不得调用 pause()');
    assert.equal(silentEngine.resumeCount, 0, '关闭心跳后不得调用 resume()');

    // 关闭心跳后：引擎静默死亡（speaking/pending 均为 false），看门狗仍须恢复
    silentEngine.speaking = false;
    silentEngine.pending = false;
    const speaksBefore = silentEngine.speakCalls.length;
    t.mock.timers.tick(10_000); // 距上次活动 20s > 15s
    assert.ok(
      silentEngine.speakCalls.length > speaksBefore,
      '关闭心跳后看门狗仍须在静默超阈值后 recoverPlayback',
    );
    assert.equal(withoutHeartbeat.getState().isPlaying, true);
  } finally {
    withHeartbeat.stop();
    withoutHeartbeat.stop();
    restoreUtterance();
  }
});

test('[S6] stop() 摘除 utterance 回调：迟到的 interrupted 不得复活播放 (B-43)', () => {
  const restoreUtterance = installUtteranceStub();
  const engine = createFakeEngine();
  const service = new TtsService({ engine });

  try {
    service.startReading('第一句话。');
    const utterance = engine.speakCalls[0] as unknown as {
      onstart: (() => void) | null;
      onend: (() => void) | null;
      onerror: ((event: { error: string }) => void) | null;
    };
    const lateError = utterance.onerror;
    assert.equal(typeof lateError, 'function');

    service.stop();
    assert.equal(utterance.onstart, null, 'stop() 必须摘除 onstart');
    assert.equal(utterance.onend, null, 'stop() 必须摘除 onend');
    assert.equal(utterance.onerror, null, 'stop() 必须摘除 onerror');
    assert.equal(service.getState().isPlaying, false);

    // 迟到的外部取消（捕获自 stop 之前的回调）不得把状态机拉回播放态
    lateError?.({ error: 'interrupted' });
    assert.equal(service.getState().isPlaying, false);
  } finally {
    service.stop();
    restoreUtterance();
  }
});

test('[S6] resume() 在引擎 speaking/pending 均为空时重播当前句 (B-43)', () => {
  const restoreUtterance = installUtteranceStub();
  const engine = createFakeEngine();
  const service = new TtsService({ engine });

  try {
    service.startReading('第一句话。第二句话。');
    const speaksBeforePause = engine.speakCalls.length;
    service.pause();
    assert.equal(service.getState().isPaused, true);

    // 引擎没有在途语音（例如刚好停在句子边界）时，resume 必须重播当前句
    service.resume();
    assert.equal(service.getState().isPaused, false);
    assert.ok(engine.speakCalls.length > speaksBeforePause, 'resume() 必须重播当前句');
    assert.ok(
      (
        engine.speakCalls[engine.speakCalls.length - 1] as unknown as { text: string }
      ).text.includes('第一句话'),
      '重播的应是当前句',
    );
  } finally {
    service.stop();
    restoreUtterance();
  }
});

test('8. TTS 智能分句与小数/版本号保护 (splitTextIntoSentences)', () => {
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

test('29. 笔记导出格式验证与 TTS 智能语种检测', () => {
  // 1. Export Markdown note formatting check
  const origDoc = (globalThis as { document?: unknown }).document;
  const origBlob = (globalThis as { Blob?: unknown }).Blob;
  const origURL = (globalThis as { URL?: unknown }).URL;

  try {
    let capturedMarkdown = '';
    (globalThis as { Blob?: unknown }).Blob = class MockBlob {
      constructor(content: unknown[]) {
        capturedMarkdown = content.join('');
      }
    };
    (globalThis as { URL?: unknown }).URL = {
      createObjectURL: () => 'blob:mock-url',
      revokeObjectURL: () => {},
    };
    (globalThis as { document?: unknown }).document = {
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
      fileSize: 2048,
      addedAt: Date.now(),
      lastReadAt: Date.now(),
      readingProgress: 0,
    };
    const highlights = [
      {
        id: 'hl-1',
        bookId: 'test-book-1',
        text: '重点摘录内容',
        note: '这是一条深入思考的批注内容\n第二行思考',
        color: 'yellow' as const,
        createdAt: Date.now(),
      },
    ];

    exportHighlightsToMarkdown(book, highlights);
    // B-52：导出会登记 120s 的 revoke 定时器与 pending URL 集合（模块级状态）。
    // 本用例跑在 tests/utils/exporter.test.ts 之前，必须清空这些全局状态，
    // 否则后续关于 pending 集合的断言会被本用例污染（测试顺序耦合）。
    flushPendingObjectUrls();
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
    (globalThis as { document?: unknown }).document = origDoc;
    (globalThis as { Blob?: unknown }).Blob = origBlob;
    (globalThis as { URL?: unknown }).URL = origURL;
  }

  // 2. TTS Voice Language Preference（B-43：用注入假引擎的独立实例，不改单例全局状态）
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

  const voiceService = new TtsService({
    engine: createFakeEngine({ getVoices: () => [zhVoice, enVoice] }),
  });
  const detect = (text: string): SpeechSynthesisVoice | null =>
    (
      voiceService as unknown as {
        getPreferredVoiceForText: (t: string) => SpeechSynthesisVoice | null;
      }
    ).getPreferredVoiceForText(text);

  assert.equal(
    detect('你好，这是中文测试内容。')?.lang,
    'zh-CN',
    'Chinese text must select Chinese voice',
  );
  assert.equal(
    detect('Hello, this is pure English text without any CJK.')?.lang,
    'en-US',
    'English text must select English voice',
  );
});

test('50. TTS 语音参数即时更新与试听同步 (New Bug 2.4)', () => {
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

test('54. stop() 后播放状态与当前句归零 (C-54)', () => {
  const restoreUtterance = installUtteranceStub();
  const engine = createFakeEngine();
  const service = new TtsService({ engine });

  try {
    // 模拟 TTS 正在播放
    service.startReading('正在朗读第一章的内容...');
    assert.equal(service.getState().isPlaying, true);
    assert.equal(service.getState().currentSentence, '正在朗读第一章的内容...');

    // stop() 必须真正触发状态归零（不依赖测试自己调用 stop 的自证式断言）
    service.stop();
    assert.equal(service.getState().isPlaying, false);
    assert.equal(service.getState().isPaused, false);
    assert.equal(service.getState().currentText, '');
    assert.equal(service.getState().currentSentence, '');
    assert.ok(engine.cancelCount >= 1, 'stop() 必须取消引擎队列');
  } finally {
    service.stop();
    restoreUtterance();
  }
});

test('63. TTS 音调/音色修改会重启当前播放以实时生效', async () => {
  const restoreUtterance = installUtteranceStub();
  const engine = createFakeEngine();
  const service = new TtsService({ engine });

  let restartCount = 0;
  const originalSpeakSample = service.speakSample.bind(service);
  service.speakSample = (text?: string) => {
    restartCount++;
    originalSpeakSample(text);
  };

  try {
    service.stop();
    service.speakSample('live update test');
    assert.equal(service.getState().isPlaying, true);
    assert.equal(restartCount, 1, 'initial sample should play once');

    // Changing pitch while playing must schedule a restart of the active sample
    service.setPitch(1.5);
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.ok(restartCount >= 2, 'pitch change must restart current playback');
  } finally {
    service.stop();
    restoreUtterance();
  }
});

afterEach(() => ttsService.stop());

test('TTS 精确句子索引随起点、切句、暂停和停止同步', () => {
  const restore = installUtteranceStub();
  const engine = createFakeEngine();
  const service = new TtsService({ engine });
  try {
    service.startReading('第一句。第二句。第三句。', 1);
    assert.equal(service.getState().currentSentenceIndex, 1);
    assert.equal(service.getState().totalSentences, 3);
    assert.equal(service.getState().currentSentence, '第二句。');
    service.pause();
    assert.equal(service.getState().currentSentenceIndex, 1);
    service.nextSentence();
    assert.equal(service.getState().currentSentenceIndex, 2);
    service.prevSentence();
    assert.equal(service.getState().currentSentenceIndex, 1);
    service.stop();
    assert.equal(service.getState().currentSentenceIndex, 0);
    assert.equal(service.getState().totalSentences, 0);
  } finally {
    service.stop();
    restore();
  }
});

test('TTS 自然切句与章节预分句保持索引映射，完成后清空句子状态', () => {
  const restore = installUtteranceStub();
  const engine = createFakeEngine();
  const service = new TtsService({ engine });
  const states: ReturnType<TtsService['getState']>[] = [];
  const unsubscribe = service.subscribe(state => states.push(state));
  try {
    // Chapters without terminal punctuation must remain separate utterances.
    service.startReading('第一章\n\n第二章', 0, ['第一章', '第二章']);
    assert.equal(service.getState().totalSentences, 2);
    engine.speakCalls.at(-1)!.onend?.({} as SpeechSynthesisEvent);
    assert.equal(service.getState().currentSentenceIndex, 1);
    assert.equal(service.getState().currentSentence, '第二章');
    assert.ok(
      states
        .filter(state => state.isPlaying)
        .every(state => state.currentSentence === ['第一章', '第二章'][state.currentSentenceIndex]),
    );
    engine.speakCalls.at(-1)!.onend?.({} as SpeechSynthesisEvent);
    assert.equal(service.getState().isPlaying, false);
    assert.equal(service.getState().totalSentences, 0);
    assert.equal(service.getState().currentSentenceIndex, 0);
    assert.equal(service.getState().progress, 100);
    service.speakSample('试听。');
    assert.equal(service.getState().totalSentences, 1);
    engine.speakCalls.at(-1)!.onend?.({} as SpeechSynthesisEvent);
    assert.equal(service.getState().totalSentences, 0);
  } finally {
    unsubscribe();
    service.stop();
    restore();
  }
});

test('TTS 起始句索引夹紧到有效整数，空文本不保留旧句子状态', () => {
  const restore = installUtteranceStub();
  const service = new TtsService({ engine: createFakeEngine() });
  try {
    for (const [input, expected] of [
      [-2, 0],
      [100, 1],
      [1.9, 1],
      [NaN, 0],
    ]) {
      service.startReading('首句。末句。', input);
      assert.equal(service.getState().currentSentenceIndex, expected);
    }
    service.startReading('  ');
    assert.equal(service.getState().isPlaying, false);
    assert.equal(service.getState().totalSentences, 0);
    assert.equal(service.getState().currentSentence, '');
  } finally {
    service.stop();
    restore();
  }
});
