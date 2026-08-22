import React, { useState, useEffect } from 'react';
import {
  Sidebar as SidebarIcon,
  Sun,
  Moon,
  Volume2,
  Maximize2,
  Minimize2,
  FolderOpen,
  HelpCircle,
  BookmarkPlus,
  SlidersHorizontal,
} from 'lucide-react';
import { THEME_CONFIGS } from '../types/reader';
import { useUI } from '../hooks/useUI';
import { useReader } from '../hooks/useReader';
import { useAnnotations } from '../hooks/useAnnotations';
import { useTTS } from '../hooks/useTTS';

const HeaderComponent: React.FC = () => {
  const {
    settings,
    cycleTheme,
    isSidebarOpen,
    setIsSidebarOpen,
    setIsSettingsOpen,
    setIsHelpOpen,
    isFullscreen,
    toggleFullscreen,
  } = useUI();

  const { currentBook, handleOpenFilePicker } = useReader();
  const { handleAddBookmark } = useAnnotations();
  const { ttsState, toggleTts } = useTTS();

  const [isMaximized, setIsMaximized] = useState(false);
  const isElectron = typeof window !== 'undefined' && !!window.electronAPI?.isElectron;

  useEffect(() => {
    if (isElectron && window.electronAPI?.onWindowStateChange) {
      const unsub = window.electronAPI.onWindowStateChange((max) => setIsMaximized(max));
      window.electronAPI.isWindowMaximized().then(setIsMaximized).catch(() => {});
      return () => unsub();
    }
  }, [isElectron]);

  const currentTheme = THEME_CONFIGS.find((t) => t.id === settings.theme);

  return (
    <header
      className="h-12 border-b border-current/15 px-4 flex items-center justify-between transition-colors duration-150 select-none z-30 relative shrink-0 bg-inherit font-sans"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      {/* Left section: Logo & File Action */}
      <div className="flex items-center gap-3" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
        <button
          onClick={() => setIsSidebarOpen((prev) => !prev)}
          title={isSidebarOpen ? '收起导航 (M)' : '展开导航大纲 (M)'}
          className="p-1.5 border border-current/20 hover:border-current/60 transition-colors flex items-center justify-center cursor-pointer text-current"
          aria-label="Toggle sidebar"
        >
          <SidebarIcon className="w-4 h-4" />
        </button>

        {/* Swiss Brand Mark */}
        <div className="flex items-center gap-1.5 font-bold tracking-tighter text-xs uppercase">
          <span className="w-2.5 h-2.5 bg-swiss-red inline-block" />
          <span className="tracking-widest font-mono text-[11px]">LUMI//READ</span>
        </div>

        <div className="h-4 w-px bg-current/20 hidden sm:block" />

        <button
          onClick={handleOpenFilePicker}
          title="打开本地文档"
          className="flex items-center gap-1.5 px-2.5 py-1 border border-current/20 hover:border-current/60 hover:bg-current/5 transition-all text-xs font-medium cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5" />
          <span className="hidden sm:inline text-xs">打开</span>
        </button>

        {currentBook && (
          <div className="hidden md:flex items-center gap-2 pl-2 border-l border-current/15 max-w-sm truncate text-xs font-mono">
            <span className="px-1.5 py-0.2 border border-current/30 text-[10px] font-bold uppercase bg-current/5">
              {currentBook.format}
            </span>
            <span className="font-sans font-medium truncate opacity-90" title={currentBook.title}>
              {currentBook.title}
            </span>
          </div>
        )}
      </div>

      {/* Center mobile title */}
      {currentBook && (
        <div className="md:hidden flex-1 px-2 text-center truncate">
          <span className="text-xs font-semibold truncate block">
            {currentBook.title}
          </span>
        </div>
      )}

      {/* Right controls */}
      <div className="flex items-center gap-1.5" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
        {currentBook && (
          <>
            <button
              onClick={handleAddBookmark}
              title="添加书签"
              className="p-1.5 border border-current/20 hover:border-current/60 transition-colors text-current cursor-pointer"
              aria-label="Add Bookmark"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={toggleTts}
              title={ttsState.isPlaying ? '关闭语音朗读' : '语音朗读 (TTS)'}
              className={`p-1.5 border transition-colors cursor-pointer ${
                ttsState.isPlaying
                  ? 'border-swiss-red bg-swiss-red text-white'
                  : 'border-current/20 hover:border-current/60 text-current'
              }`}
              aria-label="Text to speech"
            >
              <Volume2 className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        {/* Theme switcher */}
        <button
          onClick={cycleTheme}
          title={`当前主题: ${currentTheme?.name} (快捷键 T)`}
          className="p-1.5 border border-current/20 hover:border-current/60 transition-colors flex items-center gap-1 cursor-pointer font-mono text-[10px]"
          aria-label="Switch Theme"
        >
          {settings.theme === 'dark' || settings.theme === 'forest' || settings.theme === 'amber' ? (
            <Moon className="w-3.5 h-3.5" />
          ) : (
            <Sun className="w-3.5 h-3.5" />
          )}
          <span className="hidden lg:inline uppercase">{settings.theme}</span>
        </button>

        {/* Settings button */}
        <button
          onClick={() => setIsSettingsOpen(true)}
          title="排版与阅读设置"
          className="p-1.5 border border-current/20 hover:border-current/60 transition-colors text-current cursor-pointer"
          aria-label="Reader Settings"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
        </button>

        {/* Fullscreen toggle */}
        <button
          onClick={toggleFullscreen}
          title={isFullscreen ? '退出全屏 (Esc)' : '全屏阅读 (F11)'}
          className="hidden sm:flex p-1.5 border border-current/20 hover:border-current/60 transition-colors text-current cursor-pointer"
          aria-label="Toggle Fullscreen"
        >
          {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
        </button>

        {/* Help button */}
        <button
          onClick={() => setIsHelpOpen(true)}
          title="快捷键与帮助"
          className="p-1.5 border border-current/20 hover:border-current/60 transition-colors text-current cursor-pointer"
          aria-label="Help"
        >
          <HelpCircle className="w-3.5 h-3.5" />
        </button>

        {/* MacOS Style Window Controls (Close, Minimize, Maximize) */}
        <div
          className="flex items-center gap-2 pl-3 ml-1.5 border-l border-current/20 group/traffic"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {/* 1. Close Button (Red) */}
          <button
            type="button"
            onClick={() => {
              if (window.electronAPI?.closeWindow) {
                window.electronAPI.closeWindow();
              } else {
                window.close();
              }
            }}
            title="关闭 (Close)"
            className="w-3 h-3 rounded-full bg-[#ff5f56] hover:bg-[#e0443e] active:bg-[#bf3b36] border border-[#e0443e]/50 flex items-center justify-center cursor-pointer transition-transform duration-100 hover:scale-110 shadow-xs focus:outline-none"
            aria-label="Close Window"
          >
            <svg
              className="w-1.5 h-1.5 text-[#4c0002] opacity-0 group-hover/traffic:opacity-100 transition-opacity duration-150"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="3.5"
              strokeLinecap="round"
            >
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>

          {/* 2. Minimize Button (Yellow) */}
          <button
            type="button"
            onClick={() => {
              if (window.electronAPI?.minimizeWindow) {
                window.electronAPI.minimizeWindow();
              }
            }}
            title="最小化 (Minimize)"
            className="w-3 h-3 rounded-full bg-[#ffbd2e] hover:bg-[#dea123] active:bg-[#bf8618] border border-[#dea123]/50 flex items-center justify-center cursor-pointer transition-transform duration-100 hover:scale-110 shadow-xs focus:outline-none"
            aria-label="Minimize Window"
          >
            <svg
              className="w-1.5 h-1.5 text-[#5c3c00] opacity-0 group-hover/traffic:opacity-100 transition-opacity duration-150"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="4"
              strokeLinecap="round"
            >
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </button>

          {/* 3. Maximize / Fullscreen Button (Green) */}
          <button
            type="button"
            onClick={() => {
              if (window.electronAPI?.maximizeWindow) {
                window.electronAPI.maximizeWindow();
              } else {
                toggleFullscreen();
              }
            }}
            title={isMaximized ? '还原窗口' : '最大化 (Maximize)'}
            className="w-3 h-3 rounded-full bg-[#27c93f] hover:bg-[#1aab29] active:bg-[#138a1f] border border-[#1aab29]/50 flex items-center justify-center cursor-pointer transition-transform duration-100 hover:scale-110 shadow-xs focus:outline-none"
            aria-label="Maximize Window"
          >
            <svg
              className="w-1.5 h-1.5 text-[#004d0d] opacity-0 group-hover/traffic:opacity-100 transition-opacity duration-150"
              viewBox="0 0 24 24"
              fill="currentColor"
            >
              <polygon points="12,4 20,4 20,12" />
              <polygon points="12,20 4,20 4,12" />
            </svg>
          </button>
        </div>
      </div>
    </header>
  );
};

export const Header = React.memo(HeaderComponent);
