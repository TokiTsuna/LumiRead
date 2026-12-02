import type { ReactNode } from 'react';
import { m3eConnectedGroup, m3eConnectedSegment } from '@/components/ui/m3e';

interface SettingsChoicesProps<Value extends string> {
  label: string;
  target?: string;
  value: Value;
  options: readonly { value: Value; label: string; icon?: ReactNode }[];
  onChange: (value: Value) => void;
  disabled?: boolean;
}

export function SettingsChoices<Value extends string>({
  label,
  target,
  value,
  options,
  onChange,
  disabled,
}: SettingsChoicesProps<Value>) {
  return (
    <div data-setting={target} className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm font-medium">{label}</span>
      <div
        role="group"
        aria-label={label}
        className={m3eConnectedGroup('min-w-0 max-w-full flex-wrap')}
      >
        {options.map(option => (
          <button
            key={option.value}
            type="button"
            disabled={disabled}
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
            className={m3eConnectedSegment({
              active: value === option.value,
              className: 'h-auto min-h-8 px-2.5 py-1 text-center',
            })}
          >
            {option.icon}
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
