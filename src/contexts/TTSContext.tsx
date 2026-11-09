import React, { createContext, useState, useEffect, useCallback, useMemo, ReactNode } from 'react';
import { ttsService, TtsState } from '../services/tts';
import { useUI } from '../hooks/useUI';
import { useReader } from '../hooks/useReader';
import { getEpubPlainText } from '../utils/htmlUtils';

export interface TTSContextType {
  ttsState: TtsState;
  voices: SpeechSynthesisVoice[];
  startReading: (fullText: string, startIndex?: number) => void;
  speakSample: (sampleText?: string) => void;
  toggleTts: () => void;
  togglePlayPause: () => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  nextSentence: () => void;
  prevSentence: () => void;
  setRate: (rate: number) => void;
  setPitch: (pitch: number) => void;
  setVoiceByName: (voiceName: string) => void;
}

export const TTSContext = createContext<TTSContextType | undefined>(undefined);

export const TTSProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { settings, updateSettings } = useUI();
  const { currentBook, mdParseResult, epubParseResult, currentChapterIndex } = useReader();

  const [ttsState, setTtsState] = useState<TtsState>({
    isPlaying: false,
    isPaused: false,
    currentText: '',
    progress: 0,
    currentSentence: '',
  });
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  // Subscribe to TTS service state updates
  useEffect(() => {
    const unsubscribe = ttsService.subscribe(state => {
      setTtsState(state);
    });
    return unsubscribe;
  }, []);

  // Stop TTS playback immediately when switching books, or when switching chapters in EPUB format
  const activeEpubChapter = currentBook?.format === 'epub' ? currentChapterIndex : undefined;
  useEffect(() => {
    ttsService.stop();
  }, [currentBook?.id, activeEpubChapter]);

  // Sync rate with TTS engine
  useEffect(() => {
    ttsService.setRate(settings.ttsRate);
  }, [settings.ttsRate]);

  // Sync pitch with TTS engine
  useEffect(() => {
    ttsService.setPitch(settings.ttsPitch);
  }, [settings.ttsPitch]);

  // Sync voice with TTS engine
  useEffect(() => {
    ttsService.setVoiceByName(settings.ttsVoice || '');
  }, [settings.ttsVoice]);

  // Load available voices and re-apply desired voice setting
  useEffect(() => {
    const loadVoices = () => {
      const v = ttsService.getVoices();
      if (v.length > 0) {
        setVoices(v);
        ttsService.setVoiceByName(settings.ttsVoice || '');
      }
    };
    loadVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    }
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
      }
    };
  }, [settings.ttsVoice]);

  const startReading = useCallback((fullText: string, startIndex?: number) => {
    if (!fullText.trim()) return;
    ttsService.startReading(fullText, startIndex);
  }, []);

  const speakSample = useCallback((sampleText?: string) => {
    ttsService.speakSample(sampleText);
  }, []);

  const toggleTts = useCallback(() => {
    if (ttsState.isPlaying) {
      ttsService.stop();
    } else {
      let textToRead = '';
      if ((currentBook?.format === 'markdown' || currentBook?.format === 'txt') && mdParseResult) {
        textToRead = mdParseResult.plainText;
      } else if (currentBook?.format === 'epub' && epubParseResult) {
        // Read from the current chapter to the end of the book.
        const remainingChapters = epubParseResult.chapters.slice(currentChapterIndex);
        textToRead = remainingChapters
          .map(ch => getEpubPlainText(ch.htmlContent))
          .filter(Boolean)
          .join('\n\n');
      }
      if (textToRead) {
        ttsService.startReading(textToRead);
      }
    }
  }, [
    ttsState.isPlaying,
    // C-32: depend on the scalar format instead of the whole currentBook object —
    // progress persistence rebuilds currentBook every ~1.5s, which would otherwise
    // change toggleTts identity and rebuild the TTS context value for all consumers.
    currentBook?.format,
    mdParseResult,
    epubParseResult,
    currentChapterIndex,
  ]);

  const togglePlayPause = useCallback(() => {
    ttsService.togglePlayPause();
  }, []);

  const pause = useCallback(() => {
    ttsService.pause();
  }, []);

  const resume = useCallback(() => {
    ttsService.resume();
  }, []);

  const stop = useCallback(() => {
    ttsService.stop();
  }, []);

  const nextSentence = useCallback(() => {
    ttsService.nextSentence();
  }, []);

  const prevSentence = useCallback(() => {
    ttsService.prevSentence();
  }, []);

  const setRate = useCallback(
    (rate: number) => {
      updateSettings({ ttsRate: rate });
      ttsService.setRate(rate);
    },
    [updateSettings],
  );

  const setPitch = useCallback(
    (pitch: number) => {
      updateSettings({ ttsPitch: pitch });
      ttsService.setPitch(pitch);
    },
    [updateSettings],
  );

  const setVoiceByName = useCallback(
    (voiceName: string) => {
      updateSettings({ ttsVoice: voiceName });
      ttsService.setVoiceByName(voiceName);
    },
    [updateSettings],
  );

  const contextValue = useMemo<TTSContextType>(
    () => ({
      ttsState,
      voices,
      startReading,
      speakSample,
      toggleTts,
      togglePlayPause,
      pause,
      resume,
      stop,
      nextSentence,
      prevSentence,
      setRate,
      setPitch,
      setVoiceByName,
    }),
    [
      ttsState,
      voices,
      startReading,
      speakSample,
      toggleTts,
      togglePlayPause,
      pause,
      resume,
      stop,
      nextSentence,
      prevSentence,
      setRate,
      setPitch,
      setVoiceByName,
    ],
  );

  return <TTSContext.Provider value={contextValue}>{children}</TTSContext.Provider>;
};
