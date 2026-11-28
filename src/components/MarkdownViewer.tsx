import { useScriptConverter } from '@/hooks/useScriptConverter';
import { usePageNavigationController } from '@/hooks/usePageNavigation';
import { useTtsSentenceHighlighter } from '@/hooks/useTtsSentenceHighlighter';
import React, {
  use,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  useState,
} from 'react';
import { ReaderSettings, Highlight, TextSelectionData } from '../types/reader';
import { createReaderViewportHandle } from '@/types/viewport';
import { attachVerticalWheelScroll } from '@/utils/readerScroll';
import {
  createNavigationCoordinator,
  type NavigationCoordinator,
} from '@/controllers/navigationCoordinator';
import { ReaderContext, ReaderStoreContext } from '@/contexts/ReaderContext';
import { useNavigationExecutor } from '@/hooks/reader/useNavigationExecutor';
import { useReaderTextSelection } from '@/hooks/reader/useReaderTextSelection';
import { useOptionalUIActions } from '@/hooks/useUI';
import { MermaidModal } from './MermaidModal';
import { FootnotePopover, type FootnotePreview } from '@/components/FootnotePopover';
import { ReaderPageNavigationBar } from './PageNavigationBar';
import { ErrorBoundary } from './ErrorBoundary';
import { sanitizeSafe } from '@/utils/sanitizeFactory';
import { MARKDOWN_DOMPURIFY_CONFIG } from '@/utils/sanitizeConfig';
import { useTextDecorations, type ReaderSearchDecoration } from '@/hooks/useTextDecorations';
import { FocusRulerOverlay } from '@/components/FocusRulerOverlay';

import { useReaderActions, useReaderSelector } from '@/hooks/useReader';
import { shallowEqual } from '@/state/createStore';
import { useProgressSetter } from '../hooks/useProgress';
import { useSafeTimeout } from '../hooks/useSafeTimeout';
import { showToast } from '../utils/toastBus';
import { registerPrintDiagramHydrator } from '@/utils/printDocument';
import { useMarkdownFolding } from '../hooks/useMarkdownFolding';
import { useMarkdownTaskList } from '../hooks/useMarkdownTaskList';
import { useMermaidHydration } from '../hooks/useMermaidHydration';
import { useMermaidModal } from '../hooks/useMermaidModal';
import { useMarkdownContentEvents } from '../hooks/useMarkdownContentEvents';
import { useMarkdownScrollProgress } from '../hooks/useMarkdownScrollProgress';
import { FrontmatterPropertiesCard } from './markdown/FrontmatterPropertiesCard';
import { MarkdownViewerContent } from './markdown/MarkdownViewerContent';
import { WideTableModal } from '@/components/markdown/WideTableModal';
import { DEFAULT_SETTINGS } from '../services/storage';

interface MarkdownViewerProps extends ReaderSearchDecoration {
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
  containerRef: React.RefObject<HTMLElement | null>;
  baseHtml: string;
  settings: ReaderSettings;
  navigation: NavigationCoordinator;
}

function MarkdownEnhancements({
  contentRef,
  containerRef,
  baseHtml,
  settings,
  navigation,
}: MarkdownEnhancementsProps) {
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
  const [footnote, setFootnote] = useState<{ html: string; preview: FootnotePreview } | null>(null);
  const [wideTable, setWideTable] = useState<{ source: string; tableHtml: string } | null>(null);
  if (footnote && footnote.html !== baseHtml) setFootnote(null);
  if (wideTable && wideTable.source !== baseHtml) setWideTable(null);

  const { hydrateMermaidContainers, hydrateMermaidForPrint } = useMermaidHydration({
    contentRef,
    containerRef,
    contentVersion: baseHtml,
    settings: {
      enableMermaid: settings.enableMermaid,
      theme: settings.theme,
    },
  });
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (content) return registerPrintDiagramHydrator(content, hydrateMermaidForPrint);
  }, [contentRef, hydrateMermaidForPrint]);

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
    openWideTable: table => setWideTable({ source: baseHtml, tableHtml: table.outerHTML }),
    showToast,
    toggleFold,
    handleTaskChange,
    navigation,
    onFootnotePreview: preview => setFootnote({ html: baseHtml, preview }),
  });

  return (
    <ErrorBoundary>
      <MermaidModal
        isOpen={modalDiagram?.isOpen ?? false}
        onClose={closeMermaidModal}
        svgHtml={modalDiagram?.svgHtml ?? ''}
        code={modalDiagram?.code ?? ''}
      />
      {wideTable ? (
        <WideTableModal tableHtml={wideTable.tableHtml} onClose={() => setWideTable(null)} />
      ) : null}
      {footnote ? (
        <FootnotePopover preview={footnote.preview} onClose={() => setFootnote(null)} />
      ) : null}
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
  const readerScope = useContext(ReaderStoreContext);
  const legacyReader = readerScope ? undefined : use(ReaderContext);
  const uiActions = useOptionalUIActions();
  const setReadingProgress = useProgressSetter();

  const [fallbackNavigation] = useState(createNavigationCoordinator);
  const navigation = readerScope?.navigation ?? legacyReader?.navigation ?? fallbackNavigation;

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

  const convert = useScriptConverter(settings.scriptConversion);
  const layerRef = useTextDecorations({
    convert,
    contentRef,
    baseHtml,
    highlights: props.highlights ?? EMPTY_HIGHLIGHTS,
    activeSearchQuery: props.activeSearchQuery,
    format: 'markdown',
    expectedMatchCount: props.expectedMatchCount,
    searchOptions: props.searchOptions,
    searchRanges: props.searchRanges,
    textRange: props.textRange,
    activeSearchIndex: props.activeSearchIndex,
    resetKey: currentBook?.id,
  });

  const pageNavigation = usePageNavigationController({
    containerRef,
    contentRef,
    enabled: isPaginated,
    contentVersion: `${settings.writingMode}-${baseHtml}-${settings.fontSize}-${settings.lineHeight}-${settings.letterSpacing}-${settings.paragraphSpacing}-${settings.fontFamily}`,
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
      format: 'markdown',
      readingMode: settings.readingMode,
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
    settings.readingMode,
    goPrevPage,
    goNextPage,
    goToPage,
    metrics,
  ]);

  useNavigationExecutor({
    coordinator: navigation,
    format: 'markdown',
    bookId: currentBook?.id,
    chapterIndex: 0,
    contentReady: true,
    contentVersion: baseHtml,
    readingMode: settings.readingMode,
    getViewport: uiActions?.getViewport,
    containerRef,
    contentRef,
    safeSetTimeout,
    onPendingAnchorCleared: () => setPendingAnchor(null),
    primary: true,
  });

  useTtsSentenceHighlighter({
    contentRef,
    containerRef,
    contentVersion: baseHtml,
    isPaginated,
    goToPage,
  });

  // Scroll progress, ScrollSpy, and initial scroll restoration are owned by the extracted hook.
  useMarkdownScrollProgress({
    containerRef,
    contentRef,
    onScrollProgress,
    persistProgress,
    onActiveHeadingChange,
    initialScrollPosition: props.initialScrollPosition,
    scrollAxis: isPaginated || settings.writingMode === 'vertical-rl' ? 'horizontal' : 'vertical',
    contentVersion: baseHtml,
  });

  // Unified text selection backed by TextDecorationLayer's live WeakMap offsets.
  useReaderTextSelection({
    contentRef,
    format: 'markdown',
    layerRef,
    onTextSelected,
  });

  const frontmatter = mdParseResult?.frontmatter;

  return (
    <div className="reader-print-shell flex-1 h-full min-h-0 flex flex-col">
      {isPaginated && frontmatter ? (
        <div className="shrink-0 max-h-40 overflow-y-auto">
          <FrontmatterPropertiesCard frontmatter={frontmatter} />
        </div>
      ) : null}
      <div className="reader-print-shell relative flex flex-1 min-h-0 flex-col">
        <div
          id="reader-scroll-container"
          data-reader-viewport="true"
          ref={containerRef}
          data-writing-mode={settings.writingMode}
          data-reading-mode={settings.readingMode}
          className={
            isPaginated
              ? 'epub-page-viewport flex-1 min-h-0 select-text'
              : 'flex-1 h-full overflow-y-auto px-4 sm:px-8 py-8 md:py-12 transition-colors duration-150 relative'
          }
        >
          {/* Toast Notification 由 ReaderLayout 中的 <ToastHost/> 全局渲染 */}

          <div
            className={`reader-print-shell ${isPaginated ? 'h-full w-full' : 'mx-auto'}`}
            style={{
              maxWidth:
                isPaginated || settings.maxWidth >= 1400 ? '100%' : `${settings.maxWidth}px`,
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
              bookId={currentBook?.id}
              navigation={navigation}
            />
          </div>
        </div>
        <FocusRulerOverlay />
      </div>
      {currentBook?.format !== 'txt' ? (
        <MarkdownEnhancements
          contentRef={contentRef}
          containerRef={containerRef}
          baseHtml={baseHtml}
          settings={settings}
          navigation={navigation}
        />
      ) : null}
      {isPaginated ? <ReaderPageNavigationBar controller={pageNavigation} /> : null}
    </div>
  );
};

export const MarkdownViewer = React.memo(MarkdownViewerComponent);
