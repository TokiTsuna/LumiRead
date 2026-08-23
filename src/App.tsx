import React from 'react';
import { AppProviders } from './contexts/AppProviders';
import { useHotkeys } from './hooks/useHotkeys';
import { useElectronBridge } from './hooks/useElectronBridge';
import { useReader } from './hooks/useReader';
import { useUI } from './hooks/useUI';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { MarkdownViewer } from './components/MarkdownViewer';
import { EpubViewer } from './components/EpubViewer';
import { TextSelectionMenu } from './components/TextSelectionMenu';
import { TtsPlayer } from './components/TtsPlayer';
import { BottomBar } from './components/BottomBar';
import { DropZone } from './components/DropZone';
import { SettingsModal } from './components/SettingsModal';
import { HelpModal } from './components/HelpModal';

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
  } = useReader();

  const { isSettingsOpen } = useUI();

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden font-sans">
      <Header />

      <div className="flex flex-1 overflow-hidden relative">
        <Sidebar />

        <main className="flex-1 flex flex-col relative overflow-hidden">
          {currentBook?.format === 'epub' && epubParseResult ? (
            <EpubViewer
              key={`${currentBook.id}-${openSequence}`}
              initialLocation={currentBook.currentLocation}
            />
          ) : mdParseResult ? (
            <MarkdownViewer
              key={`${currentBook?.id}-${openSequence}`}
              initialScrollPosition={currentBook?.currentLocation}
            />
          ) : (
            <DropZone />
          )}

          <TextSelectionMenu />
          <TtsPlayer />
        </main>
      </div>

      <BottomBar />

      {/* Hidden File Input for Web File Picker Fallback */}
      <input
        ref={hiddenFileInputRef as React.RefObject<HTMLInputElement>}
        type="file"
        accept=".md,.markdown,.epub,.txt"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleFileLoaded(e.target.files[0]).catch((err) => {
              console.error('Failed to load file:', err);
              alert('文件读取失败，请重试');
            });
          }
          e.target.value = '';
        }}
      />

      {isSettingsOpen && <SettingsModal />}
      <HelpModal />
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
