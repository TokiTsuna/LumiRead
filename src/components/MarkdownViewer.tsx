import React, { useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import { ReaderSettings, Highlight, TextSelectionData } from '../types/reader';
import { MermaidModal } from './MermaidModal';
import { ErrorBoundary } from './ErrorBoundary';
import { injectHighlightsSafely } from '../utils/documentStream';

import { useReader } from '../hooks/useReader';
import { useProgressSetter } from '../hooks/useProgress';
import { useSafeTimeout } from '../hooks/useSafeTimeout';
import { useToast } from '../hooks/useToast';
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
  const onActiveHeadingChange = props.onActiveHeadingChange || setActiveTocId;
  const onScrollProgress = props.onScrollProgress || setReadingProgress;
  const onTextSelected = props.onTextSelected || (() => {});
  const highlights = props.highlights !== undefined ? props.highlights : [];
  const activeSearchQuery = props.activeSearchQuery;
  const expectedMatchCount = props.expectedMatchCount;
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

  // Floating Toast State for WikiLinks or feedback
  const { toastMessage, isLeaving, showToast } = useToast();

  // Fullscreen Mermaid modal state is owned by useMermaidModal.
  const { hydrateMermaidContainers } = useMermaidHydration({
    contentRef,
    settings: {
      enableMermaid: settings.enableMermaid,
      theme: settings.theme,
    },
  });
  const { modalDiagram, openMermaidModal, closeMermaidModal } = useMermaidModal();

  // Process highlights safely
  const processedHtml = useMemo(() => {
    return injectHighlightsSafely(
      htmlContent,
      highlights,
      activeSearchQuery,
      'markdown',
      expectedMatchCount,
    );
  }, [htmlContent, highlights, activeSearchQuery, expectedMatchCount]);

  // Scroll progress, ScrollSpy, and initial scroll restoration are owned by the extracted hook.
  useMarkdownScrollProgress({
    containerRef,
    contentRef,
    onScrollProgress,
    persistProgress,
    onActiveHeadingChange,
    initialScrollPosition,
    contentVersion: processedHtml,
  });

  // Restore fold/task state when content or theme changes. Mermaid hydration is
  // owned by useMermaidHydration (including its MutationObserver lifecycle), but
  // also re-run it here so content changes hydrate immediately rather than only
  // after the observer callback.
  useEffect(() => {
    hydrateMermaidContainers();
    restoreFoldState();
    restoreTaskState();
  }, [
    processedHtml,
    settings.theme,
    settings.enableMermaid,
    hydrateMermaidContainers,
    restoreFoldState,
    restoreTaskState,
  ]);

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
    <div
      id="reader-scroll-container"
      ref={containerRef}
      className="flex-1 h-full overflow-y-auto px-4 sm:px-8 py-8 md:py-12 transition-colors duration-150 relative"
    >
      {/* Toast Notification */}
      {toastMessage && (
        <div
          data-leaving={isLeaving || undefined}
          className="toast fixed bottom-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 bg-neutral-900/90 dark:bg-neutral-100/90 text-white dark:text-neutral-900 text-xs font-medium rounded-full shadow-lg backdrop-blur border border-white/10 flex items-center gap-2 animate-fade-in pointer-events-none"
        >
          <svg
            className="w-3.5 h-3.5 text-swiss-red shrink-0"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
          <span>{toastMessage}</span>
        </div>
      )}

      <div
        className="mx-auto"
        style={{
          maxWidth: settings.maxWidth >= 1400 ? '100%' : `${settings.maxWidth}px`,
        }}
      >
        {/* Obsidian Frontmatter Properties Card */}
        {frontmatter && <FrontmatterPropertiesCard frontmatter={frontmatter} />}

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
  );
};

export const MarkdownViewer = React.memo(MarkdownViewerComponent);
