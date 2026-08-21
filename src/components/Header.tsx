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
  Minus,
  Square,
  X,
  Package,
} from 'lucide-react';
import { BookMetadata, ReaderSettings, THEME_CONFIGS } from '../types/reader';

interface HeaderProps {
  currentBook: BookMetadata | null;
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
  isSidebarOpen: boolean;
  onToggleSidebar: () => void;
  onOpenSettingsModal: () => void;
  onOpenFilePicker: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onAddBookmark: () => void;
  onToggleTts: () => void;
  isTtsActive: boolean;
  onOpenHelp: () => void;
  onOpenMacInstaller?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  currentBook,
  settings,
  onUpdateSettings,
  isSidebarOpen,
  onToggleSidebar,
  onOpenSettingsModal,
  onOpenFilePicker,
  isFullscreen,
  onToggleFullscreen,
  onAddBookmark,
  onToggleTts,
  isTtsActive,
  onOpenHelp,
  onOpenMacInstaller,
}) => {
  const [isMaximized, setIsMaximized] = useState(false);
  const isElectron = typeof window !== 'undefined' && !!window.electronAPI?.isElectron;

  useEffect(() => {
    if (isElectron && window.electronAPI?.onWindowStateChange) {
      const unsub = window.electronAPI.onWindowStateChange(max => setIsMaximized(max));
      window.electronAPI.isWindowMaximized().then(setIsMaximized).catch(() => {});
      return () => unsub();
    }
  }, [isElectron]);

  const cycleTheme = () => {
    const idx = THEME_CONFIGS.findIndex(t => t.id === settings.theme);
    const nextIdx = (idx + 1) % THEME_CONFIGS.length;
    onUpdateSettings({ theme: THEME_CONFIGS[nextIdx].id });
  };

  const currentTheme = THEME_CONFIGS.find(t => t.id === settings.theme);

  return (
    <header
      className="h-12 border-b border-current/15 px-4 flex items-center justify-between transition-colors duration-150 select-none z-30 relative shrink-0 bg-inherit font-sans"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      {/* Left section: Logo & File Action */}
      <div className="flex items-center gap-3" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
        <button
          onClick={onToggleSidebar}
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
          onClick={onOpenFilePicker}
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
              onClick={onAddBookmark}
              title="添加书签"
              className="p-1.5 border border-current/20 hover:border-current/60 transition-colors text-current cursor-pointer"
              aria-label="Add Bookmark"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={onToggleTts}
              title={isTtsActive ? '关闭语音朗读' : '语音朗读 (TTS)'}
              className={`p-1.5 border transition-colors cursor-pointer ${
                isTtsActive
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
          onClick={onOpenSettingsModal}
          title="排版与阅读设置"
          className="p-1.5 border border-current/20 hover:border-current/60 transition-colors text-current cursor-pointer"
          aria-label="Reader Settings"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
        </button>

        {/* Fullscreen toggle */}
        <button
          onClick={onToggleFullscreen}
          title={isFullscreen ? '退出全屏 (Esc)' : '全屏阅读 (F11)'}
          className="hidden sm:flex p-1.5 border border-current/20 hover:border-current/60 transition-colors text-current cursor-pointer"
          aria-label="Toggle Fullscreen"
        >
          {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
        </button>

        {/* Help button */}
        <button
          onClick={onOpenHelp}
          title="快捷键与帮助"
          className="p-1.5 border border-current/20 hover:border-current/60 transition-colors text-current cursor-pointer"
          aria-label="Help"
        >
          <HelpCircle className="w-3.5 h-3.5" />
        </button>

        {/* Mac Installer preview button */}
        {onOpenMacInstaller && (
          <button
            onClick={onOpenMacInstaller}
            title="体验 Mac 风格安装器 (DMG 拖拽 / 向导)"
            className="flex items-center gap-1 p-1.5 border border-current/20 hover:border-blue-500 hover:bg-blue-500/10 transition-colors text-current cursor-pointer"
            aria-label="Mac Installer"
          >
            <Package className="w-3.5 h-3.5 text-blue-400" />
            <span className="hidden xl:inline text-[10px] font-mono font-bold text-blue-400">MAC SETUP</span>
          </button>
        )}

        {/* Native Electron Window Controls (Minimize, Maximize, Close) */}
        {isElectron && (
          <div className="flex items-center gap-1 pl-2 ml-1 border-l border-current/20">
            <button
              onClick={() => window.electronAPI?.minimizeWindow()}
              title="最小化"
              className="p-1.5 border border-current/20 hover:border-current/60 hover:bg-current/10 transition-colors text-current cursor-pointer"
              aria-label="Minimize Window"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => window.electronAPI?.maximizeWindow()}
              title={isMaximized ? '向下还原' : '最大化'}
              className="p-1.5 border border-current/20 hover:border-current/60 hover:bg-current/10 transition-colors text-current cursor-pointer"
              aria-label="Maximize Window"
            >
              <Square className="w-3 h-3" />
            </button>
            <button
              onClick={() => window.electronAPI?.closeWindow()}
              title="关闭"
              className="p-1.5 border border-current/20 hover:border-red-500 hover:bg-red-500 hover:text-white transition-colors text-current cursor-pointer"
              aria-label="Close Window"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
