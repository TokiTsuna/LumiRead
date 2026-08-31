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

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden font-sans">
      <Header />

      <div className="flex flex-1 overflow-hidden relative">
        <Sidebar />

        <main className="flex-1 flex flex-col relative overflow-hidden">
          <ErrorBoundary resetKey={`${currentBook?.id ?? 'none'}-${openSequence}`}>
            {currentBook?.format === 'epub' && epubParseResult ? (
              <EpubViewer
                key={`${currentBook.id}-${openSequence}`}
                initialLocation={currentBook.currentLocation}
                settings={settings}
                onTextSelected={setTextSelection}
                highlights={annotations.highlights}
                activeSearchQuery={activeSearchQuery}
                expectedMatchCount={epubExpectedMatchCount}
              />
            ) : mdParseResult ? (
              <MarkdownViewer
                key={`${currentBook?.id}-${openSequence}`}
                initialScrollPosition={currentBook?.currentLocation}
                settings={settings}
                onTextSelected={setTextSelection}
                highlights={annotations.highlights}
                activeSearchQuery={activeSearchQuery}
                expectedMatchCount={markdownExpectedMatchCount}
              />
            ) : (
              <DropZone />
            )}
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
