import React, { useState } from 'react';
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

export const SettingsModal: React.FC<SettingsModalProps> = props => {
  const ui = useUI();
  const isOpen = props.isOpen !== undefined ? props.isOpen : ui.isSettingsOpen;
  const onClose = props.onClose || (() => ui.setIsSettingsOpen(false));
  const settings = props.settings || ui.settings;
  const onUpdateSettings = props.onUpdateSettings || ui.updateSettings;
  const onResetSettings = props.onResetSettings || ui.resetSettings;
  const isLightTheme = settings.theme === 'paper' || settings.theme === 'sepia';
  const { shouldRender, isExiting } = usePresence(isOpen);

  const [activeTab, setActiveTab] = useState<TabType>('typography');
  const { voices: systemVoices, ttsState } = useSettingsTts({ settings, isOpen });
  const { resetToast, handleReset } = useSettingsReset(onResetSettings);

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

  if (!shouldRender) return null;

  return (
    <div
      data-modal="settings"
      data-exiting={isExiting || undefined}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60  select-none font-sans animate-fade-in"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-2xl max-h-[92vh] ${isLightTheme ? 'bg-white' : 'bg-inherit'} text-current border-2 border-current shadow-2xl rounded-none overflow-hidden flex flex-col relative`}
        onClick={e => e.stopPropagation()}
      >
        {/* Modal Top Header */}
        <div className="px-5 py-4 border-b border-current/20 flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-none bg-swiss-red flex items-center justify-center">
              <Sliders className="w-4 h-4 text-white" />
            </div>
            <div>
              <h2 className="text-sm font-bold tracking-tight text-current flex items-center gap-2">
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
          <button
            onClick={() => setActiveTab('typography')}
            className={`py-2.5 flex items-center justify-center gap-1.5 border-r last:border-r-0 border-current/25 transition-all cursor-pointer font-medium ${
              activeTab === 'typography'
                ? 'bg-current/10 text-current border-b-2 border-b-swiss-red font-bold'
                : 'text-current/80 hover:text-current hover:bg-current/10'
            }`}
          >
            <Type className="w-3.5 h-3.5" />
            <span>排版与版式</span>
          </button>

          <button
            onClick={() => setActiveTab('appearance')}
            className={`py-2.5 flex items-center justify-center gap-1.5 border-r last:border-r-0 border-current/25 transition-all cursor-pointer font-medium ${
              activeTab === 'appearance'
                ? 'bg-current/10 text-current border-b-2 border-b-swiss-red font-bold'
                : 'text-current/80 hover:text-current hover:bg-current/10'
            }`}
          >
            <Palette className="w-3.5 h-3.5" />
            <span>外观与主题</span>
          </button>

          <button
            onClick={() => setActiveTab('speech')}
            className={`py-2.5 flex items-center justify-center gap-1.5 border-r last:border-r-0 border-current/25 transition-all cursor-pointer font-medium ${
              activeTab === 'speech'
                ? 'bg-current/10 text-current border-b-2 border-b-swiss-red font-bold'
                : 'text-current/80 hover:text-current hover:bg-current/10'
            }`}
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>语音与朗读</span>
          </button>

          <button
            onClick={() => setActiveTab('shortcuts')}
            className={`py-2.5 flex items-center justify-center gap-1.5 border-r last:border-r-0 border-current/25 transition-all cursor-pointer font-medium ${
              activeTab === 'shortcuts'
                ? 'bg-current/10 text-current border-b-2 border-b-swiss-red font-bold'
                : 'text-current/80 hover:text-current hover:bg-current/10'
            }`}
          >
            <Keyboard className="w-3.5 h-3.5" />
            <span>快捷键指南</span>
          </button>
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
                  {settings.textAlign === 'justify' ? '两端对齐' : '左对齐'}
                </span>
              </div>

              <p
                className={`${getFontFamilyClass(settings.fontFamily)} leading-relaxed transition-all duration-150`}
                style={{
                  fontSize: `${Math.min(22, Math.max(13, settings.fontSize))}px`,
                  lineHeight: settings.lineHeight,
                  letterSpacing: `${settings.letterSpacing || 0}px`,
                  textAlign: settings.textAlign,
                }}
              >
                瑞士平面设计追求网格秩序与精简的排版节奏。LumiRead 融合现代 Markdown 与 EPUB
                双引擎，为您呈现专注克制的沉浸阅读美学。
              </p>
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
