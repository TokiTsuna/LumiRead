import React, { useId, useRef } from 'react';
import { ModalShell } from '@/components/ModalShell';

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
      panelClassName="w-full max-w-sm border border-current/30 text-current p-4 shadow-2xl"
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
    </ModalShell>
  );
};
