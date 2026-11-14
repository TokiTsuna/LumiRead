import React, { useEffect, useMemo, useRef } from 'react';
import { EpubChapter, ReaderSettings, Highlight, TextSelectionData } from '../types/reader';
import { getFontFamilyClass } from '../utils/typography';
import { matchEpubHref } from '../services/epubParser';
import { injectHighlightsSafely } from '../utils/documentStream';
import type { HighlightInjectionOptions } from '@/utils/documentStream';

export const injectEpubHighlightsSafely = (
  html: string,
  chapterHighlights: Highlight[],
  activeSearchQuery?: string,
  expectedMatchCount?: number,
  options?: HighlightInjectionOptions,
): string =>
  injectHighlightsSafely(
    html,
    chapterHighlights,
    activeSearchQuery,
    'epub',
    expectedMatchCount,
    options,
  );

import { useReader } from '../hooks/useReader';
import { useProgressSetter } from '../hooks/useProgress';
import { useEpubScrollProgress } from '../hooks/useEpubScrollProgress';
import { useEpubNavigation } from '../hooks/useEpubNavigation';
import { useEpubTextSelection } from '../hooks/useEpubTextSelection';
import { usePageNavigation } from '@/hooks/usePageNavigation';
import { useTtsSentenceHighlighter } from '@/hooks/useTtsSentenceHighlighter';
import { EpubChapterHeader } from './epub/EpubChapterHeader';
import { EpubChapterPagination } from './epub/EpubChapterPagination';
import { DEFAULT_SETTINGS } from '../services/storage';

interface EpubViewerProps {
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

const EpubViewerComponent: React.FC<EpubViewerProps> = props => {
  const {
    currentBook,
    epubParseResult,
    currentChapterIndex: readerChapterIndex,
    setCurrentChapterIndex,
    setActiveTocId,
    persistProgress,
    pendingAnchor: contextPendingAnchor,
    setPendingAnchor: contextSetPendingAnchor,
  } = useReader();
  const setReadingProgress = useProgressSetter();

  // 双轨取值约定（M4）：props 显式传入（!== undefined）优先，否则回退
  // ReaderContext。该模式服务于测试注入与story级复用；新增 prop 时必须
  // 走 resolveOverride，禁止散落的内联三目。
  const resolveOverride = <T,>(override: T | undefined, fallback: T): T =>
    override !== undefined ? override : fallback;

  const chapters = props.chapters || epubParseResult?.chapters || [];
  // Parser output has sanitized body HTML and separately sanitized scopedCss.
  const skipReSanitize = chapters === epubParseResult?.chapters;
  const bookId = resolveOverride(props.bookId, skipReSanitize ? currentBook?.id : undefined);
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
  const contentRef = useRef<HTMLDivElement>(null);

  const currentChapter = chapters[currentChapterIndex] || chapters[0];
  const isPaginated = settings.readingMode === 'paginated';

  // Inject Highlights & Search Highlights into HTML safely
  const processedHtml = useMemo(() => {
    if (!currentChapter) return '';

    const chapterHighlights = highlights.filter(
      h => !h.chapterHref || matchEpubHref(currentChapter.href, h.chapterHref),
    );

    return injectEpubHighlightsSafely(
      currentChapter.htmlContent,
      chapterHighlights,
      activeSearchQuery,
      expectedMatchCount,
      { skipReSanitize },
    );
  }, [currentChapter, highlights, activeSearchQuery, expectedMatchCount, skipReSanitize]);

  // Keep the dangerouslySetInnerHTML object referentially stable: a fresh object
  // on every render makes React re-set innerHTML even for identical HTML, which
  // would wipe highlights/Mermaid and cause scroll/layout jumps on progress saves.
  const htmlObject = useMemo(() => ({ __html: processedHtml }), [processedHtml]);

  // Extracted viewer concerns: scroll progress, in-content navigation, and text selection
  useEpubScrollProgress({
    containerRef,
    chapters,
    currentChapterIndex,
    onScrollProgress,
    persistProgress,
    initialLocation,
    pendingAnchor,
    // B-14：分页模式滚动容器是横向翻列视口，进度/恢复按 scrollLeft 计算。
    scrollAxis: isPaginated ? 'horizontal' : 'vertical',
    bookId,
  });
  useEpubNavigation({
    containerRef,
    contentRef,
    chapters,
    currentChapter,
    currentChapterIndex,
    onChapterChange,
    pendingAnchor,
    setPendingAnchor,
    processedHtml,
    readingMode: isPaginated ? 'paginated' : 'scroll',
  });
  useEpubTextSelection({
    contentRef,
    currentChapter,
    onTextSelected,
  });

  // B-14：分页模式的页数/当前页与横向翻页。
  const pageNavigation = usePageNavigation({
    containerRef,
    contentRef,
    enabled: isPaginated,
    contentVersion: processedHtml,
    chapterIndex: currentChapterIndex,
  });
  useTtsSentenceHighlighter({
    contentRef,
    containerRef,
    contentVersion: processedHtml,
    chapterIndex: currentChapterIndex,
    isPaginated,
    goToPage: pageNavigation.goToPage,
  });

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

  // B-14：分页模式改用一个高度确定的横向翻列视口：header/footer 固定在视口外，
  // 只有正文列参与横向滚动；连续滚动模式的 DOM 与行为保持原样。
  if (isPaginated) {
    return (
      <div className="flex-1 h-full min-h-0 flex flex-col transition-colors duration-200">
        {currentChapter?.scopedCss ? <style>{currentChapter.scopedCss}</style> : null}
        <div className="shrink-0 px-4 sm:px-8 pt-6 md:pt-8">
          <EpubChapterHeader
            title={currentChapter?.title || 'Chapter'}
            current={currentChapterIndex + 1}
            total={chapters.length}
            maxWidth={settings.maxWidth}
          />
        </div>

        <div
          id="reader-scroll-container"
          ref={containerRef}
          className="epub-page-viewport flex-1 min-h-0 select-text"
          data-reading-mode="paginated"
        >
          <article
            ref={contentRef}
            className={`reader-content epub-content epub-content--paginated w-full columns-1 md:columns-2 gap-8 md:gap-12 ${getFontFamilyClass(
              settings.fontFamily,
            )}`}
            style={contentStyle}
            dangerouslySetInnerHTML={htmlObject}
          />
        </div>

        <div className="shrink-0 px-4 sm:px-8 pb-4">
          <EpubChapterPagination
            chapters={chapters}
            currentChapterIndex={currentChapterIndex}
            onChapterChange={onChapterChange}
            maxWidth={settings.maxWidth}
            compact
            pageNavigation={{
              currentPage: pageNavigation.currentPage,
              pageCount: pageNavigation.pageCount,
              onPrevPage: pageNavigation.goPrevPage,
              onNextPage: pageNavigation.goNextPage,
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      id="reader-scroll-container"
      ref={containerRef}
      className="flex-1 h-full overflow-y-auto px-4 sm:px-8 py-8 md:py-12 transition-colors duration-200 flex flex-col justify-between"
    >
      <div className="w-full">
        {currentChapter?.scopedCss ? <style>{currentChapter.scopedCss}</style> : null}
        {/* Chapter Header meta */}
        <EpubChapterHeader
          title={currentChapter?.title || 'Chapter'}
          current={currentChapterIndex + 1}
          total={chapters.length}
          maxWidth={settings.maxWidth}
        />

        {/* Chapter Content Body */}
        <article
          ref={contentRef}
          className={`reader-content epub-content select-text mx-auto ${getFontFamilyClass(settings.fontFamily)}`}
          style={contentStyle}
          dangerouslySetInnerHTML={htmlObject}
        />
      </div>

      {/* Chapter Pagination Navigation */}
      <EpubChapterPagination
        chapters={chapters}
        currentChapterIndex={currentChapterIndex}
        onChapterChange={onChapterChange}
        maxWidth={settings.maxWidth}
      />
    </div>
  );
};

export const EpubViewer = React.memo(EpubViewerComponent);
