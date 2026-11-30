import React, { useId } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/components/ui/m3e';
import { M3ESwitch } from '@/components/ui/M3ESwitch';
import { DEFAULT_M3E_SEED } from '@/schemas/reader';
import { THEME_CONFIGS, type ReaderSettings } from '@/types/reader';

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
    <div className="space-y-5">
      <section className="space-y-2.5">
        <h4 className="text-sm font-semibold">主题配色</h4>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-2">
          {THEME_CONFIGS.map(t => {
            const isSelected = settings.theme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onUpdateSettings({ theme: t.id })}
                className={cn(
                  'flex min-w-0 cursor-pointer items-center gap-2.5 rounded-m3e-md border p-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary',
                  isSelected
                    ? 'border-m3e-primary bg-m3e-primary-container text-m3e-on-primary-container'
                    : 'border-m3e-outline-variant/70 text-m3e-on-surface hover:bg-m3e-state-hover',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-m3e-sm border font-serif text-xs',
                    t.bg,
                    t.text,
                    t.border,
                  )}
                >
                  {isSelected ? <Check className="size-4" /> : 'Aa'}
                </span>
                <span className="text-xs font-semibold">{t.name}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="space-y-3 border-t border-m3e-outline-variant/60 pt-4">
        <h4 className="text-sm font-semibold">动态配色</h4>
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

      <section className="space-y-3 border-t border-m3e-outline-variant/60 pt-4">
        <h4 className="text-sm font-semibold">扩展功能</h4>
        <div className="flex items-center justify-between gap-4 py-1">
          <div>
            <div id={mermaidToggleLabelId} className="font-bold text-xs text-m3e-on-surface">
              Mermaid 矢量图表引擎
            </div>
            <div className="text-xs text-m3e-on-surface-variant">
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
      </section>
    </div>
  );
};
