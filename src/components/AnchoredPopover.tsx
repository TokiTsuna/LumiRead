import { useEffect, useEffectEvent, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { computeMenuPosition } from '@/components/TextSelectionMenu';
import { m3eIconButton, cn } from '@/components/ui/m3e';

interface AnchoredPopoverProps {
  anchor: HTMLElement;
  id?: string;
  label: string;
  onClose(): void;
  children: ReactNode;
  className?: string;
  portal?: boolean;
  returnFocusOnTabExit?: boolean;
}

export function AnchoredPopover({
  anchor,
  id,
  label,
  onClose,
  children,
  className,
  portal,
  returnFocusOnTabExit,
}: AnchoredPopoverProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const dismiss = useEffectEvent(onClose);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    // A Highlight update can replace its mark while the editor stays open.
    const rect = anchor.getBoundingClientRect();
    const position = () => {
      const { width, height } = dialog.getBoundingClientRect();
      const { top, left } = computeMenuPosition(
        rect,
        window.innerWidth,
        window.innerHeight,
        width,
        height,
      );
      dialog.style.top = `${top}px`;
      dialog.style.left = `${left}px`;
    };
    position();
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(position);
    observer?.observe(dialog);
    (dialog.querySelector<HTMLElement>('[data-popover-focus]') ?? dialog).focus({
      preventScroll: true,
    });
    return () => observer?.disconnect();
  }, [anchor]);

  useEffect(() => {
    const dismissOutside = (event: Event) => {
      if (
        event.target instanceof Node &&
        (dialogRef.current?.contains(event.target) || (portal && anchor.contains(event.target)))
      )
        return;
      dismiss();
    };
    // Only scrolling that moves the anchor invalidates its fixed position.
    // The anchor's parent also survives replacement of an edited Highlight mark.
    const anchorParent = anchor.parentElement ?? anchor;
    const dismissOnScroll = (event: Event) => {
      if (
        event.target === window ||
        (event.target instanceof Node && event.target.contains(anchorParent))
      ) {
        dismiss();
      }
    };
    document.addEventListener('pointerdown', dismissOutside);
    window.addEventListener('scroll', dismissOnScroll, true);
    window.addEventListener('resize', dismissOutside);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      window.removeEventListener('scroll', dismissOnScroll, true);
      window.removeEventListener('resize', dismissOutside);
    };
  }, [anchor, portal]);

  const closeAndFocus = () => {
    onClose();
    if (anchor.isConnected) anchor.focus({ preventScroll: true });
  };

  const dialog = (
    <div
      data-print-hide
      ref={dialogRef}
      id={id}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className={cn(
        'm3e-popover fixed z-50 w-80 max-w-[calc(100vw-2rem)] max-h-[calc(100vh-1rem)] overflow-auto rounded-m3e-xl border border-m3e-outline-variant/75 bg-m3e-container-high p-4 text-sm text-m3e-on-surface shadow-m3e-3 outline-none',
        className,
      )}
      onKeyDown={event => {
        if (event.key === 'Tab' && returnFocusOnTabExit) {
          const items = event.currentTarget.querySelectorAll(
            'button:not(:disabled), input:not(:disabled)',
          );
          const edge = event.shiftKey ? items[0] : items[items.length - 1];
          if (event.target === edge) closeAndFocus();
        }
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        closeAndFocus();
      }}
    >
      <button
        type="button"
        aria-label="关闭"
        className={m3eIconButton({
          variant: 'standard',
          size: 'sm',
          className: 'absolute right-2.5 top-2.5',
        })}
        onClick={closeAndFocus}
      >
        <X className="size-4" aria-hidden="true" />
      </button>
      {children}
    </div>
  );
  return portal ? createPortal(dialog, document.body) : dialog;
}
