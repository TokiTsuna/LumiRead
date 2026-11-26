import React, { useId } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/components/ui/m3e';
import { M3ESwitch } from '@/components/ui/M3ESwitch';
import { ReaderSettings, THEME_CONFIGS } from '../../types/reader';

export interface SettingsAppearanceTabProps {
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
}

export const SettingsAppearanceTab: React.FC<SettingsAppearanceTabProps> = ({
  settings,
  onUpdateSettings,
}) => {
  const mermaidToggleLabelId = useId();

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Theme Color Cards */}
      <div className="space-y-3">
        <h3 className="text-[11px] font-mono font-bold text-m3e-on-surface-variant uppercase tracking-wider">
          // 主题配色方案 (COLOR THEMES)
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {THEME_CONFIGS.map(t => {
            const isSelected = settings.theme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onUpdateSettings({ theme: t.id })}
                className={cn(
                  'p-4 rounded-m3e-lg border text-left flex items-center justify-between gap-3 cursor-pointer group transition-[background-color,border-color,box-shadow,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary',
                  isSelected
                    ? 'bg-m3e-primary-container text-m3e-on-primary-container border-m3e-primary ring-1 ring-m3e-primary shadow-m3e-1'
                    : 'bg-m3e-container-low text-m3e-on-surface border-m3e-outline-variant/70 hover:bg-m3e-container-default hover:border-m3e-outline',
                )}
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm">{t.name}</span>
                    {isSelected && (
                      <span className="rounded-full bg-m3e-primary text-m3e-on-primary px-2 py-0.5 font-mono text-[9px] font-bold">
                        ACTIVE
                      </span>
                    )}
                  </div>
                  <p
                    className={cn(
                      'text-[11px] font-sans',
                      isSelected ? 'text-m3e-on-primary-container' : 'text-m3e-on-surface-variant',
                    )}
                  >
                    {t.desc}
                  </p>
                </div>

                {/* Theme Swatch Preview */}
                <div
                  aria-hidden="true"
                  className={cn(
                    'flex size-10 shrink-0 items-center justify-center rounded-m3e-md border-2 font-serif text-xs font-bold shadow-m3e-1',
                    t.bg,
                    t.text,
                    t.border,
                  )}
                >
                  {isSelected ? <Check className="size-4 stroke-[3]" /> : 'Aa'}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Functional Toggles */}
      <div className="p-4 rounded-m3e-lg bg-m3e-container-low border border-m3e-outline-variant/60 space-y-3">
        <h3 className="text-[11px] font-mono font-bold text-m3e-on-surface-variant uppercase tracking-wider">
          // 功能与扩展开关 (EXTENSIONS)
        </h3>
        <div className="flex items-center justify-between gap-4 py-1">
          <div>
            <div id={mermaidToggleLabelId} className="font-bold text-xs text-m3e-on-surface">
              Mermaid 矢量图表引擎
            </div>
            <div className="text-[10px] text-m3e-on-surface-variant">
              自动将 Markdown 中的 Mermaid 代码块渲染为交互式矢量图表
            </div>
          </div>
          <M3ESwitch
            checked={settings.enableMermaid}
            onCheckedChange={next => onUpdateSettings({ enableMermaid: next })}
            aria-labelledby={mermaidToggleLabelId}
          />
        </div>
      </div>
    </div>
  );
};
