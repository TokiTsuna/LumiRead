import { useId } from 'react';
import { Check } from 'lucide-react';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { SettingsChoices } from '@/components/settings/SettingsChoices';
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

interface SettingsAppearanceTabProps {
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
}

export function SettingsAppearanceTab({ settings, onUpdateSettings }: SettingsAppearanceTabProps) {
  const id = useId();
  const dynamicEnabled = settings.m3eDynamicEnabled ?? false;
  const followCover = settings.m3eFollowCover ?? false;
  const seed = settings.m3eSeed?.toLowerCase() ?? DEFAULT_M3E_SEED;
  const showSeed = dynamicEnabled && !followCover;
  const switches = [
    {
      key: 'm3eDynamicEnabled',
      label: '启用动态强调色',
      checked: dynamicEnabled,
      description: '从种子色生成界面强调色，保留原有正文纸张色彩。',
    },
    {
      key: 'm3eFollowCover',
      label: '跟随当前书籍封面取色',
      checked: followCover,
      disabled: !dynamicEnabled,
    },
    {
      key: 'enableMermaid',
      label: 'Mermaid 矢量图表引擎',
      checked: settings.enableMermaid,
      description: '自动将 Markdown 中的 Mermaid 代码块渲染为交互式矢量图表。',
    },
    {
      key: 'showCodeLineNumbers',
      label: '显示代码行号',
      checked: settings.showCodeLineNumbers ?? false,
      description: '在 Markdown 代码块左侧显示等宽行号。',
    },
  ] as const;

  function renderSwitch(option: (typeof switches)[number]) {
    const { key, label, checked } = option;
    const labelId = `${id}-${key}`;
    const description = 'description' in option ? option.description : undefined;
    return (
      <div
        data-setting={key}
        data-setting-fallback={
          key === 'm3eDynamicEnabled' && !dynamicEnabled
            ? 'm3eSeed'
            : key === 'm3eFollowCover' && followCover
              ? 'm3eSeed'
              : undefined
        }
        className="flex items-center justify-between gap-3"
      >
        <div>
          <span id={labelId} className="text-sm font-medium">
            {label}
          </span>
          {description ? (
            <p id={`${labelId}-help`} className="text-xs text-m3e-on-surface-variant">
              {description}
            </p>
          ) : null}
        </div>
        <M3ESwitch
          checked={checked}
          disabled={'disabled' in option && option.disabled}
          aria-labelledby={labelId}
          aria-describedby={description ? `${labelId}-help` : undefined}
          onCheckedChange={next => onUpdateSettings({ [key]: next })}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <SettingsCard title="主题配色" target="theme">
        <div className="grid grid-cols-2 gap-2">
          {THEME_CONFIGS.map(theme => {
            const selected = settings.theme === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                aria-pressed={selected}
                onClick={() => onUpdateSettings({ theme: theme.id })}
                className={cn(
                  'relative min-w-0 overflow-hidden rounded-m3e-md border text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary',
                  selected
                    ? 'border-m3e-primary bg-m3e-primary-container text-m3e-on-primary-container'
                    : 'border-m3e-outline-variant bg-m3e-container-low hover:bg-m3e-state-hover',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    `theme-${theme.id}`,
                    'flex h-[64px] items-center justify-between gap-2 px-3',
                  )}
                >
                  <span>
                    <span className="block font-serif text-2xl leading-none">Aa</span>
                    <span className="mt-1 block h-0.5 w-9 max-w-full rounded-full bg-current opacity-40" />
                    <span className="mt-1 block h-0.5 w-6 max-w-full rounded-full bg-current opacity-25" />
                  </span>
                  <span className="flex flex-wrap gap-1">
                    <span className="size-2.5 rounded-full bg-m3e-primary" />
                    <span className="size-2.5 rounded-full border border-m3e-outline-variant bg-m3e-primary-container" />
                  </span>
                </span>
                <span className="block min-h-[54px] px-2.5 py-2">
                  <span className="flex items-center justify-between gap-1 text-xs font-semibold">
                    {theme.name}
                    {selected ? <Check aria-hidden="true" className="size-3.5 shrink-0" /> : null}
                  </span>
                  <span className="block text-[11px]">{theme.desc}</span>
                </span>
              </button>
            );
          })}
        </div>
      </SettingsCard>

      <SettingsCard title="M3E 动态配色">
        {renderSwitch(switches[0])}
        <div className="workbench-setting-divider">{renderSwitch(switches[1])}</div>
        <div className="workbench-disclosure" data-expanded={showSeed} inert={!showSeed}>
          <div className="min-h-0 overflow-hidden">
            <fieldset
              data-setting={showSeed ? 'm3eSeed' : undefined}
              className="min-w-0 space-y-2 px-1 pb-2"
            >
              <legend className="text-sm font-medium">种子色</legend>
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
                      'grid size-7 place-items-center rounded-full border border-m3e-outline text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary',
                      seed === color &&
                        'ring-2 ring-m3e-primary ring-offset-2 ring-offset-m3e-container-low',
                      swatch,
                    )}
                  >
                    {seed === color ? <Check aria-hidden="true" className="size-4" /> : null}
                  </button>
                ))}
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="color"
                    aria-label="自定义种子色"
                    value={seed}
                    onChange={event => onUpdateSettings({ m3eSeed: event.currentTarget.value })}
                    className="workbench-color-input size-8 cursor-pointer rounded-full border border-m3e-outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary"
                  />
                  <span className="font-mono tabular-nums">{seed.toUpperCase()}</span>
                </label>
              </div>
            </fieldset>
          </div>
        </div>
      </SettingsCard>

      <SettingsCard title="扩展内容渲染">
        {renderSwitch(switches[2])}
        <div className="workbench-setting-divider">
          <SettingsChoices
            target="mermaidLook"
            label="视觉风格"
            value={settings.mermaidLook ?? 'classic'}
            disabled={!settings.enableMermaid}
            options={[
              { value: 'classic', label: '经典矢量' },
              { value: 'handDrawn', label: '手绘草图' },
            ]}
            onChange={mermaidLook => onUpdateSettings({ mermaidLook })}
          />
        </div>
        <div className="workbench-setting-divider">{renderSwitch(switches[3])}</div>
      </SettingsCard>
    </div>
  );
}
