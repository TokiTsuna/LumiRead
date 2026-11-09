import React, { useEffect } from 'react';
import { useUI } from '../hooks/useUI';
import { usePresence } from '../hooks/usePresence';

export const HelpModal: React.FC = () => {
  const { isHelpOpen, setIsHelpOpen, registerModal } = useUI();
  const { shouldRender, isExiting } = usePresence(isHelpOpen);

  // B-33: hotkeys consult UIContext's modal registry instead of querying the DOM.
  useEffect(() => {
    if (!shouldRender) return;
    return registerModal('help');
  }, [shouldRender, registerModal]);

  if (!shouldRender) return null;

  return (
    <div
      data-modal="help"
      data-exiting={isExiting || undefined}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs select-none"
    >
      <div className="w-full max-w-sm bg-inherit border-2 border-current shadow-2xl p-5 space-y-4 font-sans text-current">
        <div className="flex items-center justify-between border-b border-current/20 pb-3">
          <h3 className="font-bold text-xs">快捷键指南</h3>
          <button
            onClick={() => setIsHelpOpen(false)}
            className="p-1 hover:bg-current hover:text-theme-paper-bg cursor-pointer"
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
          onClick={() => setIsHelpOpen(false)}
          className="w-full py-1.5 bg-current text-theme-paper-bg font-bold text-xs cursor-pointer"
        >
          关闭
        </button>
      </div>
    </div>
  );
};
