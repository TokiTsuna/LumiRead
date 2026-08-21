import React from 'react';
import { X, Sliders } from 'lucide-react';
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
    { id: 'sans', name: '无衬线 (Inter)', sample: '现代清晰', cssClass: 'font-sans' },
    { id: 'serif', name: '衬线 (Source Serif)', sample: '纸质排版', cssClass: 'font-serif' },
    { id: 'mono', name: '等宽 (JetBrains Mono)', sample: '代码对齐', cssClass: 'font-mono' },
    { id: 'kaiti', name: '楷体 (KaiTi)', sample: '传统温润', cssClass: 'font-kaiti' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs select-none font-sans">
      <div
        className="w-full max-w-lg max-h-[90vh] bg-inherit border-2 border-current shadow-2xl overflow-hidden flex flex-col text-current"
        onClick={e => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="p-3.5 border-b border-current/20 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-bold">
            <Sliders className="w-4 h-4 text-swiss-red" />
            <span>阅读设置</span>
          </div>
          <button
            onClick={onClose}
            className="p-1 hover:bg-current hover:text-theme-paper-bg transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 text-xs">
          {/* 1. Theme Selection */}
          <section className="space-y-2">
            <label className="font-bold opacity-75 block text-[11px]">
              主题配色
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {THEME_CONFIGS.map(t => (
                <button
                  key={t.id}
                  onClick={() => onUpdateSettings({ theme: t.id })}
                  className={`p-2.5 border flex flex-col items-start gap-0.5 transition-all cursor-pointer ${t.bg} ${t.text} ${
                    settings.theme === t.id
                      ? 'border-2 border-swiss-red font-bold ring-1 ring-swiss-red'
                      : 'border-current/20 opacity-80 hover:opacity-100 hover:border-current'
                  }`}
                >
                  <div className="flex items-center justify-between w-full font-bold text-xs">
                    <span>{t.name}</span>
                    {settings.theme === t.id && (
                      <span className="w-1.5 h-1.5 bg-swiss-red" />
                    )}
                  </div>
                  <span className="text-[10px] opacity-60 font-sans">{t.desc}</span>
                </button>
              ))}
            </div>
          </section>

          {/* 2. Font Family */}
          <section className="space-y-2">
            <label className="font-bold opacity-75 block text-[11px]">
              字体系列
            </label>
            <div className="grid grid-cols-2 gap-2">
              {fontFamilies.map(f => (
                <button
                  key={f.id}
                  onClick={() => onUpdateSettings({ fontFamily: f.id })}
                  className={`p-2 border text-left transition-all cursor-pointer ${
                    settings.fontFamily === f.id
                      ? 'border-2 border-swiss-red bg-current/5 font-bold'
                      : 'border-current/20 hover:border-current'
                  }`}
                >
                  <div className="text-xs mb-0.5 font-bold">{f.name}</div>
                  <div className={`text-[10px] opacity-60 truncate ${f.cssClass}`}>{f.sample}</div>
                </button>
              ))}
            </div>
          </section>

          {/* 3. Typography Sliders */}
          <section className="space-y-3 pt-2 border-t border-current/15">
            <label className="font-bold opacity-75 block text-[11px]">
              排版参数
            </label>

            {/* Font Size */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="opacity-75">字号大小</span>
                <span className="font-mono text-swiss-red font-bold">{settings.fontSize} px</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => onUpdateSettings({ fontSize: Math.max(12, settings.fontSize - 1) })}
                  className="w-6 h-6 border border-current/30 hover:border-current flex items-center justify-center font-bold text-xs cursor-pointer"
                >
                  -
                </button>
                <input
                  type="range"
                  min="12"
                  max="32"
                  step="1"
                  value={settings.fontSize}
                  onChange={e => onUpdateSettings({ fontSize: Number(e.target.value) })}
                  className="flex-1 accent-swiss-red h-1 bg-current/20 cursor-pointer"
                />
                <button
                  onClick={() => onUpdateSettings({ fontSize: Math.min(32, settings.fontSize + 1) })}
                  className="w-6 h-6 border border-current/30 hover:border-current flex items-center justify-center font-bold text-xs cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>

            {/* Line Height */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="opacity-75">行间距</span>
                <span className="font-mono text-swiss-red font-bold">{settings.lineHeight}x</span>
              </div>
              <input
                type="range"
                min="1.3"
                max="2.5"
                step="0.05"
                value={settings.lineHeight}
                onChange={e => onUpdateSettings({ lineHeight: Number(e.target.value) })}
                className="w-full accent-swiss-red h-1 bg-current/20 cursor-pointer"
              />
            </div>

            {/* Letter Spacing */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="opacity-75">字间距</span>
                <span className="font-mono text-swiss-red font-bold">+{settings.letterSpacing || 0} px</span>
              </div>
              <input
                type="range"
                min="0"
                max="4"
                step="0.5"
                value={settings.letterSpacing || 0}
                onChange={e => onUpdateSettings({ letterSpacing: Number(e.target.value) })}
                className="w-full accent-swiss-red h-1 bg-current/20 cursor-pointer"
              />
            </div>

            {/* Max Reading Width */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="opacity-75">阅读版宽</span>
                <span className="font-mono text-swiss-red font-bold">
                  {settings.maxWidth >= 1400 ? '铺满' : `${settings.maxWidth} px`}
                </span>
              </div>
              <input
                type="range"
                min="600"
                max="1400"
                step="50"
                value={settings.maxWidth}
                onChange={e => onUpdateSettings({ maxWidth: Number(e.target.value) })}
                className="w-full accent-swiss-red h-1 bg-current/20 cursor-pointer"
              />
            </div>
          </section>

          {/* 4. Text Alignment & Reading Mode */}
          <section className="grid grid-cols-2 gap-3 pt-2 border-t border-current/15">
            <div className="space-y-1">
              <label className="font-bold opacity-75 block text-[10px]">
                对齐方式
              </label>
              <div className="flex border border-current/20">
                <button
                  onClick={() => onUpdateSettings({ textAlign: 'left' })}
                  className={`flex-1 py-1 font-medium text-center cursor-pointer transition-colors ${
                    settings.textAlign === 'left' ? 'bg-current text-theme-paper-bg font-bold' : 'opacity-70'
                  }`}
                >
                  左对齐
                </button>
                <button
                  onClick={() => onUpdateSettings({ textAlign: 'justify' })}
                  className={`flex-1 py-1 font-medium text-center border-l border-current/20 cursor-pointer transition-colors ${
                    settings.textAlign === 'justify' ? 'bg-current text-theme-paper-bg font-bold' : 'opacity-70'
                  }`}
                >
                  两端对齐
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label className="font-bold opacity-75 block text-[10px]">
                EPUB 模式
              </label>
              <div className="flex border border-current/20">
                <button
                  onClick={() => onUpdateSettings({ readingMode: 'scroll' })}
                  className={`flex-1 py-1 font-medium text-center cursor-pointer transition-colors ${
                    settings.readingMode === 'scroll' ? 'bg-current text-theme-paper-bg font-bold' : 'opacity-70'
                  }`}
                >
                  连续滚动
                </button>
                <button
                  onClick={() => onUpdateSettings({ readingMode: 'paginated' })}
                  className={`flex-1 py-1 font-medium text-center border-l border-current/20 cursor-pointer transition-colors ${
                    settings.readingMode === 'paginated' ? 'bg-current text-theme-paper-bg font-bold' : 'opacity-70'
                  }`}
                >
                  分页多栏
                </button>
              </div>
            </div>
          </section>

          {/* 5. TTS Voice Rate */}
          <section className="space-y-1.5 pt-2 border-t border-current/15">
            <div className="flex items-center justify-between">
              <span className="font-bold opacity-75 text-[10px]">朗读语速</span>
              <span className="font-mono text-swiss-red font-bold">{settings.ttsRate}x</span>
            </div>
            <div className="flex items-center gap-1.5">
              {[0.75, 1, 1.25, 1.5, 2].map(rate => (
                <button
                  key={rate}
                  onClick={() => onUpdateSettings({ ttsRate: rate })}
                  className={`flex-1 py-1 border text-[10px] font-bold cursor-pointer transition-colors ${
                    settings.ttsRate === rate
                      ? 'border-2 border-swiss-red bg-current/10'
                      : 'border-current/20 hover:border-current'
                  }`}
                >
                  {rate}x
                </button>
              ))}
            </div>
          </section>
        </div>

        {/* Modal Footer */}
        <div className="p-3 border-t border-current/20 flex items-center justify-between font-mono">
          <button
            onClick={onResetSettings}
            className="px-3 py-1 border border-current/20 hover:border-current text-xs cursor-pointer"
          >
            重置默认
          </button>
          <button
            onClick={onClose}
            className="px-4 py-1 bg-current text-theme-paper-bg font-bold text-xs cursor-pointer hover:opacity-90"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
