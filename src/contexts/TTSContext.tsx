import React, {
  createContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useContext,
  ReactNode,
} from 'react';
import { ttsService, splitTextIntoSentences, TtsState } from '@/services/tts';
import { ProgressStateContext } from '@/contexts/ProgressContext';
import {
  buildRemainingBookTextChunked,
  buildTtsTextWindow,
  findSentenceIndexAtOffset,
  yieldToMainThread,
} from '@/services/ttsText';
import { useUI } from '../hooks/useUI';
import { useReader } from '../hooks/useReader';
import {
  getEpubChapterPlainText,
  getEpubChapterWeight,
  pruneEpubPlainTextCache,
} from '@/utils/htmlUtils';
import { showToast } from '../utils/toastBus';
import { findTtsAnchorOffset, getTtsScreenPosition } from '@/utils/ttsPosition';

export interface TtsReadingPosition {
  chapterIndex: number | null;
  sentenceIndex: number;
  sentences: readonly string[];
  /** 去除空白后的正文窗口起点；EPUB 相对于章节。 */
  textStartOffset?: number;
}

interface ReadingSection {
  chapterIndex: number | null;
  startIndex: number;
  endIndex: number;
  sentences: string[];
  textStartOffset?: number;
}

interface ReadingSession {
  text: string;
  sections: ReadingSection[];
}

export interface TTSContextType {
  ttsState: TtsState;
  /**
   * B-22：点击朗读后、真正开始出声前的文本准备状态。
   * TtsPlayer 应据此显示「正在准备朗读文本…」并保持播放条可见（见交付说明）。
   */
  isPreparingText: boolean;
  voices: SpeechSynthesisVoice[];
  startReading: (fullText: string, startIndex?: number) => void;
  startFromCurrentPosition: () => void;
  readingPosition: TtsReadingPosition | null;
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
  const {
    currentBook,
    mdParseResult,
    epubParseResult,
    currentChapterIndex,
    setCurrentChapterIndex,
  } = useReader();
  const progress = useContext(ProgressStateContext) ?? currentBook?.readingProgress ?? 0;
  const activeBookId = currentBook?.id;
  const progressRef = useRef(progress);
  useEffect(() => {
    progressRef.current = progress;
  }, [progress]);

  const [ttsState, setTtsState] = useState<TtsState>({
    isPlaying: false,
    isPaused: false,
    currentText: '',
    progress: 0,
    currentSentence: '',
    currentSentenceIndex: 0,
    totalSentences: 0,
  });
  const [session, setSession] = useState<ReadingSession | null>(null);
  const automaticChapterRef = useRef<number | null>(null);
  const rememberedPositionRef = useRef<{
    bookId: string;
    index: number;
    progress: number;
    session: ReadingSession;
  } | null>(null);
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

  // Manual EPUB navigation stops playback; a chapter selected by TTS keeps its queue.
  const activeEpubChapter = currentBook?.format === 'epub' ? currentChapterIndex : undefined;
  const previousLocationRef = useRef({ bookId: currentBook?.id, chapter: activeEpubChapter });
  useEffect(() => {
    const previous = previousLocationRef.current;
    previousLocationRef.current = { bookId: currentBook?.id, chapter: activeEpubChapter };
    const isAutoAdvancingChapter =
      previous.bookId === currentBook?.id &&
      previous.chapter !== activeEpubChapter &&
      automaticChapterRef.current === activeEpubChapter;
    // 豁免只消费一次，且只适用于同一本书中 TTS 指定的目标章。
    automaticChapterRef.current = null;
    if (isAutoAdvancingChapter) return;
    cancelTextPreparation();
    ttsService.stop();
    setSession(null);
    rememberedPositionRef.current = null;
  }, [currentBook?.id, activeEpubChapter, cancelTextPreparation]);

  useEffect(
    () => () => {
      ttsService.stop();
      preparationRequestRef.current += 1;
    },
    [],
  );

  const readingPosition = useMemo<TtsReadingPosition | null>(() => {
    if (!session || session.text !== ttsState.currentText || !ttsState.isPlaying) return null;
    const section = session.sections.find(
      s =>
        s.startIndex <= ttsState.currentSentenceIndex && ttsState.currentSentenceIndex < s.endIndex,
    );
    return section
      ? {
          chapterIndex: section.chapterIndex,
          sentenceIndex: ttsState.currentSentenceIndex - section.startIndex,
          sentences: section.sentences,
          textStartOffset: section.textStartOffset,
        }
      : null;
  }, [session, ttsState.currentText, ttsState.currentSentenceIndex, ttsState.isPlaying]);

  useEffect(() => {
    const chapter = readingPosition?.chapterIndex;
    if (chapter == null || chapter === currentChapterIndex || !ttsService.getState().isPlaying)
      return;
    automaticChapterRef.current = chapter;
    setCurrentChapterIndex(chapter);
  }, [readingPosition, currentChapterIndex, setCurrentChapterIndex]);

  // 章节纯文本缓存按书隔离：切回书架时清空，换书时清理旧书条目并保留当前书在本次渲染已写入的缓存。
  useEffect(() => {
    pruneEpubPlainTextCache(currentBook?.id);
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

  const startReading = useCallback(
    (fullText: string, startIndex?: number) => {
      if (!fullText.trim()) return;
      cancelTextPreparation();
      const sentences = splitTextIntoSentences(fullText);
      setSession({
        text: fullText,
        sections: [{ chapterIndex: null, startIndex: 0, endIndex: sentences.length, sentences }],
      });
      const index =
        startIndex ??
        findSentenceIndexAtOffset(
          fullText,
          sentences,
          (progressRef.current / 100) * fullText.length,
        );
      ttsService.startReading(fullText, index, sentences);
    },
    [cancelTextPreparation],
  );

  const speakSample = useCallback(
    (sampleText?: string) => {
      cancelTextPreparation();
      setSession(null);
      ttsService.speakSample(sampleText);
    },
    [cancelTextPreparation],
  );

  const prepareBookReading = useCallback(
    (fromScreen: boolean = false) => {
      cancelTextPreparation();
      ttsService.stop();
      const remembered = rememberedPositionRef.current;
      if (
        !fromScreen &&
        remembered &&
        remembered.bookId === currentBook?.id &&
        Math.abs(remembered.progress - progressRef.current) < 1
      ) {
        setSession(remembered.session);
        const sentences = remembered.session.sections.flatMap(section => section.sentences);
        ttsService.startReading(remembered.session.text, remembered.index, sentences);
        return;
      }
      const startingProgress = progressRef.current;
      // 在让出主线程及朗读高亮自动滚动之前冻结用户点击时的屏幕锚点。
      const screen = fromScreen
        ? getTtsScreenPosition(
            typeof document === 'undefined'
              ? null
              : document.getElementById('reader-scroll-container'),
            currentBook?.format === 'epub' ? 'epub' : 'markdown',
          )
        : null;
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
            const built = await buildRemainingBookTextChunked(chapters, startIndex, {
              bookId,
              loadChapter: epubParseResult.session
                ? index => epubParseResult.session!.readChapter(index, false)
                : undefined,
              isCancelled: () => requestId !== preparationRequestRef.current,
            });
            if (requestId !== preparationRequestRef.current) return;
            if (!built.text.trim()) {
              showToast('未找到可朗读的文本');
              return;
            }
            if (built.truncated) {
              showToast('书籍较长，本次朗读仅包含前 200 万字符');
            }
            const sections: ReadingSection[] = built.chapterRanges.map(range => ({
              chapterIndex: range.chapterIndex,
              startIndex: range.startSentenceIndex,
              endIndex: range.endSentenceIndex,
              sentences: built.sentences.slice(range.startSentenceIndex, range.endSentenceIndex),
            }));
            // EPUB reading progress is weighted by cached plain-text length, matching useEpubScrollProgress.
            const lengths = chapters.map(chapter => getEpubChapterWeight(chapter, bookId));
            const total = lengths.reduce((sum, length) => sum + length, 0);
            const before = lengths.slice(0, startIndex).reduce((sum, length) => sum + length, 0);
            const fraction =
              screen?.scrollRatio ??
              Math.max(
                0,
                Math.min(1, ((startingProgress / 100) * total - before) / lengths[startIndex]),
              );
            const firstSection = sections[0];
            const firstChapter = epubParseResult.session
              ? await epubParseResult.session.readChapter(startIndex, false)
              : chapters[startIndex];
            if (requestId !== preparationRequestRef.current) return;
            const chapterText = firstChapter ? getEpubChapterPlainText(firstChapter, bookId) : '';
            const anchor = findTtsAnchorOffset(chapterText, screen);
            const offset =
              firstSection?.chapterIndex === startIndex
                ? findSentenceIndexAtOffset(
                    chapterText,
                    firstSection.sentences,
                    anchor ?? fraction * chapterText.length,
                  )
                : 0;
            setSession({ text: built.text, sections });
            ttsService.startReading(built.text, offset, built.sentences);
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
            const built = buildTtsTextWindow(plainText, {
              progress: screen?.scrollRatio == null ? startingProgress : screen.scrollRatio * 100,
              anchorCharOffset: findTtsAnchorOffset(plainText, screen),
            });
            const textToRead = built.text;
            if (!textToRead.trim()) return;
            if (built.truncated) {
              showToast('文本较长，本次朗读从当前位置起，最多包含 200 万字符');
            }
            const sentences = built.sentences;
            setSession({
              text: textToRead,
              sections: [
                {
                  chapterIndex: null,
                  startIndex: 0,
                  endIndex: sentences.length,
                  sentences,
                  textStartOffset: built.textStartOffset,
                },
              ],
            });
            ttsService.startReading(textToRead, built.startSentenceIndex, sentences);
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
    },
    [
      currentBook?.format,
      currentBook?.id,
      mdParseResult,
      epubParseResult,
      currentChapterIndex,
      cancelTextPreparation,
    ],
  );

  const rememberPosition = useCallback(() => {
    const state = ttsService.getState();
    if (activeBookId && session && session.text === state.currentText && state.isPlaying) {
      rememberedPositionRef.current = {
        bookId: activeBookId,
        index: state.currentSentenceIndex,
        progress: progressRef.current,
        session,
      };
    }
  }, [activeBookId, session]);

  const startFromCurrentPosition = useCallback(() => {
    prepareBookReading(true);
  }, [prepareBookReading]);

  const toggleTts = useCallback(() => {
    if (ttsService.getState().isPlaying || isPreparingTextRef.current) {
      rememberPosition();
      cancelTextPreparation();
      ttsService.stop();
    } else {
      prepareBookReading();
    }
  }, [rememberPosition, cancelTextPreparation, prepareBookReading]);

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
    rememberPosition();
    cancelTextPreparation();
    ttsService.stop();
  }, [cancelTextPreparation, rememberPosition]);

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
      startFromCurrentPosition,
      readingPosition,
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
      startFromCurrentPosition,
      readingPosition,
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
