import { unrefTimer } from '@/utils/timers';
export interface TtsState {
  isPlaying: boolean;
  isPaused: boolean;
  currentText: string;
  progress: number; // 0 to 100
  currentSentence: string;
  currentSentenceIndex: number;
  totalSentences: number;
  sampleOffset?: number;
}

type TtsListener = (state: TtsState) => void;

/** C-11：历史心跳 workaround 的默认开关（Chromium 长句约 15s 截断）。 */
export const TTS_LEGACY_KEEP_ALIVE_ENABLED = true;

/**
 * B-43：语音引擎的最小结构类型，用于测试注入假引擎。
 * window.speechSynthesis 在结构上兼容；Node 测试环境没有该对象。
 */
export interface TtsSynthesisEngine {
  speak(utterance: SpeechSynthesisUtterance): void;
  cancel(): void;
  pause(): void;
  resume(): void;
  getVoices(): SpeechSynthesisVoice[];
  readonly speaking: boolean;
  readonly pending: boolean;
  addEventListener?(type: string, listener: () => void): void;
  onvoiceschanged?: (() => void) | null;
}

export interface TtsServiceOptions {
  /** B-43：注入语音引擎（默认取 window.speechSynthesis；无该对象时为 null）。 */
  engine?: TtsSynthesisEngine;
  /**
   * C-11：是否为连续播放超过 12s 的单句发送 pause()+resume() 保活脉冲。
   * 默认开启；关闭前需在目标平台实测 3 分钟连续朗读。
   */
  enableLegacyKeepAlive?: boolean;
}

/**
 * Smart Sentence Segmentation for Chinese and English text
 * Uses Intl.Segmenter with decimal/version protection and length capping
 */
export function splitTextIntoSentences(fullText: string): string[] {
  if (!fullText) return [];
  // Normalize whitespace while preserving line structure
  const normalized = fullText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) return [];

  let rawSentences: string[] = [];

  // 1. Primary approach: Use Intl.Segmenter if available
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    try {
      const segmenter = new Intl.Segmenter(['zh', 'en'], { granularity: 'sentence' });
      const segments = segmenter.segment(normalized);
      for (const seg of segments) {
        const text = seg.segment.trim();
        if (text) {
          rawSentences.push(text);
        }
      }
    } catch {
      rawSentences = [];
    }
  }

  // 2. Fallback regex segmentation if Intl.Segmenter produced nothing
  if (rawSentences.length === 0) {
    const lines = normalized.split(/\n+/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      // Protected sentence regex: treats numbers with decimals/versions (e.g. 3.14, v2.5, 1.2) as atomic chunks
      const sentenceRegex =
        /(?:[0-9]+\.[0-9]+|v[0-9]+(?:\.[0-9]+)*|[^。！？；\n!?]+)(?:[。！？；…]+[”’"』」）)]?|(?:[\.!]+(?:\s+|$))|$)/g;
      const matches = trimmed.match(sentenceRegex);
      if (matches && matches.length > 0) {
        for (const m of matches) {
          const s = m.trim();
          if (s) rawSentences.push(s);
        }
      } else {
        rawSentences.push(trimmed);
      }
    }
  }

  // 3. Secondary splitting for overly long sentences (max 200 characters)
  const MAX_LEN = 200;
  const result: string[] = [];

  for (const sentence of rawSentences) {
    if (sentence.length <= MAX_LEN) {
      result.push(sentence);
    } else {
      const subParts = sentence.match(
        new RegExp(`[\\s\\S]{1,${MAX_LEN}}(?:[，,、；;：:]|$)|[\\s\\S]{1,${MAX_LEN}}`, 'g'),
      );
      if (subParts) {
        for (const p of subParts) {
          const tp = p.trim();
          if (tp) result.push(tp);
        }
      } else {
        result.push(sentence);
      }
    }
  }

  return result.length > 0 ? result : [normalized];
}

export class TtsService {
  private synth: TtsSynthesisEngine | null = null;
  /** C-11：心跳式 pause()+resume() 开关（看门狗不受其影响）。 */
  private readonly enableLegacyKeepAlive: boolean;
  private listeners: Set<TtsListener> = new Set();
  private sentences: string[] = [];
  private currentSentenceIndex: number = 0;
  private rate: number = 1;
  private pitch: number = 1;
  private voice: SpeechSynthesisVoice | null = null;
  private activeUtterance: SpeechSynthesisUtterance | null = null;
  /** 从 onstart / resume / 上次保活开始计时；等待出声和用户暂停不计入。 */
  private continuousPlaybackStartedAt: number | null = null;
  private static readonly KEEP_ALIVE_AFTER_MS = 12000;

  // S6：外部取消恢复与看门狗状态。
  // - consecutiveRecoveries：连续恢复次数（onstart 成功后清零），超过上限视为
  //   语音引擎不可用，彻底停止而非无限重试。
  // - lastUtteranceActivityAt：最近一次 utterance 活动（speak/onstart/onend/
  //   onerror）时间戳，看门狗据此区分"正常的句间空隙"与"静默死亡"。
  private consecutiveRecoveries: number = 0;
  private lastUtteranceActivityAt: number = 0;
  private static readonly MAX_CONSECUTIVE_RECOVERIES = 3;
  private static readonly WATCHDOG_IDLE_MS = 15000;

  private state: TtsState = {
    isPlaying: false,
    isPaused: false,
    currentText: '',
    progress: 0,
    currentSentence: '',
    currentSentenceIndex: 0,
    totalSentences: 0,
  };

  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private rateDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private currentRequestId: number = 0;
  private desiredVoiceName: string = '';

  /**
   * B-43：可选构造参数注入语音引擎，便于单元测试覆盖看门狗/恢复/停止回调路径；
   * 不传时保持原行为（取 window.speechSynthesis）。
   * C-11：enableLegacyKeepAlive 只控制历史心跳 workaround，看门狗始终保留。
   */
  constructor(options: TtsServiceOptions = {}) {
    this.enableLegacyKeepAlive = options.enableLegacyKeepAlive ?? TTS_LEGACY_KEEP_ALIVE_ENABLED;
    const engine =
      options.engine ??
      (typeof window !== 'undefined' && 'speechSynthesis' in window
        ? (window.speechSynthesis as unknown as TtsSynthesisEngine)
        : null);
    if (engine) this.synth = engine;
  }

  // Keep-alive heartbeat: prevents Chromium browsers from cutting off long TTS playback after ~15s.
  // S6：同时承载看门狗——引擎报告队列为空且距上次 utterance 活动超过阈值时，
  // 说明 onend/onerror 均未送达（静默死亡），主动恢复而非永久卡在 isPlaying。
  // C-11：心跳 pause()+resume() 是历史 workaround（enableLegacyKeepAlive，默认开启）；
  // 看门狗与开关无关，必须始终执行。
  private startKeepAlive() {
    if (this.keepAliveTimer !== null) return;
    this.keepAliveTimer = setInterval(() => {
      if (!this.synth || !this.state.isPlaying || this.state.isPaused) return;
      const now = Date.now();
      if (
        this.enableLegacyKeepAlive &&
        this.activeUtterance &&
        this.synth.speaking &&
        this.continuousPlaybackStartedAt !== null &&
        now - this.continuousPlaybackStartedAt > TtsService.KEEP_ALIVE_AFTER_MS
      ) {
        this.continuousPlaybackStartedAt = now;
        this.synth.pause();
        this.synth.resume();
      }

      if (
        !this.synth.speaking &&
        !this.synth.pending &&
        now - this.lastUtteranceActivityAt > TtsService.WATCHDOG_IDLE_MS
      ) {
        this.recoverPlayback('watchdog: silent queue');
      }
    }, 1000);
    unrefTimer(this.keepAliveTimer);
  }

  /**
   * S6：utterance 被外部取消（非本服务主动触发）或引擎静默死亡后的恢复路径。
   * 旧实现在外部 cancel 时直接 return，状态机停在 { isPlaying: true } 且无任何
   * utterance 在运行——播放永久卡死，只能刷新应用恢复。
   */
  private recoverPlayback(reason: string): void {
    if (this.isSampleMode) {
      // 试听样例丢失：直接干净收尾，不重试。
      console.warn(`TTS sample playback lost (${reason}); stopping.`);
      this.stop();
      return;
    }
    if (this.consecutiveRecoveries >= TtsService.MAX_CONSECUTIVE_RECOVERIES) {
      console.warn(
        `TTS recovery aborted after ${this.consecutiveRecoveries} consecutive attempts (${reason}); stopping.`,
      );
      this.stop();
      return;
    }
    this.consecutiveRecoveries++;
    console.warn(`TTS recovering from ${reason}; replaying sentence ${this.currentSentenceIndex}.`);
    this.speakSentence(this.currentSentenceIndex);
  }

  private stopKeepAlive() {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    if (this.rateDebounceTimer) {
      clearTimeout(this.rateDebounceTimer);
      this.rateDebounceTimer = null;
    }
  }

  public subscribe(listener: TtsListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  public getState(): TtsState {
    return this.state;
  }

  private updateState(partial: Partial<TtsState>) {
    this.state = { ...this.state, ...partial };
    this.listeners.forEach(fn => fn(this.state));
  }

  public getVoices(): SpeechSynthesisVoice[] {
    if (!this.synth) return [];
    const voices = this.synth.getVoices();
    const list = this.requiresLocalVoice() ? voices.filter(voice => voice.localService) : voices;
    // If a desired voice was requested earlier before voices were loaded, re-attempt matching
    if (this.desiredVoiceName && list.length > 0) {
      const match = list.find(
        v => v.name === this.desiredVoiceName || v.voiceURI === this.desiredVoiceName,
      );
      if (match) {
        this.voice = match;
      }
    }
    return list;
  }

  public setVoice(voice: SpeechSynthesisVoice | null) {
    this.voice = voice;
    this.desiredVoiceName = voice ? voice.name : '';
  }

  public setVoiceByName(name: string) {
    if (name === this.desiredVoiceName) return;
    this.desiredVoiceName = name || '';
    if (!this.desiredVoiceName) {
      this.voice = null;
    } else {
      const voices = this.getVoices();
      const match = voices.find(
        v => v.name === this.desiredVoiceName || v.voiceURI === this.desiredVoiceName,
      );
      this.voice = match || null;
    }
    this.schedulePlaybackRestart();
  }

  public getCurrentVoice(): SpeechSynthesisVoice | null {
    return this.voice;
  }

  private requiresLocalVoice(): boolean {
    return typeof window !== 'undefined' && window.electronAPI?.isElectron === true;
  }

  private getPreferredVoiceForText(text: string): SpeechSynthesisVoice | null {
    if (this.voice && (!this.requiresLocalVoice() || this.voice.localService)) return this.voice;
    const voices = this.getVoices();
    const loadedVoice = this.getCurrentVoice();
    if (loadedVoice && (!this.requiresLocalVoice() || loadedVoice.localService)) return loadedVoice;
    if (voices.length === 0) return null;

    const hasChinese = /[\u4e00-\u9fa5]/.test(text);
    if (hasChinese) {
      const zhVoice = voices.find(v => v.lang.startsWith('zh'));
      if (zhVoice) return zhVoice;
    } else {
      const enVoice = voices.find(v => v.lang.startsWith('en'));
      if (enVoice) return enVoice;
    }

    return (
      voices.find(v => v.lang.startsWith('zh') || v.lang.startsWith('en')) || voices[0] || null
    );
  }

  private isSampleMode: boolean = false;

  public speakSample(sampleText: string = '欢迎使用 LumiRead，这是一段语音朗读试听效果。') {
    if (!this.synth) return;
    this.stop();
    const selectedVoice = this.getPreferredVoiceForText(sampleText);
    if (!selectedVoice && this.requiresLocalVoice()) return;

    this.isSampleMode = true;
    this.sentences = [sampleText];
    this.currentSentenceIndex = 0;

    const reqId = ++this.currentRequestId;
    this.updateState({
      isPlaying: true,
      isPaused: false,
      currentText: sampleText,
      currentSentence: sampleText,
      currentSentenceIndex: 0,
      totalSentences: 1,
      progress: 0,
      sampleOffset: 0,
    });

    const utterance = new SpeechSynthesisUtterance(sampleText);
    this.activeUtterance = utterance;
    this.continuousPlaybackStartedAt = null;
    this.lastUtteranceActivityAt = Date.now();
    utterance.rate = this.rate;
    utterance.pitch = this.pitch;
    if (selectedVoice) utterance.voice = selectedVoice;

    utterance.onboundary = event => {
      if (this.currentRequestId !== reqId || sampleText.length === 0) return;
      this.lastUtteranceActivityAt = Date.now();
      this.updateState({ sampleOffset: Math.min(sampleText.length, Math.max(0, event.charIndex)) });
    };

    utterance.onstart = () => {
      if (this.currentRequestId !== reqId) return;
      this.continuousPlaybackStartedAt = Date.now();
      this.lastUtteranceActivityAt = Date.now();
      this.consecutiveRecoveries = 0;
    };

    utterance.onend = () => {
      if (this.currentRequestId !== reqId) return;
      this.lastUtteranceActivityAt = Date.now();
      this.activeUtterance = null;
      this.continuousPlaybackStartedAt = null;
      this.isSampleMode = false;
      this.stopKeepAlive();
      this.stop();
      this.updateState({ progress: 100 });
    };

    utterance.onerror = e => {
      if (this.currentRequestId !== reqId) return;
      this.lastUtteranceActivityAt = Date.now();
      this.activeUtterance = null;
      this.continuousPlaybackStartedAt = null;
      // S6：外部取消的样例不再静默卡在 isPlaying——干净收尾。
      if (e.error === 'canceled' || e.error === 'interrupted') {
        if (this.isSampleMode) {
          this.isSampleMode = false;
          this.stopKeepAlive();
          this.stop();
        }
        return;
      }
      this.isSampleMode = false;
      this.stopKeepAlive();
      this.stop();
    };

    this.startKeepAlive();
    this.synth.speak(utterance);
  }

  private schedulePlaybackRestart() {
    if (!this.state.isPlaying || this.state.isPaused) return;
    if (this.rateDebounceTimer) clearTimeout(this.rateDebounceTimer);
    this.rateDebounceTimer = setTimeout(() => {
      if (this.isSampleMode) {
        const sample = this.sentences[0] || '欢迎使用 LumiRead，这是一段语音朗读试听效果。';
        this.speakSample(sample);
      } else {
        this.speakSentence(this.currentSentenceIndex);
      }
    }, 150);
    unrefTimer(this.rateDebounceTimer);
  }

  public setRate(rate: number) {
    if (this.rate === rate) return;
    this.rate = rate;
    this.schedulePlaybackRestart();
  }

  public setPitch(pitch: number) {
    if (this.pitch === pitch) return;
    this.pitch = pitch;
    this.schedulePlaybackRestart();
  }

  public getRate(): number {
    return this.rate;
  }

  public getPitch(): number {
    return this.pitch;
  }

  public getDesiredVoiceName(): string {
    return this.desiredVoiceName;
  }

  public startReading(
    fullText: string,
    startIndex: number = 0,
    preparedSentences?: readonly string[],
  ) {
    if (!this.synth) return;
    this.stop();
    this.isSampleMode = false;
    this.consecutiveRecoveries = 0;

    // EPUB prepares each chapter separately so sentences never straddle chapters.
    this.sentences = preparedSentences ? [...preparedSentences] : splitTextIntoSentences(fullText);

    if (this.sentences.length === 0) return;

    this.currentSentenceIndex = Number.isFinite(startIndex)
      ? Math.max(0, Math.min(Math.floor(startIndex), this.sentences.length - 1))
      : 0;
    this.updateState({
      isPlaying: true,
      isPaused: false,
      currentText: fullText,
      currentSentence: this.sentences[this.currentSentenceIndex],
      currentSentenceIndex: this.currentSentenceIndex,
      totalSentences: this.sentences.length,
      progress: Math.round((this.currentSentenceIndex / this.sentences.length) * 100),
    });

    this.speakSentence(this.currentSentenceIndex);
  }

  private speakSentence(index: number) {
    if (!this.synth || index < 0 || index >= this.sentences.length) {
      this.stop();
      return;
    }

    // 新 utterance 已采用最新参数，切句时丢弃旧句安排的参数重播任务。
    if (this.rateDebounceTimer) {
      clearTimeout(this.rateDebounceTimer);
      this.rateDebounceTimer = null;
    }
    const requestId = ++this.currentRequestId;
    this.synth.cancel();
    this.currentSentenceIndex = index;
    const text = this.sentences[index];
    const selectedVoice = this.getPreferredVoiceForText(text);
    if (!selectedVoice && this.requiresLocalVoice()) {
      this.stop();
      return;
    }
    const progress = Math.round((index / this.sentences.length) * 100);

    this.updateState({
      isPlaying: true,
      isPaused: false,
      currentSentence: text,
      currentSentenceIndex: index,
      totalSentences: this.sentences.length,
      progress,
    });
    this.startKeepAlive();

    const utterance = new SpeechSynthesisUtterance(text);
    this.activeUtterance = utterance;
    this.continuousPlaybackStartedAt = null;
    this.lastUtteranceActivityAt = Date.now();
    utterance.rate = this.rate;
    utterance.pitch = this.pitch;
    if (selectedVoice) utterance.voice = selectedVoice;

    utterance.onstart = () => {
      if (this.currentRequestId !== requestId) return;
      this.continuousPlaybackStartedAt = Date.now();
      this.lastUtteranceActivityAt = Date.now();
      this.consecutiveRecoveries = 0;
    };

    utterance.onend = () => {
      if (this.currentRequestId !== requestId) return;
      this.lastUtteranceActivityAt = Date.now();
      this.activeUtterance = null;
      this.continuousPlaybackStartedAt = null;
      if (this.state.isPaused) {
        // Paused right around utterance completion: do not advance or drop, resume() will handle it
        return;
      }
      if (this.state.isPlaying) {
        if (this.currentSentenceIndex + 1 < this.sentences.length) {
          this.speakSentence(this.currentSentenceIndex + 1);
        } else {
          this.stop();
          this.updateState({ progress: 100 });
        }
      }
    };

    utterance.onerror = e => {
      if (this.currentRequestId !== requestId) return;
      this.lastUtteranceActivityAt = Date.now();
      this.activeUtterance = null;
      this.continuousPlaybackStartedAt = null;
      // S6：requestId 仍匹配说明这不是本服务主动发起的取消（stop() 会先摘除
      // 回调并递增 requestId；speakSentence 切句时旧 utterance 的 requestId
      // 已过期）。外部取消（系统抢占语音通道、引擎异常中断）旧实现直接
      // return，状态机死锁在 isPlaying——现在恢复播放（带重试上限）。
      if (e.error === 'interrupted' || e.error === 'canceled') {
        if (!this.state.isPaused) {
          this.recoverPlayback(`utterance ${e.error}`);
        }
        return;
      }
      this.stop();
    };

    this.synth.speak(utterance);
  }

  public pause() {
    if (this.synth && this.state.isPlaying) {
      this.stopKeepAlive();
      this.continuousPlaybackStartedAt = null;
      this.synth.pause();
      this.updateState({ isPaused: true });
    }
  }

  public resume() {
    if (this.synth && this.state.isPlaying && this.state.isPaused) {
      // If synth speaking & pending are both empty (e.g. paused on sentence boundary edge), replay sentence
      if (!this.synth.speaking && !this.synth.pending) {
        this.updateState({ isPaused: false });
        this.speakSentence(this.currentSentenceIndex);
        return;
      }
      this.continuousPlaybackStartedAt =
        this.activeUtterance && this.synth.speaking ? Date.now() : null;
      this.synth.resume();
      this.startKeepAlive();
      this.updateState({ isPaused: false });
    }
  }

  public togglePlayPause() {
    if (this.state.isPaused) {
      this.resume();
    } else if (this.state.isPlaying) {
      this.pause();
    }
  }

  public nextSentence() {
    if (this.isSampleMode) return;
    if (this.state.isPlaying && this.currentSentenceIndex + 1 < this.sentences.length) {
      this.speakSentence(this.currentSentenceIndex + 1);
    }
  }

  public prevSentence() {
    if (this.isSampleMode) return;
    if (this.state.isPlaying && this.currentSentenceIndex - 1 >= 0) {
      this.speakSentence(this.currentSentenceIndex - 1);
    }
  }

  public getActiveUtterance(): SpeechSynthesisUtterance | null {
    return this.activeUtterance;
  }

  public stop() {
    this.currentRequestId++;
    this.currentSentenceIndex = 0;
    this.sentences = [];
    this.isSampleMode = false;
    this.consecutiveRecoveries = 0;
    this.continuousPlaybackStartedAt = null;
    if (this.activeUtterance) {
      this.activeUtterance.onend = null;
      this.activeUtterance.onerror = null;
      this.activeUtterance.onstart = null;
      this.activeUtterance.onboundary = null;
      this.activeUtterance = null;
    }
    this.stopKeepAlive();
    if (this.synth) {
      this.synth.cancel();
    }
    this.updateState({
      isPlaying: false,
      isPaused: false,
      currentText: '',
      currentSentence: '',
      currentSentenceIndex: 0,
      totalSentences: 0,
      progress: 0,
      sampleOffset: undefined,
    });
  }
}

export const ttsService = new TtsService();
