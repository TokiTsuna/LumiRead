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
    { id: 'sans', name: 'INTER / SANS-SERIF', sample: '现代清晰 · 国际主义经典', cssClass: 'font-sans' },
    { id: 'serif', name: 'SOURCE SERIF / 衬线', sample: '经典排版 · 传统纸质感', cssClass: 'font-serif' },
    { id: 'mono', name: 'JETBRAINS MONO / 等宽', sample: '技术代码 · 严谨等宽对齐', cssClass: 'font-mono' },
    { id: 'kaiti', name: 'KAITI / 楷体', sample: '温润传统 · 笔画流转自然', cssClass: 'font-kaiti' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs select-none font-sans">
      <div
        className="w-full max-w-xl max-h-[90vh] bg-inherit border-2 border-current shadow-2xl overflow-hidden flex flex-col text-current"
        onClick={e => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="p-4 border-b-2 border-current flex items-center justify-between font-mono">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider">
            <Sliders className="w-4 h-4 text-swiss-red" />
            <span>TYPOGRAPHY & SETTINGS // 01</span>
          </div>
          <button
            onClick={onClose}
            className="p-1 hover:bg-current hover:text-theme-paper-bg transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6 text-xs font-mono">
          {/* 1. Theme Selection */}
          <section className="space-y-2.5">
            <label className="font-bold uppercase tracking-wider opacity-80 block text-[11px]">
              // 01 COLOR PALETTE
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {THEME_CONFIGS.map(t => (
                <button
                  key={t.id}
                  onClick={() => onUpdateSettings({ theme: t.id })}
                  className={`p-3 border flex flex-col items-start gap-1 transition-all cursor-pointer ${t.bg} ${t.text} ${
                    settings.theme === t.id
                      ? 'border-2 border-swiss-red font-bold ring-1 ring-swiss-red scale-[1.01]'
                      : 'border-current/25 opacity-80 hover:opacity-100 hover:border-current'
                  }`}
                >
                  <div className="flex items-center justify-between w-full font-bold text-xs">
                    <span>{t.name}</span>
                    {settings.theme === t.id && (
                      <span className="w-2 h-2 bg-swiss-red" />
                    )}
                  </div>
                  <span className="text-[10px] opacity-70 leading-tight font-sans">{t.desc}</span>
                </button>
              ))}
            </div>
          </section>

          {/* 2. Font Family */}
          <section className="space-y-2.5">
            <label className="font-bold uppercase tracking-wider opacity-80 block text-[11px]">
              // 02 TYPEFACE FAMILY
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {fontFamilies.map(f => (
                <button
                  key={f.id}
                  onClick={() => onUpdateSettings({ fontFamily: f.id })}
                  className={`p-2.5 border text-left transition-all cursor-pointer ${
                    settings.fontFamily === f.id
                      ? 'border-2 border-swiss-red bg-current/5 font-bold'
                      : 'border-current/20 hover:border-current'
                  }`}
                >
                  <div className="text-xs mb-0.5 tracking-tight font-bold">{f.name}</div>
                  <div className={`text-[11px] opacity-70 truncate ${f.cssClass}`}>{f.sample}</div>
                </button>
              ))}
            </div>
          </section>

          {/* 3. Typography Sliders */}
          <section className="space-y-4 pt-2 border-t border-current/15">
            <label className="font-bold uppercase tracking-wider opacity-80 block text-[11px]">
              // 03 GEOMETRIC METRICS
            </label>

            {/* Font Size */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between font-bold">
                <span className="opacity-80">FONT SIZE</span>
                <span className="text-swiss-red">[{settings.fontSize}PX]</span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => onUpdateSettings({ fontSize: Math.max(12, settings.fontSize - 1) })}
                  className="w-7 h-7 border border-current/30 hover:border-current flex items-center justify-center font-bold text-xs cursor-pointer"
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
                  className="w-7 h-7 border border-current/30 hover:border-current flex items-center justify-center font-bold text-xs cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>

            {/* Line Height */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between font-bold">
                <span className="opacity-80">LINE HEIGHT</span>
                <span className="text-swiss-red">[{settings.lineHeight}X]</span>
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
            <div className="space-y-1.5">
              <div className="flex items-center justify-between font-bold">
                <span className="opacity-80">LETTER SPACING</span>
                <span className="text-swiss-red">[+{settings.letterSpacing || 0}PX]</span>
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
            <div className="space-y-1.5">
              <div className="flex items-center justify-between font-bold">
                <span className="opacity-80">MAX CONTAINER WIDTH</span>
                <span className="text-swiss-red">
                  [{settings.maxWidth >= 1400 ? '100% / FULL' : `${settings.maxWidth}PX`}]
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
          <section className="grid grid-cols-2 gap-4 pt-2 border-t border-current/15">
            <div className="space-y-1.5">
              <label className="font-bold uppercase tracking-wider opacity-80 block text-[10px]">
                TEXT ALIGNMENT
              </label>
              <div className="flex border border-current/20">
                <button
                  onClick={() => onUpdateSettings({ textAlign: 'left' })}
                  className={`flex-1 py-1.5 font-bold text-center cursor-pointer transition-colors ${
                    settings.textAlign === 'left' ? 'bg-current text-theme-paper-bg' : 'opacity-70 hover:opacity-100'
                  }`}
                >
                  LEFT
                </button>
                <button
                  onClick={() => onUpdateSettings({ textAlign: 'justify' })}
                  className={`flex-1 py-1.5 font-bold text-center border-l border-current/20 cursor-pointer transition-colors ${
                    settings.textAlign === 'justify' ? 'bg-current text-theme-paper-bg' : 'opacity-70 hover:opacity-100'
                  }`}
                >
                  JUSTIFY
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="font-bold uppercase tracking-wider opacity-80 block text-[10px]">
                EPUB FLOW MODE
              </label>
              <div className="flex border border-current/20">
                <button
                  onClick={() => onUpdateSettings({ readingMode: 'scroll' })}
                  className={`flex-1 py-1.5 font-bold text-center cursor-pointer transition-colors ${
                    settings.readingMode === 'scroll' ? 'bg-current text-theme-paper-bg' : 'opacity-70 hover:opacity-100'
                  }`}
                >
                  SCROLL
                </button>
                <button
                  onClick={() => onUpdateSettings({ readingMode: 'paginated' })}
                  className={`flex-1 py-1.5 font-bold text-center border-l border-current/20 cursor-pointer transition-colors ${
                    settings.readingMode === 'paginated' ? 'bg-current text-theme-paper-bg' : 'opacity-70 hover:opacity-100'
                  }`}
                >
                  COLUMNS
                </button>
              </div>
            </div>
          </section>

          {/* 5. TTS Voice Rate */}
          <section className="space-y-2 pt-2 border-t border-current/15">
            <div className="flex items-center justify-between font-bold">
              <span className="opacity-80">TTS SPEECH RATE</span>
              <span className="text-swiss-red">[{settings.ttsRate}X]</span>
            </div>
            <div className="flex items-center gap-2">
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
                  {rate}X
                </button>
              ))}
            </div>
          </section>
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t-2 border-current flex items-center justify-between font-mono">
          <button
            onClick={onResetSettings}
            className="px-3 py-1.5 border border-current/20 hover:border-current text-xs uppercase cursor-pointer"
          >
            RESET DEFAULTS
          </button>
          <button
            onClick={onClose}
            className="px-5 py-1.5 bg-current text-theme-paper-bg font-bold text-xs uppercase cursor-pointer hover:opacity-90"
          >
            CONFIRM & CLOSE
          </button>
        </div>
      </div>
    </div>
  );
};
