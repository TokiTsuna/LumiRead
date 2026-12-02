import { useProviderScope } from '@/hooks/useProviderScope';
import { useAmbientAudio } from '@/hooks/useAmbientAudio';
import { createContext, useEffect, useMemo, type ReactNode } from 'react';
import { createSettingsController } from '@/controllers/settingsController';
import { DEFAULT_SETTINGS } from '@/services/storage';
import { createStore, useStoreSelector } from '@/state/createStore';
import type { ReaderSettings, SidebarTab, TextSelectionData, ThemeMode } from '@/types/reader';
import type { ReaderViewportHandle } from '@/types/viewport';
import type { SettingsTab } from '@/components/settings/settingsCatalog';
import { replayM3eTokens } from '@/utils/m3eThemeOverrides';

export { nextThemeInCycle } from '@/controllers/settingsController';
export { isEqualSettings } from '@/schemas/reader';

export const DEFAULT_SIDEBAR_WIDTH = 288;
export const MIN_SIDEBAR_WIDTH = 260;
export const MAX_SIDEBAR_WIDTH = 400;
const SIDEBAR_WIDTH_KEY = 'lumiread-sidebar-width';

export function clampSidebarWidth(width: number): number {
  return Number.isFinite(width)
    ? Math.round(Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, width)))
    : DEFAULT_SIDEBAR_WIDTH;
}

function loadSidebarWidth(): number {
  if (typeof window === 'undefined') return DEFAULT_SIDEBAR_WIDTH;
  try {
    const saved = window.localStorage.getItem(SIDEBAR_WIDTH_KEY);
    return saved?.trim() ? clampSidebarWidth(Number(saved)) : DEFAULT_SIDEBAR_WIDTH;
  } catch (error) {
    if (import.meta.env.DEV) console.warn('无法读取侧边栏宽度', error);
    return DEFAULT_SIDEBAR_WIDTH;
  }
}

export interface UIContextType {
  settings: ReaderSettings;
  settingsSaveVersion?: number;
  updateSettings: (partial: Partial<ReaderSettings>) => void;
  resetSettings: () => void;
  cycleTheme: () => void;
  sidebarTab: SidebarTab;
  setSidebarTab: (tab: SidebarTab) => void;
  sidebarWidth: number;
  setSidebarWidth: (width: number) => void;
  isSidebarOpen: boolean;
  isShelfSidebarOpen?: boolean;
  setIsSidebarOpen: (open: boolean | ((prev: boolean) => boolean), onShelf?: boolean) => void;
  isSettingsOpen: boolean;
  setIsSettingsOpen: (open: boolean) => void;
  settingsTarget?: { tab?: SettingsTab; target?: string };
  openSettings?: (tab?: SettingsTab, target?: string) => void;
  clearSettingsTarget?: () => void;
  isHelpOpen: boolean;
  setIsHelpOpen: (open: boolean) => void;
  isFullscreen: boolean;
  setIsFullscreen: (full: boolean | ((prev: boolean) => boolean)) => void;
  toggleFullscreen: () => void;
  isZenMode: boolean;
  setIsZenMode: (enabled: boolean) => void;
  toggleZenMode: () => void;
  isBossVeilOpen: boolean;
  setIsBossVeilOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  toggleBossVeil: () => void;
  isSkimMode: boolean;
  setIsSkimMode: (enabled: boolean | ((prev: boolean) => boolean)) => void;
  toggleSkimMode: () => void;
  textSelection: TextSelectionData | null;
  setTextSelection: (selection: TextSelectionData | null) => void;
  /** Ctrl/Cmd+F 触发的搜索框聚焦请求计数；Sidebar 监听其变化后聚焦搜索输入。 */
  searchFocusRequest: number;
  requestSearchFocus: () => void;
  /**
   * 模态挂载/打开时登记自身，返回注销函数。
   * useHotkeys 用派生的 isAnyModalOpen 决定是否隔离全局快捷键，替代 DOM 查询。
   */
  registerModal: (id: string, onEscape?: () => void) => () => void;
  isTopModal: (id: string) => boolean;
  isAnyModalOpen: boolean;
  /** 活跃 Viewer 注册受控视口句柄，卸载或替换时注销（取代 #reader-scroll-container 查找）。 */
  registerViewport: (handle: ReaderViewportHandle) => () => void;
  getViewport: () => ReaderViewportHandle | null;
  navigatePage: (direction: 'prev' | 'next') => void;
}

export type UIState = Pick<
  UIContextType,
  | 'settings'
  | 'settingsSaveVersion'
  | 'sidebarTab'
  | 'sidebarWidth'
  | 'isSidebarOpen'
  | 'isShelfSidebarOpen'
  | 'isSettingsOpen'
  | 'settingsTarget'
  | 'isHelpOpen'
  | 'isFullscreen'
  | 'isZenMode'
  | 'isBossVeilOpen'
  | 'isSkimMode'
  | 'searchFocusRequest'
  | 'isAnyModalOpen'
> & { selection: TextSelectionData | null; topModalId?: string };
export type UIActions = Omit<UIContextType, keyof UIState | 'textSelection'>;

export const UIContext = createContext<UIContextType | undefined>(undefined);
export const UIStoreContext = createContext<ReturnType<typeof createUIScope> | undefined>(
  undefined,
);

function createUIScope() {
  const store = createStore<UIState>({
    settings: DEFAULT_SETTINGS,
    settingsSaveVersion: 0,
    sidebarTab: 'toc',
    sidebarWidth: loadSidebarWidth(),
    isSidebarOpen: true,
    isShelfSidebarOpen: false,
    isSettingsOpen: false,
    isHelpOpen: false,
    isFullscreen: false,
    isZenMode: false,
    isBossVeilOpen: false,
    isSkimMode: false,
    selection: null,
    searchFocusRequest: 0,
    isAnyModalOpen: false,
  });
  function set<K extends keyof UIState>(key: K, value: UIState[K]): void {
    store.setState(state => (Object.is(state[key], value) ? state : { ...state, [key]: value }));
  }
  const settings = createSettingsController(
    () => store.getState().settings,
    value => set('settings', value),
    () => set('settingsSaveVersion', (store.getState().settingsSaveVersion ?? 0) + 1),
  );
  const modals = new Map<string, { onEscape?: () => void }>();
  let activeViewport: ReaderViewportHandle | null = null;
  let sidebarBeforeZen = false;

  function setIsZenMode(enabled: boolean): void {
    store.setState(state => {
      if (state.isZenMode === enabled) return state;
      if (enabled) sidebarBeforeZen = state.isSidebarOpen;
      return { ...state, isZenMode: enabled, isSidebarOpen: !enabled && sidebarBeforeZen };
    });
  }

  function syncModals(): void {
    const topModalId = Array.from(modals.keys()).at(-1);
    store.setState(state =>
      state.topModalId === topModalId
        ? state
        : { ...state, topModalId, isAnyModalOpen: topModalId !== undefined },
    );
  }

  const actions: UIActions = {
    updateSettings: settings.updateSettings,
    resetSettings: settings.resetSettings,
    cycleTheme: settings.cycleTheme,
    setSidebarTab: tab => set('sidebarTab', tab),
    setSidebarWidth(width) {
      const next = clampSidebarWidth(width);
      set('sidebarWidth', next);
      try {
        window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(next));
      } catch (error) {
        if (import.meta.env.DEV) console.warn('无法保存侧边栏宽度', error);
      }
    },
    setIsSidebarOpen(open, onShelf = false) {
      const state = store.getState();
      const key = onShelf ? 'isShelfSidebarOpen' : 'isSidebarOpen';
      const next = typeof open === 'function' ? open(Boolean(state[key])) : open;
      if (next && state.isZenMode) {
        setIsZenMode(false);
      }
      set(key, next);
    },
    setIsSettingsOpen: open => set('isSettingsOpen', open),
    openSettings: (tab, target) =>
      store.setState(state => ({
        ...state,
        isSettingsOpen: true,
        settingsTarget: tab || target ? { tab, target } : undefined,
      })),
    clearSettingsTarget: () => set('settingsTarget', undefined),
    setIsHelpOpen: open => set('isHelpOpen', open),
    setIsFullscreen: full =>
      set('isFullscreen', typeof full === 'function' ? full(store.getState().isFullscreen) : full),
    toggleFullscreen() {
      if (!document.fullscreenElement) {
        void document.documentElement
          .requestFullscreen()
          .then(() => set('isFullscreen', true))
          .catch(() => set('isFullscreen', false));
      } else {
        void document
          .exitFullscreen()
          .then(() => set('isFullscreen', false))
          .catch(() => {});
      }
    },
    setIsZenMode,
    toggleZenMode: () => setIsZenMode(!store.getState().isZenMode),
    setIsBossVeilOpen: open =>
      set(
        'isBossVeilOpen',
        typeof open === 'function' ? open(store.getState().isBossVeilOpen) : open,
      ),
    toggleBossVeil: () => set('isBossVeilOpen', !store.getState().isBossVeilOpen),
    setIsSkimMode: enabled =>
      set(
        'isSkimMode',
        typeof enabled === 'function' ? enabled(store.getState().isSkimMode) : enabled,
      ),
    toggleSkimMode: () => set('isSkimMode', !store.getState().isSkimMode),
    setTextSelection: selection => set('selection', selection),
    requestSearchFocus: () => set('searchFocusRequest', store.getState().searchFocusRequest + 1),
    registerModal(id, onEscape) {
      const registration = { onEscape };
      modals.delete(id);
      modals.set(id, registration);
      syncModals();
      return () => {
        if (modals.get(id) !== registration) return;
        modals.delete(id);
        syncModals();
      };
    },
    isTopModal: id => id === store.getState().topModalId,
    registerViewport(handle) {
      activeViewport = handle;
      return () => {
        if (activeViewport === handle) activeViewport = null;
      };
    },
    getViewport: () => activeViewport,
    navigatePage(direction) {
      if (!activeViewport || activeViewport.readingMode !== 'paginated') return;
      if (direction === 'prev') activeViewport.goPrevPage();
      else activeViewport.goNextPage();
    },
  };

  const handleEscape = (event: KeyboardEvent) => {
    const { topModalId, isZenMode, isBossVeilOpen } = store.getState();
    if (
      isBossVeilOpen ||
      (!isZenMode && topModalId === undefined) ||
      event.key !== 'Escape' ||
      event.defaultPrevented
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (isZenMode) setIsZenMode(false);
    else if (topModalId !== undefined) modals.get(topModalId)?.onEscape?.();
  };

  return { store, actions, settings, handleEscape };
}

function applyTheme(theme: ThemeMode): void {
  const themeClasses: Record<ThemeMode, string> = {
    paper: 'theme-paper',
    sepia: 'theme-sepia',
    dark: 'theme-dark',
    forest: 'theme-forest',
    amber: 'theme-amber',
  };

  const isDarkMode = theme === 'dark' || theme === 'forest' || theme === 'amber';
  if (isDarkMode) {
    document.documentElement.classList.add('dark');
    document.body.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
    document.body.classList.remove('dark');
  }

  const allThemes = ['theme-paper', 'theme-sepia', 'theme-dark', 'theme-forest', 'theme-amber'];
  allThemes.forEach(t => document.body.classList.remove(t));
  document.body.classList.add(themeClasses[theme], 'antialiased');
}

function syncDesktopBackground(theme: ThemeMode): void {
  const api = window.electronAPI;
  if (api?.setWindowBackground) {
    const color = getComputedStyle(document.body).getPropertyValue(`--color-${theme}-bg`).trim();
    if (color)
      void api
        .setWindowBackground(color)
        .catch(error => console.warn('无法保存窗口主题背景', error));
  }
}

function UICompatibility({
  scope,
  children,
}: {
  scope: ReturnType<typeof createUIScope>;
  children: ReactNode;
}) {
  const state = useStoreSelector(scope.store, current => current);
  const value = useMemo<UIContextType>(
    () => ({
      ...state,
      ...scope.actions,
      textSelection: state.selection,
    }),
    [scope, state],
  );
  return <UIContext.Provider value={value}>{children}</UIContext.Provider>;
}

export function UIProvider({ children }: { children: ReactNode }): ReactNode {
  const scope = useProviderScope(createUIScope);
  useAmbientAudio(scope.store);

  useEffect(() => {
    const { store, settings, actions, handleEscape } = scope;
    const request = new AbortController();
    let settingsReady = false;
    let appearance = store.getState().settings;
    applyTheme(appearance.theme);
    void settings.load(request.signal).then(() => {
      if (request.signal.aborted) return;
      settingsReady = true;
      syncDesktopBackground(appearance.theme);
    });
    const unsubscribe = store.subscribe(() => {
      const next = store.getState().settings;
      if (next === appearance) return;
      const themeChanged = next.theme !== appearance.theme;
      if (themeChanged) {
        if (settingsReady) document.body.classList.add('transition-colors', 'duration-150');
        applyTheme(next.theme);
      }
      if (
        (themeChanged && next.m3eDynamicEnabled) ||
        next.m3eDynamicEnabled !== appearance.m3eDynamicEnabled ||
        next.m3eFollowCover !== appearance.m3eFollowCover ||
        next.m3eSeed !== appearance.m3eSeed
      ) {
        replayM3eTokens(next);
      }
      appearance = next;
      if (themeChanged && settingsReady) syncDesktopBackground(next.theme);
    });
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') settings.flush();
    };
    const handleFullscreenChange = () =>
      actions.setIsFullscreen(Boolean(document.fullscreenElement));
    let interceptingEscape = false;
    const syncModalListener = () => {
      const { isAnyModalOpen, isZenMode } = store.getState();
      const open = isAnyModalOpen || isZenMode;
      if (open === interceptingEscape) return;
      interceptingEscape = open;
      if (open) window.addEventListener('keydown', handleEscape, true);
      else window.removeEventListener('keydown', handleEscape, true);
    };
    syncModalListener();
    const unsubscribeModals = store.subscribe(syncModalListener);
    window.addEventListener('pagehide', settings.flush);
    window.addEventListener('beforeunload', settings.flush);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      request.abort();
      unsubscribe();
      unsubscribeModals();
      settings.flush();
      if (interceptingEscape) window.removeEventListener('keydown', handleEscape, true);
      window.removeEventListener('pagehide', settings.flush);
      window.removeEventListener('beforeunload', settings.flush);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, [scope]);

  return (
    <UIStoreContext.Provider value={scope}>
      <UICompatibility scope={scope}>{children}</UICompatibility>
    </UIStoreContext.Provider>
  );
}
