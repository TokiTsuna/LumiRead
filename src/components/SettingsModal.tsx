import React, { useEffect, useId, useRef, useState } from 'react';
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
} from 'lucide-react';
import { ReaderSettings, THEME_CONFIGS } from '../types/reader';
import { getFontFamilyClass } from '../utils/typography';
import { ttsService } from '../services/tts';

import { useUI } from '../hooks/useUI';
import { usePresence } from '../hooks/usePresence';
import { useSettingsTts } from '../hooks/useSettingsTts';
import { useSettingsReset } from '../hooks/useSettingsReset';
import { fontFamilies } from './settings/SettingsTypographyTab';
import { SettingsTypographyTab } from './settings/SettingsTypographyTab';
import { SettingsAppearanceTab } from './settings/SettingsAppearanceTab';
import { SettingsSpeechTab } from './settings/SettingsSpeechTab';
import { SettingsShortcutsTab } from './settings/SettingsShortcutsTab';

interface SettingsModalProps {
  isOpen?: boolean;
  onClose?: () => void;
  settings?: ReaderSettings;
  onUpdateSettings?: (settings: Partial<ReaderSettings>) => void;
  onResetSettings?: () => void;
}

type TabType = 'appearance' | 'typography' | 'speech' | 'shortcuts';

interface TabConfig {
  id: TabType;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}

/** B-38：4 个 Tab 由数据驱动，避免 4 份重复 JSX；语义选择原生 button + aria-pressed。 */
const SETTINGS_TABS: TabConfig[] = [
  { id: 'typography', label: '排版与版式', Icon: Type },
  { id: 'appearance', label: '外观与主题', Icon: Palette },
  { id: 'speech', label: '语音与朗读', Icon: Volume2 },
  { id: 'shortcuts', label: '快捷键指南', Icon: Keyboard },
];

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/** B-36：对话框内可聚焦元素（Tab/Shift+Tab 首尾循环用）。 */
function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    el => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true',
  );
}

export const SettingsModal: React.FC<SettingsModalProps> = props => {
  const ui = useUI();
  const isOpen = props.isOpen !== undefined ? props.isOpen : ui.isSettingsOpen;
  const onClose = props.onClose || (() => ui.setIsSettingsOpen(false));
  const settings = props.settings || ui.settings;
  const onUpdateSettings = props.onUpdateSettings || ui.updateSettings;
  const onResetSettings = props.onResetSettings || ui.resetSettings;
  const isLightTheme = settings.theme === 'paper' || settings.theme === 'sepia';
  const { shouldRender, isExiting } = usePresence(isOpen);
  const { registerModal } = ui;

  // B-33: hotkeys consult UIContext's modal registry instead of querying the DOM.
  useEffect(() => {
    if (!shouldRender) return;
    return registerModal('settings');
  }, [shouldRender, registerModal]);

  const [activeTab, setActiveTab] = useState<TabType>('typography');
  const { voices: systemVoices, ttsState } = useSettingsTts({ settings, isOpen });
  const { resetToast, handleReset } = useSettingsReset(onResetSettings);

  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  // B-36：打开时记录来源焦点并把焦点移入对话框；关闭/卸载时归还。
  useEffect(() => {
    if (!shouldRender) return;
    const previous = document.activeElement;
    previouslyFocusedRef.current =
      previous instanceof HTMLElement && typeof previous.focus === 'function' ? previous : null;
    panelRef.current?.focus();
    return () => {
      const previousEl = previouslyFocusedRef.current;
      previouslyFocusedRef.current = null;
      if (previousEl && previousEl.isConnected) {
        previousEl.focus();
      }
    };
  }, [shouldRender]);

  // B-36：Tab / Shift+Tab 在面板内首尾循环，避免焦点逃到背景阅读区。
  const handleDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return;
    const panel = panelRef.current;
    if (!panel) return;
    const focusable = getFocusableElements(panel);
    if (focusable.length === 0) {
      e.preventDefault();
      panel.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    const isInside = active instanceof Node && panel.contains(active);
    if (e.shiftKey) {
      if (!isInside || active === first || active === panel) {
        e.preventDefault();
        last.focus();
      }
    } else if (!isInside || active === last || active === panel) {
      e.preventDefault();
      first.focus();
    }
  };

  const handleTestTts = () => {
    if (ttsState.isPlaying) {
      ttsService.stop();
    } else {
      ttsService.setVoiceByName(settings.ttsVoice || '');
      if (typeof settings.ttsRate === 'number') {
        ttsService.setRate(settings.ttsRate);
      }
      if (typeof settings.ttsPitch === 'number') {
        ttsService.setPitch(settings.ttsPitch);
      }
      ttsService.speakSample('欢迎使用 LumiRead，瑞士极简风格双引擎桌面阅读器。');
    }
  };

  const previewTextStyle: React.CSSProperties = {
    fontSize: `${settings.fontSize}px`,
    lineHeight: settings.lineHeight,
    letterSpacing: `${settings.letterSpacing || 0}px`,
    textAlign: settings.textAlign,
  };
  const previewMaxWidth = settings.maxWidth >= 1400 ? '100%' : `${settings.maxWidth}px`;
  const previewParagraphSpacing = settings.paragraphSpacing || 1.2;

  if (!shouldRender) return null;

  return (
    <div
      data-modal="settings"
      data-exiting={isExiting || undefined}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60  select-none font-sans animate-fade-in"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={handleDialogKeyDown}
        className={`w-full max-w-2xl max-h-[92vh] ${isLightTheme ? 'bg-white' : 'bg-inherit'} text-current border-2 border-current shadow-2xl rounded-none overflow-hidden flex flex-col relative outline-none`}
        onClick={e => e.stopPropagation()}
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
            onClick={onClose}
            className="w-8 h-8 rounded-none border border-current/20 hover:border-current/30 hover:bg-current/10 flex items-center justify-center text-current/90 hover:text-current transition-all cursor-pointer"
            title="关闭 (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Swiss Underline Tab Navigation */}
        <div className="grid grid-cols-4 border-b border-current/25 font-mono text-[11px] flex-shrink-0">
          {SETTINGS_TABS.map(tab => {
            const isActive = activeTab === tab.id;
            const Icon = tab.Icon;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`py-2.5 flex items-center justify-center gap-1.5 border-r last:border-r-0 border-current/25 transition-all cursor-pointer font-medium ${
                  isActive
                    ? 'bg-current/10 text-current border-b-2 border-b-swiss-red font-bold'
                    : 'text-current/80 hover:text-current hover:bg-current/10'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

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
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6 text-xs text-current/80">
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
              voices={systemVoices}
              ttsState={ttsState}
              onTestTts={handleTestTts}
            />
          )}

          {activeTab === 'shortcuts' && <SettingsShortcutsTab />}
        </div>

        {/* Modal Bottom Footer Actions */}
        <div className="px-5 py-3.5 border-t border-current/20 bg-current/10 flex items-center justify-between flex-shrink-0">
          <button
            onClick={handleReset}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-none border border-current/25 hover:border-current/30 bg-current/10 hover:bg-current/10 text-current/90 hover:text-current text-xs transition-all cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>恢复默认设置</span>
          </button>

          <button
            onClick={onClose}
            className="flex items-center gap-1.5 px-5 py-1.5 rounded-none bg-swiss-red hover:bg-swiss-red/90 text-white font-bold text-xs transition-all cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            <span>完成</span>
          </button>
        </div>
      </div>
    </div>
  );
};
