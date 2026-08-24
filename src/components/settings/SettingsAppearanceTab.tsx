import React from 'react';
import { Check } from 'lucide-react';
import { ReaderSettings, THEME_CONFIGS } from '../../types/reader';

export interface SettingsAppearanceTabProps {
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
}

export const SettingsAppearanceTab: React.FC<SettingsAppearanceTabProps> = ({
  settings,
  onUpdateSettings,
}) => {
  return (
            <div className="space-y-6 animate-fadeIn">
              {/* Theme Color Cards */}
              <div className="space-y-3">
                <label className="text-[11px] font-mono font-bold text-current/90 uppercase tracking-wider block">
                  // 主题配色方案 (COLOR THEMES)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {THEME_CONFIGS.map(t => {
                    const isSelected = settings.theme === t.id;
                    return (
                      <button
                        key={t.id}
                        onClick={() => onUpdateSettings({ theme: t.id })}
                        className={`p-4 rounded-none border text-left transition-all cursor-pointer flex items-center justify-between group ${t.bg} ${t.text} ${
                          isSelected
                            ? 'ring-2 ring-swiss-red border-swiss-red shadow-none'
                            : 'border-current/20 hover:border-current/30 opacity-95 hover:opacity-100'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm">{t.name}</span>
                            {isSelected && (
                              <span className="px-1.5 py-0.2 bg-swiss-red text-white font-mono text-[9px] font-bold rounded-none">
                                ACTIVE
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] opacity-75 font-sans">{t.desc}</p>
                        </div>

                        {/* Theme Swatch Dot */}
                        <div className="flex items-center gap-1.5">
                          <div
                            className={`w-6 h-6 rounded-none border border-current/20 shadow-none flex items-center justify-center ${
                              isSelected ? 'ring-2 ring-offset-2 ring-swiss-red' : ''
                            }`}
                          >
                            {isSelected && <Check className="w-3.5 h-3.5 text-swiss-red stroke-[3]" />}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Functional Toggles */}
              <div className="p-4 rounded-none bg-current/10 border border-current/20 space-y-3">
                <label className="text-[11px] font-mono font-bold text-current/90 uppercase tracking-wider block">
                  // 功能与扩展开关 (EXTENSIONS)
                </label>
                <div className="flex items-center justify-between py-1">
                  <div>
                    <div className="font-bold text-xs text-current">Mermaid 矢量图表引擎</div>
                    <div className="text-[10px] text-current/80">
                      自动将 Markdown 中的 Mermaid 代码块渲染为交互式矢量图表
                    </div>
                  </div>
                  <button
                    onClick={() => onUpdateSettings({ enableMermaid: !settings.enableMermaid })}
                    className={`w-12 h-6 rounded-none transition-colors cursor-pointer relative p-0.5 ${
                      settings.enableMermaid ? 'bg-swiss-red' : 'bg-current/30'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-none bg-white transition-transform ${
                        settings.enableMermaid ? 'translate-x-6' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>
  );
};
