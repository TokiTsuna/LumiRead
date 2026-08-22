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
 */
function splitTextIntoSentences(fullText: string): string[] {
  if (!fullText) return [];
  // Normalize whitespace while preserving line structure
  const normalized = fullText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();

  // Comprehensive sentence regex:
  // 1. Chinese/CJK: matches sentences ending with 。！？；… and optional trailing quotes ”’"』」）)
  // 2. English/Western: matches sentences ending with [.!?]+ followed by whitespace or EOF, avoiding isolated decimal dots
  // 3. Newlines: paragraphs and line breaks
  const sentenceRegex = /[^。！？；\n.!?]+(?:[。！？；…]+[”’"』」）)]?|(?:\.|\!|\?)+(?:\s+|$)|(?:\n+|$))/g;
  const matches = normalized.match(sentenceRegex);

  if (!matches || matches.length === 0) {
    return [normalized];
  }

  return matches
    .map(s => s.trim())
    .filter(s => s.length > 0);
}

class TtsService {
  private synth: SpeechSynthesis | null = null;
  private listeners: Set<TtsListener> = new Set();
  private sentences: string[] = [];
  private currentSentenceIndex: number = 0;
  private rate: number = 1;
  private pitch: number = 1;
  private voice: SpeechSynthesisVoice | null = null;

  private state: TtsState = {
    isPlaying: false,
    isPaused: false,
    currentText: '',
    progress: 0,
    currentSentence: '',
  };

  private keepAliveTimer: any = null;
  private rateDebounceTimer: any = null;
  private currentRequestId: number = 0;
  private desiredVoiceName: string = '';

  constructor() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      this.synth = window.speechSynthesis;

      // Listen to asynchronous voice loading in Chromium / WebKit / Electron
      if (this.synth.onvoiceschanged !== undefined) {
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
      const match = list.find(v => v.name === this.desiredVoiceName || v.voiceURI === this.desiredVoiceName);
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
    this.desiredVoiceName = name || '';
    if (!this.desiredVoiceName) {
      this.voice = null;
      return;
    }
    const voices = this.getVoices();
    const match = voices.find(v => v.name === this.desiredVoiceName || v.voiceURI === this.desiredVoiceName);
    this.voice = match || null;
  }

  public getCurrentVoice(): SpeechSynthesisVoice | null {
    return this.voice;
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
    utterance.rate = this.rate;
    utterance.pitch = this.pitch;
    if (this.voice) {
      utterance.voice = this.voice;
    } else {
      const voices = this.getVoices();
      const preferred = voices.find(v => v.lang.startsWith('zh') || v.lang.startsWith('en'));
      if (preferred) utterance.voice = preferred;
    }

    utterance.onend = () => {
      if (this.currentRequestId !== reqId) return;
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

    utterance.onerror = (e) => {
      if (this.currentRequestId !== reqId) return;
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

  public setRate(rate: number) {
    if (this.rate === rate) return;
    this.rate = rate;
    if (this.state.isPlaying && !this.state.isPaused) {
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
  }

  public setPitch(pitch: number) {
    this.pitch = pitch;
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
    utterance.rate = this.rate;
    utterance.pitch = this.pitch;
    if (this.voice) {
      utterance.voice = this.voice;
    } else {
      // Prefer Chinese or English native voice
      const voices = this.getVoices();
      const preferred = voices.find(v => v.lang.startsWith('zh') || v.lang.startsWith('en'));
      if (preferred) utterance.voice = preferred;
    }

    utterance.onend = () => {
      if (this.currentRequestId !== requestId) return;
      if (this.state.isPlaying && !this.state.isPaused) {
        if (this.currentSentenceIndex + 1 < this.sentences.length) {
          this.speakSentence(this.currentSentenceIndex + 1);
        } else {
          this.stop();
          this.updateState({ progress: 100 });
        }
      }
    };

    utterance.onerror = (e) => {
      if (this.currentRequestId !== requestId) return;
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

  public stop() {
    this.currentRequestId++;
    this.isSampleMode = false;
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
