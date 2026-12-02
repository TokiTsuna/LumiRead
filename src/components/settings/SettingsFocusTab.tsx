import { useId, type ReactElement } from 'react';
import { Ban, CloudRain, Waves } from 'lucide-react';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { SettingsChoices } from '@/components/settings/SettingsChoices';
import { SettingSlider } from '@/components/settings/SettingSlider';
import { SOUND_LABELS } from '@/components/settings/settingsCatalog';
import { M3ESwitch } from '@/components/ui/M3ESwitch';
import { ambientSoundTypeSchema, type ReaderSettings } from '@/schemas/reader';
import { DEFAULT_SETTINGS } from '@/services/storage';

interface SettingsFocusTabProps {
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
}

const DEFAULT_RULER_HEIGHT = DEFAULT_SETTINGS.focusRulerHeight ?? 48;
const DEFAULT_RULER_OPACITY = DEFAULT_SETTINGS.focusRulerDimOpacity ?? 0.35;
const DEFAULT_SOUND_VOLUME = DEFAULT_SETTINGS.ambientSoundVolume ?? 0.25;

function asPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export function SettingsFocusTab({
  settings,
  onUpdateSettings,
}: SettingsFocusTabProps): ReactElement {
  const id = useId();
  const rulerOn = settings.focusRulerEnabled ?? false;
  const ambient = settings.ambientSoundType ?? 'off';
  const switchRows = [
    {
      key: 'bionicEmphasisEnabled',
      label: '仿生强调',
      description: '加粗中英文词首，帮助视线定位。',
    },
    { key: 'spoilerFreeToc', label: '无剧透目录', description: '模糊目录中尚未阅读的章节标题。' },
    {
      key: 'enableGamepad',
      label: '蓝牙手柄翻页',
      description: '支持 8BitDo、Joy-Con、Xbox / PS 等标准蓝牙手柄。',
    },
  ] as const;

  function renderSwitch({ key, label, description }: (typeof switchRows)[number]): ReactElement {
    return (
      <div data-setting={key} className="flex items-center justify-between gap-3">
        <div>
          <span id={`${id}-${key}`} className="text-sm font-medium">
            {label}
          </span>
          <p id={`${id}-${key}-help`} className="text-xs text-m3e-on-surface-variant">
            {description}
          </p>
        </div>
        <M3ESwitch
          aria-labelledby={`${id}-${key}`}
          aria-describedby={`${id}-${key}-help`}
          checked={settings[key] ?? DEFAULT_SETTINGS[key] ?? false}
          onCheckedChange={checked => onUpdateSettings({ [key]: checked })}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <SettingsCard title="视觉聚焦辅助">
        <div
          data-setting="focusRulerEnabled"
          data-setting-fallback="focusRulerHeight focusRulerDimOpacity"
          className="flex items-center justify-between gap-3"
        >
          <div>
            <span id={`${id}-ruler`} className="text-sm font-medium">
              阅读标尺
            </span>
            <p id={`${id}-ruler-help`} className="text-xs text-m3e-on-surface-variant">
              在正文上移动鼠标，或按 ↑ / ↓ 移动阅读带。
            </p>
          </div>
          <M3ESwitch
            aria-labelledby={`${id}-ruler`}
            aria-describedby={`${id}-ruler-help`}
            checked={rulerOn}
            onCheckedChange={focusRulerEnabled => onUpdateSettings({ focusRulerEnabled })}
          />
        </div>
        <div className="workbench-disclosure" data-expanded={rulerOn} inert={!rulerOn}>
          <div className="min-h-0 overflow-hidden">
            <div className="space-y-3 border-l-2 border-m3e-primary pl-3">
              <SettingSlider
                target={rulerOn ? 'focusRulerHeight' : undefined}
                label="阅读带高度"
                value={settings.focusRulerHeight ?? DEFAULT_RULER_HEIGHT}
                defaultValue={DEFAULT_RULER_HEIGHT}
                min={24}
                max={160}
                step={1}
                unit=" px"
                onChange={focusRulerHeight => onUpdateSettings({ focusRulerHeight })}
              />
              <SettingSlider
                target={rulerOn ? 'focusRulerDimOpacity' : undefined}
                label="遮罩暗度"
                value={settings.focusRulerDimOpacity ?? DEFAULT_RULER_OPACITY}
                defaultValue={DEFAULT_RULER_OPACITY}
                min={0}
                max={0.85}
                step={0.01}
                formatValue={asPercent}
                onChange={focusRulerDimOpacity => onUpdateSettings({ focusRulerDimOpacity })}
              />
            </div>
          </div>
        </div>
        <div className="workbench-setting-divider">{renderSwitch(switchRows[0])}</div>
        <div className="workbench-setting-divider">{renderSwitch(switchRows[1])}</div>
      </SettingsCard>
      <SettingsCard title="环境音景">
        <SettingsChoices
          target="ambientSoundType"
          label="音景"
          value={ambient}
          options={ambientSoundTypeSchema.options.map(value => {
            const Icon = value === 'off' ? Ban : value === 'rain' ? CloudRain : Waves;
            return {
              value,
              label: SOUND_LABELS[value],
              icon: <Icon aria-hidden="true" className="size-3.5" />,
            };
          })}
          onChange={ambientSoundType => onUpdateSettings({ ambientSoundType })}
        />
        <div className="workbench-setting-divider">
          <SettingSlider
            target="ambientSoundVolume"
            label="环境音量"
            disabled={ambient === 'off'}
            description={ambient === 'off' ? '选择音景后可调节音量' : undefined}
            value={settings.ambientSoundVolume ?? DEFAULT_SOUND_VOLUME}
            defaultValue={DEFAULT_SOUND_VOLUME}
            min={0}
            max={1}
            step={0.01}
            formatValue={asPercent}
            onChange={ambientSoundVolume => onUpdateSettings({ ambientSoundVolume })}
          />
        </div>
      </SettingsCard>
      <SettingsCard title="交互外设">{renderSwitch(switchRows[2])}</SettingsCard>
    </div>
  );
}
