import React from 'react';
import {
  X,
  Type,
  Palette,
  AlignLeft,
  AlignJustify,
  Maximize,
  Volume2,
  Sliders,
} from 'lucide-react';
import { ReaderSettings, FontFamily, THEME_CONFIGS } from '../types/reader';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
  onResetSettings: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onUpdateSettings,
  onResetSettings,
}) => {
  if (!isOpen) return null;

  const fontFamilies: { id: FontFamily; name: string; sample: string; cssClass: string }[] = [
    { id: 'sans', name: '无衬线 (Inter / 系统)', sample: '现代清晰，屏读首选', cssClass: 'font-sans' },
    { id: 'serif', name: '衬线 (Source Serif / 宋体)', sample: '典雅排版，纸书质感', cssClass: 'font-serif' },
    { id: 'mono', name: '等宽 (JetBrains Mono)', sample: '严谨对齐，代码利器', cssClass: 'font-mono' },
    { id: 'kaiti', name: '楷体 (KaiTi)', sample: '笔意流转，传统温润', cssClass: 'font-kaiti' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs select-none">
      <div
        className="w-full max-w-lg max-h-[90vh] bg-inherit border border-current/15 rounded-2xl shadow-2xl overflow-hidden flex flex-col transition-all text-current"
        onClick={e => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="p-4 border-b border-current/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-amber-600 dark:text-amber-400" />
            <h3 className="font-semibold text-sm tracking-wide">排版与阅读偏好设置</h3>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-current/10 text-current/70 hover:text-current transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6 text-xs">
          {/* 1. Theme Selection */}
          <section className="space-y-2.5">
            <label className="font-semibold flex items-center gap-1.5 opacity-80">
              <Palette className="w-4 h-4 text-amber-500" />
              <span>阅读主题配色</span>
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {THEME_CONFIGS.map(t => (
                <button
                  key={t.id}
                  onClick={() => onUpdateSettings({ theme: t.id })}
                  className={`p-2.5 rounded-xl border flex flex-col items-start gap-1 transition-all cursor-pointer ${t.bg} ${t.text} ${
                    settings.theme === t.id
                      ? 'ring-2 ring-amber-500 shadow-md font-bold scale-[1.02]'
                      : `${t.border} opacity-85 hover:opacity-100 hover:scale-[1.01]`
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <span className="text-xs">{t.name}</span>
                    {settings.theme === t.id && (
                      <span className="w-2 h-2 rounded-full bg-amber-500" />
                    )}
                  </div>
                  <span className="text-[10px] opacity-70 leading-tight">{t.desc}</span>
                </button>
              ))}
            </div>
          </section>

          {/* 2. Font Family */}
          <section className="space-y-2.5">
            <label className="font-semibold flex items-center gap-1.5 opacity-80">
              <Type className="w-4 h-4 text-amber-500" />
              <span>字体系列</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              {fontFamilies.map(f => (
                <button
                  key={f.id}
                  onClick={() => onUpdateSettings({ fontFamily: f.id })}
                  className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${f.cssClass} ${
                    settings.fontFamily === f.id
                      ? 'border-amber-500 bg-amber-500/10 font-bold ring-1 ring-amber-500'
                      : 'border-current/10 hover:border-current/25 hover:bg-current/5'
                  }`}
                >
                  <div className="text-xs mb-0.5">{f.name}</div>
                  <div className="text-[11px] opacity-65 truncate">{f.sample}</div>
                </button>
              ))}
            </div>
          </section>

          {/* 3. Typography Sliders */}
          <section className="space-y-4">
            {/* Font Size */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between font-medium">
                <span className="opacity-80">字号大小</span>
                <span className="font-mono text-amber-600 dark:text-amber-400">{settings.fontSize} px</span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => onUpdateSettings({ fontSize: Math.max(12, settings.fontSize - 1) })}
                  className="w-7 h-7 rounded bg-current/10 hover:bg-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
                >
                  A-
                </button>
                <input
                  type="range"
                  min="12"
                  max="32"
                  step="1"
                  value={settings.fontSize}
                  onChange={e => onUpdateSettings({ fontSize: Number(e.target.value) })}
                  className="flex-1 accent-amber-500 h-1.5 bg-current/15 rounded-lg cursor-pointer"
                />
                <button
                  onClick={() => onUpdateSettings({ fontSize: Math.min(32, settings.fontSize + 1) })}
                  className="w-7 h-7 rounded bg-current/10 hover:bg-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
                >
                  A+
                </button>
              </div>
            </div>

            {/* Line Height */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between font-medium">
                <span className="opacity-80">行间距 (Line Height)</span>
                <span className="font-mono text-amber-600 dark:text-amber-400">{settings.lineHeight}x</span>
              </div>
              <input
                type="range"
                min="1.3"
                max="2.5"
                step="0.05"
                value={settings.lineHeight}
                onChange={e => onUpdateSettings({ lineHeight: Number(e.target.value) })}
                className="w-full accent-amber-500 h-1.5 bg-current/15 rounded-lg cursor-pointer"
              />
            </div>

            {/* Letter Spacing */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between font-medium">
                <span className="opacity-80">字间距 (Letter Spacing)</span>
                <span className="font-mono text-amber-600 dark:text-amber-400">{settings.letterSpacing || 0} px</span>
              </div>
              <input
                type="range"
                min="0"
                max="4"
                step="0.5"
                value={settings.letterSpacing || 0}
                onChange={e => onUpdateSettings({ letterSpacing: Number(e.target.value) })}
                className="w-full accent-amber-500 h-1.5 bg-current/15 rounded-lg cursor-pointer"
              />
            </div>

            {/* Max Reading Width */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between font-medium">
                <span className="opacity-80 flex items-center gap-1">
                  <Maximize className="w-3.5 h-3.5" />
                  <span>最大阅读宽度</span>
                </span>
                <span className="font-mono text-amber-600 dark:text-amber-400">
                  {settings.maxWidth >= 1400 ? '铺满 (Full)' : `${settings.maxWidth} px`}
                </span>
              </div>
              <input
                type="range"
                min="600"
                max="1400"
                step="50"
                value={settings.maxWidth}
                onChange={e => onUpdateSettings({ maxWidth: Number(e.target.value) })}
                className="w-full accent-amber-500 h-1.5 bg-current/15 rounded-lg cursor-pointer"
              />
            </div>
          </section>

          {/* 4. Text Alignment & Reading Mode */}
          <section className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="font-semibold opacity-80 block">对齐方式</label>
              <div className="flex rounded-lg border border-current/10 p-0.5 bg-current/5">
                <button
                  onClick={() => onUpdateSettings({ textAlign: 'left' })}
                  className={`flex-1 py-1.5 rounded flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                    settings.textAlign === 'left' ? 'bg-inherit font-bold shadow-xs text-amber-600 dark:text-amber-400' : 'opacity-70'
                  }`}
                >
                  <AlignLeft className="w-3.5 h-3.5" />
                  <span>左对齐</span>
                </button>
                <button
                  onClick={() => onUpdateSettings({ textAlign: 'justify' })}
                  className={`flex-1 py-1.5 rounded flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                    settings.textAlign === 'justify' ? 'bg-inherit font-bold shadow-xs text-amber-600 dark:text-amber-400' : 'opacity-70'
                  }`}
                >
                  <AlignJustify className="w-3.5 h-3.5" />
                  <span>两端对齐</span>
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="font-semibold opacity-80 block">EPUB 翻页模式</label>
              <div className="flex rounded-lg border border-current/10 p-0.5 bg-current/5">
                <button
                  onClick={() => onUpdateSettings({ readingMode: 'scroll' })}
                  className={`flex-1 py-1.5 rounded flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                    settings.readingMode === 'scroll' ? 'bg-inherit font-bold shadow-xs text-amber-600 dark:text-amber-400' : 'opacity-70'
                  }`}
                >
                  <span>连读滚动</span>
                </button>
                <button
                  onClick={() => onUpdateSettings({ readingMode: 'paginated' })}
                  className={`flex-1 py-1.5 rounded flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                    settings.readingMode === 'paginated' ? 'bg-inherit font-bold shadow-xs text-amber-600 dark:text-amber-400' : 'opacity-70'
                  }`}
                >
                  <span>分页多栏</span>
                </button>
              </div>
            </div>
          </section>

          {/* 5. TTS Voice Rate */}
          <section className="space-y-2">
            <div className="flex items-center justify-between font-semibold opacity-80">
              <span className="flex items-center gap-1.5">
                <Volume2 className="w-4 h-4 text-amber-500" />
                <span>语音朗读语速</span>
              </span>
              <span className="font-mono text-amber-600 dark:text-amber-400">{settings.ttsRate}x</span>
            </div>
            <div className="flex items-center gap-2">
              {[0.75, 1, 1.25, 1.5, 2].map(rate => (
                <button
                  key={rate}
                  onClick={() => onUpdateSettings({ ttsRate: rate })}
                  className={`flex-1 py-1 rounded-md border text-[11px] cursor-pointer transition-colors ${
                    settings.ttsRate === rate
                      ? 'border-amber-500 bg-amber-500/15 font-bold text-amber-700 dark:text-amber-300'
                      : 'border-current/10 hover:bg-current/5'
                  }`}
                >
                  {rate}x
                </button>
              ))}
            </div>
          </section>
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-current/10 flex items-center justify-between bg-current/5">
          <button
            onClick={onResetSettings}
            className="px-3 py-1.5 rounded-lg hover:bg-current/10 text-xs opacity-70 hover:opacity-100 transition-colors cursor-pointer"
          >
            恢复默认排版
          </button>
          <button
            onClick={onClose}
            className="px-4 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors cursor-pointer"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
