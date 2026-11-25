import { useCallback, useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { useOptionalUIActions } from '@/hooks/useUI';

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * 返回对话框面板内可参与键盘 Tab 导航的元素列表，排除禁用项和 aria-hidden 隐藏节点。
 */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    element =>
      !element.matches(':disabled, [disabled], input[type="hidden"]') &&
      !element.closest('[hidden], [aria-hidden="true"], [inert]') &&
      (element.offsetParent !== null || element.getClientRects().length > 0) &&
      getComputedStyle(element).visibility === 'visible',
  );
}

export interface UseModalFocusTrapOptions {
  isOpen: boolean;
  modalId: string;
  panelRef: { readonly current: HTMLElement | null };
  initialFocusRef?: { readonly current: HTMLElement | null };
  onEscape?: () => void;
}

export interface UseModalFocusTrapResult {
  handleDialogKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

/**
 * 统一模态对话框的注册隔离与无障碍焦点陷阱。
 *
 * - 打开期间通过可选的 UIContext 注册模态 ID，使全局快捷键自动让位，
 *   同时用 useContext 替代强依赖 useUI，以兼容脱离 Provider 的独立单元测试渲染；
 * - 打开时记录来源焦点并将初始焦点移入对话框，关闭或卸载时归还给仍连接在文档上的原元素；
 * - 对面板边界上的 Tab / Shift+Tab 做首尾循环，内部无其他可聚焦元素时阻止焦点逃逸。
 */
export function useModalFocusTrap({
  isOpen,
  modalId,
  panelRef,
  initialFocusRef,
  onEscape,
}: UseModalFocusTrapOptions): UseModalFocusTrapResult {
  const registerModal = useOptionalUIActions()?.registerModal;
  const onEscapeRef = useRef(onEscape);

  useLayoutEffect(() => {
    onEscapeRef.current = onEscape;
  }, [onEscape]);

  useLayoutEffect(() => {
    if (!isOpen || !registerModal) return;
    return registerModal(modalId, () => onEscapeRef.current?.());
  }, [isOpen, modalId, registerModal]);

  useEffect(() => {
    if (!isOpen) return;
    const previous = document.activeElement;
    const panel = panelRef.current;

    const initialTarget = initialFocusRef?.current ?? panel;
    initialTarget?.focus();

    return () => {
      const focused = document.activeElement;
      if (focused?.closest('[data-modal]') && !panel?.contains(focused)) return;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [isOpen, panelRef, initialFocusRef]);

  const handleDialogKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.key !== 'Tab') return;
      const panel = panelRef.current;
      if (!panel) return;

      const focusable = getFocusableElements(panel);
      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      const isOnControl = active instanceof HTMLElement && focusable.includes(active);

      if (event.shiftKey) {
        if (!isOnControl || active === first) {
          event.preventDefault();
          last.focus();
        }
        return;
      }

      if (!isOnControl || active === last) {
        event.preventDefault();
        first.focus();
      }
    },
    [panelRef],
  );

  return { handleDialogKeyDown };
}
