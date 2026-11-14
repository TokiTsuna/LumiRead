import { createElement, type ReactElement } from 'react';
import { TTSContext, type TTSContextType } from '@/contexts/TTSContext';
import { useHotkeys } from '@/hooks/useHotkeys';

const IDLE_TTS: TTSContextType = {
  ttsState: {
    isPlaying: false,
    isPaused: false,
    currentText: '',
    progress: 0,
    currentSentence: '',
    currentSentenceIndex: 0,
    totalSentences: 0,
  },
  isPreparingText: false,
  voices: [],
  readingPosition: null,
  startReading() {},
  startFromCurrentPosition() {},
  speakSample() {},
  toggleTts() {},
  togglePlayPause() {},
  pause() {},
  resume() {},
  stop() {},
  nextSentence() {},
  prevSentence() {},
  setRate() {},
  setPitch() {},
  setVoiceByName() {},
};

function HotkeysListener(): null {
  useHotkeys();
  return null;
}

/** 导航测试挂载真实全局快捷键入口，语音播放保持空闲。 */
export function ReadingHotkeys(): ReactElement {
  return createElement(TTSContext.Provider, { value: IDLE_TTS }, createElement(HotkeysListener));
}
