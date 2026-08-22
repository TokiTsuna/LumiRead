import React, { createContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { ReaderSettings, SidebarTab, TextSelectionData, ThemeMode } from '../types/reader';
import { StorageService, DEFAULT_SETTINGS } from '../services/storage';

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

export const UIProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('toc');
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isHelpOpen, setIsHelpOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [textSelection, setTextSelection] = useState<TextSelectionData | null>(null);

  useEffect(() => {
    StorageService.getSettings()
      .then(setSettings)
      .catch((err) => console.error('Failed to load settings:', err));
  }, []);

  const updateSettings = useCallback(async (partial: Partial<ReaderSettings>) => {
    setSettings((prev) => {
      const updated = { ...prev, ...partial };
      StorageService.saveSettings(updated).catch((err) =>
        console.error('Failed to save settings:', err)
      );
      return updated;
    });
  }, []);

  const resetSettings = useCallback(async () => {
    setSettings(DEFAULT_SETTINGS);
    await StorageService.saveSettings(DEFAULT_SETTINGS);
  }, []);

  const cycleTheme = useCallback(() => {
    const modes: ThemeMode[] = ['paper', 'sepia', 'dark', 'forest', 'amber'];
    setSettings((prev) => {
      const currentIndex = modes.indexOf(prev.theme);
      const nextIndex = (currentIndex + 1) % modes.length;
      const updated: ReaderSettings = { ...prev, theme: modes[nextIndex] };
      StorageService.saveSettings(updated).catch((err) =>
        console.error('Failed to save theme setting:', err)
      );
      return updated;
    });
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  }, []);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  // Apply theme class to root body
  useEffect(() => {
    const themeClasses: Record<ThemeMode, string> = {
      paper: 'theme-paper',
      sepia: 'theme-sepia',
      dark: 'theme-dark',
      forest: 'theme-forest',
      amber: 'theme-amber',
    };

    document.body.className = `antialiased transition-colors duration-150 ${themeClasses[settings.theme]}`;
  }, [settings.theme]);

  return (
    <UIContext.Provider
      value={{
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
      }}
    >
      {children}
    </UIContext.Provider>
  );
};
