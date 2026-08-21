export interface TtsState {
  isPlaying: boolean;
  isPaused: boolean;
  currentText: string;
  progress: number; // 0 to 100
  currentSentence: string;
}

type TtsListener = (state: TtsState) => void;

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

  constructor() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      this.synth = window.speechSynthesis;
    }
  }

  // Keep-alive heartbeat: prevents Chromium browsers from cutting off long TTS playback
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

  private updateState(partial: Partial<TtsState>) {
    this.state = { ...this.state, ...partial };
    this.listeners.forEach(fn => fn(this.state));
  }

  public getVoices(): SpeechSynthesisVoice[] {
    if (!this.synth) return [];
    return this.synth.getVoices();
  }

  public setVoice(voice: SpeechSynthesisVoice | null) {
    this.voice = voice;
  }

  public setRate(rate: number) {
    this.rate = rate;
    if (this.state.isPlaying && !this.state.isPaused) {
      if (this.rateDebounceTimer) clearTimeout(this.rateDebounceTimer);
      this.rateDebounceTimer = setTimeout(() => {
        this.speakSentence(this.currentSentenceIndex);
      }, 150);
    }
  }

  public setPitch(pitch: number) {
    this.pitch = pitch;
  }

  public startReading(fullText: string, startIndex: number = 0) {
    if (!this.synth) return;
    this.stop();

    // Clean text into readable sentences
    const cleanText = fullText.replace(/[\r\n]+/g, ' ').trim();
    // Split on Chinese and English sentence delimiters
    this.sentences = cleanText
      .split(/(?<=[。！？!?\n])\s*/)
      .map(s => s.trim())
      .filter(s => s.length > 0);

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

    this.synth.cancel();
    this.currentSentenceIndex = index;
    const text = this.sentences[index];
    const progress = Math.round((index / this.sentences.length) * 100);

    this.updateState({
      currentSentence: text,
      progress,
    });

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
      if (this.state.isPlaying && !this.state.isPaused) {
        if (this.currentSentenceIndex + 1 < this.sentences.length) {
          this.speakSentence(this.currentSentenceIndex + 1);
        } else {
          this.stop();
        }
      }
    };

    utterance.onerror = () => {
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
    if (this.state.isPlaying && this.currentSentenceIndex + 1 < this.sentences.length) {
      this.speakSentence(this.currentSentenceIndex + 1);
    }
  }

  public prevSentence() {
    if (this.state.isPlaying && this.currentSentenceIndex - 1 >= 0) {
      this.speakSentence(this.currentSentenceIndex - 1);
    }
  }

  public stop() {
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
