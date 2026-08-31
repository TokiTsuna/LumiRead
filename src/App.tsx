import React from 'react';
import { AppProviders } from './contexts/AppProviders';
import { useHotkeys } from './hooks/useHotkeys';
import { useElectronBridge } from './hooks/useElectronBridge';
import { useReader } from './hooks/useReader';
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
import { showToast } from './utils/toastBus';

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
  } = useReader();

  const { isSettingsOpen, settings, setTextSelection } = useUI();
  const annotations = useAnnotations();

  const activeSearchQuery = annotations.searchQuery;
  const markdownExpectedMatchCount = activeSearchQuery
    ? annotations.searchResults.length
    : undefined;
  const epubExpectedMatchCount = activeSearchQuery
    ? annotations.searchResults.filter(m => m.chapterIndex === currentChapterIndex).length
    : undefined;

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
      <Header />

      <div className="flex flex-1 overflow-hidden relative">
        <Sidebar />

        <main className="flex-1 flex flex-col relative overflow-hidden">
          <ErrorBoundary resetKey={`${currentBook?.id ?? 'none'}-${openSequence}`}>
            {viewer}
          </ErrorBoundary>

          <TextSelectionMenu />
          <TtsPlayer />
          <ToastHost />
        </main>
      </div>

      <BottomBar />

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
