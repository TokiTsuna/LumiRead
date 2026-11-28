import { useId, type ReactElement } from 'react';
import { SettingSlider } from '@/components/settings/SettingSlider';
import { M3ESwitch } from '@/components/ui/M3ESwitch';
import {
  ambientSoundTypeSchema,
  type AmbientSoundType,
  type ReaderSettings,
} from '@/schemas/reader';
import { DEFAULT_SETTINGS } from '@/services/storage';

interface SettingsFocusTabProps {
  settings: ReaderSettings;
  onUpdateSettings: (settings: Partial<ReaderSettings>) => void;
}

const SOUND_LABELS: Record<AmbientSoundType, string> = {
  off: '关闭',
  white: '白噪音',
  pink: '粉红噪音',
  brown: '布朗噪音',
  rain: '柔和雨声',
};

function asPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export function SettingsFocusTab({
  settings,
  onUpdateSettings,
}: SettingsFocusTabProps): ReactElement {
  const id = useId();
  const rulerOn = settings.focusRulerEnabled ?? false;
  return (
    <div className="space-y-4">
      <div className="space-y-4 rounded-m3e-lg border border-m3e-outline-variant/60 bg-m3e-container-low p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-1">
            <span id={`${id}-ruler`} className="font-semibold">
              阅读标尺
            </span>
            <p id={`${id}-ruler-help`} className="text-m3e-on-surface-variant">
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
        {rulerOn ? (
          <div className="space-y-4">
            <SettingSlider
              label="阅读带高度"
              value={settings.focusRulerHeight ?? DEFAULT_SETTINGS.focusRulerHeight ?? 48}
              min={24}
              max={160}
              step={1}
              unit=" px"
              onChange={focusRulerHeight => onUpdateSettings({ focusRulerHeight })}
            />
            <SettingSlider
              label="遮罩暗度"
              value={settings.focusRulerDimOpacity ?? DEFAULT_SETTINGS.focusRulerDimOpacity ?? 0.35}
              min={0}
              max={0.85}
              step={0.01}
              formatValue={asPercent}
              onChange={focusRulerDimOpacity => onUpdateSettings({ focusRulerDimOpacity })}
            />
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-3 border-t border-m3e-outline-variant/60 pt-4">
          <span id={`${id}-bionic`} className="font-semibold">
            仿生强调
          </span>
          <M3ESwitch
            aria-labelledby={`${id}-bionic`}
            checked={settings.bionicEmphasisEnabled ?? false}
            onCheckedChange={bionicEmphasisEnabled => onUpdateSettings({ bionicEmphasisEnabled })}
          />
        </div>
      </div>
      <div className="space-y-4 rounded-m3e-lg border border-m3e-outline-variant/60 bg-m3e-container-low p-4">
        <div className="space-y-2">
          <label htmlFor={`${id}-sound`} className="block font-semibold">
            环境音景
          </label>
          <select
            id={`${id}-sound`}
            value={settings.ambientSoundType ?? 'off'}
            className="w-full cursor-pointer rounded-m3e-md border border-m3e-outline-variant/75 bg-m3e-container-lowest px-3 py-2.5 text-m3e-on-surface focus-visible:outline-2 focus-visible:outline-m3e-primary [color-scheme:light_dark]"
            onChange={event => {
              const result = ambientSoundTypeSchema.safeParse(event.currentTarget.value);
              if (result.success) onUpdateSettings({ ambientSoundType: result.data });
            }}
          >
            {ambientSoundTypeSchema.options.map(type => (
              <option key={type} value={type}>
                {SOUND_LABELS[type]}
              </option>
            ))}
          </select>
        </div>
        <SettingSlider
          label="环境音量"
          value={settings.ambientSoundVolume ?? DEFAULT_SETTINGS.ambientSoundVolume ?? 0.25}
          min={0}
          max={1}
          step={0.01}
          formatValue={asPercent}
          onChange={ambientSoundVolume => onUpdateSettings({ ambientSoundVolume })}
        />
      </div>
      <div className="rounded-m3e-lg border border-m3e-outline-variant/60 bg-m3e-container-low p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-1">
            <span id={`${id}-gamepad`} className="font-semibold">
              蓝牙手柄翻页
            </span>
            <p id={`${id}-gamepad-help`} className="text-m3e-on-surface-variant">
              支持 8BitDo、Joy-Con、Xbox / PS 等标准蓝牙手柄（未连接时零占用）。
            </p>
          </div>
          <M3ESwitch
            aria-labelledby={`${id}-gamepad`}
            aria-describedby={`${id}-gamepad-help`}
            checked={settings.enableGamepad ?? true}
            onCheckedChange={enableGamepad => onUpdateSettings({ enableGamepad })}
          />
        </div>
      </div>
    </div>
  );
}
