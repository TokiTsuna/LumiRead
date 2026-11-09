import React, {
  createContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  ReactNode,
} from 'react';
import { ttsService, TtsState } from '../services/tts';
import {
  buildRemainingBookTextChunked,
  TTS_TEXT_BUDGET_CHARS,
  yieldToMainThread,
} from '../services/ttsText';
import { useUI } from '../hooks/useUI';
import { useReader } from '../hooks/useReader';
import { clearEpubPlainTextCache } from '../utils/htmlUtils';
import { showToast } from '../utils/toastBus';

export interface TTSContextType {
  ttsState: TtsState;
  /**
   * B-22：点击朗读后、真正开始出声前的文本准备状态。
   * TtsPlayer 应据此显示「正在准备朗读文本…」并保持播放条可见（见交付说明）。
   */
  isPreparingText: boolean;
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
  const [isPreparingText, setIsPreparingText] = useState(false);
  // B-22：准备任务的代号；换书/停止/二次点击都会递增，让在途构建结果作废。
  const preparationRequestRef = useRef(0);
  const isPreparingTextRef = useRef(false);

  const cancelTextPreparation = useCallback(() => {
    preparationRequestRef.current += 1;
    if (isPreparingTextRef.current) {
      isPreparingTextRef.current = false;
      setIsPreparingText(false);
    }
  }, []);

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
    // B-22：换书/换章时在途的「准备中」构建也必须作废，不能在新书里突然出声。
    cancelTextPreparation();
    ttsService.stop();
  }, [currentBook?.id, activeEpubChapter, cancelTextPreparation]);

  // B-22：章节纯文本缓存按书隔离；换书即丢弃，避免旧书字符串常驻。
  useEffect(() => {
    clearEpubPlainTextCache();
  }, [currentBook?.id]);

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
      cancelTextPreparation();
      ttsService.stop();
      return;
    }

    // B-22：准备中再点一次视为取消；正在准备的任务通过请求代号作废。
    if (isPreparingTextRef.current) {
      cancelTextPreparation();
      return;
    }

    // C-32: depend on the scalar format instead of the whole currentBook object —
    // progress persistence rebuilds currentBook every ~1.5s, which would otherwise
    // change toggleTts identity and rebuild the TTS context value for all consumers.
    const format = currentBook?.format;
    const bookId = currentBook?.id;

    if (format === 'epub' && epubParseResult) {
      const requestId = ++preparationRequestRef.current;
      isPreparingTextRef.current = true;
      setIsPreparingText(true);
      const chapters = epubParseResult.chapters;
      const startIndex = currentChapterIndex;

      void (async () => {
        try {
          // 先让出一帧，让 TtsPlayer 能渲染「准备中」，再开始逐章构建。
          await yieldToMainThread();
          if (requestId !== preparationRequestRef.current) return;
          const built = await buildRemainingBookTextChunked(chapters, startIndex, { bookId });
          if (requestId !== preparationRequestRef.current) return;
          if (!built.text.trim()) {
            showToast('未找到可朗读的文本');
            return;
          }
          if (built.truncated) {
            showToast('书籍较长，本次朗读仅包含前 200 万字符');
          }
          ttsService.startReading(built.text);
        } catch (err) {
          console.error('Failed to prepare TTS text:', err);
          if (requestId === preparationRequestRef.current) {
            showToast('朗读文本准备失败，请重试');
          }
        } finally {
          if (requestId === preparationRequestRef.current) {
            isPreparingTextRef.current = false;
            setIsPreparingText(false);
          }
        }
      })();
      return;
    }

    if ((format === 'markdown' || format === 'txt') && mdParseResult) {
      const requestId = ++preparationRequestRef.current;
      isPreparingTextRef.current = true;
      setIsPreparingText(true);
      const plainText = mdParseResult.plainText;

      void (async () => {
        try {
          await yieldToMainThread();
          if (requestId !== preparationRequestRef.current) return;
          // 整本 50MB 文本不直接交给 splitTextIntoSentences：只切预算内的前缀，
          // 避免一次性主线程切句与数十 MB 字符串峰值。
          const truncated = plainText.length > TTS_TEXT_BUDGET_CHARS;
          const textToRead = truncated ? plainText.slice(0, TTS_TEXT_BUDGET_CHARS) : plainText;
          if (!textToRead.trim()) return;
          if (truncated) {
            showToast('文本较长，本次朗读仅包含前 200 万字符');
          }
          ttsService.startReading(textToRead);
        } catch (err) {
          console.error('Failed to prepare TTS text:', err);
          if (requestId === preparationRequestRef.current) {
            showToast('朗读文本准备失败，请重试');
          }
        } finally {
          if (requestId === preparationRequestRef.current) {
            isPreparingTextRef.current = false;
            setIsPreparingText(false);
          }
        }
      })();
    }
  }, [
    ttsState.isPlaying,
    currentBook?.format,
    currentBook?.id,
    mdParseResult,
    epubParseResult,
    currentChapterIndex,
    cancelTextPreparation,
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
    cancelTextPreparation();
    ttsService.stop();
  }, [cancelTextPreparation]);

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
      isPreparingText,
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
      isPreparingText,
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
