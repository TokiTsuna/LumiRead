import { use, useContext, useEffect } from 'react';
import { TTSContext, TTSStoreContext, type TTSContextType } from '@/contexts/TTSContext';
import type { TtsActions, TtsStateSlice } from '@/controllers/ttsController';
import { useStoreSelector } from '@/state/createStore';

const EMPTY_VOICES: SpeechSynthesisVoice[] = [];
const IDLE_TTS: TtsStateSlice = {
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
  readingPosition: null,
  voices: EMPTY_VOICES,
};

export function useTTS(): TTSContextType {
  const context = useContext(TTSContext);
  if (!context) {
    throw new Error('useTTS must be used within a TTSProvider');
  }
  return context;
}

export function useTtsActions(): TtsActions | undefined {
  const scope = useContext(TTSStoreContext);
  return scope ? scope.actions : use(TTSContext);
}

export function useTtsSelector<T>(
  selector: (state: TtsStateSlice) => T,
  equal?: (a: T, b: T) => boolean,
  fallback?: T,
): T {
  const scope = useContext(TTSStoreContext);
  const legacy = scope ? undefined : use(TTSContext);
  return useStoreSelector(scope?.store, selector, equal, () =>
    legacy ? selector(legacy) : (fallback ?? selector(IDLE_TTS)),
  );
}

export function useTtsVoices(enabled = true): SpeechSynthesisVoice[] {
  const scope = useContext(TTSStoreContext);
  useEffect(() => (enabled ? scope?.retainVoices() : undefined), [scope, enabled]);
  return useTtsSelector(state => state.voices ?? EMPTY_VOICES, undefined, EMPTY_VOICES);
}
