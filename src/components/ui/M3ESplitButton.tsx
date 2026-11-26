import {
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/components/ui/m3e';

export type M3ESplitButtonVariant = 'filled' | 'tonal' | 'outlined';
export type M3ESplitButtonSize = 'sm' | 'md';

export interface M3ESplitButtonMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  icon?: ReactNode;
  disabled?: boolean;
  onSelect: () => void;
}

export interface M3ESplitButtonProps {
  groupLabel: string;
  ariaLabel: string;
  label?: string;
  title?: string;
  ariaKeyShortcuts?: string;
  icon: ReactNode;
  onPrimaryClick: () => void;
  menuLabel: string;
  items: readonly M3ESplitButtonMenuItem[];
  variant?: M3ESplitButtonVariant;
  size?: M3ESplitButtonSize;
  align?: 'start' | 'end';
  disabled?: boolean;
  className?: string;
}

export interface SplitMenuRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface SplitMenuPosition {
  top: number;
  left: number;
}

const MENU_GAP = 6;
const VIEWPORT_MARGIN = 8;

const VARIANT_CLASSES: Record<M3ESplitButtonVariant, string> = {
  filled: 'bg-m3e-primary text-m3e-on-primary shadow-m3e-1 hover:brightness-105',
  tonal:
    'bg-m3e-secondary-container text-m3e-on-secondary-container hover:bg-m3e-primary-container hover:text-m3e-on-primary-container',
  outlined:
    'border border-m3e-outline-variant bg-m3e-container-low text-m3e-on-surface hover:bg-m3e-state-hover',
};

const SEGMENT_BASE =
  'inline-flex items-center justify-center font-medium select-none transition-[border-radius,background-color,color,transform,padding] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m3e-primary enabled:cursor-pointer disabled:opacity-40 disabled:pointer-events-none';

/**
 * Clamp a floating split-button menu into the viewport, flipping above the anchor
 * when space below is insufficient.
 */
export function computeSplitMenuPosition(
  anchorRect: SplitMenuRect,
  viewportW: number,
  viewportH: number,
  menuW: number,
  menuH: number,
  align: 'start' | 'end' = 'end',
): SplitMenuPosition {
  const belowTop = anchorRect.bottom + MENU_GAP;
  let top: number;
  if (belowTop + menuH <= viewportH - VIEWPORT_MARGIN) {
    top = belowTop;
  } else if (anchorRect.top - MENU_GAP - menuH >= VIEWPORT_MARGIN) {
    top = anchorRect.top - MENU_GAP - menuH;
  } else {
    top = Math.max(VIEWPORT_MARGIN, viewportH - menuH - VIEWPORT_MARGIN);
  }

  const preferredLeft = align === 'end' ? anchorRect.right - menuW : anchorRect.left;
  const maxLeft = Math.max(VIEWPORT_MARGIN, viewportW - menuW - VIEWPORT_MARGIN);
  const left = Math.max(VIEWPORT_MARGIN, Math.min(maxLeft, preferredLeft));
  return { top, left };
}

/**
 * Material 3 Expressive two-segment split button with a 2px center gap, morphing trailing trigger
 * (asymmetric pill -> rounded-full + 180deg chevron when open), and viewport-clamped portal menu.
 */
export function M3ESplitButton({
  groupLabel,
  ariaLabel,
  label,
  title,
  ariaKeyShortcuts,
  icon,
  onPrimaryClick,
  menuLabel,
  items,
  variant = 'tonal',
  size = 'sm',
  align = 'end',
  disabled = false,
  className,
}: M3ESplitButtonProps): ReactElement {
  const [open, setOpen] = useState(false);
  const groupRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const initialFocusRef = useRef<'first' | 'last'>('first');
  const menuId = useId();
  const hasItems = items.length > 0;

  useLayoutEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    const anchor = groupRef.current;
    if (!menu || !anchor) return;

    const positionMenu = () => {
      const anchorRect = anchor.getBoundingClientRect();
      const menuRect = menu.getBoundingClientRect();
      const { top, left } = computeSplitMenuPosition(
        anchorRect,
        window.innerWidth,
        window.innerHeight,
        menuRect.width,
        menuRect.height,
        align,
      );
      menu.style.top = `${top}px`;
      menu.style.left = `${left}px`;
    };

    positionMenu();
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(positionMenu);
    observer?.observe(menu);

    const focusables = Array.from(
      menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])'),
    );
    const focusTarget = initialFocusRef.current === 'last' ? focusables.at(-1) : focusables[0];
    initialFocusRef.current = 'first';
    (focusTarget ?? menu).focus({ preventScroll: true });

    return () => observer?.disconnect();
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: Event) => {
      const target = event.target;
      if (
        target instanceof Node &&
        (menuRef.current?.contains(target) || groupRef.current?.contains(target))
      ) {
        return;
      }
      setOpen(false);
    };
    const dismissOnScroll = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      setOpen(false);
    };

    document.addEventListener('pointerdown', dismissOutside);
    window.addEventListener('scroll', dismissOnScroll, true);
    window.addEventListener('resize', dismissOutside);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      window.removeEventListener('scroll', dismissOnScroll, true);
      window.removeEventListener('resize', dismissOutside);
    };
  }, [open]);

  const closeAndFocusTrigger = () => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || !hasItems) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      initialFocusRef.current = event.key === 'ArrowUp' ? 'last' : 'first';
      setOpen(true);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  };

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeAndFocusTrigger();
      return;
    }
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }

    const menuItems = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [],
    );
    if (menuItems.length === 0) return;

    const currentIndex = menuItems.findIndex(item => item === document.activeElement);
    let nextIndex = -1;
    if (event.key === 'ArrowDown') {
      nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % menuItems.length;
    } else if (event.key === 'ArrowUp') {
      nextIndex =
        currentIndex === -1
          ? menuItems.length - 1
          : (currentIndex - 1 + menuItems.length) % menuItems.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = menuItems.length - 1;
    }

    if (nextIndex >= 0) {
      event.preventDefault();
      menuItems[nextIndex]?.focus({ preventScroll: true });
    }
  };

  const primarySizeClass =
    size === 'sm'
      ? label
        ? 'h-8 gap-1.5 px-2.5 text-xs md:enabled:active:px-3.5'
        : 'h-8 w-7 md:w-auto md:min-w-7 md:px-[7px] md:enabled:active:px-2.5'
      : label
        ? 'h-9 gap-1.5 px-3.5 text-sm md:enabled:active:px-4'
        : 'h-9 w-9 md:w-auto md:min-w-9 md:px-2.5 md:enabled:active:px-3.5';

  const triggerSizeClass = size === 'sm' ? 'h-8 w-6' : 'h-9 w-8';

  const menuNode =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            data-print-hide
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={menuLabel}
            tabIndex={-1}
            onKeyDown={handleMenuKeyDown}
            className="m3e-popover fixed z-50 min-w-[11rem] max-w-[calc(100vw-1rem)] rounded-m3e-lg border border-m3e-outline-variant/75 bg-m3e-container-high/95 p-1 text-xs text-m3e-on-surface shadow-m3e-3 backdrop-blur-md outline-none select-none font-sans"
          >
            {items.map(item => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  closeAndFocusTrigger();
                  item.onSelect();
                }}
                className="flex w-full items-center justify-between gap-3 rounded-m3e-sm px-2.5 py-1.5 text-left text-xs text-m3e-on-surface transition-colors hover:bg-m3e-state-hover focus-visible:bg-m3e-primary-container focus-visible:text-m3e-on-primary-container focus-visible:outline-none disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  {item.icon ? <span aria-hidden="true">{item.icon}</span> : null}
                  <span>{item.label}</span>
                </span>
                {item.shortcut ? (
                  <span className="font-mono text-[10px] text-m3e-on-surface-variant">
                    {item.shortcut}
                  </span>
                ) : null}
              </button>
            ))}
          </div>,
          document.body,
        )
      : null;

  return (
    <div
      ref={groupRef}
      role="group"
      aria-label={groupLabel}
      className={cn('inline-flex shrink-0 items-center gap-[2px]', className)}
    >
      <button
        type="button"
        aria-label={ariaLabel}
        aria-keyshortcuts={ariaKeyShortcuts}
        title={title ?? ariaLabel}
        disabled={disabled}
        onClick={() => {
          setOpen(false);
          onPrimaryClick();
        }}
        className={cn(
          SEGMENT_BASE,
          VARIANT_CLASSES[variant],
          primarySizeClass,
          'rounded-l-full rounded-r-[4px] active:rounded-m3e-sm whitespace-nowrap',
        )}
      >
        {icon}
        {label ? <span>{label}</span> : null}
      </button>

      <button
        ref={triggerRef}
        type="button"
        data-split-trigger="true"
        data-state={open ? 'open' : 'closed'}
        aria-label={menuLabel}
        title={menuLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled || !hasItems}
        onKeyDown={handleTriggerKeyDown}
        onClick={() => {
          initialFocusRef.current = 'first';
          setOpen(prev => !prev);
        }}
        className={cn(
          SEGMENT_BASE,
          VARIANT_CLASSES[variant],
          triggerSizeClass,
          open
            ? 'rounded-full bg-m3e-primary-container text-m3e-on-primary-container'
            : 'rounded-l-[4px] rounded-r-full active:rounded-m3e-sm',
        )}
      >
        <ChevronDown
          aria-hidden="true"
          data-split-chevron="true"
          className={cn(
            'transition-transform duration-m3e-spatial-fast ease-m3e-spatial-fast',
            size === 'sm' ? 'size-3' : 'size-3.5',
            open ? 'rotate-180' : 'rotate-0',
          )}
        />
      </button>
      {menuNode}
    </div>
  );
}
