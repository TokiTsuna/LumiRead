import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useUpdateSelector } from '@/hooks/useUpdate';
import { hasNewUpdate } from '@/types/updater';
import {
  Sidebar as SidebarIcon,
  Volume2,
  FolderOpen,
  FolderSearch,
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
  Pencil,
  LibraryBig,
  FileDown,
  Printer,
  Gauge,
  ListTree,
} from 'lucide-react';
import { ReaderStoreContext } from '@/contexts/ReaderContext';
import { useAlwaysOnTop } from '@/hooks/useAlwaysOnTop';
import { useUIActions, useUISelector } from '@/hooks/useUI';
import { useSidebarVisibility } from '@/hooks/useSidebarVisibility';
import { shallowEqual, useStoreSelector } from '@/state/createStore';
import {
  useCurrentBookSourceSessionId,
  useReaderActions,
  useReaderSelector,
} from '@/hooks/useReader';
import { useAnnotationsActions } from '@/hooks/useAnnotations';
import { useTtsActions, useTtsSelector } from '@/hooks/useTTS';
import { cn, m3eConnectedGroup, m3eConnectedSegment } from '@/components/ui/m3e';
import { M3EMenuPopover, type M3EMenuItem } from '@/components/ui/M3EMenuPopover';
import { ThemeQuickPicker } from '@/components/ThemeQuickPicker';
import type { BookFormat } from '@/types/reader';
import {
  getLocalFileTarget,
  LOCAL_FILE_ACTION_LABELS,
  runLocalFileAction,
} from '@/utils/localFileActions';
import { pdfExportLabel, printDocument } from '@/utils/printDocument';
import { showToast } from '@/utils/toastBus';
import { usePluginSlot } from '@/plugins/registry';

interface HistoryButtonsProps {
  canBack: boolean;
  canForward: boolean;
  navigateHistory: ReturnType<typeof useReaderActions>['navigateHistory'];
}

interface HeaderProps {
  onStartRsvp?: () => void;
  onOpenPluginPanel?: (id: string) => void;
}

const GROUP_CLASS = m3eConnectedGroup('h-8');
const ICON_SEGMENT_WIDTH = 'w-7 md:w-auto md:min-w-7 md:px-[7px] md:enabled:active:px-2.5';
// Preserve access to window controls even when browser zoom makes the CSS viewport very narrow.
const ZOOMED_ICON_WIDTHS = 'max-[450px]:[&_button]:w-6 max-[390px]:[&_button]:w-[18px]';
const NO_HISTORY = { canBack: false, canForward: false };
const NO_DRAG = { WebkitAppRegion: 'no-drag' } as React.CSSProperties;
const FORMAT_BADGES: Record<BookFormat, string> = {
  markdown: 'MD',
  epub: 'EPUB',
  txt: 'TXT',
  html: 'HTML',
};

const ReadingInsightsModal = React.lazy(() =>
  import('@/components/ReadingInsightsModal').then(module => ({
    default: module.ReadingInsightsModal,
  })),
);

function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const media = typeof window === 'undefined' ? undefined : window.matchMedia?.(query);
      media?.addEventListener?.('change', onChange);
      return () => media?.removeEventListener?.('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => (typeof window !== 'undefined' && window.matchMedia?.(query)?.matches) || false,
    () => false,
  );
}

function SidebarToggle() {
  const { isSidebarOpen, setIsSidebarOpen } = useSidebarVisibility();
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

function HistoryButtons({ canBack, canForward, navigateHistory }: HistoryButtonsProps) {
  const className = m3eConnectedSegment({
    className:
      'hidden lg:inline-flex w-6 lg:w-auto lg:min-w-6 lg:px-1.5 lg:enabled:active:px-2.5 text-sm leading-none',
  });
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={!canBack}
        aria-label="后退阅读位置"
        title="后退阅读位置 (Alt + ←)"
        onClick={() => void navigateHistory?.('back')}
      >
        ←
      </button>
      <button
        type="button"
        className={className}
        disabled={!canForward}
        aria-label="前进阅读位置"
        title="前进阅读位置 (Alt + →)"
        onClick={() => void navigateHistory?.('forward')}
      >
        →
      </button>
    </>
  );
}

const HeaderComponent: React.FC<HeaderProps> = ({ onStartRsvp, onOpenPluginPanel }) => {
  const pluginItems = usePluginSlot('headerMenu');
  const showUpdate = useUpdateSelector(hasNewUpdate);
  const { setIsSettingsOpen, toggleFullscreen, toggleZenMode, toggleSkimMode, getViewport } =
    useUIActions();
  const { isFullscreen, isZenMode, isSkimMode } = useUISelector(
    state => ({
      isFullscreen: state.isFullscreen,
      isZenMode: state.isZenMode,
      isSkimMode: state.isSkimMode,
    }),
    shallowEqual,
  );
  const currentBook = useReaderSelector(state => state.currentBook);
  const sourceSessionId = useCurrentBookSourceSessionId();
  const { handleOpenFilePicker, resetReaderSession, navigateHistory } = useReaderActions();
  const reader = React.useContext(ReaderStoreContext);
  const { canBack, canForward } = useStoreSelector(
    reader?.history.availability,
    state => state,
    undefined,
    () => NO_HISTORY,
  );
  const hasHistory = Boolean(currentBook || canBack || canForward);
  const { handleAddBookmark } = useAnnotationsActions();
  const toggleTts = useTtsActions()?.toggleTts;
  const isPlaying = useTtsSelector(state => state.ttsState.isPlaying, undefined, false);

  const [isMaximized, setIsMaximized] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const api = typeof window === 'undefined' ? undefined : window.electronAPI;
  const isElectron = api?.isElectron === true;
  const { pinned, pending, togglePin } = useAlwaysOnTop(isElectron ? api : undefined);
  const wideHeader = useMediaQuery('(min-width: 1024px)');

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

  function toggleZenFromHeader(): void {
    if (
      !isZenMode &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement.closest('[data-zen-bar="top"]')
    ) {
      document.activeElement.blur();
    }
    toggleZenMode?.();
  }

  const narrowItems: M3EMenuItem[] = [];
  if (!wideHeader && hasHistory) {
    narrowItems.push(
      {
        id: 'history-back',
        label: '后退阅读位置',
        disabled: !canBack,
        shortcut: 'Alt+←',
        onSelect: () => void navigateHistory?.('back'),
      },
      {
        id: 'history-forward',
        label: '前进阅读位置',
        disabled: !canForward,
        shortcut: 'Alt+→',
        onSelect: () => void navigateHistory?.('forward'),
      },
    );
  }
  if (!wideHeader && currentBook) {
    narrowItems.push({
      id: 'zen-mode',
      label: '禅模式',
      kind: 'checkbox',
      checked: Boolean(isZenMode),
      shortcut: 'Z',
      icon: <Scan className="size-3.5" />,
      onSelect: toggleZenFromHeader,
    });
  }

  const readingItems: M3EMenuItem[] = [];
  const fileItems: M3EMenuItem[] = [];
  if (currentBook) {
    if (onOpenPluginPanel) {
      readingItems.push(
        ...pluginItems.map(({ item }) => ({
          id: item.id,
          label: item.label,
          onSelect: () => onOpenPluginPanel(item.id),
        })),
      );
    }
    readingItems.push({
      id: 'skim-mode',
      label: '骨架速览',
      kind: 'checkbox',
      checked: Boolean(isSkimMode),
      icon: <ListTree className="size-3.5" />,
      onSelect: () => toggleSkimMode?.(),
    });
    if (onStartRsvp) {
      readingItems.push({
        id: 'rsvp',
        label: 'ORP 焦点速读',
        icon: <Gauge className="size-3.5" />,
        onSelect: onStartRsvp,
      });
    }
    readingItems.push({
      id: 'insights',
      label: '阅读统计',
      icon: <ChartNoAxesColumn className="size-3.5" />,
      onSelect: () => setInsightsOpen(true),
    });

    if (api?.exportPdf) {
      fileItems.push({
        id: 'export-pdf',
        label: pdfExportLabel(currentBook.format),
        icon: <FileDown className="size-3.5" />,
        onSelect: () => void printDocument(getViewport, currentBook.title),
      });
    }
    fileItems.push({
      id: 'print',
      label: currentBook.format === 'epub' ? '打印当前章节' : '打印文档',
      shortcut: 'Ctrl/⌘+P',
      icon: <Printer className="size-3.5" />,
      onSelect: () => void printDocument(getViewport),
    });

    const target = isElectron ? getLocalFileTarget(currentBook, sourceSessionId) : undefined;
    if (api && target) {
      fileItems.push({
        id: 'reveal-file',
        label: LOCAL_FILE_ACTION_LABELS.revealFile,
        icon: <FolderSearch className="size-3.5" />,
        onSelect: () => void runLocalFileAction(api, target, 'revealFile'),
      });
      if (currentBook.format !== 'epub') {
        fileItems.push({
          id: 'edit-file',
          label: LOCAL_FILE_ACTION_LABELS.openInExternalEditor,
          icon: <Pencil className="size-3.5" />,
          onSelect: () => void runLocalFileAction(api, target, 'openInExternalEditor'),
        });
      }
    }
  }
  fileItems.push({
    id: 'open-document',
    label: '打开本地文档…',
    icon: <FolderOpen className="size-3.5" />,
    onSelect: handleOpenFilePicker,
  });

  const windowItem: M3EMenuItem = isElectron
    ? {
        id: 'pin',
        label: '窗口置顶',
        kind: 'checkbox',
        checked: pinned,
        disabled: pending,
        icon: <Pin className="size-3.5" />,
        onSelect: () => void togglePin(),
      }
    : {
        id: 'fullscreen',
        label: isFullscreen ? '退出全屏' : '进入全屏',
        kind: 'checkbox',
        checked: isFullscreen,
        shortcut: 'F11',
        icon: isFullscreen ? <Minimize className="size-3.5" /> : <Maximize className="size-3.5" />,
        onSelect: toggleFullscreen,
      };

  const activeSkim = Boolean(currentBook && isSkimMode);
  const activePin = isElectron && pinned;
  const isMac = isElectron && api.platform === 'darwin';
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

  return (
    <div
      data-zen-bar="top"
      data-zen-mode={isZenMode || undefined}
      className={isZenMode ? 'group absolute inset-x-0 top-0 z-[45] h-6' : 'shrink-0'}
    >
      <header
        className={cn(
          'h-12 border-b border-m3e-outline-variant/60 flex items-center gap-1.5 sm:gap-2 max-[450px]:gap-0.5 transition-opacity duration-150 select-none z-30 relative shrink-0 bg-[var(--theme-bg)] text-m3e-on-surface font-sans',
          isMac ? 'pl-24 pr-2 sm:pr-4' : 'px-2 sm:px-4',
          isZenMode &&
            'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 has-[button[aria-expanded=true]]:pointer-events-auto has-[button[aria-expanded=true]]:opacity-100',
        )}
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        <div
          data-header-zone="navigation"
          className={cn('shrink-0 flex items-center', ZOOMED_ICON_WIDTHS)}
          style={NO_DRAG}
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
                className={m3eConnectedSegment({ className: ICON_SEGMENT_WIDTH })}
              >
                <LibraryBig aria-hidden="true" className="size-3.5" />
              </button>
            ) : null}
            {hasHistory ? (
              <HistoryButtons
                canBack={canBack}
                canForward={canForward}
                navigateHistory={navigateHistory}
              />
            ) : null}
          </div>
        </div>

        <div
          data-header-zone="title"
          className="flex min-w-0 flex-1 items-center justify-center gap-2 overflow-hidden px-1"
        >
          {currentBook ? (
            <>
              <span className="hidden lg:inline-flex shrink-0 rounded-full bg-m3e-container-high px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-m3e-on-surface-variant">
                {FORMAT_BADGES[currentBook.format]}
              </span>
              <span
                className="min-w-0 truncate text-xs font-medium text-m3e-on-surface"
                title={currentBook.title}
              >
                {currentBook.title}
              </span>
            </>
          ) : (
            <span className="hidden sm:inline-flex items-center gap-1.5 font-mono text-[11px] font-bold tracking-widest text-m3e-on-surface-variant">
              <span aria-hidden="true" className="size-2 rounded-full bg-m3e-primary" />
              LUMI//READ
            </span>
          )}
        </div>

        <div
          data-header-zone="actions"
          className={cn(
            'shrink-0 flex items-center gap-1.5 max-[450px]:gap-0.5',
            ZOOMED_ICON_WIDTHS,
          )}
          style={NO_DRAG}
        >
          {activeSkim || activePin ? (
            <div className={GROUP_CLASS}>
              {activeSkim ? (
                <button
                  type="button"
                  aria-label="骨架速览"
                  aria-pressed="true"
                  title="退出骨架速览模式"
                  onClick={toggleSkimMode}
                  className={m3eConnectedSegment({ active: true, className: ICON_SEGMENT_WIDTH })}
                >
                  <ListTree
                    aria-hidden="true"
                    strokeWidth={2.4}
                    className="size-3.5 fill-current/15"
                  />
                </button>
              ) : null}
              {activePin ? (
                <button
                  type="button"
                  aria-label="窗口置顶"
                  aria-pressed="true"
                  aria-disabled={pending || undefined}
                  title="取消窗口置顶"
                  onClick={() => void togglePin()}
                  className={m3eConnectedSegment({ active: true, className: ICON_SEGMENT_WIDTH })}
                >
                  <Pin aria-hidden="true" strokeWidth={2.4} className="size-3.5 fill-current/20" />
                </button>
              ) : null}
            </div>
          ) : null}

          {currentBook ? (
            <div className={GROUP_CLASS}>
              <button
                type="button"
                onClick={() => {
                  Promise.resolve(handleAddBookmark()).catch(err => {
                    console.error('Failed to add bookmark:', err);
                    showToast('保存书签失败，请重试');
                  });
                }}
                title="添加书签 (Ctrl/⌘+D)"
                className={m3eConnectedSegment({ className: ICON_SEGMENT_WIDTH })}
                aria-label="Add Bookmark"
              >
                <BookmarkPlus aria-hidden="true" className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={toggleTts}
                aria-pressed={isPlaying}
                title={isPlaying ? '关闭语音朗读' : '语音朗读 (TTS)'}
                className={m3eConnectedSegment({
                  primary: isPlaying,
                  className: ICON_SEGMENT_WIDTH,
                })}
                aria-label="Text to speech"
              >
                <Volume2
                  aria-hidden="true"
                  strokeWidth={isPlaying ? 2.4 : 2}
                  className={cn('size-3.5', isPlaying ? 'fill-current/20' : undefined)}
                />
              </button>
              <button
                type="button"
                aria-label="禅模式"
                aria-pressed={Boolean(isZenMode)}
                title="切换禅模式 (Z)"
                onClick={toggleZenFromHeader}
                className={m3eConnectedSegment({
                  active: Boolean(isZenMode),
                  className: cn(ICON_SEGMENT_WIDTH, 'hidden lg:inline-flex'),
                })}
              >
                <Scan
                  aria-hidden="true"
                  strokeWidth={isZenMode ? 2.4 : 2}
                  className={cn('size-3.5', isZenMode ? 'fill-current/15' : undefined)}
                />
              </button>
            </div>
          ) : null}

          <div className={GROUP_CLASS}>
            {!currentBook ? (
              <button
                type="button"
                title="阅读统计"
                aria-label="阅读统计"
                aria-haspopup="dialog"
                onClick={() => setInsightsOpen(true)}
                className={m3eConnectedSegment({ className: ICON_SEGMENT_WIDTH })}
              >
                <ChartNoAxesColumn aria-hidden="true" className="size-3.5" />
              </button>
            ) : null}
            <ThemeQuickPicker />
            <button
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              title="排版与阅读设置"
              className={m3eConnectedSegment({ className: cn('relative', ICON_SEGMENT_WIDTH) })}
              aria-label="Reader Settings"
              aria-description={showUpdate ? '有可用软件更新' : undefined}
            >
              <SlidersHorizontal aria-hidden="true" className="size-3.5" />
              {showUpdate ? (
                <span
                  role="img"
                  aria-label="有可用软件更新"
                  className="absolute right-1 top-1 size-1.5 rounded-full bg-m3e-on-error-container ring-1 ring-m3e-error-container"
                />
              ) : null}
            </button>
            <M3EMenuPopover
              ariaLabel="更多操作"
              triggerClassName={ICON_SEGMENT_WIDTH}
              sections={[
                { id: 'files', label: '文档与文件', items: fileItems },
                { id: 'navigation', items: narrowItems },
                { id: 'reading', label: '专注阅读', items: readingItems },
                { id: 'window', label: '窗口与视图', items: [windowItem] },
              ]}
            />
          </div>
        </div>

        {isElectron && !isMac ? (
          <div
            data-header-zone="window-controls"
            className="flex shrink-0 items-center gap-0.5 border-l border-m3e-outline-variant/60 pl-1 [-webkit-app-region:no-drag] sm:gap-1 sm:pl-2.5"
          >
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
        ) : null}
      </header>
      {insightsOpen ? (
        <React.Suspense fallback={null}>
          <ReadingInsightsModal onClose={() => setInsightsOpen(false)} />
        </React.Suspense>
      ) : null}
    </div>
  );
};

export const Header = React.memo(HeaderComponent);
