import React, { useEffect, useId, useRef } from 'react';

export interface DeleteConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * C-20：删除类破坏性操作的应用内确认对话框（替代窗口原生 confirm）。
 *
 * - role="dialog" + aria-modal + aria-labelledby/aria-describedby；
 * - 打开时焦点落在「取消」上，Escape / 点击遮罩都取消；
 * - 确认按钮带 data-confirm-action，供删除流程测试定位。
 */
export const DeleteConfirmDialog: React.FC<DeleteConfirmDialogProps> = ({
  open,
  title,
  message,
  confirmLabel = '删除',
  cancelLabel = '取消',
  onConfirm,
  onCancel,
}) => {
  const titleId = useId();
  const messageId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    cancelRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 font-sans"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        data-confirm-dialog=""
        className="w-full max-w-sm border border-current/30 bg-theme-paper-bg text-theme-paper-text p-4 shadow-2xl"
      >
        <h2 id={titleId} className="font-mono text-xs font-bold tracking-wide">
          {title}
        </h2>
        <p id={messageId} className="mt-2 text-[11px] leading-relaxed opacity-80">
          {message}
        </p>
        <div className="mt-4 flex items-center justify-end gap-2 text-[11px]">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="border border-current/30 px-3 py-1 cursor-pointer hover:bg-current/10"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            data-confirm-action=""
            onClick={onConfirm}
            className="border border-swiss-red bg-swiss-red px-3 py-1 font-bold text-white cursor-pointer hover:bg-swiss-red/90"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
