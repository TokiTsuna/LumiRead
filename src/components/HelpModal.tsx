import React, { useEffect, useId, useRef } from 'react';
import { useUI } from '../hooks/useUI';
import { usePresence } from '../hooks/usePresence';

export const HelpModal: React.FC = () => {
  const { isHelpOpen, setIsHelpOpen, registerModal } = useUI();
  const { shouldRender, isExiting } = usePresence(isHelpOpen);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // B-33: hotkeys consult UIContext's modal registry instead of querying the DOM.
  useEffect(() => {
    if (!shouldRender) return;
    return registerModal('help');
  }, [shouldRender, registerModal]);

  // 与退出动画保持一致：面板卸载后才把焦点归还给打开帮助的控件。
  useEffect(() => {
    if (!shouldRender) return;
    const previous = document.activeElement;
    panelRef.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [shouldRender]);

  const handleDialogKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const panel = panelRef.current;
    if (!panel) return;
    const focusable = Array.from(
      panel.querySelectorAll<HTMLElement>('button:not([disabled])'),
    ).filter(element => element.getAttribute('aria-hidden') !== 'true');
    if (focusable.length === 0) {
      event.preventDefault();
      panel.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    const isInside = active instanceof Node && panel.contains(active);
    if (event.shiftKey) {
      if (!isInside || active === first || active === panel) {
        event.preventDefault();
        last.focus();
      }
    } else if (!isInside || active === last || active === panel) {
      event.preventDefault();
      first.focus();
    }
  };

  if (!shouldRender) return null;

  return (
    <div
      data-modal="help"
      data-exiting={isExiting || undefined}
      onClick={() => setIsHelpOpen(false)}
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
            onClick={() => setIsHelpOpen(false)}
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
          onClick={() => setIsHelpOpen(false)}
          className="theme-invert w-full py-1.5 font-bold text-xs cursor-pointer"
        >
          关闭
        </button>
      </div>
    </div>
  );
};
