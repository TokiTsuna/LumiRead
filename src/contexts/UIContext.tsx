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

export interface UIContextType {
  settings: ReaderSettings;
  updateSettings: (partial: Partial<ReaderSettings>) => Promise<void>;
  resetSettings: () => Promise<void>;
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

export const UIProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS);
  const isLoadedRef = useRef(false);
  const pendingRef = useRef<Partial<ReaderSettings> | null>(null);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('toc');
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isHelpOpen, setIsHelpOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [textSelection, setTextSelection] = useState<TextSelectionData | null>(null);

  // Initial load from IndexedDB
  useEffect(() => {
    StorageService.getSettings()
      .then(loaded => {
        const merged = pendingRef.current ? { ...loaded, ...pendingRef.current } : loaded;
        pendingRef.current = null;
        setSettings(merged);
        isLoadedRef.current = true;
      })
      .catch(err => {
        console.error('Failed to load settings:', err);
        isLoadedRef.current = true;
      });
  }, []);

  // Persist settings whenever settings change after initial load
  useEffect(() => {
    if (!isLoadedRef.current) return;
    StorageService.saveSettings(settings).catch(err =>
      console.error('Failed to save settings:', err),
    );
  }, [settings]);

  const updateSettings = useCallback(async (partial: Partial<ReaderSettings>) => {
    if (!isLoadedRef.current) {
      pendingRef.current = { ...pendingRef.current, ...partial };
    }
    setSettings(prev => ({ ...prev, ...partial }));
  }, []);

  const resetSettings = useCallback(async () => {
    if (!isLoadedRef.current) {
      pendingRef.current = { ...DEFAULT_SETTINGS };
    }
    setSettings(DEFAULT_SETTINGS);
  }, []);

  const cycleTheme = useCallback(() => {
    // L1：state updater 必须是纯函数（React 可能丢弃/重放 updater，StrictMode
    // 下还会双调用）。nextTheme 的计算与 pendingRef 的记录都放在事件处理函数
    // 体内，setSettings 的 updater 只做纯状态推导。
    const nextTheme = nextThemeInCycle(settings.theme);
    if (!isLoadedRef.current) {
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
    ],
  );

  return <UIContext.Provider value={contextValue}>{children}</UIContext.Provider>;
};
