import React, { useId } from 'react';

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
}) => {
  const inputId = useId();
  const valueText = formatValue ? formatValue(value) : `${value}${unit ?? ''}`;
  const decimals = stepDecimals(step);

  const clampValue = (next: number): number =>
    Number(Math.min(max, Math.max(min, next)).toFixed(decimals));

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <label htmlFor={inputId} className="text-current/90 font-medium">
          {label}
        </label>
        <span className="font-mono text-swiss-red font-bold text-sm">{valueText}</span>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label={`减小${label}`}
          onClick={() => onChange(clampValue(value - step))}
          className="w-7 h-7 rounded-none bg-current/10 hover:bg-current/20 border border-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
        >
          −
        </button>
        <input
          id={inputId}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-valuetext={valueText}
          onChange={e => onChange(Number(e.target.value))}
          className="flex-1 accent-swiss-red h-1.5 bg-current/30 rounded-none cursor-pointer"
        />
        <button
          type="button"
          aria-label={`增大${label}`}
          onClick={() => onChange(clampValue(value + step))}
          className="w-7 h-7 rounded-none bg-current/10 hover:bg-current/20 border border-current/20 flex items-center justify-center font-bold text-sm cursor-pointer"
        >
          +
        </button>
      </div>
    </div>
  );
};
