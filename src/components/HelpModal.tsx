import React, { useId } from 'react';
import { useOptionalUIActions, useUISelector } from '@/hooks/useUI';
import { ModalShell } from '@/components/ModalShell';

export interface HelpModalProps {
  isOpen?: boolean;
  onClose?: () => void;
}

export const HelpModal: React.FC<HelpModalProps> = ({
  isOpen: isOpenProp,
  onClose: onCloseProp,
}) => {
  const ui = useOptionalUIActions();
  const contextOpen = useUISelector(state => state.isHelpOpen, undefined, false);
  const isHelpOpen = isOpenProp ?? contextOpen;
  const closeHelp = onCloseProp ?? (() => ui?.setIsHelpOpen(false));
  const titleId = useId();

  return (
    <ModalShell
      modalId="help"
      isOpen={isHelpOpen}
      onClose={closeHelp}
      titleId={titleId}
      overlayClassName="p-4 backdrop-blur-sm"
      panelClassName="w-full max-w-sm border-2 border-current shadow-2xl p-5 space-y-4 text-current"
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
    </ModalShell>
  );
};
