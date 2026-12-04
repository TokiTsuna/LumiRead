import React from 'react';
import { AppProviders } from './contexts/AppProviders';
import { ReaderStoreContext } from '@/contexts/ReaderContext';
import type { NavigationCoordinator } from '@/controllers/navigationCoordinator';
import { useHotkeys } from './hooks/useHotkeys';
import { useGamepadNavigation } from '@/hooks/useGamepadNavigation';
import { useElectronBridge } from './hooks/useElectronBridge';
import { useAutoScroll } from '@/hooks/useAutoScroll';
import { useReaderActions, useReaderSelector } from '@/hooks/useReader';
import { useTtsSelector } from '@/hooks/useTTS';
import { useUIActions, useUISelector } from '@/hooks/useUI';
import { useAnnotationsActions, useAnnotationsSelector } from '@/hooks/useAnnotations';
import { Header } from './components/Header';
import { usePluginSlot } from '@/plugins/registry';
import { Sidebar } from './components/Sidebar';
import { MarkdownViewer } from './components/MarkdownViewer';
import { EpubViewer } from './components/EpubViewer';
import { TextSelectionMenu } from './components/TextSelectionMenu';
import { getClickedHighlight, HighlightPopover } from '@/components/HighlightPopover';
import { DeleteConfirmDialog } from '@/components/sidebar/DeleteConfirmDialog';
import { ToastHost } from './components/ToastHost';
import { TtsPlayer } from './components/TtsPlayer';
import { BottomBar } from './components/BottomBar';
import { AutoScrollBar } from '@/components/AutoScrollBar';
import { SearchStepperBar } from '@/components/SearchStepperBar';
import { DropZone } from './components/DropZone';
import { SettingsModal } from './components/SettingsModal';
import { BossKeyVeil } from '@/components/BossKeyVeil';
import {
  MediaLightboxModal,
  getReaderLightboxImage,
  type LightboxImage,
} from '@/components/MediaLightboxModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { showToast, subscribeToast } from './utils/toastBus';
import {
  DEFAULT_SETTINGS,
  detectDatabaseVersionMismatch,
  getDatabaseVersionMismatch,
  subscribeDatabaseVersionMismatch,
} from '@/services/storage';
import { useUpdateSelector } from '@/hooks/useUpdate';
import { shouldShowUpdateNotice } from '@/types/updater';
import { shallowEqual } from '@/state/createStore';
import { useProgressSelector } from '@/hooks/useProgress';
import { useReadingTimer } from '@/hooks/useReadingTimer';
import { ExportHighlightsModal } from '@/components/ExportHighlightsModal';
import { isTextBookFormat } from '@/utils/bookMetadata';
import { M3ELoadingIndicator } from '@/components/ui/M3ELoadingIndicator';
import type { BookFormat, TextSelectionData } from '@/types/reader';
import type { ReaderViewportHandle } from '@/types/viewport';
import { captureRsvpSource, type RsvpSource } from '@/utils/rsvpPosition';

const ReaderCommandPalette = React.lazy(() =>
  import('@/components/ReaderCommandPalette').then(module => ({
    default: module.ReaderCommandPalette,
  })),
);

const ReadingInsightsModal = React.lazy(() =>
  import('@/components/ReadingInsightsModal').then(module => ({
    default: module.ReadingInsightsModal,
  })),
);

const RsvpReaderModal = React.lazy(() =>
  import('@/components/RsvpReaderModal').then(module => ({ default: module.RsvpReaderModal })),
);

const UpdateSnackbar = React.lazy(() =>
  import('@/components/UpdateSnackbar').then(module => ({ default: module.UpdateSnackbar })),
);
const DatabaseRecoveryPage = React.lazy(() =>
  import('@/components/DatabaseRecoveryPage').then(module => ({
    default: module.DatabaseRecoveryPage,
  })),
);

function UpdateNoticeBoundary({ rsvpActive }: { rsvpActive: boolean }): React.ReactNode {
  const visible = useUpdateSelector(
    state => shouldShowUpdateNotice(state) || !!state.postUpdateNotice,
  );
  return visible ? (
    <React.Suspense fallback={null}>
      <UpdateSnackbar rsvpActive={rsvpActive} />
    </React.Suspense>
  ) : null;
}

interface RsvpRequest {
  sessionKey: string;
  viewport: ReaderViewportHandle;
  source: RsvpSource;
  navigation: NavigationCoordinator;
  bookId: string;
  chapterIndex?: number;
}

interface ParseUnavailableNoticeProps {
  format: BookFormat;
}

export type ViewerSelection = 'epub-viewer' | 'markdown-viewer' | 'dropzone' | 'unavailable';

/**
 * Viewer 分派纯函数（S5）：按 currentBook.format 显式选择渲染目标。
 * 旧 else-if 链的第二分支只检查 mdParseResult 是否存在、不校验 format，
 * 一旦当前书是 EPUB 而其解析结果缺失（解析失败/竞态中间态），会渲染残留
 * 的 Markdown 结果——显示出格式不匹配的错误内容。显式分派下任何状态
 * 至多渲染与 format 对应的 Viewer，不匹配时返回 'unavailable' 占位。
 */
export function resolveViewerSelection(
  currentBook: { format: string } | null | undefined,
  hasMdParseResult: boolean,
  hasEpubParseResult: boolean,
): ViewerSelection {
  if (currentBook?.format === 'epub') {
    return hasEpubParseResult ? 'epub-viewer' : 'unavailable';
  }
  if (isTextBookFormat(currentBook?.format)) {
    return hasMdParseResult ? 'markdown-viewer' : 'unavailable';
  }
  return 'dropzone';
}

/**
 * 当前书籍存在但对应格式的解析结果缺失时的占位（S5 硬化）。
 * 正常流程中 loadEpubBlob / loadMarkdownContent 失败不会提交 currentBook，
 * 因此该态仅在防御性场景（状态竞态、历史残留）出现——此时显示明确提示
 * 而非渲染格式不匹配的旧内容。
 */
const ParseUnavailableNotice: React.FC<ParseUnavailableNoticeProps> = ({ format }) => (
  <div className="flex flex-1 h-full items-center justify-center p-8 font-sans text-m3e-on-surface">
    <div className="max-w-md rounded-m3e-lg border border-m3e-outline-variant/65 bg-m3e-container-low p-6 text-center shadow-m3e-1">
      <div className="text-2xl leading-none">📄</div>
      <h2 className="mt-3 text-sm font-bold">当前书籍内容不可用</h2>
      <p className="mt-2 text-xs leading-relaxed text-m3e-on-surface-variant">
        {format === 'markdown' ? 'Markdown' : format.toUpperCase()} 解析结果缺失，
        请从书架重新打开这本书，或换一个文件重试。
      </p>
    </div>
  </div>
);

export interface WidgetFallbackProps {
  label: string;
  onReturnToShelf?: () => void;
}

/**
 * 常驻 widget 的紧凑行内 fallback（B-32）：只占自身那一行的高度，
 * 不遮挡阅读区，并提供「回到书架」逃生口——局部边界捕获异常后仍可
 * 退出当前阅读会话，而不必重载整个页面。
 */
export const WidgetFallback: React.FC<WidgetFallbackProps> = ({ label, onReturnToShelf }) => (
  <div
    role="status"
    className="flex items-center gap-2 px-2 py-1 text-[11px] text-m3e-on-surface-variant"
  >
    <span>{label}异常</span>
    {onReturnToShelf ? (
      <button
        type="button"
        onClick={onReturnToShelf}
        className="rounded-full border border-m3e-outline-variant px-2.5 py-0.5 text-[11px] text-m3e-on-surface cursor-pointer hover:bg-m3e-state-hover"
      >
        回到书架
      </button>
    ) : null}
  </div>
);

export interface WidgetBoundaryProps {
  label: string;
  /** 能表达重试时机的原始值（字符串/数字/布尔），不得每次渲染构造新对象。 */
  resetKey?: unknown;
  onReturnToShelf?: () => void;
  children: React.ReactNode;
}

/**
 * 单个常驻 widget 的局部错误边界（B-32）：任一常驻 UI 组件渲染异常时
 * 只替换自身，保留 ReaderProvider 与主阅读区，避免整场阅读会话被卸载。
 */
export const WidgetBoundary: React.FC<WidgetBoundaryProps> = ({
  label,
  resetKey,
  onReturnToShelf,
  children,
}) => (
  <ErrorBoundary
    resetKey={resetKey}
    fallback={<WidgetFallback label={label} onReturnToShelf={onReturnToShelf} />}
  >
    {children}
  </ErrorBoundary>
);

/**
 * 加载提示（C-35）：消费 useReader().isLoading，覆盖 loadEpubBlob /
 * loadMarkdownContent 的 await 区间；空闲时返回 null，不占布局。
 */
export const ReaderLoadingIndicator: React.FC = () => {
  const isLoading = useReaderSelector(state => state.isLoading);
  if (!isLoading) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center gap-2 px-3 py-1 text-[11px] text-m3e-on-surface-variant font-sans"
    >
      <M3ELoadingIndicator size="sm" decorative />
      <span>正在解析书籍…</span>
    </div>
  );
};

function ElectronBridge(): null {
  useElectronBridge();
  return null;
}

function TtsPlayerBoundary(): React.ReactNode {
  const isPlaying = useTtsSelector(state => state.ttsState.isPlaying, undefined, false);
  const { resetReaderSession } = useReaderActions();
  return (
    <WidgetBoundary label="朗读条" resetKey={isPlaying} onReturnToShelf={resetReaderSession}>
      <TtsPlayer />
    </WidgetBoundary>
  );
}

function ToastBoundary(): React.ReactNode {
  const { resetReaderSession } = useReaderActions();
  const [sequence, setSequence] = React.useState(0);
  React.useEffect(() => subscribeToast(() => setSequence(n => n + 1)), []);
  return (
    <WidgetBoundary label="消息提示" resetKey={sequence} onReturnToShelf={resetReaderSession}>
      <ToastHost />
    </WidgetBoundary>
  );
}

interface ReaderControlsProps {
  rsvp: RsvpRequest | null;
  onStartRsvp: () => void;
  onCloseRsvp: () => void;
  onOpenPluginPanel: (id: string) => void;
}

function ReaderControls({
  rsvp,
  onStartRsvp,
  onCloseRsvp,
  onOpenPluginPanel,
}: ReaderControlsProps): React.ReactNode {
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [exportNotesOpen, setExportNotesOpen] = React.useState(false);
  const [insightsOpen, setInsightsOpen] = React.useState(false);
  const { getViewport } = useUIActions();
  const { theme, readingMode, isAnyModalOpen, isBossVeilOpen } = useUISelector(
    state => ({
      theme: state.settings.theme,
      readingMode: state.settings.readingMode,
      isAnyModalOpen: state.isAnyModalOpen,
      isBossVeilOpen: state.isBossVeilOpen,
    }),
    shallowEqual,
  );
  const sessionKey = useReaderSelector(state =>
    state.mdParseResult || state.epubParseResult
      ? `${state.openSequence}:${state.currentBook?.id}:${state.currentChapterIndex}`
      : null,
  );
  const autoScroll = useAutoScroll({
    getViewport,
    sessionKey,
    readingMode,
    suspended: isAnyModalOpen || isBossVeilOpen || paletteOpen || rsvp !== null,
  });
  useHotkeys(() => setPaletteOpen(open => !open), autoScroll.toggle);
  useGamepadNavigation();
  return (
    <>
      <BottomBarBoundary
        autoScroll={
          sessionKey ? <AutoScrollBar {...autoScroll} canScroll={readingMode === 'scroll'} /> : null
        }
      />
      <ErrorBoundary resetKey={theme}>
        <SettingsModal />
      </ErrorBoundary>
      <ErrorBoundary resetKey={sessionKey}>
        <ReaderMediaLightbox key={sessionKey} />
      </ErrorBoundary>
      {paletteOpen ? (
        <ErrorBoundary>
          <React.Suspense fallback={null}>
            <ReaderCommandPalette
              onClose={() => setPaletteOpen(false)}
              onExportNotes={() => setExportNotesOpen(true)}
              onStartRsvp={onStartRsvp}
              onOpenInsights={() => setInsightsOpen(true)}
              onOpenPluginPanel={onOpenPluginPanel}
            />
          </React.Suspense>
        </ErrorBoundary>
      ) : null}
      {exportNotesOpen ? <CommandNotesExport onClose={() => setExportNotesOpen(false)} /> : null}
      {insightsOpen ? (
        <ErrorBoundary
          onError={() => {
            showToast('无法打开阅读统计，请重试');
            setInsightsOpen(false);
          }}
        >
          <React.Suspense fallback={null}>
            <ReadingInsightsModal onClose={() => setInsightsOpen(false)} />
          </React.Suspense>
        </ErrorBoundary>
      ) : null}
      {rsvp ? (
        <ErrorBoundary
          onError={() => {
            showToast('无法打开速读，请重试');
            onCloseRsvp();
          }}
        >
          <React.Suspense fallback={null}>
            <RsvpReaderModal {...rsvp} onClose={onCloseRsvp} />
          </React.Suspense>
        </ErrorBoundary>
      ) : null}
    </>
  );
}

function CommandNotesExport({ onClose }: { onClose: () => void }): React.ReactNode {
  const highlights = useAnnotationsSelector(state => state.highlights);
  return (
    <ExportHighlightsModal
      highlights={highlights}
      filtered={highlights}
      initialScope={highlights.length ? 'book' : 'library'}
      onClose={onClose}
    />
  );
}

function ReaderMediaLightbox(): React.ReactNode {
  const { getViewport } = useUIActions();
  const [media, setMedia] = React.useState<LightboxImage | null>(null);

  React.useEffect(() => {
    const openImage = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey
      )
        return;
      const content = getViewport()?.getContentElement() ?? null;
      const image = getReaderLightboxImage(event.target, content);
      if (image) setMedia(image);
    };
    document.addEventListener('click', openImage);
    return () => document.removeEventListener('click', openImage);
  }, [getViewport]);

  return (
    <MediaLightboxModal isOpen={media !== null} media={media} onClose={() => setMedia(null)} />
  );
}

function ReaderHighlightPopover(): React.ReactNode {
  const { getViewport } = useUIActions();
  const { handleUpdateHighlight, handleDeleteHighlight } = useAnnotationsActions();
  const [target, setTarget] = React.useState<{ id: string; anchor: HTMLElement } | null>(null);
  const [deleteId, setDeleteId] = React.useState<string | null>(null);
  const highlight = useAnnotationsSelector(state =>
    state.highlights.find(item => item.id === target?.id),
  );

  React.useEffect(() => {
    const open = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      const anchor = getClickedHighlight(event.target, getViewport()?.getContentElement() ?? null);
      const id = anchor?.dataset.highlightId;
      if (anchor && id) setTarget({ id, anchor });
    };
    document.addEventListener('click', open);
    return () => document.removeEventListener('click', open);
  }, [getViewport]);

  return (
    <>
      {target && highlight ? (
        <HighlightPopover
          key={highlight.id}
          anchor={target.anchor}
          highlight={highlight}
          onUpdate={handleUpdateHighlight}
          onDelete={item => {
            setTarget(null);
            setDeleteId(item.id);
          }}
          onClose={() => setTarget(null)}
        />
      ) : null}
      <DeleteConfirmDialog
        open={deleteId !== null}
        title="删除高亮"
        message="此高亮与批注将被永久删除。"
        onCancel={() => setDeleteId(null)}
        onConfirm={() => {
          if (deleteId) void handleDeleteHighlight(deleteId);
          setDeleteId(null);
        }}
      />
    </>
  );
}

function ReaderHighlightBoundary(): React.ReactNode {
  const key = useReaderSelector(state => `${state.openSequence}:${state.currentChapterIndex}`);
  return <ReaderHighlightPopover key={key} />;
}

function ZenProgress(): React.ReactNode {
  const percent = useProgressSelector(state => Math.min(100, Math.max(0, state.currentPercent)));
  return (
    <progress
      aria-label="禅模式阅读进度"
      value={percent}
      max={100}
      className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 w-full appearance-none border-0 bg-current/10 [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:bg-accent [&::-moz-progress-bar]:bg-accent"
    />
  );
}

function ReadingTimer() {
  const book = useReaderSelector(state =>
    state.mdParseResult || state.epubParseResult ? state.currentBook : null,
  );
  const isPaused = useUISelector(state => state.isAnyModalOpen || state.isBossVeilOpen);
  useReadingTimer(isPaused ? undefined : book?.id, book?.totalReadingSeconds);
  return null;
}

function BottomBarBoundary({ autoScroll }: { autoScroll: React.ReactNode }): React.ReactNode {
  const isZenMode = useUISelector(state => state.isZenMode);
  const chapterKey = useReaderSelector(
    state => `${state.currentBook?.id}-${state.currentChapterIndex}`,
  );
  const hasBook = useReaderSelector(state => Boolean(state.currentBook));
  const { resetReaderSession } = useReaderActions();
  return (
    <div
      data-zen-bar="bottom"
      data-zen-mode={isZenMode || undefined}
      className={isZenMode ? 'group absolute inset-x-0 bottom-0 z-[45] h-6' : 'shrink-0'}
    >
      <div
        className={
          isZenMode
            ? 'pointer-events-none absolute inset-x-0 bottom-0 z-10 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 bg-[var(--theme-bg)]'
            : ''
        }
      >
        <WidgetBoundary label="底栏" resetKey={chapterKey} onReturnToShelf={resetReaderSession}>
          <BottomBar autoScroll={autoScroll} />
        </WidgetBoundary>
      </div>
      {isZenMode && hasBook ? <ZenProgress /> : null}
    </div>
  );
}

function ReaderContent(): React.ReactNode {
  const { currentBook, openSequence, hasText, hasEpub, currentChapterIndex } = useReaderSelector(
    state => ({
      currentBook: state.currentBook,
      openSequence: state.openSequence,
      hasText: Boolean(state.mdParseResult),
      hasEpub: Boolean(state.epubParseResult),
      currentChapterIndex: state.currentChapterIndex,
    }),
    shallowEqual,
  );
  const viewer = resolveViewerSelection(currentBook, hasText, hasEpub);

  const settings = useUISelector(
    ({ settings }) => ({
      ...DEFAULT_SETTINGS,
      theme: settings.theme,
      fontFamily: settings.fontFamily,
      fontSize: settings.fontSize,
      lineHeight: settings.lineHeight,
      letterSpacing: settings.letterSpacing,
      paragraphSpacing: settings.paragraphSpacing,
      maxWidth: settings.maxWidth,
      textAlign: settings.textAlign,
      readingMode: settings.readingMode,
      scriptConversion: settings.scriptConversion,
      writingMode: settings.writingMode,
      enableMermaid:
        viewer === 'markdown-viewer' ? settings.enableMermaid : DEFAULT_SETTINGS.enableMermaid,
      mermaidLook:
        viewer === 'markdown-viewer' ? settings.mermaidLook : DEFAULT_SETTINGS.mermaidLook,
      showCodeLineNumbers: viewer === 'markdown-viewer' && settings.showCodeLineNumbers === true,
    }),
    shallowEqual,
  );
  const { setTextSelection } = useUIActions();
  const chapterIndex = viewer === 'epub-viewer' ? currentChapterIndex : undefined;
  const { highlights, activeSearchQuery, expectedMatchCount, ...searchDecoration } =
    useAnnotationsSelector(state => {
      const { options, outcome, selection } = state.searchDetails ?? {};
      const location = outcome?.locations?.find(item => item.chapterIndex === chapterIndex);
      return {
        highlights: state.highlights,
        activeSearchQuery: !state.searchDetails || location ? state.searchQuery : undefined,
        expectedMatchCount:
          viewer === 'markdown-viewer' && state.searchQuery
            ? state.searchResults.length
            : undefined,
        searchOptions: options,
        searchRanges: location?.ranges,
        textRange: outcome?.textRange,
        activeSearchIndex:
          selection?.chapterIndex === chapterIndex ? selection?.matchIndex : undefined,
      };
    }, shallowEqual);
  if (!currentBook) return <DropZone />;

  const key = `${currentBook.id}-${openSequence}`;
  if (viewer === 'epub-viewer') {
    return (
      <EpubViewer
        key={key}
        initialLocation={currentBook.currentLocation}
        settings={settings}
        onTextSelected={setTextSelection}
        highlights={highlights}
        activeSearchQuery={activeSearchQuery}
        {...searchDecoration}
      />
    );
  }
  if (viewer === 'markdown-viewer') {
    return (
      <MarkdownViewer
        key={key}
        initialScrollPosition={currentBook.currentLocation}
        settings={settings}
        onTextSelected={setTextSelection}
        highlights={highlights}
        activeSearchQuery={activeSearchQuery}
        expectedMatchCount={expectedMatchCount}
        {...searchDecoration}
      />
    );
  }
  return <ParseUnavailableNotice format={currentBook.format} />;
}

function SourceReloadNotice(): React.ReactNode {
  const sessionId = useReaderSelector(state => state.mdParseResult?.sourceSessionId);
  const bookId = useReaderSelector(state => state.currentBook?.id);
  const { reloadTextSource } = useReaderActions();
  const [changedId, setChangedId] = React.useState<string>();
  const [reloadingId, setReloadingId] = React.useState<string>();
  const receiveChange = React.useEffectEvent((id: string) => {
    if (id === sessionId) setChangedId(id);
  });
  React.useEffect(() => {
    return window.electronAPI?.onSourceChanged?.(id => receiveChange(id));
  }, []);
  if (!sessionId || changedId !== sessionId || !bookId || !reloadTextSource) return null;
  const reloading = reloadingId === sessionId;
  return (
    <div
      role="status"
      className="flex items-center gap-3 border-b border-m3e-outline-variant/60 bg-m3e-container-low px-4 py-2 text-sm text-m3e-on-surface"
    >
      <span>原文件已在外部修改</span>
      <button
        type="button"
        disabled={reloading}
        className="rounded-full border border-m3e-outline-variant bg-m3e-container-default px-3 py-1 text-xs font-medium hover:bg-m3e-state-hover disabled:opacity-50 cursor-pointer"
        onClick={() => {
          setReloadingId(sessionId);
          void reloadTextSource(sessionId, bookId)
            .catch(error => {
              console.warn('无法重新加载本地文件', error);
              showToast('重新加载失败，请重试');
            })
            .finally(() => setReloadingId(id => (id === sessionId ? undefined : id)));
        }}
      >
        {reloading ? '正在加载…' : '重新加载'}
      </button>
    </div>
  );
}

function isLocalDropZone(target: EventTarget): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest('[data-library-drop-zone], [data-settings-backup-drop]'))
  );
}

function ReaderLayout(): React.ReactNode {
  const { sessionKey, currentChapterIndex } = useReaderSelector(
    state => ({
      sessionKey: `${state.currentBook?.id ?? 'none'}-${state.openSequence}`,
      currentChapterIndex: state.currentChapterIndex,
    }),
    shallowEqual,
  );
  const reader = React.useContext(ReaderStoreContext);
  const { getViewport } = useUIActions();
  const {
    hiddenFileInputRef,
    handleFileLoaded,
    resetReaderSession: returnToShelf,
  } = useReaderActions();
  const dragDepth = React.useRef(0);
  const [draggingBook, setDraggingBook] = React.useState(false);
  const [rsvp, setRsvp] = React.useState<RsvpRequest | null>(null);
  const [inspectorId, setInspectorId] = React.useState<string>();
  const inspectors = usePluginSlot('inspectorPanels');
  const inspector = inspectors.find(({ item }) => item.id === inspectorId);
  const Inspector = inspector?.item.Panel;
  if (inspectorId && !inspector) setInspectorId(undefined);
  if (
    rsvp &&
    (rsvp.sessionKey !== sessionKey ||
      (rsvp.chapterIndex !== undefined && rsvp.chapterIndex !== currentChapterIndex))
  ) {
    setRsvp(null);
  }

  const startRsvp = React.useCallback(
    (selection?: TextSelectionData) => {
      const state = reader?.getState();
      const book = state?.currentBook;
      const viewport = getViewport();
      const source = viewport ? captureRsvpSource(viewport, selection) : null;
      if (!reader || !state || !book || !viewport || !source) {
        showToast('当前位置没有可速读的正文');
        return;
      }
      setRsvp({
        sessionKey: `${book.id}-${state.openSequence}`,
        viewport,
        source,
        navigation: reader.navigation,
        bookId: book.id,
        chapterIndex: book.format === 'epub' ? state.currentChapterIndex : undefined,
      });
    },
    [getViewport, reader],
  );

  return (
    <div
      className="reader-print-shell relative flex h-screen w-screen flex-col overflow-hidden font-sans"
      onDragEnterCapture={event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        dragDepth.current++;
        setDraggingBook(!isLocalDropZone(event.target));
      }}
      onDragOverCapture={event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setDraggingBook(!isLocalDropZone(event.target));
      }}
      onDragLeaveCapture={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDraggingBook(false);
      }}
      onDropCapture={event => {
        dragDepth.current = 0;
        setDraggingBook(false);
        const files = event.dataTransfer.files;
        if (!files.length || isLocalDropZone(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
        if (files.length > 1) showToast('一次仅支持打开一个文件，已打开第一个');
        void handleFileLoaded(files[0], { source: 'drop' }).catch(error => {
          console.warn('无法打开拖入的书籍', error);
          showToast('文件读取失败，请重试');
        });
      }}
    >
      {draggingBook ? (
        <div
          data-print-hide
          role="status"
          className="pointer-events-none fixed inset-0 z-[100] grid place-items-center bg-black/50 backdrop-blur-sm"
        >
          <div className="rounded-m3e-xl border-2 border-dashed border-m3e-primary bg-m3e-primary-container/95 px-10 py-8 text-lg font-semibold text-m3e-on-primary-container shadow-m3e-3">
            松开以打开书籍
          </div>
        </div>
      ) : null}
      <WidgetBoundary label="顶栏" resetKey={sessionKey} onReturnToShelf={returnToShelf}>
        <Header onStartRsvp={startRsvp} onOpenPluginPanel={setInspectorId} />
      </WidgetBoundary>

      <div className="reader-print-shell flex flex-1 overflow-hidden relative">
        <WidgetBoundary label="侧栏" resetKey={sessionKey} onReturnToShelf={returnToShelf}>
          <Sidebar />
        </WidgetBoundary>

        <main className="flex-1 flex flex-col relative overflow-hidden">
          <ReaderLoadingIndicator />
          <SourceReloadNotice />

          <ErrorBoundary resetKey={sessionKey}>
            <ReaderContent />
          </ErrorBoundary>

          <WidgetBoundary label="划词菜单" resetKey={sessionKey} onReturnToShelf={returnToShelf}>
            <TextSelectionMenu onStartRsvp={startRsvp} />
            <ReaderHighlightBoundary key={sessionKey} />
          </WidgetBoundary>
          <TtsPlayerBoundary />
          <SearchStepperBar />
          <ToastBoundary />
        </main>
        {Inspector && inspector ? (
          <WidgetBoundary
            label={inspector.item.label}
            resetKey={`${sessionKey}:${inspector.generation}`}
            onReturnToShelf={returnToShelf}
          >
            <aside
              aria-label={inspector.item.label}
              data-print-hide
              className="absolute inset-y-0 right-0 z-40 w-80 max-w-full overflow-auto border-l border-m3e-outline-variant bg-m3e-container-low p-4 shadow-m3e-3"
            >
              <div className="mb-3 flex items-start justify-between gap-2">
                <h2 className="font-semibold">{inspector.item.label}</h2>
                <button
                  type="button"
                  className="shrink-0 text-sm"
                  onClick={() => setInspectorId(undefined)}
                >
                  收起
                </button>
              </div>
              <Inspector key={`${sessionKey}:${inspector.generation}`} result={null} />
            </aside>
          </WidgetBoundary>
        ) : null}
      </div>

      <ReaderControls
        rsvp={rsvp}
        onStartRsvp={startRsvp}
        onCloseRsvp={() => setRsvp(null)}
        onOpenPluginPanel={setInspectorId}
      />
      <UpdateNoticeBoundary rsvpActive={rsvp !== null} />
      <ReadingTimer />
      <BossKeyVeil />

      {/* Hidden File Input for Web File Picker Fallback */}
      <input
        ref={hiddenFileInputRef}
        type="file"
        accept=".md,.markdown,.epub,.txt,.html,.htm,.mhtml"
        className="hidden"
        onChange={e => {
          if (e.target.files && e.target.files.length > 0) {
            handleFileLoaded(e.target.files[0], { source: 'input' }).catch(err => {
              console.error('Failed to load file:', err);
              showToast('文件读取失败，请重试');
            });
          }
          e.target.value = '';
        }}
      />
    </div>
  );
}

export const App: React.FC = () => {
  const [databaseReady, setDatabaseReady] = React.useState(false);
  const databaseMismatch = React.useSyncExternalStore(
    subscribeDatabaseVersionMismatch,
    getDatabaseVersionMismatch,
    getDatabaseVersionMismatch,
  );
  React.useEffect(() => {
    let mounted = true;
    void detectDatabaseVersionMismatch().then(() => {
      if (mounted) setDatabaseReady(true);
    });
    return () => {
      mounted = false;
    };
  }, []);
  if (databaseMismatch)
    return (
      <React.Suspense
        fallback={
          <p role="status" className="p-5">
            正在加载数据库恢复…
          </p>
        }
      >
        <DatabaseRecoveryPage problem={databaseMismatch} />
      </React.Suspense>
    );
  if (!databaseReady)
    return (
      <p role="status" className="p-5 text-m3e-on-surface">
        正在检查本地数据库…
      </p>
    );
  return (
    <AppProviders>
      <ElectronBridge />
      <ReaderLayout />
    </AppProviders>
  );
};
