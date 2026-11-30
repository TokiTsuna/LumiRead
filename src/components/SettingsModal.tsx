import { lazy, Suspense, useEffect, useId, useRef, useState, type ComponentType } from 'react';
import {
  Check,
  ChevronDown,
  Database,
  Keyboard,
  Palette,
  RotateCcw,
  ScanLine,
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
import { cn, m3eButton, m3eIconButton } from '@/components/ui/m3e';
import { useSettingsReset } from '@/hooks/useSettingsReset';
import { useOptionalUIActions, useUISelector } from '@/hooks/useUI';
import { DEFAULT_SETTINGS } from '@/services/storage';
import type { ReaderSettings } from '@/types/reader';
import { handleTabListKeyDown } from '@/utils/tabNavigation';

interface SettingsModalProps {
  isOpen?: boolean;
  onClose?: () => void;
  settings?: ReaderSettings;
  onUpdateSettings?: (settings: Partial<ReaderSettings>) => void;
  onResetSettings?: () => void;
}

type TabType = 'appearance' | 'typography' | 'speech' | 'focus' | 'shortcuts' | 'data';

interface TabConfig {
  id: TabType;
  label: string;
  Icon: ComponentType<{ className?: string }>;
}

const SETTINGS_TABS: TabConfig[] = [
  { id: 'typography', label: '排版与版式', Icon: Type },
  { id: 'appearance', label: '外观与主题', Icon: Palette },
  { id: 'speech', label: '语音与朗读', Icon: Volume2 },
  { id: 'focus', label: '专注阅读', Icon: ScanLine },
  { id: 'shortcuts', label: '快捷键指南', Icon: Keyboard },
  { id: 'data', label: '数据与备份', Icon: Database },
];

const NOOP_UPDATE_SETTINGS = (): void => {};
const SettingsAppearanceTab = lazy(() =>
  import('@/components/settings/SettingsAppearanceTab').then(module => ({
    default: module.SettingsAppearanceTab,
  })),
);

export function SettingsModal(props: SettingsModalProps) {
  const ui = useOptionalUIActions();
  const contextOpen = useUISelector(state => state.isSettingsOpen, undefined, false);
  const isOpen = props.isOpen ?? contextOpen;
  const contextSettings = useUISelector(state => state.settings, undefined, DEFAULT_SETTINGS);
  const onClose = props.onClose ?? (() => ui?.setIsSettingsOpen(false));
  const settings = props.settings ?? contextSettings;
  const onUpdateSettings = props.onUpdateSettings ?? ui?.updateSettings ?? NOOP_UPDATE_SETTINGS;
  const onResetSettings = props.onResetSettings ?? ui?.resetSettings;

  const [activeTab, setActiveTab] = useState<TabType>('typography');
  const [restoring, setRestoring] = useState(false);
  const [showResetDialog, setShowResetDialog] = useState(false);
  const [resetVersion, setResetVersion] = useState(0);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [tabOrientation, setTabOrientation] = useState<'horizontal' | 'vertical'>('horizontal');
  const { resetToast, handleReset } = useSettingsReset(onResetSettings);

  const titleId = useId();
  const previewId = useId();
  const resetTitleId = useId();
  const resetDescriptionId = useId();
  const layoutRef = useRef<HTMLDivElement>(null);
  const cancelResetRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const layout = layoutRef.current;
    if (!isOpen || !layout || typeof ResizeObserver === 'undefined') return;
    // Read the container query result so the visual and keyboard orientations stay in sync.
    const observer = new ResizeObserver(() => {
      const orientation = getComputedStyle(layout).getPropertyValue('--settings-tab-orientation');
      setTabOrientation(orientation.trim() === 'vertical' ? 'vertical' : 'horizontal');
    });
    observer.observe(layout);
    return () => observer.disconnect();
  }, [isOpen]);

  function closeSettings(): void {
    if (!restoring) onClose();
  }

  function confirmReset(): void {
    handleReset();
    setShowResetDialog(false);
    setResetVersion(version => version + 1);
  }

  function resetDialogView(): void {
    setActiveTab('typography');
    setPreviewExpanded(false);
    setShowResetDialog(false);
  }

  const hasPreview = activeTab === 'typography' || activeTab === 'appearance';

  return (
    <>
      <ModalShell
        modalId="settings"
        isOpen={isOpen}
        onClose={closeSettings}
        onExited={resetDialogView}
        titleId={titleId}
        overlayClassName="p-3 sm:p-6 backdrop-blur-sm"
        panelClassName="flex h-full max-h-[760px] w-full max-w-[1100px] flex-col overflow-hidden border-0 text-m3e-on-surface ring-1 ring-inset ring-m3e-outline-variant/80 [container-name:reader-settings] [container-type:inline-size]"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-m3e-outline-variant/60 bg-m3e-container-low px-4 py-2.5 sm:px-5">
          <div className="flex items-center gap-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-m3e-sm bg-m3e-primary-container text-m3e-on-primary-container">
              <Sliders aria-hidden="true" className="size-4" />
            </span>
            <h2 id={titleId} className="text-base font-semibold">
              阅读器设置
            </h2>
          </div>
          <button
            type="button"
            onClick={closeSettings}
            disabled={restoring}
            className={m3eIconButton({ variant: 'standard', size: 'sm' })}
            title="关闭（Esc）"
            aria-label="关闭设置"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>

        <div ref={layoutRef} className="settings-layout flex min-h-0 flex-1 flex-col">
          <div
            role="tablist"
            aria-label="设置分类"
            aria-orientation={tabOrientation}
            onKeyDown={handleTabListKeyDown}
            className="settings-tabs grid shrink-0 grid-cols-3 gap-1 border-b border-m3e-outline-variant/60 bg-m3e-container-low p-2 sm:px-3"
          >
            {SETTINGS_TABS.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`${titleId}-tab-${id}`}
                aria-controls={`${titleId}-panel-${id}`}
                aria-selected={activeTab === id}
                tabIndex={activeTab === id ? 0 : -1}
                disabled={restoring}
                onClick={() => setActiveTab(id)}
                className={cn(
                  'settings-tab flex min-w-0 items-center justify-center gap-2 px-2 py-2 text-xs transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-m3e-primary enabled:cursor-pointer',
                  activeTab === id
                    ? 'rounded-full bg-m3e-primary-container font-semibold text-m3e-on-primary-container'
                    : 'rounded-m3e-sm font-medium text-m3e-on-surface-variant hover:bg-m3e-state-hover hover:text-m3e-on-surface',
                )}
              >
                <Icon aria-hidden="true" className="settings-tab-icon hidden size-4 shrink-0" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {SETTINGS_TABS.map(({ id, label }) => {
            const isActive = id === activeTab;
            return (
              <div
                key={id}
                role="tabpanel"
                id={`${titleId}-panel-${id}`}
                aria-labelledby={`${titleId}-tab-${id}`}
                hidden={!isActive}
                tabIndex={isActive ? 0 : undefined}
                className={cn(
                  'min-h-0 min-w-0 flex-1 overflow-y-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-m3e-primary',
                  isActive && hasPreview && 'settings-panel-with-preview',
                )}
              >
                {isActive ? (
                  <>
                    <div className="settings-panel-heading flex flex-wrap items-center justify-between gap-2 px-4 pb-2 pt-4 sm:px-5">
                      <h3 className="text-lg font-semibold tracking-tight">{label}</h3>
                      {hasPreview ? (
                        <button
                          type="button"
                          aria-expanded={previewExpanded}
                          aria-controls={previewId}
                          onClick={() => setPreviewExpanded(expanded => !expanded)}
                          className={m3eButton({
                            variant: 'tonal',
                            size: 'sm',
                            className: 'settings-preview-toggle',
                          })}
                        >
                          {previewExpanded ? '收起预览' : '预览'}
                          <ChevronDown
                            aria-hidden="true"
                            className={cn('size-3.5', previewExpanded && 'rotate-180')}
                          />
                        </button>
                      ) : null}
                    </div>
                    {hasPreview ? (
                      <SettingsPreview
                        id={previewId}
                        expanded={previewExpanded}
                        settings={settings}
                      />
                    ) : null}
                    <div className="settings-fields min-h-0 min-w-0 px-4 pb-5 pt-1 text-sm sm:px-5">
                      {id === 'typography' ? (
                        <SettingsTypographyTab
                          key={resetVersion}
                          settings={settings}
                          onUpdateSettings={onUpdateSettings}
                        />
                      ) : null}
                      {id === 'appearance' ? (
                        <Suspense fallback={<p role="status">正在加载外观设置…</p>}>
                          <SettingsAppearanceTab
                            settings={settings}
                            onUpdateSettings={onUpdateSettings}
                          />
                        </Suspense>
                      ) : null}
                      {id === 'speech' ? (
                        <SettingsSpeechTab
                          settings={settings}
                          onUpdateSettings={onUpdateSettings}
                          isOpen={isOpen}
                        />
                      ) : null}
                      {id === 'focus' ? (
                        <SettingsFocusTab settings={settings} onUpdateSettings={onUpdateSettings} />
                      ) : null}
                      {id === 'shortcuts' ? <SettingsShortcutsTab /> : null}
                      {id === 'data' ? (
                        <SettingsDataTab restoring={restoring} setRestoring={setRestoring} />
                      ) : null}
                    </div>
                  </>
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-m3e-outline-variant/60 bg-m3e-container-low px-4 py-2.5 sm:px-5">
          <button
            type="button"
            onClick={() => setShowResetDialog(true)}
            disabled={restoring}
            className={m3eButton({
              variant: 'text',
              size: 'sm',
              className: 'px-2 text-m3e-on-surface-variant',
            })}
          >
            <RotateCcw aria-hidden="true" className="size-3.5" />
            恢复默认设置
          </button>
          <p role="status" className="settings-footer-status text-xs text-m3e-on-surface-variant">
            {resetToast ? '已恢复默认设置' : '更改即时生效'}
          </p>
          <button
            type="button"
            onClick={closeSettings}
            disabled={restoring}
            className={m3eButton({ variant: 'filled', size: 'sm' })}
          >
            <Check aria-hidden="true" className="size-3.5" />
            完成
          </button>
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
            onClick={confirmReset}
            className={m3eButton({ tone: 'danger', size: 'sm' })}
          >
            恢复默认
          </button>
        </div>
      </ModalShell>
    </>
  );
}
