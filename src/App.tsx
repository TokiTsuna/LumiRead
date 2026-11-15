import React from 'react';
import { AppProviders } from './contexts/AppProviders';
import { useHotkeys } from './hooks/useHotkeys';
import { useElectronBridge } from './hooks/useElectronBridge';
import { useReader } from './hooks/useReader';
import { useTTS } from './hooks/useTTS';
import { useUI } from './hooks/useUI';
import { useAnnotations } from './hooks/useAnnotations';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { MarkdownViewer } from './components/MarkdownViewer';
import { EpubViewer } from './components/EpubViewer';
import { TextSelectionMenu } from './components/TextSelectionMenu';
import { ToastHost } from './components/ToastHost';
import { TtsPlayer } from './components/TtsPlayer';
import { BottomBar } from './components/BottomBar';
import { DropZone } from './components/DropZone';
import { SettingsModal } from './components/SettingsModal';
import { HelpModal } from './components/HelpModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { showToast, subscribeToast } from './utils/toastBus';
import { countChapterSearchMatches } from '@/services/search';

interface ParseUnavailableNoticeProps {
  format: 'markdown' | 'txt' | 'epub';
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
  if (currentBook?.format === 'markdown' || currentBook?.format === 'txt') {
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
  <div className="flex flex-1 h-full items-center justify-center p-8 font-sans text-current">
    <div className="max-w-md border border-current/20 bg-inherit p-6 text-center">
      <div className="text-2xl leading-none">📄</div>
      <h2 className="mt-3 text-sm font-bold">当前书籍内容不可用</h2>
      <p className="mt-2 text-xs leading-relaxed text-current/70">
        {format === 'epub' ? 'EPUB' : format === 'txt' ? 'TXT' : 'Markdown'} 解析结果缺失，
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
  <div role="status" className="flex items-center gap-2 px-2 py-1 text-[11px] text-current/50">
    <span>{label}异常</span>
    {onReturnToShelf ? (
      <button
        type="button"
        onClick={onReturnToShelf}
        className="border border-current/20 px-2 py-0.5 text-[11px] cursor-pointer hover:bg-current/10"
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
  const { isLoading } = useReader();
  if (!isLoading) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center gap-2 px-3 py-1 text-[11px] text-current/60 font-sans"
    >
      <span className="inline-block w-2 h-2 rounded-full bg-swiss-red animate-pulse" />
      <span>正在解析书籍…</span>
    </div>
  );
};

const ReaderLayout: React.FC = () => {
  useHotkeys();
  useElectronBridge();

  const {
    currentBook,
    mdParseResult,
    epubParseResult,
    hiddenFileInputRef,
    handleFileLoaded,
    openSequence,
    currentChapterIndex,
    setCurrentBook,
  } = useReader();

  const { ttsState } = useTTS();

  const returnToShelf = React.useCallback(() => setCurrentBook(null), [setCurrentBook]);

  // 每次 toast 递增，供「消息提示」局部边界在下次消息到达时重试渲染。
  const [toastSequence, setToastSequence] = React.useState(0);
  React.useEffect(() => subscribeToast(() => setToastSequence(n => n + 1)), []);

  const { isSettingsOpen, settings, setTextSelection } = useUI();
  const annotations = useAnnotations();

  const activeSearchQuery = annotations.searchQuery;
  const markdownExpectedMatchCount = activeSearchQuery
    ? annotations.searchResults.length
    : undefined;
  const activeEpubChapter =
    (epubParseResult?.activeChapter?.order === currentChapterIndex
      ? epubParseResult.activeChapter
      : undefined) ??
    epubParseResult?.chapters[currentChapterIndex] ??
    epubParseResult?.chapters[0];
  const currentBookId = currentBook?.id;
  // Count only the displayed chapter; capped Sidebar summaries cannot validate
  // its corpus. Memoization avoids rescanning on progress-only renders.
  const epubExpectedMatchCount = React.useMemo(
    () =>
      activeSearchQuery && activeEpubChapter && currentBookId
        ? countChapterSearchMatches(activeEpubChapter, currentBookId, activeSearchQuery)
        : undefined,
    [activeSearchQuery, activeEpubChapter, currentBookId],
  );

  const viewerSelection = resolveViewerSelection(
    currentBook,
    Boolean(mdParseResult),
    Boolean(epubParseResult),
  );

  const viewer = (() => {
    if (viewerSelection === 'epub-viewer' && currentBook) {
      return (
        <EpubViewer
          key={`${currentBook.id}-${openSequence}`}
          initialLocation={currentBook.currentLocation}
          settings={settings}
          onTextSelected={setTextSelection}
          highlights={annotations.highlights}
          activeSearchQuery={activeSearchQuery}
          expectedMatchCount={epubExpectedMatchCount}
        />
      );
    }
    if (viewerSelection === 'markdown-viewer' && currentBook) {
      return (
        <MarkdownViewer
          key={`${currentBook.id}-${openSequence}`}
          initialScrollPosition={currentBook.currentLocation}
          settings={settings}
          onTextSelected={setTextSelection}
          highlights={annotations.highlights}
          activeSearchQuery={activeSearchQuery}
          expectedMatchCount={markdownExpectedMatchCount}
        />
      );
    }
    if (viewerSelection === 'unavailable' && currentBook) {
      return <ParseUnavailableNotice format={currentBook.format as 'markdown' | 'txt' | 'epub'} />;
    }
    return <DropZone />;
  })();

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden font-sans">
      <WidgetBoundary
        label="顶栏"
        resetKey={`${currentBook?.id ?? 'none'}-${openSequence}`}
        onReturnToShelf={returnToShelf}
      >
        <Header />
      </WidgetBoundary>

      <div className="flex flex-1 overflow-hidden relative">
        <WidgetBoundary
          label="侧栏"
          resetKey={`${currentBook?.id ?? 'none'}-${openSequence}`}
          onReturnToShelf={returnToShelf}
        >
          <Sidebar />
        </WidgetBoundary>

        <main className="flex-1 flex flex-col relative overflow-hidden">
          <ReaderLoadingIndicator />

          <ErrorBoundary resetKey={`${currentBook?.id ?? 'none'}-${openSequence}`}>
            {viewer}
          </ErrorBoundary>

          <WidgetBoundary
            label="划词菜单"
            resetKey={`${currentBook?.id ?? 'none'}-${openSequence}`}
            onReturnToShelf={returnToShelf}
          >
            <TextSelectionMenu />
          </WidgetBoundary>
          <WidgetBoundary
            label="朗读条"
            resetKey={ttsState.isPlaying}
            onReturnToShelf={returnToShelf}
          >
            <TtsPlayer />
          </WidgetBoundary>
          <WidgetBoundary label="消息提示" resetKey={toastSequence} onReturnToShelf={returnToShelf}>
            <ToastHost />
          </WidgetBoundary>
        </main>
      </div>

      <WidgetBoundary
        label="底栏"
        resetKey={`${currentBook?.id}-${currentChapterIndex}`}
        onReturnToShelf={returnToShelf}
      >
        <BottomBar />
      </WidgetBoundary>

      {/* Hidden File Input for Web File Picker Fallback */}
      <input
        ref={hiddenFileInputRef as React.RefObject<HTMLInputElement>}
        type="file"
        accept=".md,.markdown,.epub,.txt"
        className="hidden"
        onChange={e => {
          if (e.target.files && e.target.files.length > 0) {
            handleFileLoaded(e.target.files[0]).catch(err => {
              console.error('Failed to load file:', err);
              showToast('文件读取失败，请重试');
            });
          }
          e.target.value = '';
        }}
      />

      {isSettingsOpen && (
        <ErrorBoundary resetKey={settings.theme}>
          <SettingsModal />
        </ErrorBoundary>
      )}
      <ErrorBoundary resetKey={settings.theme}>
        <HelpModal />
      </ErrorBoundary>
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <AppProviders>
      <ReaderLayout />
    </AppProviders>
  );
};
