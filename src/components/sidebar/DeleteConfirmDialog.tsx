import React, { useId, useRef } from 'react';
import { ModalShell } from '@/components/ModalShell';
import { m3eButton } from '@/components/ui/m3e';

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
 * 删除类破坏性操作的应用内确认对话框（替代窗口原生 confirm）。
 *
 * - role="dialog" + aria-modal + aria-labelledby/aria-describedby；
 * - 打开时注册模态并把初始焦点落在「取消」上（安全默认），Escape / 点击遮罩取消，Tab 焦点限制在对话框内；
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

  return (
    <ModalShell
      modalId="delete-confirm"
      isOpen={open}
      onClose={onCancel}
      exitMs={0}
      titleId={titleId}
      descriptionId={messageId}
      initialFocusRef={cancelRef}
      confirmDialog
      panelClassName="w-full max-w-sm overflow-hidden text-m3e-on-surface"
    >
      <div className="border-b border-m3e-outline-variant/50 bg-m3e-container-low/80 px-6 py-4">
        <h2 id={titleId} className="text-sm font-semibold tracking-tight text-m3e-on-surface">
          {title}
        </h2>
      </div>
      <div className="px-6 py-4">
        <p id={messageId} className="text-xs leading-relaxed text-m3e-on-surface-variant">
          {message}
        </p>
      </div>
      <div className="flex items-center justify-end gap-2.5 px-6 pb-5 pt-1">
        <button
          ref={cancelRef}
          type="button"
          onClick={onCancel}
          className={m3eButton({ variant: 'tonal', size: 'sm' })}
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          data-confirm-action=""
          onClick={onConfirm}
          className={m3eButton({ variant: 'filled', tone: 'danger', size: 'sm' })}
        >
          {confirmLabel}
        </button>
      </div>
    </ModalShell>
  );
};
