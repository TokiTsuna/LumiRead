import React, { useId, useState } from 'react';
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
} from 'lucide-react';
import { ReaderSettings, THEME_CONFIGS } from '../types/reader';
import { getFontFamilyClass } from '../utils/typography';
import { DEFAULT_SETTINGS } from '../services/storage';
import { useOptionalUIActions, useUISelector } from '@/hooks/useUI';
import { handleTabListKeyDown } from '@/utils/tabNavigation';
import { ModalShell } from '@/components/ModalShell';
import { useSettingsReset } from '../hooks/useSettingsReset';
import { fontFamilies } from './settings/SettingsTypographyTab';
import { SettingsTypographyTab } from './settings/SettingsTypographyTab';
import { SettingsAppearanceTab } from './settings/SettingsAppearanceTab';
import { SettingsSpeechTab } from './settings/SettingsSpeechTab';
import { SettingsShortcutsTab } from './settings/SettingsShortcutsTab';
import { SettingsDataTab } from '@/components/settings/SettingsDataTab';

interface SettingsModalProps {
  isOpen?: boolean;
  onClose?: () => void;
  settings?: ReaderSettings;
  onUpdateSettings?: (settings: Partial<ReaderSettings>) => void;
  onResetSettings?: () => void;
}

type TabType = 'appearance' | 'typography' | 'speech' | 'shortcuts' | 'data';

interface TabConfig {
  id: TabType;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}

const SETTINGS_TABS: TabConfig[] = [
  { id: 'typography', label: '排版与版式', Icon: Type },
  { id: 'appearance', label: '外观与主题', Icon: Palette },
  { id: 'speech', label: '语音与朗读', Icon: Volume2 },
  { id: 'shortcuts', label: '快捷键指南', Icon: Keyboard },
  { id: 'data', label: '数据与备份', Icon: Database },
];

const NOOP_UPDATE_SETTINGS = (): void => {};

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
      overlayClassName="p-3 sm:p-6"
      panelClassName="w-full max-w-2xl max-h-[92vh] text-current border-2 border-current shadow-2xl overflow-hidden flex flex-col relative"
    >
      {/* Modal Top Header */}
      <div className="px-5 py-4 border-b border-current/20 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-none bg-swiss-red flex items-center justify-center">
            <Sliders className="w-4 h-4 text-white" />
          </div>
          <div>
            <h2
              id={titleId}
              className="text-sm font-bold tracking-tight text-current flex items-center gap-2"
            >
              <span>阅读器参数设置</span>
              {resetToast && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-none bg-current/10 text-current border border-current/20 ">
                  ✓ 已恢复默认
                </span>
              )}
            </h2>
            <p className="text-[11px] text-current/80 font-mono">
              LumiRead Preferences & Aesthetics
            </p>
          </div>
        </div>

        <button
          onClick={closeSettings}
          disabled={restoring}
          className="w-8 h-8 rounded-none border border-current/20 hover:border-current/30 hover:bg-current/10 flex items-center justify-center text-current/90 hover:text-current transition-all cursor-pointer"
          title="关闭（Esc）"
          aria-label="关闭设置"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Swiss Underline Tab Navigation */}
      <div
        role="tablist"
        aria-label="阅读器设置"
        onKeyDown={handleTabListKeyDown}
        className="grid grid-cols-5 border-b border-current/25 font-mono text-[11px] flex-shrink-0"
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
              className={`py-2.5 flex items-center justify-center gap-1.5 border-r last:border-r-0 border-current/25 transition-all cursor-pointer font-medium ${
                isActive
                  ? 'bg-current/10 text-current border-b-2 border-b-accent font-bold'
                  : 'text-current/80 hover:text-current hover:bg-current/10'
              }`}
            >
              <Icon className="hidden h-3.5 w-3.5 sm:block" />
              <span>{tab.label}</span>
            </button>
          );
        })}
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
              className={`p-3.5 rounded-none border transition-all duration-200  relative overflow-hidden ${
                THEME_CONFIGS.find(t => t.id === settings.theme)?.bg || 'bg-inherit'
              } ${THEME_CONFIGS.find(t => t.id === settings.theme)?.text || 'text-current'} ${
                THEME_CONFIGS.find(t => t.id === settings.theme)?.border || 'border-current/20'
              }`}
            >
              <div className="flex items-center justify-between text-[10px] font-mono opacity-80 pb-1.5 mb-1.5 border-b border-current/25">
                <span className="flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-swiss-red" />
                  <span>实时排版效果预览 (LIVE PREVIEW)</span>
                </span>
                <span className="truncate max-w-[280px]">
                  {fontFamilies.find(f => f.id === settings.fontFamily)?.name} · {settings.fontSize}
                  px · {settings.lineHeight}x ·{' '}
                  {settings.textAlign === 'justify' ? '两端对齐' : '左对齐'} · 版宽{' '}
                  {settings.maxWidth >= 1400 ? '100%' : `${settings.maxWidth}px`} · 段距{' '}
                  {previewParagraphSpacing}rem
                </span>
              </div>

              {/* C-19：内层预览容器应用真实 maxWidth；段距用 paragraphSpacing（rem）。 */}
              <div
                className="mx-auto transition-all duration-150"
                style={{ maxWidth: previewMaxWidth }}
                data-settings-preview="body"
              >
                <p
                  data-settings-preview="paragraph"
                  className={`${getFontFamilyClass(settings.fontFamily)} leading-relaxed transition-all duration-150`}
                  style={previewTextStyle}
                >
                  瑞士平面设计追求网格秩序与精简的排版节奏。LumiRead 融合现代 Markdown 与 EPUB
                  双引擎，为您呈现专注克制的沉浸阅读美学。
                </p>
                <p
                  data-settings-preview="paragraph"
                  className={`${getFontFamilyClass(settings.fontFamily)} leading-relaxed transition-all duration-150`}
                  style={{ ...previewTextStyle, marginTop: `${previewParagraphSpacing}rem` }}
                >
                  网格、留白与字号层级共同构成克制而清晰的阅读节奏；调整上方滑块即可实时对比版宽与段距。
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Modal Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6 text-xs text-current">
          {activeTab === 'typography' && (
            <SettingsTypographyTab settings={settings} onUpdateSettings={onUpdateSettings} />
          )}

          {activeTab === 'appearance' && (
            <SettingsAppearanceTab settings={settings} onUpdateSettings={onUpdateSettings} />
          )}

          {activeTab === 'speech' && (
            <SettingsSpeechTab
              settings={settings}
              onUpdateSettings={onUpdateSettings}
              isOpen={isOpen}
            />
          )}

          {activeTab === 'shortcuts' && <SettingsShortcutsTab />}
          {activeTab === 'data' ? (
            <SettingsDataTab restoring={restoring} setRestoring={setRestoring} />
          ) : null}
        </div>
      </div>

      {/* Modal Bottom Footer Actions */}
      <div className="px-5 py-3.5 border-t border-current/20 bg-current/10 flex items-center justify-between flex-shrink-0">
        <button
          onClick={handleReset}
          disabled={restoring}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-none border border-current/25 hover:border-current/30 bg-current/10 hover:bg-current/15 text-current/90 hover:text-current text-xs transition-all cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>恢复默认设置</span>
        </button>

        <button
          onClick={closeSettings}
          disabled={restoring}
          className="flex items-center gap-1.5 px-5 py-1.5 rounded-none bg-swiss-red hover:bg-swiss-red/90 text-white font-bold text-xs transition-all cursor-pointer"
        >
          <Check className="w-3.5 h-3.5" />
          <span>完成</span>
        </button>
      </div>
    </ModalShell>
  );
};
