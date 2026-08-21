import React from 'react';
import {
  Menu,
  BookOpen,
  Settings,
  Sun,
  Moon,
  Volume2,
  Maximize2,
  Minimize2,
  FolderOpen,
  HelpCircle,
  BookmarkPlus,
} from 'lucide-react';
import { BookMetadata, ReaderSettings, ThemeMode } from '../types/reader';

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
}) => {
  const themes: { id: ThemeMode; name: string }[] = [
    { id: 'paper', name: '纸白' },
    { id: 'sepia', name: '羊皮纸' },
    { id: 'dark', name: '暗夜' },
    { id: 'forest', name: '森林' },
    { id: 'amber', name: '暮光' },
  ];

  const cycleTheme = () => {
    const idx = themes.findIndex(t => t.id === settings.theme);
    const nextIdx = (idx + 1) % themes.length;
    onUpdateSettings({ theme: themes[nextIdx].id });
  };

  return (
    <header className="h-14 border-b border-current/10 px-4 flex items-center justify-between transition-colors duration-200 select-none z-30 relative shrink-0 bg-inherit/90 backdrop-blur-md">
      {/* Left controls */}
      <div className="flex items-center gap-2">
        <button
          onClick={onToggleSidebar}
          title={isSidebarOpen ? '收起侧边栏 (M)' : '展开大纲与书架 (M)'}
          className="p-2 rounded-lg hover:bg-current/10 transition-colors flex items-center justify-center text-current/80 hover:text-current cursor-pointer"
          aria-label="Toggle sidebar"
        >
          <Menu className="w-5 h-5" />
        </button>

        <button
          onClick={onOpenFilePicker}
          title="打开本地 Markdown / EPUB 文件"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-current/5 hover:bg-current/10 transition-colors text-xs font-medium cursor-pointer"
        >
          <FolderOpen className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          <span className="hidden sm:inline">打开文件</span>
        </button>

        {currentBook && (
          <div className="hidden md:flex items-center gap-2 pl-2 border-l border-current/10 max-w-md truncate">
            <span className="text-xs px-2 py-0.5 rounded font-mono uppercase tracking-wider bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold">
              {currentBook.format}
            </span>
            <span className="text-sm font-medium truncate" title={currentBook.title}>
              {currentBook.title}
            </span>
          </div>
        )}
      </div>

      {/* Center title on mobile */}
      {currentBook && (
        <div className="md:hidden flex-1 px-2 text-center truncate">
          <span className="text-xs font-semibold truncate block">
            {currentBook.title}
          </span>
        </div>
      )}

      {!currentBook && (
        <div className="flex items-center gap-2">
          <BookOpen className="w-5 h-5 text-amber-600 dark:text-amber-400" />
          <span className="font-semibold text-sm tracking-wide">LumiRead</span>
        </div>
      )}

      {/* Right controls */}
      <div className="flex items-center gap-1 sm:gap-2">
        {currentBook && (
          <>
            <button
              onClick={onAddBookmark}
              title="添加书签"
              className="p-2 rounded-lg hover:bg-current/10 transition-colors text-current/80 hover:text-current cursor-pointer"
              aria-label="Add Bookmark"
            >
              <BookmarkPlus className="w-4 h-4" />
            </button>

            <button
              onClick={onToggleTts}
              title={isTtsActive ? '关闭朗读' : '语音朗读 (TTS)'}
              className={`p-2 rounded-lg transition-colors cursor-pointer ${
                isTtsActive
                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400 animate-pulse'
                  : 'hover:bg-current/10 text-current/80 hover:text-current'
              }`}
              aria-label="Text to speech"
            >
              <Volume2 className="w-4 h-4" />
            </button>
          </>
        )}

        {/* Theme quick switcher */}
        <button
          onClick={cycleTheme}
          title={`当前主题: ${themes.find(t => t.id === settings.theme)?.name} (点击切换 / 快捷键 T)`}
          className="p-2 rounded-lg hover:bg-current/10 transition-colors flex items-center justify-center cursor-pointer"
          aria-label="Switch Theme"
        >
          {settings.theme === 'dark' || settings.theme === 'forest' || settings.theme === 'amber' ? (
            <Moon className="w-4 h-4 text-sky-400" />
          ) : (
            <Sun className="w-4 h-4 text-amber-600" />
          )}
        </button>

        {/* Settings button */}
        <button
          onClick={onOpenSettingsModal}
          title="排版与阅读设置"
          className="p-2 rounded-lg hover:bg-current/10 transition-colors text-current/80 hover:text-current cursor-pointer"
          aria-label="Reader Settings"
        >
          <Settings className="w-4 h-4" />
        </button>

        {/* Fullscreen toggle */}
        <button
          onClick={onToggleFullscreen}
          title={isFullscreen ? '退出全屏 (Esc)' : '沉浸全屏阅读 (F11)'}
          className="hidden sm:flex p-2 rounded-lg hover:bg-current/10 transition-colors text-current/80 hover:text-current cursor-pointer"
          aria-label="Toggle Fullscreen"
        >
          {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>

        {/* Help button */}
        <button
          onClick={onOpenHelp}
          title="快捷键与使用帮助"
          className="p-2 rounded-lg hover:bg-current/10 transition-colors text-current/80 hover:text-current cursor-pointer"
          aria-label="Help"
        >
          <HelpCircle className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};
