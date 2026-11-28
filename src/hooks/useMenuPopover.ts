import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { computePopoverPosition, type PopoverAlign } from '@/components/ui/popoverPosition';

const MENU_ITEM_SELECTOR =
  ':is([role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]):not(:disabled)';

export function useMenuPopover(align: PopoverAlign = 'end', enabled = true) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const initialFocus = useRef<'first' | 'last'>('first');
  const menuId = useId();
  if (open && !enabled) setOpen(false);

  useLayoutEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    const trigger = triggerRef.current;
    if (!menu || !trigger) return;

    const positionMenu = () => {
      // Layout dimensions keep the entrance transform out of viewport calculations.
      const { top, left } = computePopoverPosition(
        trigger.getBoundingClientRect(),
        window.innerWidth,
        window.innerHeight,
        menu.offsetWidth,
        menu.offsetHeight,
        align,
      );
      menu.style.top = `${top}px`;
      menu.style.left = `${left}px`;
    };
    positionMenu();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(positionMenu);
    observer.observe(menu);
    observer.observe(trigger);
    return () => observer.disconnect();
  }, [open, align]);

  useLayoutEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    const items = menu?.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR);
    const item = initialFocus.current === 'last' ? items?.[items.length - 1] : items?.[0];
    (item ?? menu)?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const dismiss = () => setOpen(false);
    const dismissOnPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        (menuRef.current?.contains(target) || triggerRef.current?.contains(target))
      ) {
        return;
      }
      dismiss();
    };
    const dismissOnScroll = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      dismiss();
    };
    document.addEventListener('pointerdown', dismissOnPointerDown);
    window.addEventListener('scroll', dismissOnScroll, true);
    window.addEventListener('resize', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismissOnPointerDown);
      window.removeEventListener('scroll', dismissOnScroll, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [open]);

  const closeAndFocusTrigger = () => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };

  const toggleMenu = () => {
    if (open) {
      closeAndFocusTrigger();
    } else if (enabled) {
      initialFocus.current = 'first';
      setOpen(true);
    }
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      closeAndFocusTrigger();
    } else if (enabled && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      initialFocus.current = event.key === 'ArrowUp' ? 'last' : 'first';
      setOpen(true);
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
      // Resume native Tab navigation from the trigger's spot in the toolbar.
      closeAndFocusTrigger();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();

    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR));
    if (items.length === 0) return;

    const current = items.findIndex(item => item === document.activeElement);
    const last = items.length - 1;
    switch (event.key) {
      case 'ArrowDown':
        items[current === last ? 0 : current + 1].focus();
        break;
      case 'ArrowUp':
        items[current <= 0 ? last : current - 1].focus();
        break;
      case 'Home':
        items[0].focus();
        break;
      case 'End':
        items[last].focus();
        break;
    }
  };

  return {
    open,
    menuId,
    menuRef,
    triggerRef,
    toggleMenu,
    closeAndFocusTrigger,
    handleMenuKeyDown,
    handleTriggerKeyDown,
  };
}
