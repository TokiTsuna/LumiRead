import React, {
  createContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  ReactNode,
} from 'react';
import { ReaderSettings, SidebarTab, TextSelectionData, ThemeMode } from '../types/reader';
import { StorageService, DEFAULT_SETTINGS } from '../services/storage';
import { applyCodeTheme } from '../utils/codeTheme';
import { showToast } from '../utils/toastBus';

export interface UIContextType {
  settings: ReaderSettings;
  updateSettings: (partial: Partial<ReaderSettings>) => void;
  resetSettings: () => void;
  cycleTheme: () => void;
  sidebarTab: SidebarTab;
  setSidebarTab: (tab: SidebarTab) => void;
  isSidebarOpen: boolean;
  setIsSidebarOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  setSidebarOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  isSettingsOpen: boolean;
  setIsSettingsOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  isHelpOpen: boolean;
  setIsHelpOpen: (open: boolean) => void;
  setHelpOpen: (open: boolean) => void;
  isFullscreen: boolean;
  setIsFullscreen: (full: boolean | ((prev: boolean) => boolean)) => void;
  toggleFullscreen: () => void;
  textSelection: TextSelectionData | null;
  setTextSelection: (selection: TextSelectionData | null) => void;
  /** Ctrl/Cmd+F 触发的搜索框聚焦请求计数；Sidebar 监听其变化后聚焦搜索输入。 */
  searchFocusRequest: number;
  requestSearchFocus: () => void;
  /**
   * 模态挂载/打开时登记自身，返回注销函数。
   * useHotkeys 用派生的 isAnyModalOpen 决定是否隔离全局快捷键，替代 DOM 查询。
   */
  registerModal: (id: string) => () => void;
  isAnyModalOpen: boolean;
}

export const UIContext = createContext<UIContextType | undefined>(undefined);

const THEME_CYCLE_ORDER: ThemeMode[] = ['paper', 'sepia', 'dark', 'forest', 'amber'];

/**
 * 主题循环纯函数：返回 current 的下一个主题；未知主题回退到首项 paper。
 * 循环顺序抽成纯函数便于单测，也避免 cycleTheme 在 state updater 内计算。
 */
export function nextThemeInCycle(current: ThemeMode): ThemeMode {
  const nextIndex = (THEME_CYCLE_ORDER.indexOf(current) + 1) % THEME_CYCLE_ORDER.length;
  return THEME_CYCLE_ORDER[nextIndex];
}

/** 设置写库防抖窗口（毫秒）：滑块连续调整合并为一次 IndexedDB 写入。 */
const SETTINGS_SAVE_DEBOUNCE_MS = 250;

/**
 * 逐字段比较两份阅读设置是否等价。
 * 显式比较全部原始字段，不依赖 JSON.stringify 的键顺序；ttsVoice 为可选字段。
 */
export function isEqualSettings(a: ReaderSettings, b: ReaderSettings): boolean {
  return (
    a.theme === b.theme &&
    a.fontFamily === b.fontFamily &&
    a.fontSize === b.fontSize &&
    a.lineHeight === b.lineHeight &&
    a.letterSpacing === b.letterSpacing &&
    a.paragraphSpacing === b.paragraphSpacing &&
    a.maxWidth === b.maxWidth &&
    a.textAlign === b.textAlign &&
    a.readingMode === b.readingMode &&
    a.enableMermaid === b.enableMermaid &&
    (a.txtHeuristicUnwrap ?? true) === (b.txtHeuristicUnwrap ?? true) &&
    (a.cjkCornerQuotes ?? false) === (b.cjkCornerQuotes ?? false) &&
    a.ttsRate === b.ttsRate &&
    a.ttsPitch === b.ttsPitch &&
    a.ttsVoice === b.ttsVoice
  );
}

/** 提交一次设置写库；失败时沿用既有日志文案（调用方不等待结果）。 */
function persistSettings(settings: ReaderSettings): void {
  StorageService.saveSettings(settings).catch(err =>
    console.error('Failed to save settings:', err),
  );
}

export const UIProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS);
  /**
   * B-09：显式加载状态，替代原来用 isLoadedRef 布尔值判断“是否已加载成功”。
   * - pending：读取中，用户改动先记入 pendingRef 等加载后合并；
   * - ok / empty：读取成功（库里有值 / 空库），允许持久化；
   * - error：读取失败，不把默认值冒充为已读取，也不在本次会话写回设置。
   */
  const loadStatusRef = useRef<'pending' | 'ok' | 'empty' | 'error'>('pending');
  const pendingRef = useRef<Partial<ReaderSettings> | null>(null);
  // 最后一次已提交到 IndexedDB 的快照：等值时短路，加载结果也不会被回写。
  const lastPersistedRef = useRef<ReaderSettings>(DEFAULT_SETTINGS);
  // 防抖窗口内待写入的设置；页面卸载时据此同步 flush。
  const pendingSettingsRef = useRef<ReaderSettings | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('toc');
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isHelpOpen, setIsHelpOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [textSelection, setTextSelection] = useState<TextSelectionData | null>(null);
  const [searchFocusRequest, setSearchFocusRequest] = useState<number>(0);
  const [openModalIds, setOpenModalIds] = useState<ReadonlySet<string>>(() => new Set<string>());

  const requestSearchFocus = useCallback(() => {
    setSearchFocusRequest(prev => prev + 1);
  }, []);

  const registerModal = useCallback((id: string) => {
    setOpenModalIds(prev => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    return () => {
      setOpenModalIds(prev => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    };
  }, []);

  const isAnyModalOpen = openModalIds.size > 0;

  // Initial load from IndexedDB
  useEffect(() => {
    let cancelled = false;
    StorageService.getSettingsResult()
      .then(result => {
        if (cancelled) return;
        if (result.status === 'error') {
          // B-09：读取失败不得把 DEFAULT_SETTINGS 当成“库里的设置”写回或作为持久化基线；
          // 本次会话的设置改动可能无法保存，明确告知用户（错误细节已在 storage 层 warn）。
          loadStatusRef.current = 'error';
          showToast('设置读取失败，本次修改可能不会保存');
          return;
        }
        const loaded = result.status === 'ok' ? result.settings : DEFAULT_SETTINGS;
        const merged = pendingRef.current ? { ...loaded, ...pendingRef.current } : loaded;
        pendingRef.current = null;
        // 持久化基线取“库中读到的值”而不是 merged：无 pending 时两者是同一引用，
        // 首次提交与基线等值 → 不回写（加载不覆盖库值）；加载前用户已改过设置时
        // merged 与基线不同，防抖 effect 会把“库值 + 用户改动”补写一次，确保
        // cycleTheme 等早期改动最终落库。
        lastPersistedRef.current = loaded;
        loadStatusRef.current = result.status === 'ok' ? 'ok' : 'empty';
        setSettings(merged);
      })
      .catch(err => {
        if (cancelled) return;
        // getSettingsResult 契约上不 reject；这里只做最后一层防御，语义同 error 分支。
        console.error('Failed to load settings:', err);
        loadStatusRef.current = 'error';
        showToast('设置读取失败，本次修改可能不会保存');
      });
    // StrictMode 双挂载容忍：卸载后忽略上一次加载结果，防止旧快照覆盖新状态。
    return () => {
      cancelled = true;
    };
  }, []);

  // 设置写库：250ms 防抖合并连续变更（滑块每步一次全量写），并与已持久化快照等值短路。
  // 每次 settings 变化时上一轮 effect 的 cleanup 会清掉旧定时器，再按最新值重排。
  useEffect(() => {
    // B-09：加载未完成或读取失败时不得写库（error 时 settings 仍是默认值，
    // 写回会把用户的库设置覆盖成默认值）。
    if (loadStatusRef.current !== 'ok' && loadStatusRef.current !== 'empty') {
      return;
    }
    if (isEqualSettings(settings, lastPersistedRef.current)) {
      // 回退到已持久化值（或加载完成后的首次提交）时取消未决写入，避免写回旧快照。
      pendingSettingsRef.current = null;
      return;
    }

    pendingSettingsRef.current = settings;
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      const pending = pendingSettingsRef.current;
      if (!pending) return;
      lastPersistedRef.current = pending;
      persistSettings(pending);
    }, SETTINGS_SAVE_DEBOUNCE_MS);

    return () => {
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [settings]);

  // 页面卸载时同步 flush 未决设置：防抖窗口内关闭/隐藏页面不会丢掉最后一次改动。
  useEffect(() => {
    const flushPendingSettings = () => {
      const pending = pendingSettingsRef.current;
      if (!pending) return;
      pendingSettingsRef.current = null;
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      lastPersistedRef.current = pending;
      persistSettings(pending);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingSettings();
      }
    };
    window.addEventListener('pagehide', flushPendingSettings);
    window.addEventListener('beforeunload', flushPendingSettings);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('pagehide', flushPendingSettings);
      window.removeEventListener('beforeunload', flushPendingSettings);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const updateSettings = useCallback((partial: Partial<ReaderSettings>) => {
    if (loadStatusRef.current === 'pending') {
      pendingRef.current = { ...pendingRef.current, ...partial };
    }
    setSettings(prev => ({ ...prev, ...partial }));
  }, []);

  const resetSettings = useCallback(() => {
    if (loadStatusRef.current === 'pending') {
      pendingRef.current = { ...DEFAULT_SETTINGS };
    }
    setSettings(DEFAULT_SETTINGS);
  }, []);

  const cycleTheme = useCallback(() => {
    // L1：state updater 必须是纯函数（React 可能丢弃/重放 updater，StrictMode
    // 下还会双调用）。nextTheme 的计算与 pendingRef 的记录都放在事件处理函数
    // 体内，setSettings 的 updater 只做纯状态推导。
    const nextTheme = nextThemeInCycle(settings.theme);
    if (loadStatusRef.current === 'pending') {
      pendingRef.current = { ...pendingRef.current, theme: nextTheme };
    }
    setSettings(prev => ({ ...prev, theme: nextTheme }));
  }, [settings]);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement
        .requestFullscreen()
        .then(() => setIsFullscreen(true))
        .catch(() => setIsFullscreen(false));
    } else {
      document
        .exitFullscreen()
        .then(() => setIsFullscreen(false))
        .catch(() => {});
    }
  }, []);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  // Apply theme class and dark mode class to root html/body safely
  useEffect(() => {
    const themeClasses: Record<ThemeMode, string> = {
      paper: 'theme-paper',
      sepia: 'theme-sepia',
      dark: 'theme-dark',
      forest: 'theme-forest',
      amber: 'theme-amber',
    };

    const isDarkMode =
      settings.theme === 'dark' || settings.theme === 'forest' || settings.theme === 'amber';
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
      document.body.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
      document.body.classList.remove('dark');
    }

    const allThemes = ['theme-paper', 'theme-sepia', 'theme-dark', 'theme-forest', 'theme-amber'];
    allThemes.forEach(t => document.body.classList.remove(t));
    document.body.classList.add(
      themeClasses[settings.theme],
      'antialiased',
      'transition-colors',
      'duration-150',
    );

    // 代码高亮样式表随主题切换（浅色→github，暗色→github-dark）。
    applyCodeTheme(settings.theme);
  }, [settings.theme]);

  const contextValue = useMemo<UIContextType>(
    () => ({
      settings,
      updateSettings,
      resetSettings,
      cycleTheme,
      sidebarTab,
      setSidebarTab,
      isSidebarOpen,
      setIsSidebarOpen,
      setSidebarOpen: setIsSidebarOpen,
      isSettingsOpen,
      setIsSettingsOpen,
      setSettingsOpen: setIsSettingsOpen,
      isHelpOpen,
      setIsHelpOpen,
      setHelpOpen: setIsHelpOpen,
      isFullscreen,
      setIsFullscreen,
      toggleFullscreen,
      textSelection,
      setTextSelection,
      searchFocusRequest,
      requestSearchFocus,
      registerModal,
      isAnyModalOpen,
    }),
    [
      settings,
      updateSettings,
      resetSettings,
      cycleTheme,
      sidebarTab,
      setSidebarTab,
      isSidebarOpen,
      setIsSidebarOpen,
      isSettingsOpen,
      setIsSettingsOpen,
      isHelpOpen,
      setIsHelpOpen,
      isFullscreen,
      setIsFullscreen,
      toggleFullscreen,
      textSelection,
      setTextSelection,
      searchFocusRequest,
      requestSearchFocus,
      registerModal,
      isAnyModalOpen,
    ],
  );

  return <UIContext.Provider value={contextValue}>{children}</UIContext.Provider>;
};
