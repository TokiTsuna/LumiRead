import React, { lazy, Suspense, useId, useState } from 'react';
import {
  X,
  Sliders,
  Palette,
  Type,
  Volume2,
  Keyboard,
  RotateCcw,
  Check,
  Sparkles,
  Database,
  ScanLine,
} from 'lucide-react';
import { ReaderSettings, THEME_CONFIGS } from '../types/reader';
import { getFontFamilyClass } from '../utils/typography';
import { DEFAULT_SETTINGS } from '../services/storage';
import { useOptionalUIActions, useUISelector } from '@/hooks/useUI';
import { cn, m3eButton, m3eIconButton } from '@/components/ui/m3e';
import { useScriptConverter } from '@/hooks/useScriptConverter';
import { handleTabListKeyDown } from '@/utils/tabNavigation';
import { ModalShell } from '@/components/ModalShell';
import { useSettingsReset } from '../hooks/useSettingsReset';
import { fontFamilies } from './settings/SettingsTypographyTab';
import { SettingsTypographyTab } from './settings/SettingsTypographyTab';
import { SettingsSpeechTab } from './settings/SettingsSpeechTab';
import { SettingsShortcutsTab } from './settings/SettingsShortcutsTab';
import { SettingsDataTab } from '@/components/settings/SettingsDataTab';
import { SettingsFocusTab } from '@/components/settings/SettingsFocusTab';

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
  Icon: React.ComponentType<{ className?: string }>;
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
  import('./settings/SettingsAppearanceTab').then(module => ({
    default: module.SettingsAppearanceTab,
  })),
);

export const SettingsModal: React.FC<SettingsModalProps> = props => {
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
  const { resetToast, handleReset } = useSettingsReset(onResetSettings);

  const titleId = useId();
  function closeSettings(): void {
    if (!restoring) onClose();
  }

  const activeThemeConfig = THEME_CONFIGS.find(t => t.id === settings.theme);
  const convert = useScriptConverter(settings.scriptConversion);
  const isVertical = settings.writingMode === 'vertical-rl';
  const previewTextStyle: React.CSSProperties = {
    fontSize: `${settings.fontSize}px`,
    lineHeight: settings.lineHeight,
    letterSpacing: `${settings.letterSpacing || 0}px`,
    textAlign: settings.textAlign,
  };
  const previewMaxWidth = settings.maxWidth >= 1400 ? '100%' : `${settings.maxWidth}px`;
  const previewParagraphSpacing = settings.paragraphSpacing || 1.2;

  return (
    <ModalShell
      modalId="settings"
      isOpen={isOpen}
      onClose={closeSettings}
      onExited={() => setActiveTab('typography')}
      titleId={titleId}
      overlayClassName="p-3 sm:p-6 backdrop-blur-sm"
      panelClassName="w-full max-w-2xl max-h-[92vh] text-m3e-on-surface overflow-hidden flex flex-col relative"
    >
      {/* Modal Top Header */}
      <div className="px-5 py-4 border-b border-m3e-outline-variant/55 bg-m3e-container-low/80 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="size-9 rounded-m3e-md bg-m3e-primary-container text-m3e-on-primary-container flex items-center justify-center">
            <Sliders aria-hidden="true" className="w-4 h-4" />
          </div>
          <div>
            <h2
              id={titleId}
              className="text-sm font-bold tracking-tight text-m3e-on-surface flex items-center gap-2"
            >
              <span>阅读器参数设置</span>
              {resetToast && (
                <span className="rounded-full bg-m3e-secondary-container text-m3e-on-secondary-container px-2.5 py-0.5 text-[10px] font-mono font-semibold">
                  ✓ 已恢复默认
                </span>
              )}
            </h2>
            <p className="text-[11px] text-m3e-on-surface-variant font-mono">
              LumiRead Preferences & Aesthetics
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={closeSettings}
          disabled={restoring}
          className={m3eIconButton({ variant: 'standard', size: 'sm' })}
          title="关闭（Esc）"
          aria-label="关闭设置"
        >
          <X aria-hidden="true" className="w-4 h-4" />
        </button>
      </div>

      {/* Connected Capsule Tab Navigation */}
      <div className="px-5 py-2.5 border-b border-m3e-outline-variant/50 bg-m3e-container-low/50 flex-shrink-0">
        <div
          role="tablist"
          aria-label="阅读器设置"
          onKeyDown={handleTabListKeyDown}
          className="grid grid-cols-3 gap-1 rounded-m3e-lg border border-m3e-outline-variant/65 bg-m3e-container-low p-1 text-[11px] sm:grid-cols-6 sm:rounded-full"
        >
          {SETTINGS_TABS.map(tab => {
            const isActive = activeTab === tab.id;
            const Icon = tab.Icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`${titleId}-tab-${tab.id}`}
                aria-controls={`${titleId}-panel-${tab.id}`}
                aria-selected={isActive}
                tabIndex={isActive ? 0 : -1}
                disabled={restoring}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'py-2 px-1.5 flex items-center justify-center gap-1.5 transition-[border-radius,background-color,color,box-shadow,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-[0.98] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m3e-primary',
                  isActive
                    ? 'rounded-full bg-m3e-primary-container text-m3e-on-primary-container font-semibold shadow-m3e-1'
                    : 'rounded-m3e-sm first:rounded-l-full last:rounded-r-full text-m3e-on-surface-variant font-medium hover:text-m3e-on-surface hover:bg-m3e-state-hover',
                )}
              >
                <Icon aria-hidden="true" className="hidden h-3.5 w-3.5 sm:block" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {SETTINGS_TABS.filter(tab => tab.id !== activeTab).map(tab => (
        <div
          key={tab.id}
          role="tabpanel"
          hidden
          id={`${titleId}-panel-${tab.id}`}
          aria-labelledby={`${titleId}-tab-${tab.id}`}
        />
      ))}
      <div
        role="tabpanel"
        id={`${titleId}-panel-${activeTab}`}
        aria-labelledby={`${titleId}-tab-${activeTab}`}
        tabIndex={0}
        className="flex min-h-0 flex-1 flex-col"
      >
        {/* Live Typography Preview Card (Visible across typography and appearance tabs) */}
        {(activeTab === 'typography' || activeTab === 'appearance') && (
          <div className="px-5 pt-3 flex-shrink-0">
            <div
              className={cn(
                'p-3.5 rounded-m3e-lg border transition-all duration-200 relative overflow-hidden',
                activeThemeConfig?.bg ?? 'bg-m3e-surface',
                activeThemeConfig?.text ?? 'text-m3e-on-surface',
                activeThemeConfig?.border ?? 'border-m3e-outline-variant',
              )}
            >
              <div className="flex items-center justify-between text-[10px] font-mono opacity-90 pb-1.5 mb-1.5 border-b border-current/25">
                <span className="flex items-center gap-1">
                  <Sparkles aria-hidden="true" className="w-3 h-3 text-m3e-primary" />
                  <span>实时排版效果预览 (LIVE PREVIEW)</span>
                </span>
                <span className="truncate max-w-[340px]">
                  {fontFamilies.find(f => f.id === settings.fontFamily)?.name} · {settings.fontSize}
                  px · {settings.lineHeight}x ·{' '}
                  {settings.textAlign === 'justify' ? '两端对齐' : '左对齐'} ·{' '}
                  {isVertical ? '竖排' : '横排'}
                  {settings.scriptConversion === 't2s'
                    ? ' · 转简体'
                    : settings.scriptConversion === 's2t'
                      ? ' · 转繁体'
                      : ''}{' '}
                  · 版宽 {settings.maxWidth >= 1400 ? '100%' : `${settings.maxWidth}px`} · 段距{' '}
                  {previewParagraphSpacing}rem
                </span>
              </div>

              {/* C-19：内层预览容器应用真实 maxWidth；段距用 paragraphSpacing（rem）。 */}
              <div
                className={cn(
                  'mx-auto transition-all duration-150',
                  isVertical &&
                    'reader-content--vertical h-40 w-full overflow-x-auto overflow-y-hidden',
                )}
                style={{ maxWidth: isVertical ? '100%' : previewMaxWidth }}
                data-writing-mode={isVertical ? 'vertical-rl' : undefined}
                data-settings-preview="body"
              >
                <p
                  data-settings-preview="paragraph"
                  className={`${getFontFamilyClass(settings.fontFamily)} leading-relaxed transition-all duration-150`}
                  style={previewTextStyle}
                >
                  {convert(
                    'Material 3 Expressive 注重柔和色调分层与灵动有序的排版节奏。LumiRead 融合现代 Markdown 与 EPUB 双引擎，为您呈现专注克制的沉浸阅读美学。',
                  )}
                </p>
                <p
                  data-settings-preview="paragraph"
                  className={`${getFontFamilyClass(settings.fontFamily)} leading-relaxed transition-all duration-150`}
                  style={
                    isVertical
                      ? { ...previewTextStyle, marginRight: `${previewParagraphSpacing}rem` }
                      : { ...previewTextStyle, marginTop: `${previewParagraphSpacing}rem` }
                  }
                >
                  {convert(
                    '网格、留白与字号层级共同构成克制而清晰的阅读节奏；调整上方滑块即可实时对比版宽与段距。',
                  )}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Modal Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6 text-xs text-m3e-on-surface">
          {activeTab === 'typography' && (
            <SettingsTypographyTab settings={settings} onUpdateSettings={onUpdateSettings} />
          )}

          {activeTab === 'appearance' && (
            <Suspense fallback={<p role="status">正在加载外观设置…</p>}>
              <SettingsAppearanceTab settings={settings} onUpdateSettings={onUpdateSettings} />
            </Suspense>
          )}

          {activeTab === 'speech' && (
            <SettingsSpeechTab
              settings={settings}
              onUpdateSettings={onUpdateSettings}
              isOpen={isOpen}
            />
          )}

          {activeTab === 'shortcuts' && <SettingsShortcutsTab />}
          {activeTab === 'focus' ? (
            <SettingsFocusTab settings={settings} onUpdateSettings={onUpdateSettings} />
          ) : null}
          {activeTab === 'data' ? (
            <SettingsDataTab restoring={restoring} setRestoring={setRestoring} />
          ) : null}
        </div>
      </div>

      {/* Modal Bottom Footer Actions */}
      <div className="px-5 py-3.5 border-t border-m3e-outline-variant/55 bg-m3e-container-low/85 flex items-center justify-between flex-shrink-0">
        <button
          type="button"
          onClick={handleReset}
          disabled={restoring}
          className={m3eButton({ variant: 'outlined', size: 'sm' })}
        >
          <RotateCcw aria-hidden="true" className="w-3.5 h-3.5" />
          <span>恢复默认设置</span>
        </button>

        <button
          type="button"
          onClick={closeSettings}
          disabled={restoring}
          className={m3eButton({ variant: 'filled', size: 'sm' })}
        >
          <Check aria-hidden="true" className="w-3.5 h-3.5" />
          <span>完成</span>
        </button>
      </div>
    </ModalShell>
  );
};
