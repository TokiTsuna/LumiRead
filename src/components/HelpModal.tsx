import React, { useContext, useId, useRef } from 'react';
import { UIContext } from '../contexts/UIContext';
import { usePresence } from '../hooks/usePresence';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap';

export interface HelpModalProps {
  isOpen?: boolean;
  onClose?: () => void;
}

export const HelpModal: React.FC<HelpModalProps> = ({
  isOpen: isOpenProp,
  onClose: onCloseProp,
}) => {
  const ui = useContext(UIContext);
  const isHelpOpen = isOpenProp ?? ui?.isHelpOpen ?? false;
  const closeHelp = onCloseProp ?? (() => ui?.setIsHelpOpen(false));
  const { shouldRender, isExiting } = usePresence(isHelpOpen);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // 以 shouldRender 为准，保证模态注册、焦点陷阱与退出动画结束后的焦点归还时序一致。
  const { handleDialogKeyDown } = useModalFocusTrap({
    isOpen: shouldRender,
    modalId: 'help',
    panelRef,
  });

  if (!shouldRender) return null;

  return (
    <div
      data-modal="help"
      data-exiting={isExiting || undefined}
      onClick={closeHelp}
      className="theme-overlay fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-xs select-none"
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={handleDialogKeyDown}
        onClick={event => event.stopPropagation()}
        className="theme-surface w-full max-w-sm border-2 border-current shadow-2xl p-5 space-y-4 font-sans text-current outline-none"
      >
        <div className="flex items-center justify-between border-b border-current/20 pb-3">
          <h2 id={titleId} className="font-bold text-xs">
            快捷键指南
          </h2>
          <button
            aria-label="关闭帮助"
            onClick={closeHelp}
            className="theme-invert-hover p-1 cursor-pointer"
          >
            ✕
          </button>
        </div>
        <div className="space-y-2 text-xs opacity-90">
          <div className="flex justify-between py-1 border-b border-current/10">
            <span className="font-mono font-bold">M</span>
            <span>展开 / 收起侧边栏</span>
          </div>
          <div className="flex justify-between py-1 border-b border-current/10">
            <span className="font-mono font-bold">T</span>
            <span>切换阅读主题</span>
          </div>
          <div className="flex justify-between py-1 border-b border-current/10">
            <span className="font-mono font-bold">Ctrl / ⌘ + F</span>
            <span>全文搜索</span>
          </div>
          <div className="flex justify-between py-1 border-b border-current/10">
            <span className="font-mono font-bold">J / ↓</span>
            <span>向下滚动</span>
          </div>
          <div className="flex justify-between py-1 border-b border-current/10">
            <span className="font-mono font-bold">K / ↑</span>
            <span>向上滚动</span>
          </div>
          <div className="flex justify-between py-1 border-b border-current/10">
            <span className="font-mono font-bold">划词选择</span>
            <span>荧光笔高亮与批注</span>
          </div>
          <div className="flex justify-between py-1 border-b border-current/10">
            <span className="font-mono font-bold">F11</span>
            <span>全屏阅读</span>
          </div>
          <div className="flex justify-between py-1">
            <span className="font-mono font-bold">Esc</span>
            <span>关闭弹窗 / 退出全屏</span>
          </div>
        </div>
        <button
          onClick={closeHelp}
          className="theme-invert w-full py-1.5 font-bold text-xs cursor-pointer"
        >
          关闭
        </button>
      </div>
    </div>
  );
};
