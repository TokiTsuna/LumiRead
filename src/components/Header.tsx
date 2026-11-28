import React, { useState, useEffect } from 'react';
import {
  Sidebar as SidebarIcon,
  Sun,
  Moon,
  Volume2,
  FolderOpen,
  BookmarkPlus,
  ChartNoAxesColumn,
  SlidersHorizontal,
  X,
  Minus,
  Square,
  Copy,
  Maximize,
  Minimize,
  Scan,
  Pin,
  LibraryBig,
  FileDown,
  Printer,
  Gauge,
  ListTree,
} from 'lucide-react';
import { THEME_CONFIGS } from '../types/reader';
import { showToast } from '../utils/toastBus';
import { useUIActions, useUISelector } from '@/hooks/useUI';
import { shallowEqual, useStoreSelector } from '@/state/createStore';
import { ReaderStoreContext } from '@/contexts/ReaderContext';
import {
  useCurrentBookSourceSessionId,
  useReaderActions,
  useReaderSelector,
} from '@/hooks/useReader';
import { useAnnotationsActions } from '@/hooks/useAnnotations';
import { useTtsActions, useTtsSelector } from '@/hooks/useTTS';
import { cn, m3eConnectedGroup, m3eConnectedSegment } from '@/components/ui/m3e';
import { M3ESplitButton } from '@/components/ui/M3ESplitButton';
import { LocalFileActions } from '@/components/LocalFileActions';
import type { IElectronAPI } from '@/types/electron';
import { pdfExportLabel, printDocument } from '@/utils/printDocument';

const GROUP_CLASS = m3eConnectedGroup('h-8');
const ICON_SEGMENT_WIDTH = 'w-7 md:w-auto md:min-w-7 md:px-[7px] md:enabled:active:px-2.5';

interface AlwaysOnTopButtonProps {
  api: IElectronAPI;
}

const ReadingInsightsModal = React.lazy(() =>
  import('@/components/ReadingInsightsModal').then(module => ({
    default: module.ReadingInsightsModal,
  })),
);

function ReadingInsightsButton() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        title="阅读统计"
        aria-label="阅读统计"
        aria-haspopup="dialog"
        onClick={() => setIsOpen(true)}
        className={m3eConnectedSegment({ className: ICON_SEGMENT_WIDTH })}
      >
        <ChartNoAxesColumn aria-hidden="true" className="size-3.5" />
      </button>
      {isOpen ? (
        <React.Suspense fallback={null}>
          <ReadingInsightsModal onClose={() => setIsOpen(false)} />
        </React.Suspense>
      ) : null}
    </>
  );
}

function AlwaysOnTopButton({ api }: AlwaysOnTopButtonProps) {
  const [pinned, setPinned] = useState(false);
  const [pending, setPending] = useState(true);

  useEffect(() => {
    let mounted = true;
    void api
      .isAlwaysOnTop()
      .then(value => {
        if (mounted) setPinned(value);
      })
      .catch(error => {
        console.error('无法读取窗口置顶状态', error);
      })
      .finally(() => {
        if (mounted) setPending(false);
      });
    return () => {
      mounted = false;
    };
  }, [api]);

  async function toggle(): Promise<void> {
    if (pending) return;
    setPending(true);
    try {
      setPinned(await api.setAlwaysOnTop(!pinned));
    } catch (error) {
      console.error('无法设置窗口置顶', error);
      showToast('切换窗口置顶失败，请重试');
    } finally {
      setPending(false);
    }
  }

  return (
    <button
      type="button"
      aria-label="窗口置顶"
      aria-pressed={pinned}
      title={pinned ? '取消窗口置顶' : '窗口置顶'}
      aria-disabled={pending || undefined}
      onClick={() => void toggle()}
      className={m3eConnectedSegment({ active: pinned, className: ICON_SEGMENT_WIDTH })}
    >
      <Pin
        aria-hidden="true"
        strokeWidth={pinned ? 2.4 : 2}
        className={cn('size-3.5', pinned ? 'fill-current/20' : undefined)}
      />
    </button>
  );
}

function SidebarToggle() {
  const isSidebarOpen = useUISelector(state => state.isSidebarOpen);
  const { setIsSidebarOpen } = useUIActions();
  return (
    <button
      type="button"
      onClick={() => setIsSidebarOpen(prev => !prev)}
      title={isSidebarOpen ? '收起导航 (M)' : '展开导航大纲 (M)'}
      aria-pressed={isSidebarOpen}
      className={m3eConnectedSegment({ active: isSidebarOpen, className: ICON_SEGMENT_WIDTH })}
      aria-label="Toggle sidebar"
    >
      <SidebarIcon
        aria-hidden="true"
        strokeWidth={isSidebarOpen ? 2.4 : 2}
        className={cn('size-3.5', isSidebarOpen ? 'fill-current/15' : undefined)}
      />
    </button>
  );
}

function SkimModeToggle() {
  const isSkimMode = useUISelector(state => state.isSkimMode, undefined, false);
  const { toggleSkimMode } = useUIActions();
  const active = Boolean(isSkimMode);
  return (
    <button
      type="button"
      aria-label="骨架速览"
      aria-pressed={active}
      title={active ? '退出骨架速览模式' : '骨架速览：突出标题、代码、图表、公式与表格'}
      onClick={() => toggleSkimMode?.()}
      className={m3eConnectedSegment({ active, className: ICON_SEGMENT_WIDTH })}
    >
      <ListTree
        aria-hidden="true"
        strokeWidth={active ? 2.4 : 2}
        className={cn('size-3.5', active ? 'fill-current/15' : undefined)}
      />
    </button>
  );
}

function HistoryButtons({ hasBook }: { hasBook: boolean }) {
  const reader = React.useContext(ReaderStoreContext);
  const canBack = useStoreSelector(
    reader?.history.availability,
    state => state.canBack,
    undefined,
    () => false,
  );
  const canForward = useStoreSelector(
    reader?.history.availability,
    state => state.canForward,
    undefined,
    () => false,
  );
  if (!hasBook && !canBack && !canForward) return null;
  const className = m3eConnectedSegment({
    className: 'w-6 md:w-auto md:min-w-6 md:px-1.5 md:enabled:active:px-2.5 text-sm leading-none',
  });
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={!canBack}
        aria-label="后退阅读位置"
        title="后退阅读位置 (Alt + ←)"
        onClick={() => void reader?.actions.navigateHistory('back')}
      >
        ←
      </button>
      <button
        type="button"
        className={className}
        disabled={!canForward}
        aria-label="前进阅读位置"
        title="前进阅读位置 (Alt + →)"
        onClick={() => void reader?.actions.navigateHistory('forward')}
      >
        →
      </button>
    </>
  );
}

interface HeaderProps {
  onStartRsvp?: () => void;
}

const HeaderComponent: React.FC<HeaderProps> = ({ onStartRsvp }) => {
  const { cycleTheme, setIsSettingsOpen, toggleFullscreen, toggleZenMode, getViewport } =
    useUIActions();
  const { theme, isFullscreen, isZenMode } = useUISelector(
    state => ({
      theme: state.settings.theme,
      isFullscreen: state.isFullscreen,
      isZenMode: state.isZenMode,
    }),
    shallowEqual,
  );
  const currentBook = useReaderSelector(state => state.currentBook);
  const sourceSessionId = useCurrentBookSourceSessionId();
  const { handleOpenFilePicker, resetReaderSession } = useReaderActions();
  const { handleAddBookmark } = useAnnotationsActions();
  const toggleTts = useTtsActions()?.toggleTts;
  const isPlaying = useTtsSelector(state => state.ttsState.isPlaying, undefined, false);

  const [isMaximized, setIsMaximized] = useState(false);
  const api = typeof window === 'undefined' ? undefined : window.electronAPI;
  const isElectron = api?.isElectron === true;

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
  const printLabel = currentBook?.format === 'epub' ? '打印当前章节' : '打印文档';
  const exportLabel = currentBook ? pdfExportLabel(currentBook.format) : '';
  const isMac = isElectron && window.electronAPI?.platform === 'darwin';
  const windowControls = {
    close: {
      label: '关闭窗口',
      action: () => window.electronAPI?.closeWindow(),
      icon: X,
    },
    minimize: {
      label: '最小化窗口',
      action: () => window.electronAPI?.minimizeWindow(),
      icon: Minus,
    },
    maximize: {
      label: isMaximized ? '还原窗口' : '最大化窗口',
      action: () => window.electronAPI?.maximizeWindow(),
      icon: isMaximized ? Copy : Square,
    },
  };
  const controlOrder = ['minimize', 'maximize', 'close'] as const;

  const header = (
    <header
      className={cn(
        'h-12 border-b border-m3e-outline-variant/60 flex items-center gap-1.5 sm:gap-2 transition-opacity duration-150 select-none z-30 relative shrink-0 bg-[var(--theme-bg)] text-m3e-on-surface font-sans',
        isMac ? 'pl-24 pr-2 sm:pr-4' : 'px-2 sm:px-4',
        isZenMode &&
          'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100',
      )}
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      {/* Left section: Connected Navigation Group, Brand Mark & Document Title */}
      <div
        className="flex min-w-0 shrink-0 items-center gap-2 sm:gap-2.5 md:shrink"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        <div className={GROUP_CLASS}>
          <SidebarToggle />
          {currentBook ? (
            <button
              type="button"
              onClick={() => {
                if (isZenMode) toggleZenMode?.();
                resetReaderSession();
              }}
              title="回到书架"
              aria-label="回到书架"
              className={m3eConnectedSegment({
                className: 'w-7 sm:w-auto sm:px-2.5 md:enabled:active:px-3.5 whitespace-nowrap',
              })}
            >
              <LibraryBig aria-hidden="true" className="size-3.5" />
              <span className="hidden sm:inline">书架</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={handleOpenFilePicker}
            title="打开本地文档"
            aria-label="打开本地文档"
            className={m3eConnectedSegment({
              className: 'w-7 sm:w-auto sm:px-2.5 md:enabled:active:px-3.5 whitespace-nowrap',
            })}
          >
            <FolderOpen aria-hidden="true" className="size-3.5" />
            <span className="hidden sm:inline text-xs">打开</span>
          </button>
          <HistoryButtons hasBook={Boolean(currentBook)} />
        </div>

        {/* Brand Mark */}
        <div className="hidden shrink-0 items-center gap-1.5 font-bold tracking-tighter text-xs uppercase sm:flex">
          <span className="size-2.5 rounded-full bg-m3e-primary inline-block" />
          <span className="tracking-widest font-mono text-[11px]">LUMI//READ</span>
        </div>

        {currentBook && (
          <div className="hidden md:flex min-w-0 items-center gap-2 pl-2 border-l border-m3e-outline-variant/60 max-w-sm truncate text-xs font-mono">
            <span className="rounded-full bg-m3e-container-high px-2 py-0.5 text-[10px] font-bold uppercase text-m3e-on-surface-variant">
              {currentBook.format}
            </span>
            <span
              className="font-sans font-medium truncate text-m3e-on-surface"
              title={currentBook.title}
            >
              {currentBook.title}
            </span>
          </div>
        )}
      </div>

      {/* Center mobile title */}
      {currentBook && (
        <div className="md:hidden min-w-0 flex-1 text-center truncate sm:px-2">
          <span className="text-xs font-semibold truncate block">{currentBook.title}</span>
        </div>
      )}

      {/* Reader controls can scroll when zoom leaves less room in the title bar. */}
      <div
        className="ml-auto flex h-full min-w-0 items-center gap-1.5 overflow-x-auto [&>*]:shrink-0 md:shrink-0 md:overflow-visible"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        {/* Document tools connected group */}
        <div className={GROUP_CLASS}>
          <ReadingInsightsButton />
          {currentBook ? (
            <button
              type="button"
              onClick={() => {
                Promise.resolve(handleAddBookmark()).catch(err => {
                  console.error('Failed to add bookmark:', err);
                  showToast('保存书签失败，请重试');
                });
              }}
              title="添加书签"
              className={m3eConnectedSegment({ className: ICON_SEGMENT_WIDTH })}
              aria-label="Add Bookmark"
            >
              <BookmarkPlus aria-hidden="true" className="size-3.5" />
            </button>
          ) : null}
          {currentBook && !api?.exportPdf ? (
            <button
              type="button"
              aria-label={printLabel}
              aria-keyshortcuts="Control+P Meta+P"
              title={`${printLabel}（Ctrl/⌘+P）`}
              onClick={() => void printDocument(getViewport)}
              className={m3eConnectedSegment({ className: ICON_SEGMENT_WIDTH })}
            >
              <Printer aria-hidden="true" className="size-3.5" />
            </button>
          ) : null}
        </div>

        {currentBook && api?.exportPdf ? (
          <M3ESplitButton
            size="sm"
            variant="tonal"
            align="end"
            groupLabel="打印与导出"
            ariaLabel={exportLabel}
            title={exportLabel}
            icon={<FileDown aria-hidden="true" className="size-3.5" />}
            onPrimaryClick={() => void printDocument(getViewport, currentBook.title)}
            menuLabel="更多打印与导出选项"
            items={[
              {
                id: 'export-pdf',
                label: exportLabel,
                icon: <FileDown className="size-3.5" />,
                onSelect: () => void printDocument(getViewport, currentBook.title),
              },
              {
                id: 'print',
                label: printLabel,
                shortcut: 'Ctrl/⌘+P',
                icon: <Printer className="size-3.5" />,
                onSelect: () => void printDocument(getViewport),
              },
            ]}
          />
        ) : null}

        {currentBook ? <LocalFileActions book={currentBook} sessionId={sourceSessionId} /> : null}

        {/* App / reading mode connected group */}
        <div className={GROUP_CLASS}>
          {currentBook ? <SkimModeToggle /> : null}
          {currentBook && onStartRsvp ? (
            <button
              type="button"
              aria-label="ORP 焦点速读"
              aria-haspopup="dialog"
              title="ORP 焦点速读"
              onClick={() => onStartRsvp()}
              className={m3eConnectedSegment({ className: ICON_SEGMENT_WIDTH })}
            >
              <Gauge aria-hidden="true" className="size-3.5" />
            </button>
          ) : null}
          {currentBook && (
            <button
              type="button"
              onClick={toggleTts}
              aria-pressed={isPlaying}
              title={isPlaying ? '关闭语音朗读' : '语音朗读 (TTS)'}
              className={m3eConnectedSegment({ primary: isPlaying, className: ICON_SEGMENT_WIDTH })}
              aria-label="Text to speech"
            >
              <Volume2
                aria-hidden="true"
                strokeWidth={isPlaying ? 2.4 : 2}
                className={cn('size-3.5', isPlaying ? 'fill-current/20' : undefined)}
              />
            </button>
          )}

          {/* Theme switcher */}
          <button
            type="button"
            onClick={cycleTheme}
            title={`当前主题: ${currentTheme?.name} (快捷键 T)`}
            className={m3eConnectedSegment({
              className: 'px-2 md:enabled:active:px-3 font-mono text-[10px]',
            })}
            aria-label={`Switch Theme: ${theme}`}
          >
            {theme === 'dark' || theme === 'forest' || theme === 'amber' ? (
              <Moon aria-hidden="true" className="size-3.5" />
            ) : (
              <Sun aria-hidden="true" className="size-3.5" />
            )}
            <span className="hidden lg:inline uppercase">{theme}</span>
          </button>

          {api?.isElectron ? <AlwaysOnTopButton api={api} /> : null}

          <button
            type="button"
            aria-label="禅模式"
            aria-pressed={Boolean(isZenMode)}
            title="切换禅模式 (Z)"
            onClick={event => {
              if (!isZenMode) event.currentTarget.blur();
              toggleZenMode?.();
            }}
            className={m3eConnectedSegment({
              active: Boolean(isZenMode),
              className: ICON_SEGMENT_WIDTH,
            })}
          >
            <Scan
              aria-hidden="true"
              strokeWidth={isZenMode ? 2.4 : 2}
              className={cn('size-3.5', isZenMode ? 'fill-current/15' : undefined)}
            />
          </button>
          <button
            type="button"
            onClick={() => setIsSettingsOpen(true)}
            title="排版与阅读设置"
            className={m3eConnectedSegment({ className: ICON_SEGMENT_WIDTH })}
            aria-label="Reader Settings"
          >
            <SlidersHorizontal aria-hidden="true" className="size-3.5" />
          </button>

          {!isElectron && (
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-pressed={isFullscreen}
              title={isFullscreen ? '退出全屏' : '进入全屏'}
              aria-label={isFullscreen ? '退出全屏' : '进入全屏'}
              className={m3eConnectedSegment({
                active: isFullscreen,
                className: ICON_SEGMENT_WIDTH,
              })}
            >
              {isFullscreen ? (
                <Minimize
                  aria-hidden="true"
                  strokeWidth={2.4}
                  className="size-3.5 fill-current/15"
                />
              ) : (
                <Maximize aria-hidden="true" strokeWidth={2} className="size-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {isElectron && !isMac && (
        <div className="flex shrink-0 items-center gap-0.5 border-l border-m3e-outline-variant/60 pl-1 [-webkit-app-region:no-drag] sm:gap-1 sm:pl-2.5">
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
                className={cn(
                  'flex size-8 items-center justify-center rounded-full active:rounded-m3e-sm cursor-pointer transition-[border-radius,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast focus-visible:outline-2 focus-visible:outline-m3e-primary sm:w-9',
                  action === 'close'
                    ? 'hover:bg-red-600 hover:text-white'
                    : 'hover:bg-m3e-state-hover',
                )}
              >
                <Icon aria-hidden="true" className="size-3.5" />
              </button>
            );
          })}
        </div>
      )}
    </header>
  );

  return (
    <div
      data-zen-bar="top"
      data-zen-mode={isZenMode || undefined}
      className={isZenMode ? 'group absolute inset-x-0 top-0 z-[45] h-6' : 'shrink-0'}
    >
      {header}
    </div>
  );
};

export const Header = React.memo(HeaderComponent);
