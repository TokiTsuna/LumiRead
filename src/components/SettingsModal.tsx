import {
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
} from 'react';
import {
  Check,
  ChevronDown,
  Database,
  Keyboard,
  Palette,
  RotateCcw,
  ScanLine,
  Search,
  RefreshCw,
  Sliders,
  Type,
  Volume2,
  X,
} from 'lucide-react';
import { ModalShell } from '@/components/ModalShell';
import { SettingsDataTab } from '@/components/settings/SettingsDataTab';
import { SettingsFocusTab } from '@/components/settings/SettingsFocusTab';
import { SettingsPreview } from '@/components/settings/SettingsPreview';
import { SettingsShortcutsTab } from '@/components/settings/SettingsShortcutsTab';
import { SettingsSpeechTab } from '@/components/settings/SettingsSpeechTab';
import { SettingsTypographyTab } from '@/components/settings/SettingsTypographyTab';
import {
  getSettingsTabDefaults,
  canShowUpdateSettings,
  searchSettings,
  type SettingsTab,
} from '@/components/settings/settingsCatalog';
import { cn, m3eButton, m3eIconButton } from '@/components/ui/m3e';
import { useSettingsReset } from '@/hooks/useSettingsReset';
import { useOptionalUIActions, useUISelector } from '@/hooks/useUI';
import { useUpdateSelector } from '@/hooks/useUpdate';
import { isEqualSettings } from '@/schemas/reader';
import { DEFAULT_SETTINGS } from '@/services/storage';
import type { ReaderSettings } from '@/types/reader';
import { handleTabListKeyDown } from '@/utils/tabNavigation';
import './settings/settingsWorkbench.css';

interface SettingsModalProps {
  isOpen?: boolean;
  onClose?: () => void;
  settings?: ReaderSettings;
  onUpdateSettings?: (settings: Partial<ReaderSettings>) => void;
  onResetSettings?: () => void;
}

interface TabConfig {
  id: SettingsTab;
  label: string;
  description: string;
  Icon: ComponentType<{ className?: string }>;
}

const SETTINGS_TABS: TabConfig[] = [
  {
    id: 'typography',
    label: '排版与版式',
    description: '自定义字体、字号、版面网格与长文净化规则',
    Icon: Type,
  },
  {
    id: 'appearance',
    label: '外观与主题',
    description: '选择纸张色调、动态强调色与扩展渲染样式',
    Icon: Palette,
  },
  {
    id: 'speech',
    label: '语音与朗读',
    description: '配置系统发音人、语速和音调，并试听效果',
    Icon: Volume2,
  },
  {
    id: 'focus',
    label: '专注阅读',
    description: '使用阅读标尺、仿生强调与环境音景辅助阅读',
    Icon: ScanLine,
  },
  {
    id: 'shortcuts',
    label: '快捷键指南',
    description: '常用全局键盘快捷键速查与软件版本信息',
    Icon: Keyboard,
  },
  {
    id: 'data',
    label: '数据与备份',
    description: '管理本地离线存储空间，导出或还原全库阅读数据',
    Icon: Database,
  },
  {
    id: 'extensions',
    label: '扩展与联网',
    description: '管理插件、联网授权与外连审计',
    Icon: Sliders,
  },
  {
    id: 'updates',
    label: '软件更新',
    description: '检查版本、选择更新通道并管理网络访问',
    Icon: RefreshCw,
  },
];

const WEB_SETTINGS_TABS = SETTINGS_TABS.filter(tab => tab.id !== 'updates');

const SettingsAppearanceTab = lazy(() =>
  import('@/components/settings/SettingsAppearanceTab').then(module => ({
    default: module.SettingsAppearanceTab,
  })),
);
const SettingsUpdatesTab = lazy(() =>
  import('@/components/settings/SettingsUpdatesTab').then(module => ({
    default: module.SettingsUpdatesTab,
  })),
);
const SettingsExtensionsTab = lazy(() =>
  import('@/components/settings/SettingsExtensionsTab').then(module => ({
    default: module.SettingsExtensionsTab,
  })),
);

export function SettingsModal(props: SettingsModalProps) {
  const ui = useOptionalUIActions();
  const contextOpen = useUISelector(state => state.isSettingsOpen, undefined, false);
  const contextSettings = useUISelector(state => state.settings, undefined, DEFAULT_SETTINGS);
  const saveVersion = useUISelector(state => state.settingsSaveVersion ?? 0, undefined, 0);
  const settingsTarget = useUISelector(state => state.settingsTarget ?? null, undefined, null);
  const updateLocked = useUpdateSelector(
    state => state.status === 'installing' || state.status === 'extracting',
  );
  const showUpdates = canShowUpdateSettings();
  const tabs = showUpdates ? SETTINGS_TABS : WEB_SETTINGS_TABS;
  const isOpen = props.isOpen ?? contextOpen;
  const settings = props.settings ?? contextSettings;
  const onClose = props.onClose ?? (() => ui?.setIsSettingsOpen(false));
  const onResetSettings = props.onResetSettings ?? ui?.resetSettings;
  const canUpdate = props.onUpdateSettings || ui?.updateSettings;

  const [activeTab, setActiveTab] = useState<SettingsTab>('typography');
  const [restoringData, setRestoring] = useState(false);
  const restoring = restoringData || updateLocked;
  const [showResetDialog, setShowResetDialog] = useState(false);
  const [resetVersion, setResetVersion] = useState(0);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [orientation, setOrientation] = useState<'horizontal' | 'vertical'>('horizontal');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [destination, setDestination] = useState<{ target: string }>();
  const [saved, setSaved] = useState(false);
  const { resetToast, handleReset } = useSettingsReset(onResetSettings);
  const titleId = useId();
  const previewId = useId();
  const resetTitleId = useId();
  const resetDescriptionId = useId();
  const layoutRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const cancelResetRef = useRef<HTMLButtonElement>(null);
  const requestedSave = useRef<number | null>(null);
  const restoreTabFocus = useRef(false);

  useEffect(() => {
    if (!isOpen || !settingsTarget) return;
    const timer = setTimeout(() => {
      const requested = settingsTarget.tab;
      if (requested && (requested !== 'updates' || showUpdates)) setActiveTab(requested);
      setDestination(
        (requested === 'updates' && !showUpdates) || !settingsTarget.target
          ? undefined
          : { target: settingsTarget.target },
      );
      setQuery('');
      setSearchOpen(false);
      ui?.clearSettingsTarget?.();
    }, 0);
    return () => clearTimeout(timer);
  }, [isOpen, settingsTarget, showUpdates, ui]);

  useEffect(() => {
    const layout = layoutRef.current;
    if (!isOpen || !layout || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const value = getComputedStyle(layout).getPropertyValue('--settings-tab-orientation');
      setOrientation(value.trim() === 'vertical' ? 'vertical' : 'horizontal');
    });
    observer.observe(layout);
    return () => observer.disconnect();
  }, [isOpen]);

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
    if (restoreTabFocus.current && !query && !searchOpen) {
      restoreTabFocus.current = false;
      layoutRef.current
        ?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
        ?.focus();
    }
  }, [searchOpen, query]);

  useEffect(() => {
    if (!isOpen || requestedSave.current === null || saveVersion === requestedSave.current) return;
    requestedSave.current = null;
    const show = setTimeout(() => setSaved(true), 0);
    return () => clearTimeout(show);
  }, [isOpen, saveVersion]);

  useEffect(() => {
    if (!saved) return;
    const hide = setTimeout(() => setSaved(false), 1500);
    return () => clearTimeout(hide);
  }, [saved]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!destination || !panel || !isOpen) return;
    let highlighted: HTMLElement | undefined;
    let timer: ReturnType<typeof setTimeout>;
    function reveal(): boolean {
      const candidates = panel?.querySelectorAll<HTMLElement>(
        '[data-setting], [data-setting-key], [data-setting-fallback]',
      );
      const row =
        Array.from(candidates ?? []).find(
          item =>
            item.dataset.setting === destination?.target ||
            item.dataset.settingKey === destination?.target,
        ) ??
        Array.from(candidates ?? []).find(item =>
          item.dataset.settingFallback?.split(' ').includes(destination?.target ?? ''),
        );
      if (!row) return false;
      row.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      row.dataset.settingHighlight = '';
      const control = row.matches('button:not(:disabled)')
        ? row
        : (row.querySelector<HTMLElement>(
            'input:not([hidden], :disabled), select:not(:disabled), [role="switch"]:not(:disabled)',
          ) ?? row.querySelector<HTMLButtonElement>('button:not(:disabled)'));
      if (!control) row.tabIndex = -1;
      (control ?? row).focus({ preventScroll: true });
      highlighted = row;
      timer = setTimeout(() => delete row.dataset.settingHighlight, 1200);
      return true;
    }
    // The appearance panel retains its lazy boundary.
    const observer = reveal()
      ? undefined
      : new MutationObserver(() => {
          if (reveal()) observer?.disconnect();
        });
    observer?.observe(panel, { childList: true, subtree: true });
    return () => {
      observer?.disconnect();
      clearTimeout(timer);
      if (highlighted) delete highlighted.dataset.settingHighlight;
    };
  }, [destination, isOpen]);

  function updateSettings(patch: Partial<ReaderSettings>): void {
    if (!canUpdate) return;
    if (!props.onUpdateSettings && ui && !isEqualSettings(settings, { ...settings, ...patch })) {
      requestedSave.current = saveVersion;
      setSaved(false);
    }
    canUpdate(patch);
  }

  function closeSettings(): void {
    if (!restoring) onClose();
  }

  function escapeSettings(): void {
    if (query || searchOpen) {
      restoreTabFocus.current = true;
      setQuery('');
      setSearchOpen(false);
    } else {
      closeSettings();
    }
  }

  function focusSearch(): void {
    if (searchOpen) searchRef.current?.focus();
    else setSearchOpen(true);
  }

  function onWorkbenchKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.defaultPrevented || event.nativeEvent.isComposing || restoring) return;
    const editable =
      event.target instanceof HTMLElement &&
      (event.target.matches('input, textarea, select') || event.target.isContentEditable);
    if (
      ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f') ||
      (event.key === '/' && !editable && !event.altKey && !event.ctrlKey && !event.metaKey)
    ) {
      event.preventDefault();
      event.stopPropagation();
      focusSearch();
    }
  }

  function selectTab(tab: SettingsTab): void {
    setActiveTab(tab);
    setDestination(undefined);
  }

  function resetDialogView(): void {
    selectTab('typography');
    ui?.clearSettingsTarget?.();
    setPreviewExpanded(false);
    setShowResetDialog(false);
    setSearchOpen(false);
    setQuery('');
    setSaved(false);
    requestedSave.current = null;
  }

  const tabDefaults = getSettingsTabDefaults(activeTab, settings);
  const hasPreview =
    activeTab !== 'shortcuts' &&
    activeTab !== 'data' &&
    activeTab !== 'extensions' &&
    activeTab !== 'updates';
  const hasQuery = query.trim().length > 0;
  const results = searchSettings(query, showUpdates);
  const active = tabs.find(tab => tab.id === activeTab);
  const previewTitle =
    activeTab === 'typography'
      ? '实时排印预览'
      : activeTab === 'appearance'
        ? '实时外观预览'
        : activeTab === 'speech'
          ? '实时试听台'
          : '实时专注预览';

  return (
    <>
      <ModalShell
        modalId="settings"
        isOpen={isOpen}
        onClose={closeSettings}
        onEscape={escapeSettings}
        onExited={resetDialogView}
        titleId={titleId}
        overlayClassName="p-3 sm:p-6 backdrop-blur-sm"
        panelClassName="workbench-shell flex h-full max-h-[740px] w-full max-w-[1060px] flex-col overflow-hidden text-m3e-on-surface [container-name:settings-workbench] [container-type:inline-size]"
      >
        <div
          ref={layoutRef}
          onKeyDown={onWorkbenchKeyDown}
          className="workbench-layout flex min-h-0 flex-1 flex-col"
        >
          <aside className="workbench-rail flex min-w-0 shrink-0 flex-col gap-2 p-3">
            <div className="workbench-brand flex items-center gap-2.5 px-1">
              <span className="grid size-8 shrink-0 place-items-center rounded-m3e-sm bg-m3e-primary-container text-m3e-on-primary-container">
                <Sliders aria-hidden="true" className="size-4" />
              </span>
              <h2 id={titleId} className="text-sm font-semibold">
                阅读器设置
              </h2>
              <button
                type="button"
                aria-label="打开设置搜索"
                onClick={focusSearch}
                disabled={restoring}
                className={m3eIconButton({
                  variant: 'standard',
                  size: 'sm',
                  className: 'workbench-search-trigger ml-auto',
                })}
              >
                <Search aria-hidden="true" className="size-4" />
              </button>
            </div>
            <div className={cn('workbench-search relative', searchOpen && 'workbench-search-open')}>
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-2.5 size-4 text-m3e-on-surface-variant"
              />
              <input
                ref={searchRef}
                type="search"
                aria-label="搜索设置"
                title="搜索设置（Ctrl/⌘ + F）"
                placeholder="搜索设置…"
                value={query}
                disabled={restoring}
                onChange={event => setQuery(event.currentTarget.value)}
                onKeyDown={event => {
                  if (
                    (event.key === 'ArrowDown' || event.key === 'Enter') &&
                    results.length &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    const first =
                      layoutRef.current?.querySelector<HTMLButtonElement>('[data-settings-result]');
                    if (event.key === 'Enter') first?.click();
                    else first?.focus();
                  }
                }}
                className="h-9 w-full min-w-0 rounded-full border border-m3e-outline-variant bg-m3e-container-lowest pl-9 pr-3 text-sm placeholder:text-m3e-on-surface-variant focus-visible:outline-2 focus-visible:outline-m3e-primary"
              />
            </div>
            <div className="workbench-navigation min-h-0">
              <div
                role="tablist"
                aria-label="设置分类"
                aria-orientation={orientation}
                hidden={hasQuery}
                onKeyDown={handleTabListKeyDown}
                className="workbench-tabs"
              >
                {tabs.map(({ id, label, Icon }) => (
                  <Fragment key={id}>
                    {id === 'typography' || id === 'shortcuts' ? (
                      <span
                        aria-hidden="true"
                        className="workbench-nav-heading px-3 text-[11px] font-semibold tracking-wide text-m3e-on-surface-variant"
                      >
                        {id === 'typography' ? '阅读体验' : '工具与数据'}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      role="tab"
                      id={`${titleId}-tab-${id}`}
                      aria-controls={`${titleId}-panel-${id}`}
                      aria-selected={activeTab === id}
                      tabIndex={activeTab === id ? 0 : -1}
                      disabled={restoring}
                      onClick={() => selectTab(id)}
                      className={cn(
                        'workbench-tab flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-full px-3 py-2.5 text-left text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-m3e-primary enabled:cursor-pointer',
                        activeTab === id
                          ? 'bg-m3e-primary-container font-semibold text-m3e-on-primary-container'
                          : 'text-m3e-on-surface-variant hover:bg-m3e-state-hover hover:text-m3e-on-surface',
                      )}
                    >
                      <Icon aria-hidden="true" className="size-4 shrink-0" />
                      {label}
                    </button>
                  </Fragment>
                ))}
              </div>
              {hasQuery ? (
                <ul
                  aria-label="设置搜索结果"
                  className="workbench-results space-y-1 overflow-y-auto"
                >
                  {results.length ? (
                    results.map(result => (
                      <li key={result.target}>
                        <button
                          type="button"
                          data-settings-result=""
                          disabled={restoring}
                          className={m3eButton({
                            variant: 'text',
                            size: 'sm',
                            className:
                              'h-auto w-full flex-col items-start gap-0 whitespace-normal rounded-m3e-sm px-3 py-2 text-left text-m3e-on-surface',
                          })}
                          onClick={() => {
                            setActiveTab(result.tab);
                            setDestination({ target: result.target });
                            if (result.target === 'speechPreview') setPreviewExpanded(true);
                            setQuery('');
                            setSearchOpen(false);
                          }}
                        >
                          {result.label}
                          <span className="text-xs font-normal text-m3e-on-surface-variant">
                            {tabs.find(tab => tab.id === result.tab)?.label}
                          </span>
                        </button>
                      </li>
                    ))
                  ) : (
                    <li role="status" className="px-3 py-2 text-xs text-m3e-on-surface-variant">
                      未找到匹配项
                    </li>
                  )}
                </ul>
              ) : null}
            </div>
            {onResetSettings ? (
              <button
                type="button"
                onClick={() => setShowResetDialog(true)}
                disabled={restoring}
                aria-label="恢复默认设置"
                title="恢复默认设置"
                className={m3eButton({
                  variant: 'text',
                  size: 'sm',
                  className: 'workbench-reset px-2 text-m3e-on-surface-variant',
                })}
              >
                <RotateCcw aria-hidden="true" className="size-4" />
                <span className="workbench-reset-label">恢复默认设置</span>
              </button>
            ) : null}
          </aside>
          <main className="workbench-main flex min-h-0 min-w-0 flex-1 flex-col">
            <header className="workbench-header flex shrink-0 flex-wrap items-start justify-between gap-x-3 gap-y-1 border-b border-m3e-outline-variant/60 px-4 py-3 sm:px-5">
              <div className="min-w-0">
                <h3 className="text-lg font-semibold tracking-tight">{active?.label}</h3>
                <p className="text-xs leading-relaxed text-m3e-on-surface-variant">
                  {active?.description}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  role="status"
                  className={cn(
                    'text-xs',
                    (resetToast || saved) &&
                      'inline-flex items-center gap-1 rounded-full bg-m3e-tertiary-container px-2 py-1 text-m3e-on-tertiary-container',
                  )}
                >
                  {resetToast || saved ? <Check aria-hidden="true" className="size-3" /> : null}
                  {resetToast ? '已恢复默认设置' : saved ? '已自动保存' : ''}
                </span>
                {canUpdate && Object.keys(tabDefaults).length > 0 ? (
                  <button
                    type="button"
                    disabled={restoring}
                    onClick={() => {
                      panelRef.current?.focus({ preventScroll: true });
                      updateSettings(tabDefaults);
                      setResetVersion(version => version + 1);
                    }}
                    className={m3eButton({
                      variant: 'text',
                      size: 'sm',
                      className: 'px-2 text-m3e-on-surface-variant',
                    })}
                  >
                    <RotateCcw aria-hidden="true" className="size-3.5" />
                    重置本页
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={closeSettings}
                  disabled={restoring}
                  className={m3eIconButton({
                    variant: 'standard',
                    size: 'sm',
                    className: 'workbench-close',
                  })}
                  title="关闭（Esc）"
                  aria-label="关闭设置"
                >
                  <X aria-hidden="true" className="size-4" />
                </button>
              </div>
            </header>
            {tabs.map(({ id }) => {
              const isActive = id === activeTab;
              return (
                <div
                  key={id}
                  ref={isActive ? panelRef : undefined}
                  role="tabpanel"
                  id={`${titleId}-panel-${id}`}
                  aria-labelledby={`${titleId}-tab-${id}`}
                  hidden={!isActive}
                  tabIndex={isActive ? 0 : undefined}
                  className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-m3e-primary"
                >
                  {isActive ? (
                    <div
                      className={cn(
                        'workbench-content p-4 text-sm sm:p-5',
                        hasPreview ? 'workbench-reading' : 'mx-auto max-w-[760px]',
                      )}
                    >
                      {hasPreview ? (
                        <button
                          type="button"
                          aria-expanded={previewExpanded}
                          aria-controls={previewId}
                          onClick={() => setPreviewExpanded(expanded => !expanded)}
                          className={m3eButton({
                            variant: 'tonal',
                            size: 'sm',
                            className: 'workbench-preview-toggle w-full justify-between px-3',
                          })}
                        >
                          {previewExpanded ? '收起预览' : previewTitle}
                          <ChevronDown
                            aria-hidden="true"
                            className={cn('size-4', previewExpanded && 'rotate-180')}
                          />
                        </button>
                      ) : null}
                      {id === 'speech' ? (
                        <SettingsSpeechTab
                          settings={settings}
                          onUpdateSettings={updateSettings}
                          isOpen={isOpen}
                          previewId={previewId}
                          previewExpanded={previewExpanded}
                        />
                      ) : (
                        <>
                          {id === 'typography' || id === 'appearance' || id === 'focus' ? (
                            <div
                              id={previewId}
                              className={cn(
                                'workbench-preview',
                                !previewExpanded && 'workbench-preview-collapsed',
                              )}
                            >
                              <SettingsPreview mode={id} settings={settings} />
                            </div>
                          ) : null}
                          <div className="workbench-fields min-w-0">
                            {id === 'typography' ? (
                              <SettingsTypographyTab
                                key={resetVersion}
                                settings={settings}
                                onUpdateSettings={updateSettings}
                                searchTarget={destination}
                              />
                            ) : null}
                            {id === 'appearance' ? (
                              <Suspense fallback={<p role="status">正在加载外观设置…</p>}>
                                <SettingsAppearanceTab
                                  settings={settings}
                                  onUpdateSettings={updateSettings}
                                />
                              </Suspense>
                            ) : null}
                            {id === 'focus' ? (
                              <SettingsFocusTab
                                settings={settings}
                                onUpdateSettings={updateSettings}
                              />
                            ) : null}
                            {id === 'shortcuts' ? (
                              <SettingsShortcutsTab
                                searchTarget={destination}
                                onOpenUpdates={showUpdates ? () => selectTab('updates') : undefined}
                              />
                            ) : null}
                            {id === 'data' ? (
                              <SettingsDataTab restoring={restoring} setRestoring={setRestoring} />
                            ) : null}
                            {id === 'extensions' && isOpen ? (
                              <Suspense fallback={<p role="status">正在加载扩展设置…</p>}>
                                <SettingsExtensionsTab
                                  onOpenBackup={() => {
                                    setActiveTab('data');
                                    setDestination({ target: 'exportBackup' });
                                  }}
                                />
                              </Suspense>
                            ) : null}
                            {id === 'updates' && isOpen ? (
                              <Suspense fallback={<p role="status">正在加载软件更新…</p>}>
                                <SettingsUpdatesTab />
                              </Suspense>
                            ) : null}
                          </div>
                        </>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </main>
        </div>
      </ModalShell>
      <ModalShell
        modalId="settings-reset"
        isOpen={isOpen && showResetDialog}
        onClose={() => setShowResetDialog(false)}
        exitMs={0}
        titleId={resetTitleId}
        descriptionId={resetDescriptionId}
        initialFocusRef={cancelResetRef}
        confirmDialog
        panelClassName="w-full max-w-sm space-y-4 p-5 text-m3e-on-surface"
      >
        <h2 id={resetTitleId} className="text-base font-semibold">
          恢复默认设置？
        </h2>
        <p id={resetDescriptionId} className="text-sm text-m3e-on-surface-variant">
          所有阅读器设置将恢复为默认值，自定义文本清洗规则也会清空。
        </p>
        <div className="flex justify-end gap-2">
          <button
            ref={cancelResetRef}
            type="button"
            onClick={() => setShowResetDialog(false)}
            className={m3eButton({ variant: 'tonal', size: 'sm' })}
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => {
              handleReset();
              setSaved(false);
              requestedSave.current = null;
              setShowResetDialog(false);
              setResetVersion(version => version + 1);
            }}
            className={m3eButton({ tone: 'danger', size: 'sm' })}
          >
            恢复默认
          </button>
        </div>
      </ModalShell>
    </>
  );
}
