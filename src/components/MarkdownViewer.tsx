import { usePageNavigation } from '@/hooks/usePageNavigation';
import { useTtsSentenceHighlighter } from '@/hooks/useTtsSentenceHighlighter';
import React, { useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import { ReaderSettings, Highlight, TextSelectionData } from '../types/reader';
import { MermaidModal } from './MermaidModal';
import { ErrorBoundary } from './ErrorBoundary';
import { injectHighlightsSafely } from '../utils/documentStream';

import { useReader } from '../hooks/useReader';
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

const MarkdownViewerComponent: React.FC<MarkdownViewerProps> = props => {
  const {
    books,
    currentBook,
    mdParseResult,
    handleSelectBook,
    pendingAnchor,
    setPendingAnchor,
    setActiveTocId,
    persistProgress,
  } = useReader();
  const setReadingProgress = useProgressSetter();

  const htmlContent =
    props.htmlContent !== undefined ? props.htmlContent : mdParseResult?.html || '';
  const settings = props.settings || DEFAULT_SETTINGS;
  const isPaginated = settings.readingMode === 'paginated';
  const onActiveHeadingChange = props.onActiveHeadingChange || setActiveTocId;
  const onScrollProgress = props.onScrollProgress || setReadingProgress;
  const onTextSelected = props.onTextSelected || (() => {});
  const highlights = props.highlights ?? EMPTY_HIGHLIGHTS;
  const activeSearchQuery = props.activeSearchQuery;
  const expectedMatchCount = props.expectedMatchCount;
  // Only parser output is trusted; arbitrary htmlContent overrides still re-sanitize.
  const skipReSanitize = htmlContent === mdParseResult?.html;
  const initialScrollPosition = props.initialScrollPosition;
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const { safeSetTimeout } = useSafeTimeout();

  const { restoreFoldAndTaskState: restoreFoldState, toggleFold } = useMarkdownFolding({
    contentRef,
    resetKey: currentBook?.id,
  });

  const { restoreTaskState, handleTaskChange } = useMarkdownTaskList({
    contentRef,
    resetKey: currentBook?.id,
  });

  useLayoutEffect(() => {
    restoreFoldState();
    restoreTaskState();
  }, [restoreFoldState, restoreTaskState]);

  // Toast 反馈走全局 toastBus（ToastHost 统一渲染）；WikiLink 跳转、
  // Mermaid 渲染失败等就地提示复用同一出口。

  // Fullscreen Mermaid modal state is owned by useMermaidModal.
  const { modalDiagram, openMermaidModal, closeMermaidModal } = useMermaidModal();

  // Process highlights safely
  const processedHtml = useMemo(() => {
    return injectHighlightsSafely(
      htmlContent,
      highlights,
      activeSearchQuery,
      'markdown',
      expectedMatchCount,
      { skipReSanitize },
    );
  }, [htmlContent, highlights, activeSearchQuery, expectedMatchCount, skipReSanitize]);

  const { hydrateMermaidContainers } = useMermaidHydration({
    contentRef,
    contentVersion: processedHtml,
    settings: {
      enableMermaid: settings.enableMermaid,
      theme: settings.theme,
    },
  });

  const pageNavigation = usePageNavigation({
    containerRef,
    contentRef,
    enabled: isPaginated,
    contentVersion: `${processedHtml}-${settings.fontSize}-${settings.lineHeight}-${settings.letterSpacing}-${settings.paragraphSpacing}-${settings.fontFamily}`,
  });
  const { goPrevPage, goNextPage } = pageNavigation;
  useTtsSentenceHighlighter({
    contentRef,
    containerRef,
    contentVersion: processedHtml,
    isPaginated,
    goToPage: pageNavigation.goToPage,
  });
  useEffect(() => {
    if (!isPaginated) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        document.querySelector('[role="dialog"], [aria-modal="true"]')
      )
        return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest('input, textarea, select, [contenteditable="true"]'))
      )
        return;
      if (['ArrowLeft', 'k', 'K'].includes(event.key)) {
        event.preventDefault();
        goPrevPage();
      } else if (['ArrowRight', 'j', 'J'].includes(event.key)) {
        event.preventDefault();
        goNextPage();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isPaginated, goPrevPage, goNextPage]);

  // Scroll progress, ScrollSpy, and initial scroll restoration are owned by the extracted hook.
  useMarkdownScrollProgress({
    containerRef,
    contentRef,
    onScrollProgress,
    persistProgress,
    onActiveHeadingChange,
    initialScrollPosition,
    scrollAxis: isPaginated ? 'horizontal' : 'vertical',
    contentVersion: processedHtml,
  });

  // Mermaid cache restoration runs before paint in useMermaidHydration.
  // Restore fold/task state when content or theme changes.
  useEffect(() => {
    restoreFoldState();
    restoreTaskState();
  }, [processedHtml, settings.theme, settings.enableMermaid, restoreFoldState, restoreTaskState]);

  // Delegate click/change event handling to the extracted hook.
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
            processedHtml={processedHtml}
            settings={settings}
            pendingAnchor={pendingAnchor}
            safeSetTimeout={safeSetTimeout}
            setPendingAnchor={setPendingAnchor}
          />
        </div>

        {/* Fullscreen Interactive Mermaid Modal */}
        {modalDiagram && (
          <ErrorBoundary>
            <MermaidModal
              isOpen={modalDiagram.isOpen}
              onClose={closeMermaidModal}
              svgHtml={modalDiagram.svgHtml}
              code={modalDiagram.code}
            />
          </ErrorBoundary>
        )}
      </div>
      {isPaginated ? (
        <nav aria-label="分页导航" className="shrink-0 flex items-center justify-center gap-4 py-3">
          <button
            aria-label="上一页"
            disabled={pageNavigation.currentPage === 0}
            onClick={goPrevPage}
          >
            上一页
          </button>
          <span aria-live="polite">
            第 {pageNavigation.currentPage + 1} / {pageNavigation.pageCount} 页
          </span>
          <button
            aria-label="下一页"
            disabled={pageNavigation.currentPage >= pageNavigation.pageCount - 1}
            onClick={goNextPage}
          >
            下一页
          </button>
        </nav>
      ) : null}
    </div>
  );
};

export const MarkdownViewer = React.memo(MarkdownViewerComponent);
