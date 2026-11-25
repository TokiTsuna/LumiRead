import React, { useState, useEffect } from 'react';
import {
  Sidebar as SidebarIcon,
  Sun,
  Moon,
  Volume2,
  FolderOpen,
  BookmarkPlus,
  SlidersHorizontal,
  X,
  Minus,
  Square,
  Copy,
  Maximize,
  Minimize,
} from 'lucide-react';
import { THEME_CONFIGS } from '../types/reader';
import { showToast } from '../utils/toastBus';
import { useUIActions, useUISelector } from '@/hooks/useUI';
import { shallowEqual } from '@/state/createStore';
import { useReaderActions, useReaderSelector } from '@/hooks/useReader';
import { useAnnotationsActions } from '@/hooks/useAnnotations';
import { useTtsActions, useTtsSelector } from '@/hooks/useTTS';

function SidebarToggle() {
  const isSidebarOpen = useUISelector(state => state.isSidebarOpen);
  const { setIsSidebarOpen } = useUIActions();
  return (
    <button
      onClick={() => setIsSidebarOpen(prev => !prev)}
      title={isSidebarOpen ? '收起导航 (M)' : '展开导航大纲 (M)'}
      className="p-1.5 border border-current/20 hover:border-current/60 transition-colors flex items-center justify-center cursor-pointer text-current"
      aria-label="Toggle sidebar"
    >
      <SidebarIcon className="w-4 h-4" />
    </button>
  );
}

const HeaderComponent: React.FC = () => {
  const { cycleTheme, setIsSettingsOpen, toggleFullscreen } = useUIActions();
  const { theme, isFullscreen } = useUISelector(
    state => ({
      theme: state.settings.theme,
      isFullscreen: state.isFullscreen,
    }),
    shallowEqual,
  );
  const currentBook = useReaderSelector(state => state.currentBook);
  const { handleOpenFilePicker } = useReaderActions();
  const { handleAddBookmark } = useAnnotationsActions();
  const toggleTts = useTtsActions()?.toggleTts;
  const isPlaying = useTtsSelector(state => state.ttsState.isPlaying, undefined, false);

  const [isMaximized, setIsMaximized] = useState(false);
  const isElectron = typeof window !== 'undefined' && !!window.electronAPI?.isElectron;

  useEffect(() => {
    if (isElectron && window.electronAPI?.onWindowStateChange) {
      const unsub = window.electronAPI.onWindowStateChange(max => setIsMaximized(max));
      window.electronAPI
        .isWindowMaximized()
        .then(setIsMaximized)
        .catch(() => {});
      return () => unsub();
    }
  }, [isElectron]);

  const currentTheme = THEME_CONFIGS.find(t => t.id === theme);
  const isMac = isElectron && window.electronAPI?.platform === 'darwin';
  const windowControls = {
    close: {
      label: '关闭窗口',
      action: () => window.electronAPI?.closeWindow(),
      icon: X,
      color: 'bg-[#ff5f56] hover:bg-[#e0443e] text-[#4c0002]',
    },
    minimize: {
      label: '最小化窗口',
      action: () => window.electronAPI?.minimizeWindow(),
      icon: Minus,
      color: 'bg-[#ffbd2e] hover:bg-[#dea123] text-[#5c3c00]',
    },
    maximize: {
      label: isMaximized ? '还原窗口' : '最大化窗口',
      action: () => window.electronAPI?.maximizeWindow(),
      icon: isMaximized ? Copy : Square,
      color: 'bg-[#27c93f] hover:bg-[#1aab29] text-[#004d0d]',
    },
  };
  const controlOrder: (keyof typeof windowControls)[] = isMac
    ? ['close', 'minimize', 'maximize']
    : ['minimize', 'maximize', 'close'];

  return (
    <header
      className="h-12 border-b border-current/15 px-4 flex items-center justify-between transition-colors duration-150 select-none z-30 relative shrink-0 bg-inherit font-sans"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      {/* Left section: Logo & File Action */}
      <div
        className="flex items-center gap-3"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        <SidebarToggle />

        {/* Swiss Brand Mark */}
        <div className="flex items-center gap-1.5 font-bold tracking-tighter text-xs uppercase">
          <span className="w-2.5 h-2.5 bg-swiss-red inline-block" />
          <span className="tracking-widest font-mono text-[11px]">LUMI//READ</span>
        </div>

        <div className="h-4 w-px bg-current/20 hidden sm:block" />

        <button
          onClick={handleOpenFilePicker}
          title="打开本地文档"
          aria-label="打开本地文档"
          className="flex items-center gap-1.5 px-2.5 py-1 border border-current/20 hover:border-current/60 hover:bg-current/5 transition-all text-xs font-medium cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5" />
          <span className="hidden sm:inline text-xs">打开</span>
        </button>

        {currentBook && (
          <div className="hidden md:flex items-center gap-2 pl-2 border-l border-current/15 max-w-sm truncate text-xs font-mono">
            <span className="px-1.5 py-0.5 border border-current/30 text-[10px] font-bold uppercase bg-current/5">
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
          <span className="text-xs font-semibold truncate block">{currentBook.title}</span>
        </div>
      )}

      {/* Right controls */}
      <div
        className="flex items-center gap-1.5"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        {currentBook && (
          <>
            <button
              onClick={() => {
                Promise.resolve(handleAddBookmark()).catch(err => {
                  console.error('Failed to add bookmark:', err);
                  showToast('保存书签失败，请重试');
                });
              }}
              title="添加书签"
              className="p-1.5 border border-current/20 hover:border-current/60 transition-colors text-current cursor-pointer"
              aria-label="Add Bookmark"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={toggleTts}
              title={isPlaying ? '关闭语音朗读' : '语音朗读 (TTS)'}
              className={`p-1.5 border transition-colors cursor-pointer ${
                isPlaying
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
          {theme === 'dark' || theme === 'forest' || theme === 'amber' ? (
            <Moon className="w-3.5 h-3.5" />
          ) : (
            <Sun className="w-3.5 h-3.5" />
          )}
          <span className="hidden lg:inline uppercase">{theme}</span>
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

        {isElectron && (
          <div className="flex items-center gap-2 pl-3 ml-1.5 border-l border-current/20 [-webkit-app-region:no-drag]">
            {controlOrder.map(action => {
              const control = windowControls[action];
              const Icon = control.icon;
              return (
                <button
                  key={action}
                  type="button"
                  onClick={control.action}
                  title={control.label}
                  aria-label={control.label}
                  className={
                    isMac
                      ? 'group w-3 h-3 rounded-full flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current ' +
                        control.color
                      : 'h-8 w-10 flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-current ' +
                        (action === 'close'
                          ? 'hover:bg-red-600 hover:text-white'
                          : 'hover:bg-current/10')
                  }
                >
                  <Icon
                    className={
                      isMac
                        ? 'w-2 h-2 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
                        : 'w-3.5 h-3.5'
                    }
                  />
                </button>
              );
            })}
          </div>
        )}
        {!isElectron && (
          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? '退出全屏' : '进入全屏'}
            aria-label={isFullscreen ? '退出全屏' : '进入全屏'}
            className="p-1.5 border border-current/20 hover:border-current/60 transition-colors text-current cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize className="w-3.5 h-3.5" />
            ) : (
              <Maximize className="w-3.5 h-3.5" />
            )}
          </button>
        )}
      </div>
    </header>
  );
};

export const Header = React.memo(HeaderComponent);
