import { usePageNavigation } from '@/hooks/usePageNavigation';
import { useTtsSentenceHighlighter } from '@/hooks/useTtsSentenceHighlighter';
import React, { useLayoutEffect, useRef, useMemo } from 'react';
import { ReaderSettings, Highlight, TextSelectionData } from '../types/reader';
import { MermaidModal } from './MermaidModal';
import { PageNavigationBar } from './PageNavigationBar';
import { ErrorBoundary } from './ErrorBoundary';
import { sanitizeSafe } from '@/utils/sanitizeFactory';
import { MARKDOWN_DOMPURIFY_CONFIG } from '@/utils/sanitizeConfig';
import { useTextDecorations } from '@/hooks/useTextDecorations';

import { useReaderActions, useReaderSelector } from '@/hooks/useReader';
import { shallowEqual } from '@/state/createStore';
import { useProgressSetter } from '../hooks/useProgress';
import { useSafeTimeout } from '../hooks/useSafeTimeout';
import { showToast } from '../utils/toastBus';
import { useMarkdownFolding } from '../hooks/useMarkdownFolding';
import { useMarkdownTaskList } from '../hooks/useMarkdownTaskList';
import { useMermaidHydration } from '../hooks/useMermaidHydration';
import { useMermaidModal } from '../hooks/useMermaidModal';
import { useMarkdownContentEvents } from '../hooks/useMarkdownContentEvents';
import { useMarkdownScrollProgress } from '../hooks/useMarkdownScrollProgress';
import { useMarkdownTextSelection } from '../hooks/useMarkdownTextSelection';
import { FrontmatterPropertiesCard } from './markdown/FrontmatterPropertiesCard';
import { MarkdownViewerContent } from './markdown/MarkdownViewerContent';
import { DEFAULT_SETTINGS } from '../services/storage';

interface MarkdownViewerProps {
  htmlContent?: string;
  settings?: ReaderSettings;
  onActiveHeadingChange?: (headingId: string) => void;
  onScrollProgress?: (progress: number) => void;
  onTextSelected?: (selection: TextSelectionData) => void;
  highlights?: Highlight[];
  activeSearchQuery?: string;
  expectedMatchCount?: number;
  initialScrollPosition?: string;
}

const EMPTY_HIGHLIGHTS: Highlight[] = [];

interface MarkdownEnhancementsProps {
  contentRef: React.RefObject<HTMLElement | null>;
  baseHtml: string;
  settings: ReaderSettings;
}

function MarkdownEnhancements({ contentRef, baseHtml, settings }: MarkdownEnhancementsProps) {
  const { books, currentBook } = useReaderSelector(
    state => ({ books: state.books, currentBook: state.currentBook }),
    shallowEqual,
  );
  const { handleSelectBook, setPendingAnchor } = useReaderActions();
  const { restoreFoldState, toggleFold } = useMarkdownFolding({
    contentRef,
    resetKey: currentBook?.id,
    contentVersion: baseHtml,
  });

  const { restoreTaskState, handleTaskChange } = useMarkdownTaskList({
    contentRef,
    resetKey: currentBook?.id,
  });

  useLayoutEffect(() => {
    restoreFoldState();
    restoreTaskState();
  }, [baseHtml, restoreFoldState, restoreTaskState]);

  const { modalDiagram, openMermaidModal, closeMermaidModal } = useMermaidModal();

  const { hydrateMermaidContainers } = useMermaidHydration({
    contentRef,
    contentVersion: baseHtml,
    settings: {
      enableMermaid: settings.enableMermaid,
      theme: settings.theme,
    },
  });

  useMarkdownContentEvents({
    contentRef,
    books,
    currentBook,
    onSelectBook: handleSelectBook,
    setPendingAnchor,
    settings: {
      theme: settings.theme,
      enableMermaid: settings.enableMermaid,
    },
    hydrateMermaidContainers,
    openMermaidModal,
    showToast,
    toggleFold,
    handleTaskChange,
  });

  return (
    <ErrorBoundary>
      <MermaidModal
        isOpen={modalDiagram?.isOpen ?? false}
        onClose={closeMermaidModal}
        svgHtml={modalDiagram?.svgHtml ?? ''}
        code={modalDiagram?.code ?? ''}
      />
    </ErrorBoundary>
  );
}

const MarkdownViewerComponent: React.FC<MarkdownViewerProps> = props => {
  const { currentBook, mdParseResult, pendingAnchor } = useReaderSelector(
    state => ({
      currentBook: state.currentBook,
      mdParseResult: state.mdParseResult,
      pendingAnchor: state.pendingAnchor,
    }),
    shallowEqual,
  );
  const { setPendingAnchor, setActiveTocId, persistProgress } = useReaderActions();
  const setReadingProgress = useProgressSetter();

  const htmlContent =
    props.htmlContent !== undefined ? props.htmlContent : mdParseResult?.html || '';
  const settings = props.settings || DEFAULT_SETTINGS;
  const isPaginated = settings.readingMode === 'paginated';
  const onActiveHeadingChange = props.onActiveHeadingChange || setActiveTocId;
  const onScrollProgress = props.onScrollProgress || setReadingProgress;
  const onTextSelected = props.onTextSelected || (() => {});
  // Only parser output is trusted; arbitrary htmlContent overrides still re-sanitize.
  const skipReSanitize = htmlContent === mdParseResult?.html;
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const baseHtml = useMemo(
    () => (skipReSanitize ? htmlContent : sanitizeSafe(htmlContent, MARKDOWN_DOMPURIFY_CONFIG)),
    [htmlContent, skipReSanitize],
  );
  const { safeSetTimeout } = useSafeTimeout();

  useTextDecorations({
    contentRef,
    baseHtml,
    highlights: props.highlights ?? EMPTY_HIGHLIGHTS,
    activeSearchQuery: props.activeSearchQuery,
    format: 'markdown',
    expectedMatchCount: props.expectedMatchCount,
    resetKey: currentBook?.id,
  });

  const pageNavigation = usePageNavigation({
    containerRef,
    contentRef,
    enabled: isPaginated,
    contentVersion: `${baseHtml}-${settings.fontSize}-${settings.lineHeight}-${settings.letterSpacing}-${settings.paragraphSpacing}-${settings.fontFamily}`,
  });
  const { goPrevPage, goNextPage } = pageNavigation;
  useTtsSentenceHighlighter({
    contentRef,
    containerRef,
    contentVersion: baseHtml,
    isPaginated,
    goToPage: pageNavigation.goToPage,
  });
  // Scroll progress, ScrollSpy, and initial scroll restoration are owned by the extracted hook.
  useMarkdownScrollProgress({
    containerRef,
    contentRef,
    onScrollProgress,
    persistProgress,
    onActiveHeadingChange,
    initialScrollPosition: props.initialScrollPosition,
    scrollAxis: isPaginated ? 'horizontal' : 'vertical',
    contentVersion: baseHtml,
  });

  // Text selection for highlights is owned by the extracted hook.
  useMarkdownTextSelection({
    contentRef,
    onTextSelected,
  });

  const frontmatter = mdParseResult?.frontmatter;

  return (
    <div className="flex-1 h-full min-h-0 flex flex-col">
      {isPaginated && frontmatter ? (
        <div className="shrink-0 max-h-40 overflow-y-auto">
          <FrontmatterPropertiesCard frontmatter={frontmatter} />
        </div>
      ) : null}
      <div
        id="reader-scroll-container"
        ref={containerRef}
        data-reading-mode={settings.readingMode}
        className={
          isPaginated
            ? 'epub-page-viewport flex-1 min-h-0 select-text'
            : 'flex-1 h-full overflow-y-auto px-4 sm:px-8 py-8 md:py-12 transition-colors duration-150 relative'
        }
      >
        {/* Toast Notification 由 ReaderLayout 中的 <ToastHost/> 全局渲染 */}

        <div
          className={isPaginated ? 'h-full w-full' : 'mx-auto'}
          style={{
            maxWidth: isPaginated || settings.maxWidth >= 1400 ? '100%' : `${settings.maxWidth}px`,
          }}
        >
          {/* Obsidian Frontmatter Properties Card */}
          {!isPaginated && frontmatter && <FrontmatterPropertiesCard frontmatter={frontmatter} />}

          <MarkdownViewerContent
            contentRef={contentRef}
            baseHtml={baseHtml}
            settings={settings}
            pendingAnchor={pendingAnchor}
            safeSetTimeout={safeSetTimeout}
            setPendingAnchor={setPendingAnchor}
          />
        </div>
      </div>
      {currentBook?.format !== 'txt' ? (
        <MarkdownEnhancements contentRef={contentRef} baseHtml={baseHtml} settings={settings} />
      ) : null}
      {isPaginated ? (
        <PageNavigationBar
          currentPage={pageNavigation.currentPage}
          pageCount={pageNavigation.pageCount}
          onPrevPage={goPrevPage}
          onNextPage={goNextPage}
        />
      ) : null}
    </div>
  );
};

export const MarkdownViewer = React.memo(MarkdownViewerComponent);
