import type { BookMetadata, ChapterChangeSource, ReaderSettings } from '@/types/reader';
import type { ReaderViewportHandle } from '@/types/viewport';
import type { MarkdownParseResult } from '@/services/markdownParser';
import { isTextBookFormat } from '@/utils/bookMetadata';
import type { EpubParseResult } from '@/services/epubParser';
import { createStore } from '@/state/createStore';
import { ttsService, splitTextIntoSentences, type TtsService, type TtsState } from '@/services/tts';
import {
  buildRemainingBookTextChunked,
  buildTtsTextWindow,
  findSentenceIndexAtOffset,
  yieldToMainThread,
} from '@/services/ttsText';
import {
  getEpubChapterPlainText,
  getEpubChapterWeight,
  pruneEpubPlainTextCache,
} from '@/utils/htmlUtils';
import { showToast } from '@/utils/toastBus';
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
  speakSample: (sampleText?: string, settings?: TtsSettings) => void;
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

export type TtsStateSlice = Pick<
  TTSContextType,
  'ttsState' | 'voices' | 'isPreparingText' | 'readingPosition'
>;
export type TtsActions = Omit<TTSContextType, keyof TtsStateSlice>;
type TtsSettings = Pick<ReaderSettings, 'ttsRate' | 'ttsPitch' | 'ttsVoice'>;

export interface TtsReaderState {
  currentBook: BookMetadata | null;
  mdParseResult: MarkdownParseResult | null;
  epubParseResult: EpubParseResult | null;
  currentChapterIndex: number;
  chapterChangeSource?: ChapterChangeSource;
  sessionEpoch?: number;
}

interface TtsControllerOptions {
  service?: TtsService;
  getReader(): TtsReaderState;
  getProgress(): number;
  getViewport?: () => ReaderViewportHandle | null;
  updateSettings(partial: Partial<ReaderSettings>): void;
  selectChapter(index: number, source: ChapterChangeSource): void;
}

export function createTtsController(options: TtsControllerOptions) {
  const service = options.service ?? ttsService;
  const store = createStore<TtsStateSlice>({
    ttsState: service.getState(),
    readingPosition: null,
    isPreparingText: false,
    voices: [],
  });
  let session: ReadingSession | null = null;
  let rememberedPosition: {
    bookId: string;
    index: number;
    progress: number;
    session: ReadingSession;
  } | null = null;
  let preparationRequest = 0;
  let preparationRead: AbortController | undefined;
  let settings: TtsSettings | undefined;
  let previousLocation: { id?: string; chapter?: number; epoch?: number } | undefined;
  let voiceSubscribers = 0;
  let detachVoices: (() => void) | undefined;

  function syncSettings(next: TtsSettings): void {
    if (!settings || settings.ttsRate !== next.ttsRate) service.setRate(next.ttsRate);
    if (!settings || settings.ttsPitch !== next.ttsPitch) service.setPitch(next.ttsPitch);
    if (!settings || settings.ttsVoice !== next.ttsVoice)
      service.setVoiceByName(next.ttsVoice ?? '');
    settings = next;
  }

  function setIsPreparingText(isPreparingText: boolean): void {
    store.setState(state =>
      state.isPreparingText === isPreparingText ? state : { ...state, isPreparingText },
    );
  }

  function cancelTextPreparation(): void {
    preparationRequest++;
    preparationRead?.abort();
    preparationRead = undefined;
    setIsPreparingText(false);
  }

  function getReadingPosition(state: TtsState): TtsReadingPosition | null {
    if (!session || session.text !== state.currentText || !state.isPlaying) return null;
    const index = state.currentSentenceIndex;
    const section = session.sections.find(s => s.startIndex <= index && index < s.endIndex);
    return section
      ? {
          chapterIndex: section.chapterIndex,
          sentenceIndex: index - section.startIndex,
          sentences: section.sentences,
          textStartOffset: section.textStartOffset,
        }
      : null;
  }

  function publishPlayback(ttsState: TtsState): void {
    const readingPosition = getReadingPosition(ttsState);
    const chapter = readingPosition?.chapterIndex;
    // Navigate first: a position for the next EPUB chapter should only highlight that chapter.
    if (chapter != null && chapter !== options.getReader().currentChapterIndex) {
      options.selectChapter(chapter, 'tts');
    }
    store.setState(state =>
      state.ttsState === ttsState && readingPosition === null && state.readingPosition === null
        ? state
        : { ...state, ttsState, readingPosition },
    );
  }

  function setSession(next: ReadingSession | null): void {
    session = next;
  }

  function syncLocation(reader: TtsReaderState): void {
    const id = reader.currentBook?.id;
    const chapter = reader.currentBook?.format === 'epub' ? reader.currentChapterIndex : undefined;
    const epoch = reader.sessionEpoch;
    const previous = previousLocation;
    if (previous && previous.id === id && previous.chapter === chapter && previous.epoch === epoch)
      return;
    previousLocation = { id, chapter, epoch };
    if (previous?.id === id && previous?.epoch === epoch && reader.chapterChangeSource === 'tts')
      return;
    if (previous?.id !== id) pruneEpubPlainTextCache(id);
    cancelTextPreparation();
    setSession(null);
    rememberedPosition = null;
    service.stop();
  }

  function start(): () => void {
    syncLocation(options.getReader());
    const unsubscribe = service.subscribe(publishPlayback);
    return () => {
      unsubscribe();
      previousLocation = undefined;
      cancelTextPreparation();
      setSession(null);
      rememberedPosition = null;
      service.stop();
      // Refresh on StrictMode's simulated remount.
      settings = undefined;
    };
  }

  function retainVoices(): () => void {
    if (voiceSubscribers++ === 0) {
      const load = () => {
        const voices = service.getVoices();
        store.setState(state =>
          state.voices.length === voices.length &&
          state.voices.every((voice, i) => voice === voices[i])
            ? state
            : { ...state, voices },
        );
      };
      const synth = typeof window === 'undefined' ? undefined : window.speechSynthesis;
      if (synth?.addEventListener) {
        synth.addEventListener('voiceschanged', load);
        detachVoices = () => synth.removeEventListener('voiceschanged', load);
      } else if (synth) {
        const previous = synth.onvoiceschanged;
        const listener = (event: Event) => {
          previous?.call(synth, event);
          load();
        };
        synth.onvoiceschanged = listener;
        detachVoices = () => {
          if (synth.onvoiceschanged === listener) synth.onvoiceschanged = previous;
        };
      }
      load();
    }
    return () => {
      if (--voiceSubscribers > 0) return;
      detachVoices?.();
      detachVoices = undefined;
    };
  }

  function startReading(fullText: string, startIndex?: number): void {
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
        (options.getProgress() / 100) * fullText.length,
      );
    service.startReading(fullText, index, sentences);
  }

  function prepareBookReading(fromScreen = false): void {
    const { currentBook, mdParseResult, epubParseResult, currentChapterIndex } =
      options.getReader();
    const progress = options.getProgress();
    cancelTextPreparation();
    service.stop();
    const remembered = rememberedPosition;
    if (
      !fromScreen &&
      remembered &&
      remembered.bookId === currentBook?.id &&
      Math.abs(remembered.progress - progress) < 1
    ) {
      setSession(remembered.session);
      const sentences = remembered.session.sections.flatMap(section => section.sentences);
      service.startReading(remembered.session.text, remembered.index, sentences);
      return;
    }
    const startingProgress = progress;
    // 在让出主线程及朗读高亮自动滚动之前冻结用户点击时的屏幕锚点。
    const screen = fromScreen
      ? getTtsScreenPosition(
          options.getViewport?.()?.getScrollContainer() ?? null,
          currentBook?.format === 'epub' ? 'epub' : 'markdown',
        )
      : null;
    const format = currentBook?.format;
    const bookId = currentBook?.id;

    if (format === 'epub' && epubParseResult) {
      const requestId = ++preparationRequest;
      setIsPreparingText(true);
      const chapters = epubParseResult.chapters;
      const startIndex = currentChapterIndex;
      const controller = new AbortController();
      preparationRead = controller;

      void (async () => {
        try {
          // 先让出一帧，让 TtsPlayer 能渲染「准备中」，再开始逐章构建。
          await yieldToMainThread();
          if (requestId !== preparationRequest) return;
          const session = epubParseResult.session;
          let firstChapterText = '';
          const built = await buildRemainingBookTextChunked(chapters, startIndex, {
            bookId,
            loadChapter: session
              ? async index => {
                  const options = { priority: 'background', signal: controller.signal } as const;
                  const probe = await session.readChapterText(index, options);
                  const text =
                    probe === null
                      ? getEpubChapterPlainText(
                          await session.readChapter(index, { ...options, resources: false }),
                          bookId,
                        )
                      : probe.replace(/\s+/g, ' ').trim();
                  if (index === startIndex) firstChapterText = text;
                  return { ...chapters[index], plainText: text };
                }
              : undefined,
            isCancelled: () => requestId !== preparationRequest,
          });
          if (requestId !== preparationRequest) return;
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
          const chapterText = session
            ? firstChapterText
            : chapters[startIndex]
              ? getEpubChapterPlainText(chapters[startIndex], bookId)
              : '';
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
          service.startReading(built.text, offset, built.sentences);
        } catch (err) {
          if (requestId === preparationRequest) {
            console.error('Failed to prepare TTS text:', err);
            showToast('朗读文本准备失败，请重试');
          }
        } finally {
          if (preparationRead === controller) preparationRead = undefined;
          if (requestId === preparationRequest) {
            setIsPreparingText(false);
          }
        }
      })();
      return;
    }

    if (isTextBookFormat(format) && mdParseResult) {
      const requestId = ++preparationRequest;
      setIsPreparingText(true);
      const plainText = mdParseResult.plainText;

      void (async () => {
        try {
          await yieldToMainThread();
          if (requestId !== preparationRequest) return;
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
          service.startReading(textToRead, built.startSentenceIndex, sentences);
        } catch (err) {
          console.error('Failed to prepare TTS text:', err);
          if (requestId === preparationRequest) {
            showToast('朗读文本准备失败，请重试');
          }
        } finally {
          if (requestId === preparationRequest) {
            setIsPreparingText(false);
          }
        }
      })();
    }
  }

  function rememberPosition(): void {
    const bookId = options.getReader().currentBook?.id;
    const state = service.getState();
    if (bookId && session && session.text === state.currentText && state.isPlaying) {
      rememberedPosition = {
        bookId,
        index: state.currentSentenceIndex,
        progress: options.getProgress(),
        session,
      };
    }
  }

  function stop(): void {
    rememberPosition();
    cancelTextPreparation();
    setSession(null);
    service.stop();
  }

  const actions: TtsActions = {
    startReading,
    startFromCurrentPosition: () => prepareBookReading(true),
    speakSample(sampleText, sampleSettings) {
      rememberPosition();
      cancelTextPreparation();
      setSession(null);
      if (sampleSettings) syncSettings(sampleSettings);
      service.speakSample(sampleText);
    },
    toggleTts() {
      if (service.getState().isPlaying || store.getState().isPreparingText) stop();
      else prepareBookReading();
    },
    togglePlayPause: () => service.togglePlayPause(),
    pause: () => service.pause(),
    resume: () => service.resume(),
    stop,
    nextSentence: () => service.nextSentence(),
    prevSentence: () => service.prevSentence(),
    setRate(rate) {
      options.updateSettings({ ttsRate: rate });
      service.setRate(rate);
    },
    setPitch(pitch) {
      options.updateSettings({ ttsPitch: pitch });
      service.setPitch(pitch);
    },
    setVoiceByName(name) {
      options.updateSettings({ ttsVoice: name });
      service.setVoiceByName(name);
    },
  };
  return { store, actions, start, syncLocation, syncSettings, retainVoices };
}
