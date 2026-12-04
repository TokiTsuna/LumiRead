import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  splitTextIntoSentences,
  TtsService,
  ttsService,
  type TtsSynthesisEngine,
} from '../../src/services/tts';
import { exportHighlightsToMarkdown, flushPendingObjectUrls } from '../../src/utils/exporter';
import { buildRemainingBookText, buildRemainingBookTextChunked } from '../../src/services/ttsText';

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
  const original = Object.getOwnPropertyDescriptor(globalThis, 'SpeechSynthesisUtterance');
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
    if (original) Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', original);
    else Reflect.deleteProperty(globalThis, 'SpeechSynthesisUtterance');
  };
}

test('Desktop TTS refuses a network voice and never falls back to an unverified default', () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { electronAPI: { isElectron: true } },
  });
  const restore = installUtteranceStub();
  const remote = {
    name: 'Remote',
    voiceURI: 'remote',
    lang: 'en-US',
    default: true,
    localService: false,
  };
  const local = { ...remote, name: 'Local', voiceURI: 'local', localService: true };
  let voices = [remote];
  const engine = createFakeEngine({ getVoices: () => voices });
  const service = new TtsService({ engine });
  try {
    service.setVoice(remote);
    service.speakSample('Text');
    service.startReading('Text.');
    assert.equal(engine.speakCalls.length, 0);
    assert.deepEqual(service.getVoices(), []);
    voices = [remote, local];
    service.speakSample('Text');
    assert.equal(engine.speakCalls[0]?.voice, local);
  } finally {
    service.stop();
    restore();
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('没有语音列表订阅时，首次朗读仍使用延迟加载的指定发音人', () => {
  const restore = installUtteranceStub();
  const voice = {
    name: 'Chosen',
    voiceURI: 'chosen',
    lang: 'en-US',
    default: false,
    localService: true,
  };
  const defaultVoice = { ...voice, name: 'Default', voiceURI: 'default', default: true };
  let voices: SpeechSynthesisVoice[] = [];
  const engine = createFakeEngine({ getVoices: () => voices });
  const service = new TtsService({ engine });
  try {
    service.setVoiceByName(voice.name);
    voices = [defaultVoice, voice];
    service.startReading('First sentence. Second sentence.');
    assert.equal(engine.speakCalls[0]?.voice, voice);
  } finally {
    service.stop();
    restore();
  }
});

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
    assert.equal(service.getState().isPlaying, true);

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

    // 静默恰好 15s：未超过阈值，不恢复，也不得盲发 pause()+resume()。
    t.mock.timers.tick(15_000);
    assert.equal(engine.speakCalls.length, 1, '阈值内的句间空隙不得误触发恢复');
    assert.equal(engine.pauseCount, 0);
    assert.equal(engine.resumeCount, 0);

    // 静默超过 15s 后，下一次看门狗检查恢复。
    t.mock.timers.tick(1_000);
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

test('[S6] TTS 单句实际连续播放超过 12 秒才保活，关闭心跳后看门狗仍能恢复', t => {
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
    heartbeatEngine.speakCalls.at(-1)!.onstart?.({} as SpeechSynthesisEvent);
    silentEngine.speakCalls.at(-1)!.onstart?.({} as SpeechSynthesisEvent);
    t.mock.timers.tick(10_000);

    assert.equal(heartbeatEngine.pauseCount, 0, '单句播放 10 秒时不得打断');
    assert.equal(heartbeatEngine.resumeCount, 0);
    t.mock.timers.tick(2_000);
    assert.equal(heartbeatEngine.pauseCount, 0, '单句恰好 12 秒时不得打断');
    t.mock.timers.tick(1_000);
    assert.equal(heartbeatEngine.pauseCount, 1, '单句超过 12 秒时保活一次');
    assert.equal(heartbeatEngine.resumeCount, 1);

    t.mock.timers.tick(12_000);
    assert.equal(heartbeatEngine.pauseCount, 1, '保活后重新计算连续播放时长');
    t.mock.timers.tick(1_000);
    assert.equal(heartbeatEngine.pauseCount, 2, '长句继续播放超过 12 秒时再次保活');
    assert.equal(silentEngine.pauseCount, 0, '关闭心跳后不得调用 pause()');
    assert.equal(silentEngine.resumeCount, 0, '关闭心跳后不得调用 resume()');

    // 关闭心跳后：引擎静默死亡（speaking/pending 均为 false），看门狗仍须恢复
    silentEngine.speaking = false;
    silentEngine.pending = false;
    const speaksBefore = silentEngine.speakCalls.length;
    t.mock.timers.tick(10_000);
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

test('TTS 连续朗读多个 2～8 秒短句时全程不发送保活脉冲', t => {
  const restore = installUtteranceStub();
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: 0 });
  const engine = createFakeEngine({ speaking: true });
  const service = new TtsService({ engine });
  try {
    service.startReading('甲。乙。丙。丁。');
    for (const duration of [2_000, 8_000, 5_000, 8_000]) {
      const utterance = engine.speakCalls.at(-1)!;
      utterance.onstart?.({} as SpeechSynthesisEvent);
      t.mock.timers.tick(duration);
      utterance.onend?.({} as SpeechSynthesisEvent);
    }
    assert.equal(engine.speakCalls.length, 4);
    assert.equal(engine.pauseCount, 0);
    assert.equal(engine.resumeCount, 0);
    assert.equal(service.getState().isPlaying, false);
  } finally {
    service.stop();
    restore();
  }
});

test('TTS 单句超过保活阈值但引擎没有 speaking 时不得发送脉冲，切句后从零计时', t => {
  const restore = installUtteranceStub();
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: 0 });
  const engine = createFakeEngine({ speaking: true });
  const service = new TtsService({ engine });
  try {
    service.startReading('长句。下一句。');
    engine.speakCalls.at(-1)!.onstart?.({} as SpeechSynthesisEvent);
    t.mock.timers.tick(12_000);
    engine.speaking = false;
    engine.pending = true;
    t.mock.timers.tick(1_000);
    assert.equal(engine.pauseCount, 0, '超过 12 秒也必须确认 speaking');
    assert.equal(engine.resumeCount, 0);
    engine.speakCalls.at(-1)!.onend?.({} as SpeechSynthesisEvent);
    engine.speaking = true;
    engine.pending = false;
    engine.speakCalls.at(-1)!.onstart?.({} as SpeechSynthesisEvent);
    t.mock.timers.tick(12_000);
    assert.equal(engine.pauseCount, 0, '上一句时长不能累计到下一句');
    t.mock.timers.tick(1_000);
    assert.equal(engine.pauseCount, 1);
    assert.equal(engine.resumeCount, 1);
    assert.equal(engine.speakCalls.length, 2, '保活不应重播或创建新的 utterance');
    service.stop();
    t.mock.timers.tick(30_000);
    assert.equal(engine.pauseCount, 1, '停止后不残留保活任务');
    assert.equal(engine.resumeCount, 1);
  } finally {
    service.stop();
    restore();
  }
});

test('TTS 等待 onstart 和用户暂停不计入单句连续播放时长，恢复后重新计时', t => {
  const restore = installUtteranceStub();
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: 3_000_000 });
  const engine = createFakeEngine({ pending: true });
  const service = new TtsService({ engine });
  try {
    service.startReading('等待出声的长句。');
    t.mock.timers.tick(30_000);
    assert.equal(engine.pauseCount, 0, '排队等待不算实际播放');
    engine.pending = false;
    engine.speaking = true;
    engine.speakCalls.at(-1)!.onstart?.({} as SpeechSynthesisEvent);
    t.mock.timers.tick(8_000);
    service.pause();
    t.mock.timers.tick(60_000);
    assert.equal(engine.pauseCount, 1, '暂停期间只有用户主动调用的一次 pause');
    assert.equal(engine.resumeCount, 0);
    service.resume();
    t.mock.timers.tick(12_000);
    assert.equal(engine.pauseCount, 1, '恢复后不足连续 12 秒不得保活');
    t.mock.timers.tick(1_000);
    assert.equal(engine.pauseCount, 2);
    assert.equal(engine.resumeCount, 2, '用户恢复和保活各调用一次 resume');
    assert.equal(engine.speakCalls.length, 1, '暂停恢复不得重播仍在队列中的句子');
  } finally {
    service.stop();
    restore();
  }
});

test('TTS 参数变更后自然切句直接使用新参数，不在下一句重复重启', t => {
  const restore = installUtteranceStub();
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: 4_000_000 });
  const engine = createFakeEngine({ speaking: true });
  const service = new TtsService({ engine });
  try {
    service.startReading('首句。后句。');
    service.setRate(1.5);
    engine.speakCalls.at(-1)!.onend?.({} as SpeechSynthesisEvent);
    assert.equal(engine.speakCalls.at(-1)!.text, '后句。');
    assert.equal(engine.speakCalls.at(-1)!.rate, 1.5);
    t.mock.timers.tick(200);
    assert.equal(engine.speakCalls.length, 2, '自然切句后不应再重播已使用新参数的句子');
  } finally {
    service.stop();
    restore();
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

  const restoreUtterance = installUtteranceStub();
  const voiceEngine = createFakeEngine({ getVoices: () => [zhVoice, enVoice] });
  const voiceService = new TtsService({ engine: voiceEngine });
  try {
    voiceService.startReading('你好，这是中文测试内容。');
    assert.equal(voiceEngine.speakCalls.at(-1)?.voice?.lang, 'zh-CN');
    voiceService.stop();
    voiceService.startReading('Hello, this is pure English text without any CJK.');
    assert.equal(voiceEngine.speakCalls.at(-1)?.voice?.lang, 'en-US');
  } finally {
    voiceService.stop();
    restoreUtterance();
  }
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

test('63. TTS 音调/音色修改会重启当前播放以实时生效', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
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
    t.mock.timers.tick(200);
    await Promise.resolve();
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

test('TTS EPUB 构建时同步产出跨章句子范围，分片、空章和长句不改变绝对章节索引', async () => {
  const chapters = [
    { id: 'range-skip', htmlContent: '<p>跳过的章节。</p>' },
    { id: 'range-first', htmlContent: '<p>首句。末句。</p>' },
    { id: 'range-empty', htmlContent: '<p> </p>' },
    { id: 'range-unpunctuated', htmlContent: '<p>无标点一章</p>' },
    { id: 'range-long', htmlContent: `<p>${'长'.repeat(201)}</p>` },
    { id: 'range-last', htmlContent: '<p>结束。</p>' },
  ];
  const expectedSentences = ['首句。', '末句。', '无标点一章', '长'.repeat(200), '长', '结束。'];
  const expectedRanges = [
    { chapterIndex: 1, startSentenceIndex: 0, endSentenceIndex: 2 },
    { chapterIndex: 3, startSentenceIndex: 2, endSentenceIndex: 3 },
    { chapterIndex: 4, startSentenceIndex: 3, endSentenceIndex: 5 },
    { chapterIndex: 5, startSentenceIndex: 5, endSentenceIndex: 6 },
  ];
  const sync = buildRemainingBookText(chapters, 1);
  assert.deepEqual(sync.sentences, expectedSentences);
  assert.deepEqual(sync.chapterRanges, expectedRanges);
  const chunked = await buildRemainingBookTextChunked(chapters, 1, {
    chaptersPerSlice: 2,
    yieldBetweenSlices: async () => {},
  });
  assert.deepEqual(chunked.sentences, expectedSentences);
  assert.deepEqual(chunked.chapterRanges, expectedRanges);
  assert.equal(chunked.nextChapterIndex, 6);
  assert.equal(chunked.truncated, false);

  const restore = installUtteranceStub();
  const engine = createFakeEngine();
  const service = new TtsService({ engine });
  try {
    service.startReading(chunked.text, 1, chunked.sentences);
    engine.speakCalls.at(-1)!.onend?.({} as SpeechSynthesisEvent);
    assert.equal(service.getState().currentSentenceIndex, 2);
    assert.equal(service.getState().currentSentence, '无标点一章');
    assert.equal(service.getState().isPlaying, true, '跨章时保持原句子队列继续播放');
    assert.equal(service.getState().totalSentences, 6);
  } finally {
    service.stop();
    restore();
  }
});

test('TTS EPUB 预算截断时范围只覆盖纳入的章节，空结果不残留映射', async () => {
  const chapters = [
    { id: 'budget-skip', htmlContent: '<p>跳过。</p>' },
    { id: 'budget-first', htmlContent: '<p>首句。末句。</p>' },
    { id: 'budget-empty', htmlContent: '' },
    { id: 'budget-next', htmlContent: '<p>下一章。</p>' },
  ];
  const results = [
    buildRemainingBookText(chapters, 1, 8),
    await buildRemainingBookTextChunked(chapters, 1, {
      budgetChars: 8,
      chaptersPerSlice: 2,
      yieldBetweenSlices: async () => {},
    }),
  ];
  for (const result of results) {
    assert.equal(result.text, '首句。末句。');
    assert.deepEqual(result.sentences, ['首句。', '末句。']);
    assert.deepEqual(result.chapterRanges, [
      { chapterIndex: 1, startSentenceIndex: 0, endSentenceIndex: 2 },
    ]);
    assert.equal(result.nextChapterIndex, 3);
    assert.equal(result.truncated, true);
  }
  for (const result of [
    buildRemainingBookText(chapters, chapters.length),
    await buildRemainingBookTextChunked(chapters, 0, { budgetChars: 0 }),
  ]) {
    assert.equal(result.text, '');
    assert.deepEqual(result.sentences, []);
    assert.deepEqual(result.chapterRanges, []);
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
