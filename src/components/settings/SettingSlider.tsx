import React, { useId } from 'react';
import { m3eButton, m3eIconButton } from '@/components/ui/m3e';
import { M3ESlider } from '@/components/ui/M3ESlider';

export interface SettingSliderProps {
  /** 可见标签，同时作为滑块的可访问名称前缀。 */
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** 单位（如 px / rem / x），用于默认的 aria-valuetext 与数值展示。 */
  unit?: string;
  onChange: (value: number) => void;
  /** 自定义展示/播报文本（如「100% 全宽」）；默认 `${value}${unit}`。 */
  formatValue?: (value: number) => string;
  defaultValue?: number;
  disabled?: boolean;
  target?: string;
  description?: string;
  ticks?: readonly [string, string, string];
}

/** 按 step 的小数位数做定点取整，避免 1.75 ± 0.05 之类的浮点噪声。 */
function stepDecimals(step: number): number {
  const text = String(step);
  const dot = text.indexOf('.');
  return dot === -1 ? 0 : text.length - dot - 1;
}

/**
 * SettingSlider
 *
 * 设置面板统一的「标签 + 数值 + ± 按钮 + range」控件。之前 7 份复制粘贴的
 * Slider 模板各自缺失 label 关联与 aria-valuetext；这里一次性做对：
 * useId() 生成 input id，label htmlFor 关联，± 按钮带 aria-label。
 */
export const SettingSlider: React.FC<SettingSliderProps> = ({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
  formatValue,
  defaultValue,
  disabled,
  target,
  description,
  ticks,
}) => {
  const inputId = useId();
  const valueText = formatValue ? formatValue(value) : `${value}${unit ?? ''}`;
  const decimals = stepDecimals(step);

  const clampValue = (next: number): number =>
    Number(Math.min(max, Math.max(min, next)).toFixed(decimals));

  return (
    <div data-setting={target} className="workbench-slider space-y-1">
      <div className="flex items-center justify-between gap-2">
        <div>
          <label htmlFor={inputId} className="text-sm font-medium">
            {label}
          </label>
          {description ? (
            <p className="text-xs text-m3e-on-surface-variant">{description}</p>
          ) : null}
        </div>
        {defaultValue === undefined ? (
          <span className="rounded-full bg-m3e-primary-container px-2.5 py-0.5 font-mono text-xs tabular-nums text-m3e-on-primary-container">
            {valueText}
          </span>
        ) : (
          <button
            type="button"
            disabled={disabled}
            aria-label={`恢复默认${label}（当前 ${valueText}）`}
            title="点击恢复默认"
            onClick={() => onChange(defaultValue)}
            className={m3eButton({
              variant: 'tonal',
              size: 'sm',
              className:
                'workbench-slider-value h-auto min-h-0 shrink-0 px-2.5 py-1 font-mono tabular-nums',
            })}
          >
            {valueText}
          </button>
        )}
      </div>
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          aria-label={`减小${label}`}
          disabled={disabled}
          onClick={() => onChange(clampValue(value - step))}
          className={m3eIconButton({
            variant: 'tonal',
            size: 'sm',
            className: 'size-[26px] p-0 text-sm font-semibold',
          })}
        >
          −
        </button>
        <M3ESlider
          id={inputId}
          value={value}
          min={min}
          max={max}
          step={step}
          valueText={valueText}
          onChange={onChange}
          compact
          disabled={disabled}
          showValueIndicator={false}
        />
        <button
          type="button"
          aria-label={`增大${label}`}
          disabled={disabled}
          onClick={() => onChange(clampValue(value + step))}
          className={m3eIconButton({
            variant: 'tonal',
            size: 'sm',
            className: 'size-[26px] p-0 text-sm font-semibold',
          })}
        >
          +
        </button>
      </div>
      {ticks ? (
        <div
          aria-hidden="true"
          className="flex justify-between gap-1 px-8 text-[11px] text-m3e-on-surface-variant"
        >
          {ticks.map(tick => (
            <span key={tick}>{tick}</span>
          ))}
        </div>
      ) : null}
    </div>
  );
};
