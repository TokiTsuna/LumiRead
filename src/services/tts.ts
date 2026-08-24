export interface TtsState {
  isPlaying: boolean;
  isPaused: boolean;
  currentText: string;
  progress: number; // 0 to 100
  currentSentence: string;
}

type TtsListener = (state: TtsState) => void;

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

class TtsService {
  private synth: SpeechSynthesis | null = null;
  private listeners: Set<TtsListener> = new Set();
  private sentences: string[] = [];
  private currentSentenceIndex: number = 0;
  private rate: number = 1;
  private pitch: number = 1;
  private voice: SpeechSynthesisVoice | null = null;
  private activeUtterance: SpeechSynthesisUtterance | null = null;

  private state: TtsState = {
    isPlaying: false,
    isPaused: false,
    currentText: '',
    progress: 0,
    currentSentence: '',
  };

  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private rateDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private currentRequestId: number = 0;
  private desiredVoiceName: string = '';

  constructor() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      this.synth = window.speechSynthesis;

      // Listen to asynchronous voice loading with addEventListener to prevent overwriting
      if (this.synth.addEventListener) {
        this.synth.addEventListener('voiceschanged', () => {
          this.getVoices();
        });
      } else if (this.synth.onvoiceschanged !== undefined) {
        this.synth.onvoiceschanged = () => {
          this.getVoices();
        };
      }
    }
  }

  // Keep-alive heartbeat: prevents Chromium browsers from cutting off long TTS playback after ~15s
  private startKeepAlive() {
    this.stopKeepAlive();
    this.keepAliveTimer = setInterval(() => {
      if (this.synth && this.state.isPlaying && !this.state.isPaused) {
        this.synth.pause();
        this.synth.resume();
      }
    }, 10000);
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
    const list = this.synth.getVoices();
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

  private getPreferredVoiceForText(text: string): SpeechSynthesisVoice | null {
    if (this.voice) return this.voice;
    const voices = this.getVoices();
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

    this.isSampleMode = true;
    this.sentences = [sampleText];
    this.currentSentenceIndex = 0;

    const reqId = ++this.currentRequestId;
    this.updateState({
      isPlaying: true,
      isPaused: false,
      currentText: sampleText,
      currentSentence: sampleText,
      progress: 0,
    });

    const utterance = new SpeechSynthesisUtterance(sampleText);
    this.activeUtterance = utterance;
    utterance.rate = this.rate;
    utterance.pitch = this.pitch;
    const selectedVoice = this.getPreferredVoiceForText(sampleText);
    if (selectedVoice) utterance.voice = selectedVoice;

    utterance.onend = () => {
      if (this.currentRequestId !== reqId) return;
      this.activeUtterance = null;
      this.isSampleMode = false;
      this.stopKeepAlive();
      this.updateState({
        isPlaying: false,
        isPaused: false,
        currentText: '',
        currentSentence: '',
        progress: 100,
      });
    };

    utterance.onerror = e => {
      if (this.currentRequestId !== reqId) return;
      this.activeUtterance = null;
      if (e.error === 'canceled' || e.error === 'interrupted') return;
      this.isSampleMode = false;
      this.stopKeepAlive();
      this.updateState({
        isPlaying: false,
        isPaused: false,
        currentText: '',
        currentSentence: '',
      });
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

  public startReading(fullText: string, startIndex: number = 0) {
    if (!this.synth) return;
    this.stop();
    this.isSampleMode = false;

    this.sentences = splitTextIntoSentences(fullText);

    if (this.sentences.length === 0) return;

    this.currentSentenceIndex = Math.max(0, Math.min(startIndex, this.sentences.length - 1));
    this.updateState({
      isPlaying: true,
      isPaused: false,
      currentText: fullText,
    });

    this.startKeepAlive();
    this.speakSentence(this.currentSentenceIndex);
  }

  private speakSentence(index: number) {
    if (!this.synth || index < 0 || index >= this.sentences.length) {
      this.stop();
      return;
    }

    const requestId = ++this.currentRequestId;
    this.synth.cancel();
    this.currentSentenceIndex = index;
    const text = this.sentences[index];
    const progress = Math.round((index / this.sentences.length) * 100);

    this.updateState({
      isPlaying: true,
      isPaused: false,
      currentSentence: text,
      progress,
    });
    this.startKeepAlive();

    const utterance = new SpeechSynthesisUtterance(text);
    this.activeUtterance = utterance;
    utterance.rate = this.rate;
    utterance.pitch = this.pitch;
    const selectedVoice = this.getPreferredVoiceForText(text);
    if (selectedVoice) utterance.voice = selectedVoice;

    utterance.onend = () => {
      if (this.currentRequestId !== requestId) return;
      this.activeUtterance = null;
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
      this.activeUtterance = null;
      // Speech cancellation creates 'interrupted' or 'canceled' errors; do not stop on intentional cancel
      if (e.error === 'interrupted' || e.error === 'canceled') return;
      this.stop();
    };

    this.synth.speak(utterance);
  }

  public pause() {
    if (this.synth && this.state.isPlaying) {
      this.stopKeepAlive();
      this.synth.pause();
      this.updateState({ isPaused: true });
    }
  }

  public resume() {
    if (this.synth && this.state.isPlaying && this.state.isPaused) {
      // If synth speaking & pending are both empty (e.g. paused on sentence boundary edge), replay sentence
      if (!this.synth.speaking && !this.synth.pending) {
        this.updateState({ isPaused: false });
        this.startKeepAlive();
        this.speakSentence(this.currentSentenceIndex);
        return;
      }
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
    this.isSampleMode = false;
    if (this.activeUtterance) {
      this.activeUtterance.onend = null;
      this.activeUtterance.onerror = null;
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
      progress: 0,
    });
  }
}

export const ttsService = new TtsService();
