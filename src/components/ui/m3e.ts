import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      radius: ['m3e-xs', 'm3e-sm', 'm3e-md', 'm3e-lg', 'm3e-xl', 'm3e-full'],
      shadow: ['m3e-1', 'm3e-2', 'm3e-3'],
      ease: ['m3e-spatial-fast', 'm3e-spatial-default', 'm3e-effects', 'm3e-effects-fast'],
    },
    classGroups: {
      duration: [{ duration: ['m3e-spatial-fast', 'm3e-spatial-default', 'm3e-effects'] }],
    },
  },
});

/** Merge Tailwind and M3E custom utility classes without conflict. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export const M3E_POPOVER_CLASSES =
  'm3e-popover fixed z-50 max-h-[calc(100dvh-1rem)] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-m3e-lg border border-m3e-outline-variant/75 bg-m3e-container-high/95 p-1 font-sans text-xs text-m3e-on-surface shadow-m3e-3 backdrop-blur-md outline-none select-none';

export const M3E_MENU_ITEM_CLASSES =
  'flex w-full items-center gap-2 rounded-m3e-sm px-2.5 py-1.5 text-left transition-colors enabled:cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-m3e-primary disabled:opacity-40';

export const M3E_UPDATE_TONES = {
  stable: 'bg-m3e-tertiary-container text-m3e-on-tertiary-container',
  active: 'bg-m3e-primary-container text-m3e-on-primary-container',
  warning: 'bg-m3e-error-container text-m3e-on-error-container',
} as const;

export type M3EButtonVariant = 'filled' | 'tonal' | 'outlined' | 'text';
export type M3EButtonSize = 'sm' | 'md';
export type M3EButtonTone = 'default' | 'danger';

export interface M3EButtonOptions {
  variant?: M3EButtonVariant;
  size?: M3EButtonSize;
  tone?: M3EButtonTone;
  className?: string;
}

const BUTTON_BASE =
  'inline-flex items-center justify-center gap-1.5 font-medium select-none rounded-full active:rounded-xl transition-[border-radius,background-color,color,box-shadow,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary enabled:cursor-pointer disabled:opacity-45 disabled:pointer-events-none';

const BUTTON_VARIANTS: Record<M3EButtonTone, Record<M3EButtonVariant, string>> = {
  default: {
    filled:
      'bg-m3e-primary text-m3e-on-primary shadow-m3e-1 hover:shadow-m3e-2 hover:brightness-105',
    tonal:
      'bg-m3e-secondary-container text-m3e-on-secondary-container hover:bg-m3e-primary-container hover:text-m3e-on-primary-container',
    outlined:
      'border border-m3e-outline-variant bg-transparent text-m3e-on-surface hover:bg-m3e-state-hover active:bg-m3e-state-pressed',
    text: 'bg-transparent text-m3e-primary hover:bg-m3e-state-hover active:bg-m3e-state-pressed',
  },
  danger: {
    filled:
      'bg-m3e-error-container text-m3e-on-error-container border border-m3e-outline-variant/60 font-semibold shadow-m3e-1 hover:shadow-m3e-2 hover:brightness-95',
    tonal: 'bg-m3e-error-container text-m3e-on-error-container hover:brightness-95',
    outlined:
      'border border-m3e-outline-variant bg-transparent text-m3e-on-error-container hover:bg-m3e-error-container/60',
    text: 'bg-transparent text-m3e-on-error-container hover:bg-m3e-error-container/50',
  },
};

const BUTTON_SIZES: Record<M3EButtonSize, string> = {
  sm: 'px-3.5 py-1.5 text-xs',
  md: 'px-5 py-2 text-sm',
};

/** Generate Material 3 Expressive pill button utility classes with active shape morphing. */
export function m3eButton({
  variant = 'filled',
  size = 'md',
  tone = 'default',
  className,
}: M3EButtonOptions = {}): string {
  return cn(BUTTON_BASE, BUTTON_VARIANTS[tone][variant], BUTTON_SIZES[size], className);
}

export type M3EIconButtonVariant = 'standard' | 'tonal' | 'outlined' | 'filled';
export type M3EIconButtonSize = 'sm' | 'md';

export interface M3EIconButtonOptions {
  variant?: M3EIconButtonVariant;
  size?: M3EIconButtonSize;
  className?: string;
}

const ICON_BUTTON_BASE =
  'inline-flex items-center justify-center shrink-0 rounded-full active:rounded-m3e-sm transition-[border-radius,background-color,color,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary enabled:cursor-pointer disabled:opacity-45 disabled:pointer-events-none';

const ICON_BUTTON_VARIANTS: Record<M3EIconButtonVariant, string> = {
  standard:
    'text-m3e-on-surface-variant hover:text-m3e-on-surface hover:bg-m3e-state-hover active:bg-m3e-state-pressed',
  tonal:
    'bg-m3e-container-high text-m3e-on-surface hover:bg-m3e-primary-container hover:text-m3e-on-primary-container',
  outlined:
    'border border-m3e-outline-variant text-m3e-on-surface hover:bg-m3e-state-hover active:bg-m3e-state-pressed',
  filled: 'bg-m3e-primary text-m3e-on-primary shadow-m3e-1 hover:shadow-m3e-2',
};

const ICON_BUTTON_SIZES: Record<M3EIconButtonSize, string> = {
  sm: 'size-8 p-1.5',
  md: 'size-9 p-2',
};

/** Generate Material 3 Expressive circular icon button classes with active square-ish morph. */
export function m3eIconButton({
  variant = 'standard',
  size = 'md',
  className,
}: M3EIconButtonOptions = {}): string {
  return cn(ICON_BUTTON_BASE, ICON_BUTTON_VARIANTS[variant], ICON_BUTTON_SIZES[size], className);
}

export type M3ECardVariant = 'elevated' | 'filled' | 'outlined';

export interface M3ECardOptions {
  variant?: M3ECardVariant;
  className?: string;
}

const CARD_BASE =
  'rounded-m3e-lg text-m3e-on-surface transition-[background-color,box-shadow,border-color] duration-m3e-effects ease-m3e-effects';

const CARD_VARIANTS: Record<M3ECardVariant, string> = {
  elevated: 'bg-m3e-container-low shadow-m3e-1 border border-m3e-outline-variant/40',
  filled: 'bg-m3e-container-high border border-transparent',
  outlined: 'bg-m3e-surface border border-m3e-outline-variant',
};

/** Generate Material 3 Expressive tonal surface card classes. */
export function m3eCard({ variant = 'filled', className }: M3ECardOptions = {}): string {
  return cn(CARD_BASE, CARD_VARIANTS[variant], className);
}

export interface M3EChipOptions {
  selected?: boolean;
  interactive?: boolean;
  className?: string;
}

/** Generate Material 3 Expressive filter/assist chip classes. */
export function m3eChip({
  selected = false,
  interactive = true,
  className,
}: M3EChipOptions = {}): string {
  return cn(
    'inline-flex items-center gap-1.5 rounded-m3e-sm border px-3 py-1 text-xs font-medium transition-[border-radius,background-color,color,border-color] duration-m3e-spatial-fast ease-m3e-spatial-fast',
    selected
      ? 'border-transparent bg-m3e-secondary-container text-m3e-on-secondary-container'
      : 'border-m3e-outline-variant bg-m3e-container-low text-m3e-on-surface-variant',
    interactive && 'cursor-pointer active:rounded-m3e-xs focus-visible:outline-2',
    interactive &&
      (selected
        ? 'focus-visible:-outline-offset-2 focus-visible:outline-m3e-on-secondary-container'
        : 'hover:bg-m3e-state-hover focus-visible:outline-offset-2 focus-visible:outline-m3e-primary'),
    className,
  );
}

export interface M3ESegmentedItemOptions {
  selected?: boolean;
  className?: string;
}

/** Generate Material 3 Expressive segmented button item classes. */
export function m3eSegmentedItem({
  selected = false,
  className,
}: M3ESegmentedItemOptions = {}): string {
  return cn(
    'inline-flex items-center justify-center gap-1.5 rounded-full active:rounded-m3e-sm px-3.5 py-1.5 md:enabled:active:px-4 text-xs font-medium cursor-pointer transition-[border-radius,background-color,color,box-shadow,padding] duration-m3e-spatial-fast ease-m3e-spatial-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary',
    selected
      ? 'bg-m3e-secondary-container text-m3e-on-secondary-container shadow-m3e-1'
      : 'text-m3e-on-surface-variant hover:text-m3e-on-surface hover:bg-m3e-state-hover',
    className,
  );
}

export interface M3EConnectedSegmentOptions {
  active?: boolean;
  primary?: boolean;
  className?: string;
}

const CONNECTED_GROUP_BASE =
  'inline-flex items-center gap-0.5 rounded-full border border-m3e-outline-variant/65 bg-m3e-container-low/90 p-0.5';

const CONNECTED_SEGMENT_BASE =
  'inline-flex h-7 items-center justify-center gap-1 text-xs font-medium transition-[border-radius,transform,padding] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m3e-primary enabled:cursor-pointer disabled:opacity-35 disabled:pointer-events-none';

/** Generate Material 3 Expressive connected button group container classes. */
export function m3eConnectedGroup(className?: string): string {
  return cn(CONNECTED_GROUP_BASE, className);
}

/** Generate Material 3 Expressive connected button group segment classes. */
export function m3eConnectedSegment({
  active = false,
  primary = false,
  className,
}: M3EConnectedSegmentOptions = {}): string {
  const shape =
    active || primary
      ? 'rounded-full'
      : 'rounded-m3e-xs first:rounded-l-full last:rounded-r-full active:rounded-m3e-sm';
  const tone = primary
    ? 'bg-[var(--m3e-primary)] text-[color:var(--m3e-on-primary)]'
    : active
      ? 'bg-[var(--m3e-primary-container)] text-[color:var(--m3e-on-primary-container)]'
      : 'text-[color:var(--m3e-on-surface)] hover:bg-m3e-state-hover active:bg-m3e-state-pressed';
  return cn(CONNECTED_SEGMENT_BASE, shape, tone, className);
}
