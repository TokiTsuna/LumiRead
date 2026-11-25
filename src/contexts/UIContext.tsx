import { useProviderScope } from '@/hooks/useProviderScope';
import { createContext, useEffect, useMemo, type ReactNode } from 'react';
import { createSettingsController } from '@/controllers/settingsController';
import { DEFAULT_SETTINGS } from '@/services/storage';
import { createStore, useStoreSelector } from '@/state/createStore';
import type { ReaderSettings, SidebarTab, TextSelectionData, ThemeMode } from '@/types/reader';
import { applyCodeTheme } from '@/utils/codeTheme';

export { nextThemeInCycle } from '@/controllers/settingsController';
export { isEqualSettings } from '@/schemas/reader';

export interface PageNavigator {
  goPrevPage: () => void;
  goNextPage: () => void;
}

export interface UIContextType {
  settings: ReaderSettings;
  updateSettings: (partial: Partial<ReaderSettings>) => void;
  resetSettings: () => void;
  cycleTheme: () => void;
  sidebarTab: SidebarTab;
  setSidebarTab: (tab: SidebarTab) => void;
  isSidebarOpen: boolean;
  setIsSidebarOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  isSettingsOpen: boolean;
  setIsSettingsOpen: (open: boolean) => void;
  isHelpOpen: boolean;
  setIsHelpOpen: (open: boolean) => void;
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
  registerModal: (id: string, onEscape?: () => void) => () => void;
  isTopModal: (id: string) => boolean;
  isAnyModalOpen: boolean;
  /** 活跃 Viewer 注册分页动作，退出分页或卸载时注销。 */
  registerPageNavigator: (navigator: PageNavigator) => () => void;
  navigatePage: (direction: 'prev' | 'next') => void;
}

export type UIState = Pick<
  UIContextType,
  | 'settings'
  | 'sidebarTab'
  | 'isSidebarOpen'
  | 'isSettingsOpen'
  | 'isHelpOpen'
  | 'isFullscreen'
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
    sidebarTab: 'toc',
    isSidebarOpen: true,
    isSettingsOpen: false,
    isHelpOpen: false,
    isFullscreen: false,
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
  );
  const modals = new Map<string, { onEscape?: () => void }>();
  let pageNavigator: PageNavigator | undefined;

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
    setIsSidebarOpen: open =>
      set(
        'isSidebarOpen',
        typeof open === 'function' ? open(store.getState().isSidebarOpen) : open,
      ),
    setIsSettingsOpen: open => set('isSettingsOpen', open),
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
    registerPageNavigator(navigator) {
      const registration = { ...navigator };
      pageNavigator = registration;
      return () => {
        if (pageNavigator === registration) pageNavigator = undefined;
      };
    },
    navigatePage(direction) {
      if (direction === 'prev') pageNavigator?.goPrevPage();
      else pageNavigator?.goNextPage();
    },
  };

  const handleEscape = (event: KeyboardEvent) => {
    const topModalId = store.getState().topModalId;
    if (topModalId === undefined || event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) modals.get(topModalId)?.onEscape?.();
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
  document.body.classList.add(
    themeClasses[theme],
    'antialiased',
    'transition-colors',
    'duration-150',
  );

  // 代码高亮样式表随主题切换（浅色→github，暗色→github-dark）。
  applyCodeTheme(theme);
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

  useEffect(() => {
    const request = new AbortController();
    void scope.settings.load(request.signal);
    return () => request.abort();
  }, [scope]);

  useEffect(() => {
    const { store, settings, actions, handleEscape } = scope;
    let theme = store.getState().settings.theme;
    applyTheme(theme);
    const unsubscribe = store.subscribe(() => {
      const next = store.getState().settings.theme;
      if (next === theme) return;
      theme = next;
      applyTheme(next);
    });
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') settings.flush();
    };
    const handleFullscreenChange = () =>
      actions.setIsFullscreen(Boolean(document.fullscreenElement));
    let interceptingEscape = false;
    const syncModalListener = () => {
      const open = store.getState().isAnyModalOpen;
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
