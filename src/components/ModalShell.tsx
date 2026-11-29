import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/components/ui/m3e';
import { useOptionalUIActions } from '@/hooks/useUI';
import { useModalFocusTrap } from '@/hooks/useModalFocusTrap';
import { usePresence } from '@/hooks/usePresence';

interface ModalShellProps {
  modalId: string;
  isOpen: boolean;
  onClose: () => void;
  onEscape?: () => void;
  onExited?: () => void;
  exitMs?: number;
  titleId: string;
  descriptionId?: string;
  initialFocusRef?: { readonly current: HTMLElement | null };
  overlayClassName?: string;
  panelClassName: string;
  confirmDialog?: boolean;
  children: ReactNode;
}

export function ModalShell({
  modalId,
  isOpen,
  onClose,
  onEscape = onClose,
  onExited,
  exitMs,
  titleId,
  descriptionId,
  initialFocusRef,
  overlayClassName = 'p-4',
  panelClassName,
  confirmDialog,
  children,
}: ModalShellProps): ReactNode {
  const ui = useOptionalUIActions();
  const { shouldRender, isExiting } = usePresence(isOpen, exitMs);
  const isPresent = shouldRender && (isOpen || exitMs !== 0);
  const overlayRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const wasPresent = useRef(false);

  const { handleDialogKeyDown } = useModalFocusTrap({
    isOpen: isPresent,
    modalId,
    panelRef,
    initialFocusRef,
    onEscape: isOpen ? onEscape : undefined,
  });

  useEffect(() => {
    if (wasPresent.current && !isPresent) onExited?.();
    wasPresent.current = isPresent;
  }, [isPresent, onExited]);

  // Settings, Help and Mermaid can also be embedded without UIProvider.
  const hasProvider = Boolean(ui);
  useEffect(() => {
    if (hasProvider || !isPresent) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const overlays = document.body.querySelectorAll(':scope > [data-modal]');
      if (overlays[overlays.length - 1] !== overlayRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      if (isOpen && !event.repeat) onEscape();
    };
    window.addEventListener('keydown', handleEscape, true);
    return () => window.removeEventListener('keydown', handleEscape, true);
  }, [hasProvider, isPresent, isOpen, onEscape]);

  if (!isPresent || typeof document === 'undefined') return null;

  const isTop = () => ui?.isTopModal(modalId) ?? true;
  return createPortal(
    <div
      ref={overlayRef}
      data-modal={modalId}
      data-exiting={isExiting || undefined}
      onClick={event => {
        event.stopPropagation();
        if (!confirmDialog && isOpen && isTop() && event.target === event.currentTarget) onClose();
      }}
      onMouseDown={event => {
        if (confirmDialog && isOpen && isTop() && event.target === event.currentTarget) onClose();
      }}
      className={cn(
        'theme-overlay m3e-modal-overlay fixed inset-0 z-50 flex items-center justify-center select-none font-sans',
        overlayClassName,
      )}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        data-confirm-dialog={confirmDialog ? '' : undefined}
        tabIndex={-1}
        onKeyDown={event => {
          if (isTop()) handleDialogKeyDown(event);
        }}
        className={cn(
          'theme-surface m3e-modal-panel rounded-m3e-xl border border-m3e-outline-variant/80 shadow-m3e-3 outline-none',
          panelClassName,
        )}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
