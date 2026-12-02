import { type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, Ellipsis } from 'lucide-react';
import {
  cn,
  m3eConnectedSegment,
  M3E_MENU_ITEM_CLASSES,
  M3E_POPOVER_CLASSES,
} from '@/components/ui/m3e';
import type { PopoverAlign } from '@/components/ui/popoverPosition';
import { useMenuPopover } from '@/hooks/useMenuPopover';

interface M3EMenuItemBase {
  id: string;
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  disabled?: boolean;
  onSelect: () => void;
}

export type M3EMenuItem = M3EMenuItemBase &
  ({ kind?: 'action' } | { kind: 'checkbox' | 'radio'; checked?: boolean });

export interface M3EMenuSection {
  id: string;
  label?: string;
  items: readonly M3EMenuItem[];
}

export interface M3EMenuPopoverProps {
  sections: readonly M3EMenuSection[];
  ariaLabel: string;
  title?: string;
  icon?: ReactNode;
  triggerContent?: ReactNode;
  hasActiveIndicator?: boolean;
  triggerClassName?: string;
  align?: PopoverAlign;
}

export function M3EMenuPopover({
  sections,
  ariaLabel,
  title = ariaLabel,
  icon,
  triggerContent,
  hasActiveIndicator = false,
  triggerClassName,
  align = 'end',
}: M3EMenuPopoverProps): ReactElement {
  const visibleSections = sections.filter(section => section.items.length > 0);
  const hasItems = visibleSections.length > 0;
  const {
    open,
    menuId,
    menuRef,
    triggerRef,
    toggleMenu,
    closeAndFocusTrigger,
    handleMenuKeyDown,
    handleTriggerKeyDown,
  } = useMenuPopover(align, hasItems);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        title={title}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={!hasItems}
        className={m3eConnectedSegment({
          active: open,
          className: cn('relative w-7', triggerClassName),
        })}
        onClick={toggleMenu}
        onKeyDown={handleTriggerKeyDown}
      >
        <span aria-hidden="true">
          {triggerContent ?? icon ?? <Ellipsis className="size-3.5" />}
        </span>
        {hasActiveIndicator ? (
          <span
            aria-hidden="true"
            className="absolute right-1 top-1 size-1.5 rounded-full bg-m3e-primary"
          />
        ) : null}
      </button>
      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={menuRef}
              id={menuId}
              role="menu"
              aria-label={ariaLabel}
              data-print-hide
              tabIndex={-1}
              className={cn(M3E_POPOVER_CLASSES, 'min-w-[min(11rem,calc(100vw-1rem))]')}
              onKeyDown={handleMenuKeyDown}
            >
              {visibleSections.map((section, index) => {
                const labelId = section.label ? `${menuId}-section-${index}` : undefined;
                return (
                  <div
                    key={section.id}
                    role="group"
                    aria-labelledby={labelId}
                    className={
                      index > 0 ? 'my-1 border-t border-m3e-outline-variant/50 pt-1' : undefined
                    }
                  >
                    {section.label ? (
                      <div
                        id={labelId}
                        className="px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider text-m3e-on-surface-variant"
                      >
                        {section.label}
                      </div>
                    ) : null}
                    {section.items.map(item => {
                      const checked =
                        item.kind === 'checkbox' || item.kind === 'radio'
                          ? Boolean(item.checked)
                          : undefined;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role={
                            item.kind === 'radio'
                              ? 'menuitemradio'
                              : item.kind === 'checkbox'
                                ? 'menuitemcheckbox'
                                : 'menuitem'
                          }
                          aria-checked={checked}
                          tabIndex={-1}
                          disabled={item.disabled}
                          className={cn(
                            M3E_MENU_ITEM_CLASSES,
                            checked
                              ? 'bg-m3e-primary-container text-m3e-on-primary-container'
                              : 'enabled:hover:bg-m3e-state-hover',
                          )}
                          onClick={() => {
                            closeAndFocusTrigger();
                            item.onSelect();
                          }}
                        >
                          {item.icon ? <span aria-hidden="true">{item.icon}</span> : null}
                          <span className="min-w-0 flex-1 break-words">{item.label}</span>
                          {item.shortcut ? (
                            <span className="rounded bg-m3e-state-hover px-1 font-mono text-[10px]">
                              {item.shortcut}
                            </span>
                          ) : null}
                          {checked ? (
                            <Check aria-hidden="true" className="size-3.5 shrink-0" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
