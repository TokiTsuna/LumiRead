import type { ReactElement } from 'react';
import { Check, X } from 'lucide-react';
import { cn } from '@/components/ui/m3e';

export interface M3ESwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
}

/**
 * Material 3 Expressive 52x32px switch primitive with spatial-fast spring thumb morphing
 * (16px off -> 24px on -> 28px pressed) and embedded Check/X glyphs.
 */
export function M3ESwitch({
  checked,
  onCheckedChange,
  disabled = false,
  id,
  className,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
}: M3ESwitchProps): ReactElement {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      disabled={disabled}
      data-state={checked ? 'checked' : 'unchecked'}
      onClick={() => {
        if (!disabled) onCheckedChange(!checked);
      }}
      className={cn(
        'group/switch relative inline-flex h-8 w-[52px] shrink-0 items-center rounded-full border-2 transition-[background-color,border-color] duration-m3e-effects ease-m3e-effects focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary enabled:cursor-pointer disabled:opacity-45 disabled:pointer-events-none',
        checked
          ? 'border-m3e-primary bg-m3e-primary'
          : 'border-m3e-outline bg-m3e-container-highest',
        className,
      )}
    >
      {/* Keep carrier outside [data-m3e-motion='spatial'] so reduced-motion keeps translate-x-5 intact. */}
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none flex size-7 items-center justify-center transition-transform duration-m3e-spatial-fast ease-m3e-spatial-fast',
          checked ? 'translate-x-5' : 'translate-x-0',
        )}
      >
        <span
          data-switch-thumb="true"
          className={cn(
            'inline-flex items-center justify-center rounded-full transition-[width,height,background-color,color,box-shadow] duration-m3e-spatial-fast ease-m3e-spatial-fast group-active/switch:size-7',
            checked
              ? 'size-6 bg-m3e-on-primary text-m3e-primary shadow-m3e-1'
              : 'size-4 bg-m3e-outline text-m3e-container-lowest group-hover/switch:bg-m3e-on-surface-variant',
          )}
        >
          {checked ? (
            <Check aria-hidden="true" data-switch-icon="check" className="size-3.5 stroke-[3]" />
          ) : (
            <X aria-hidden="true" data-switch-icon="x" className="size-2.5 stroke-[3]" />
          )}
        </span>
      </span>
    </button>
  );
}
