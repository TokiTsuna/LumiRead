import React, { useId } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/components/ui/m3e';
import { M3ESwitch } from '@/components/ui/M3ESwitch';
import { DEFAULT_M3E_SEED } from '@/schemas/reader';
import { ReaderSettings, THEME_CONFIGS } from '../../types/reader';

const SEED_PRESETS = [
  { label: '鸢尾紫', color: DEFAULT_M3E_SEED, swatch: 'bg-[#6750a4]' },
  { label: '海湾蓝', color: '#386a9c', swatch: 'bg-[#386a9c]' },
  { label: '松针绿', color: '#3a7659', swatch: 'bg-[#3a7659]' },
  { label: '石榴红', color: '#a64059', swatch: 'bg-[#a64059]' },
  { label: '蜜蜡金', color: '#926915', swatch: 'bg-[#926915]' },
] as const;

export interface SettingsAppearanceTabProps {
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
}

export const SettingsAppearanceTab: React.FC<SettingsAppearanceTabProps> = ({
  settings,
  onUpdateSettings,
}) => {
  const mermaidToggleLabelId = useId();
  const codeLineNumbersToggleLabelId = useId();
  const dynamicToggleLabelId = useId();
  const coverToggleLabelId = useId();
  const dynamicEnabled = settings.m3eDynamicEnabled ?? false;
  const followCover = settings.m3eFollowCover ?? false;
  const seed = settings.m3eSeed?.toLowerCase() ?? DEFAULT_M3E_SEED;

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

      <section className="space-y-3 rounded-m3e-lg border border-m3e-outline-variant/60 bg-m3e-container-low p-4">
        <h3 className="text-xs font-bold text-m3e-on-surface">M3E 动态配色</h3>
        <div className="flex items-center justify-between gap-4">
          <span id={dynamicToggleLabelId} className="text-xs text-m3e-on-surface">
            启用动态强调色
          </span>
          <M3ESwitch
            aria-labelledby={dynamicToggleLabelId}
            checked={dynamicEnabled}
            onCheckedChange={m3eDynamicEnabled => onUpdateSettings({ m3eDynamicEnabled })}
          />
        </div>
        <div className="flex items-center justify-between gap-4">
          <span id={coverToggleLabelId} className="text-xs text-m3e-on-surface">
            跟随当前书籍封面取色
          </span>
          <M3ESwitch
            aria-labelledby={coverToggleLabelId}
            checked={followCover}
            disabled={!dynamicEnabled}
            onCheckedChange={m3eFollowCover => onUpdateSettings({ m3eFollowCover })}
          />
        </div>
        {dynamicEnabled && !followCover ? (
          <fieldset className="space-y-2">
            <legend className="text-xs text-m3e-on-surface">种子色</legend>
            <div className="flex flex-wrap items-center gap-2">
              {SEED_PRESETS.map(({ label, color, swatch }) => (
                <button
                  key={color}
                  type="button"
                  aria-label={label}
                  aria-pressed={seed === color}
                  title={label}
                  onClick={() => onUpdateSettings({ m3eSeed: color })}
                  className={cn(
                    'size-7 rounded-full border border-m3e-outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary',
                    seed === color
                      ? 'ring-2 ring-m3e-primary ring-offset-2 ring-offset-m3e-container-low'
                      : '',
                    swatch,
                  )}
                />
              ))}
              <label className="flex items-center gap-2 text-xs text-m3e-on-surface">
                <input
                  type="color"
                  value={seed}
                  onChange={event => onUpdateSettings({ m3eSeed: event.currentTarget.value })}
                  className="size-8 cursor-pointer rounded-m3e-sm border border-m3e-outline bg-m3e-container-low"
                />
                自定义种子色
              </label>
            </div>
          </fieldset>
        ) : null}
      </section>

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
        <label className="flex items-center justify-between gap-4 py-1 text-xs text-m3e-on-surface">
          <span className="font-bold">视觉风格</span>
          <select
            value={settings.mermaidLook ?? 'classic'}
            onChange={({ currentTarget }) =>
              onUpdateSettings({
                mermaidLook: currentTarget.value === 'handDrawn' ? 'handDrawn' : 'classic',
              })
            }
            className="rounded-m3e-sm border border-m3e-outline-variant bg-m3e-container-high px-2 py-1.5 focus-visible:outline-m3e-primary"
          >
            <option value="classic">经典矢量</option>
            <option value="handDrawn">手绘草图</option>
          </select>
        </label>
        <div className="flex items-center justify-between gap-4 py-1">
          <span id={codeLineNumbersToggleLabelId} className="font-bold text-xs text-m3e-on-surface">
            显示代码行号
          </span>
          <M3ESwitch
            checked={settings.showCodeLineNumbers ?? false}
            onCheckedChange={showCodeLineNumbers => onUpdateSettings({ showCodeLineNumbers })}
            aria-labelledby={codeLineNumbersToggleLabelId}
          />
        </div>
      </div>
    </div>
  );
};
