import { useScriptConverter } from '@/hooks/useScriptConverter';
import React, {
  use,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { EpubChapter, ReaderSettings, Highlight, TextSelectionData } from '../types/reader';
import { createReaderViewportHandle } from '@/types/viewport';
import { attachVerticalWheelScroll } from '@/utils/readerScroll';
import { createNavigationCoordinator } from '@/controllers/navigationCoordinator';
import { ReaderContext, ReaderStoreContext } from '@/contexts/ReaderContext';
import { useNavigationExecutor } from '@/hooks/reader/useNavigationExecutor';
import { useSkimMode } from '@/hooks/reader/useSkimMode';
import { useReaderTextSelection } from '@/hooks/reader/useReaderTextSelection';
import { useOptionalUIActions } from '@/hooks/useUI';
import { getFontFamilyClass } from '../utils/typography';
import { matchEpubHref } from '@/utils/epubPaths';
import { sanitizeSafe } from '@/utils/sanitizeFactory';
import { EPUB_DOMPURIFY_CONFIG } from '@/utils/sanitizeConfig';
import { useTextDecorations, type ReaderSearchDecoration } from '@/hooks/useTextDecorations';
import { FocusRulerOverlay } from '@/components/FocusRulerOverlay';

import { useReaderActions, useReaderSelector } from '@/hooks/useReader';
import { shallowEqual } from '@/state/createStore';
import { useProgressSetter } from '../hooks/useProgress';
import { useEpubScrollProgress } from '../hooks/useEpubScrollProgress';
import { useEpubNavigation } from '../hooks/useEpubNavigation';
import { usePageNavigationController } from '@/hooks/usePageNavigation';
import { useTtsSentenceHighlighter } from '@/hooks/useTtsSentenceHighlighter';
import { EpubChapterHeader } from './epub/EpubChapterHeader';
import { EpubChapterPagination } from './epub/EpubChapterPagination';
import { DEFAULT_SETTINGS } from '../services/storage';
import { FootnotePopover, type FootnotePreview } from '@/components/FootnotePopover';
import { M3ELoadingIndicator } from '@/components/ui/M3ELoadingIndicator';

interface EpubViewerProps extends ReaderSearchDecoration {
  bookId?: string;
  chapters?: EpubChapter[];
  currentChapterIndex?: number;
  onChapterChange?: (index: number) => void;
  settings?: ReaderSettings;
  onScrollProgress?: (progress: number) => void;
  onActiveTocChange?: (href: string) => void;
  onTextSelected?: (selection: TextSelectionData) => void;
  highlights?: Highlight[];
  activeSearchQuery?: string;
  expectedMatchCount?: number;
  initialLocation?: string;
  pendingAnchor?: string | null;
  onPendingAnchorChange?: (anchor: string | null) => void;
}

const EMPTY_HIGHLIGHTS: Highlight[] = [];
const EMPTY_CHAPTERS: EpubChapter[] = [];

const EpubViewerComponent: React.FC<EpubViewerProps> = props => {
  const {
    bookId: readerBookId,
    epubParseResult,
    readerChapterIndex,
    contextPendingAnchor,
    chapterState,
  } = useReaderSelector(
    state => ({
      bookId: state.currentBook?.id,
      epubParseResult: state.epubParseResult,
      readerChapterIndex: state.currentChapterIndex,
      contextPendingAnchor: state.pendingAnchor,
      chapterState:
        state.activeDocument?.kind === 'epub' ? state.activeDocument.chapterState : undefined,
    }),
    shallowEqual,
  );
  const {
    setCurrentChapterIndex,
    setActiveTocId,
    persistProgress,
    setPendingAnchor: contextSetPendingAnchor,
  } = useReaderActions();
  const readerScope = useContext(ReaderStoreContext);
  const legacyReader = readerScope ? undefined : use(ReaderContext);
  const uiActions = useOptionalUIActions();
  const setReadingProgress = useProgressSetter();

  const [fallbackNavigation] = useState(createNavigationCoordinator);
  const navigation = readerScope?.navigation ?? legacyReader?.navigation ?? fallbackNavigation;

  // Explicit props let embedded viewers keep their navigation independent of ReaderContext.
  const resolveOverride = <T,>(override: T | undefined, fallback: T): T =>
    override !== undefined ? override : fallback;

  const chapters = props.chapters || epubParseResult?.chapters || EMPTY_CHAPTERS;
  // Parser output has sanitized body HTML and separately sanitized scopedCss.
  const skipReSanitize = chapters === epubParseResult?.chapters;
  const bookId = resolveOverride(props.bookId, skipReSanitize ? readerBookId : undefined);
  const currentChapterIndex = resolveOverride(props.currentChapterIndex, readerChapterIndex);
  const onChapterChange = props.onChapterChange || setCurrentChapterIndex;
  const settings = props.settings || DEFAULT_SETTINGS;
  const onScrollProgress = props.onScrollProgress || setReadingProgress;
  const onActiveTocChange = props.onActiveTocChange || setActiveTocId;
  const onTextSelected = props.onTextSelected || (() => {});
  const highlights = resolveOverride(props.highlights, EMPTY_HIGHLIGHTS);
  const activeSearchQuery = props.activeSearchQuery;
  const expectedMatchCount = props.expectedMatchCount;

  const initialLocation = props.initialLocation;
  const pendingAnchor = resolveOverride(props.pendingAnchor, contextPendingAnchor);
  const setPendingAnchor = props.onPendingAnchorChange || contextSetPendingAnchor;
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLElement>(null);

  const indexedChapter = chapters[currentChapterIndex] || chapters[0];
  const activeChapter = props.chapters ? undefined : epubParseResult?.activeChapter;
  const currentChapter =
    activeChapter?.order === currentChapterIndex ? activeChapter : indexedChapter;
  const [readingMode, setReadingMode] = useState(settings.readingMode);
  const isPaginated = readingMode === 'paginated';
  const contentReady =
    !!props.chapters || !epubParseResult?.session || activeChapter?.order === currentChapterIndex;

  const chapterFailed = !props.chapters && chapterState === 'error';
  const chapterHtml = currentChapter?.htmlContent ?? '';
  const baseHtml = useMemo(
    () => (skipReSanitize ? chapterHtml : sanitizeSafe(chapterHtml, EPUB_DOMPURIFY_CONFIG)),
    [chapterHtml, skipReSanitize],
  );
  const chapterHighlights = useMemo(
    () =>
      highlights.filter(
        h =>
          !h.chapterHref || (currentChapter && matchEpubHref(currentChapter.href, h.chapterHref)),
      ),
    [currentChapter, highlights],
  );
  const convert = useScriptConverter(settings.scriptConversion);
  const layerRef = useTextDecorations({
    convert,
    contentRef,
    baseHtml,
    highlights: chapterHighlights,
    activeSearchQuery,
    format: 'epub',
    expectedMatchCount,
    searchOptions: props.searchOptions,
    searchRanges: props.searchRanges,
    activeSearchIndex: props.activeSearchIndex,
    resetKey: `${bookId ?? ''}:${currentChapterIndex}`,
  });

  // Only a new sanitized chapter may replace the DOM; annotations decorate it in place.
  const htmlObject = useMemo(() => ({ __html: baseHtml }), [baseHtml]);

  // Extracted viewer concerns: scroll progress, in-content navigation, and text selection
  const { captureReadingRatio } = useEpubScrollProgress({
    containerRef,
    chapters,
    currentChapterIndex,
    onScrollProgress,
    persistProgress,
    initialLocation,
    pendingAnchor,
    contentVersion: baseHtml,
    contentReady,
    // Paginated progress follows horizontal columns in the viewport.
    scrollAxis: isPaginated || settings.writingMode === 'vertical-rl' ? 'horizontal' : 'vertical',
    bookId,
  });

  // Read the outgoing geometry before new overflow rules can clamp its scroll offset.
  useLayoutEffect(() => {
    if (readingMode === settings.readingMode) return;
    captureReadingRatio();
    // Apply the new layout before paint, after the old DOM geometry was measured.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReadingMode(settings.readingMode);
  }, [readingMode, settings.readingMode, captureReadingRatio]);

  // Paginated reading tracks the current page along horizontal columns.
  const pageNavigation = usePageNavigationController({
    containerRef,
    contentRef,
    enabled: isPaginated && contentReady && Boolean(currentChapter),
    contentVersion: `${settings.writingMode}-${baseHtml}-${currentChapter?.scopedCss ?? ''}-${settings.fontSize}-${settings.lineHeight}-${settings.letterSpacing}-${settings.paragraphSpacing}-${settings.fontFamily}-${settings.textAlign}-${settings.maxWidth}`,
    chapterIndex: currentChapterIndex,
  });
  const { goPrevPage, goNextPage, goToPage, metrics } = pageNavigation;

  const registerViewport = uiActions?.registerViewport;
  useEffect(() => {
    if (settings.writingMode !== 'vertical-rl' || !containerRef.current) return;
    return attachVerticalWheelScroll(containerRef.current);
  }, [settings.writingMode]);
  useEffect(() => {
    if (!registerViewport) return;
    const handle = createReaderViewportHandle({
      writingMode: settings.writingMode,
      format: 'epub',
      readingMode,
      containerRef,
      contentRef,
      goPrevPage,
      goNextPage,
      goToPage,
      getPageMetrics: metrics.getState,
    });
    return registerViewport(handle);
  }, [
    registerViewport,
    settings.writingMode,
    readingMode,
    goPrevPage,
    goNextPage,
    goToPage,
    metrics,
  ]);

  useNavigationExecutor({
    coordinator: navigation,
    format: 'epub',
    bookId,
    chapterIndex: currentChapterIndex,
    contentReady,
    contentVersion: baseHtml,
    readingMode,
    getViewport: uiActions?.getViewport,
    containerRef,
    contentRef,
    onPendingAnchorCleared: () => setPendingAnchor(null),
    primary: true,
  });

  const [footnote, setFootnote] = useState<{
    chapter: number;
    html: string;
    preview: FootnotePreview;
  } | null>(null);
  if (footnote && (footnote.chapter !== currentChapterIndex || footnote.html !== baseHtml))
    setFootnote(null);
  const openFootnote = useCallback(
    (preview: FootnotePreview) => {
      setFootnote({ chapter: currentChapterIndex, html: baseHtml, preview });
    },
    [currentChapterIndex, baseHtml],
  );

  useEpubNavigation({
    containerRef,
    contentRef,
    chapters,
    currentChapter,
    currentChapterIndex,
    onChapterChange,
    pendingAnchor,
    setPendingAnchor,
    baseHtml,
    readingMode,
    contentReady,
    bookId,
    navigation,
    onFootnotePreview: openFootnote,
  });

  useReaderTextSelection({
    contentRef,
    format: 'epub',
    layerRef,
    chapterHref: currentChapter?.href,
    onTextSelected,
  });

  useTtsSentenceHighlighter({
    contentRef,
    containerRef,
    contentVersion: baseHtml,
    chapterIndex: currentChapterIndex,
    isPaginated,
    goToPage,
  });

  useSkimMode(contentRef, `${settings.writingMode ?? ''}:${readingMode}:${settings.fontFamily}`);

  // Notify active TOC item when chapter changes
  useEffect(() => {
    if (currentChapter) {
      onActiveTocChange(currentChapter.href);
    }
  }, [currentChapter, onActiveTocChange]);

  const contentStyle: React.CSSProperties & { '--paragraph-spacing': string } = {
    // 分页模式用整条视口的宽度做两列（列宽由视口决定），不再套 maxWidth，
    // 否则列宽与「一页 = 容器 clientWidth」的翻页步长会错位。
    maxWidth: isPaginated ? '100%' : settings.maxWidth >= 1400 ? '100%' : `${settings.maxWidth}px`,
    fontSize: `${settings.fontSize}px`,
    lineHeight: settings.lineHeight,
    letterSpacing: `${settings.letterSpacing || 0}px`,
    textAlign: settings.textAlign,
    '--paragraph-spacing': `${settings.paragraphSpacing || 1.2}rem`,
  };

  const header = currentChapter ? (
    <EpubChapterHeader
      title={convert(currentChapter.title)}
      current={currentChapterIndex + 1}
      total={chapters.length}
      maxWidth={settings.maxWidth}
    />
  ) : null;
  const pagination = currentChapter ? (
    <EpubChapterPagination
      chapters={chapters}
      currentChapterIndex={currentChapterIndex}
      onChapterChange={onChapterChange}
      maxWidth={settings.maxWidth}
      compact={isPaginated}
      pageNavigation={isPaginated && contentReady ? pageNavigation : undefined}
    />
  ) : null;

  return (
    <div className="reader-print-shell flex-1 h-full min-h-0 flex flex-col transition-colors duration-200">
      {currentChapter?.scopedCss ? <style>{currentChapter.scopedCss}</style> : null}
      {isPaginated && header ? (
        <div data-print-hide className="shrink-0 px-4 sm:px-8 pt-6 md:pt-8">
          {header}
        </div>
      ) : null}
      <div className="reader-print-shell relative flex flex-1 min-h-0 flex-col">
        <div
          id="reader-scroll-container"
          data-reader-viewport="true"
          ref={containerRef}
          data-writing-mode={settings.writingMode}
          data-reading-mode={readingMode}
          className={
            isPaginated
              ? 'epub-page-viewport flex-1 min-h-0 select-text'
              : 'flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-8 md:py-12 flex flex-col'
          }
        >
          {!isPaginated && header ? (
            <div data-print-hide className="shrink-0">
              {header}
            </div>
          ) : null}
          {!currentChapter ? (
            <p role="status" className="py-12 text-center text-sm opacity-70">
              此电子书没有可阅读的章节
            </p>
          ) : chapterFailed ? (
            <div role="status" className="py-12 text-center text-sm">
              <p>章节读取失败</p>
              <button type="button" onClick={() => onChapterChange(currentChapterIndex)}>
                重试
              </button>
            </div>
          ) : !contentReady ? (
            <div className="mx-auto flex w-full max-w-2xl flex-col items-center justify-center gap-3 px-4 py-12">
              <M3ELoadingIndicator size="md" label="正在加载章节…" />
            </div>
          ) : null}
          <article
            ref={contentRef}
            className={`reader-content ${settings.writingMode === 'vertical-rl' ? 'reader-content--vertical' : ''} epub-content select-text ${getFontFamilyClass(settings.fontFamily)} ${
              isPaginated
                ? 'epub-content--paginated w-full columns-1 md:columns-2 gap-8 md:gap-12'
                : 'mx-auto w-full shrink-0'
            }`}
            hidden={!currentChapter || !contentReady}
            style={contentStyle}
            dangerouslySetInnerHTML={htmlObject}
          />
          {!isPaginated && pagination ? (
            <div data-print-hide className="mt-auto shrink-0">
              {pagination}
            </div>
          ) : null}
        </div>
        <FocusRulerOverlay />
      </div>
      {isPaginated && pagination ? (
        <div data-print-hide className="shrink-0 px-4 sm:px-8 pb-4">
          {pagination}
        </div>
      ) : null}
      {footnote ? (
        <FootnotePopover preview={footnote.preview} onClose={() => setFootnote(null)} />
      ) : null}
    </div>
  );
};

export const EpubViewer = React.memo(EpubViewerComponent);

export { injectEpubHighlightsSafely } from '@/utils/legacyHighlightInjection';
