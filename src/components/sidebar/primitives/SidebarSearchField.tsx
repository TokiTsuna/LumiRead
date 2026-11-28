import { Search, X } from 'lucide-react';
import type { ReactElement, ReactNode, Ref } from 'react';
import { cn, m3eIconButton } from '@/components/ui/m3e';

interface SidebarSearchFieldProps {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  clearLabel?: string;
  inputRef?: Ref<HTMLInputElement>;
  trailing?: ReactNode;
  className?: string;
}

export function SidebarSearchField({
  label,
  placeholder,
  value,
  onChange,
  clearLabel = '清空筛选',
  inputRef,
  trailing,
  className,
}: SidebarSearchFieldProps): ReactElement {
  return (
    <div
      className={cn(
        'flex h-7 min-w-0 flex-1 items-center gap-1 rounded-full border border-transparent bg-m3e-container-high/80 pl-2 pr-0.5 text-m3e-on-surface-variant transition-colors duration-m3e-effects ease-m3e-effects focus-within:border-m3e-primary focus-within:bg-m3e-surface',
        className,
      )}
    >
      <Search aria-hidden="true" className="size-[13px] shrink-0" />
      <input
        ref={inputRef}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={event => onChange(event.target.value)}
        className="min-w-0 flex-1 bg-transparent text-xs text-m3e-on-surface outline-none placeholder:text-m3e-on-surface-variant [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none"
      />
      {value ? (
        <button
          type="button"
          aria-label={clearLabel}
          className={m3eIconButton({
            size: 'sm',
            className: 'size-5 p-0 motion-reduce:active:scale-100',
          })}
          onClick={event => {
            event.currentTarget.parentElement
              ?.querySelector('input')
              ?.focus({ preventScroll: true });
            onChange('');
          }}
        >
          <X aria-hidden="true" className="size-3" />
        </button>
      ) : null}
      {trailing}
    </div>
  );
}
