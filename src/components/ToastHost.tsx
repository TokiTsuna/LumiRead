import React, { useEffect } from 'react';
import { useToast } from '../hooks/useToast';
import { subscribeToast } from '../utils/toastBus';

/**
 * 全局 Toast 出口：在 ReaderLayout 挂载一次，消费 toastBus 的全部消息。
 * 展示/淡出时序复用 useToast（2.5s 展示 + 120ms 淡出），样式与原
 * MarkdownViewer 内嵌 toast 一致。
 *
 * B-37：两条 live region（status / alert）必须常驻空容器，消息来去只切换
 * 容器内的子节点，不能整个容器卸载，也不能用 display:none / aria-hidden
 * 隐藏空态 —— 否则屏幕阅读器不会把后续消息当作 live region 更新播报。
 */
export const ToastHost: React.FC = () => {
  const { toastMessage, toastType, isLeaving, showToast } = useToast();

  useEffect(() => subscribeToast(showToast), [showToast]);

  const toast =
    toastMessage !== null ? (
      <div
        data-leaving={isLeaving || undefined}
        className="toast fixed bottom-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 bg-neutral-900/90 dark:bg-neutral-100/90 text-white dark:text-neutral-900 text-xs font-medium rounded-full shadow-lg backdrop-blur border border-white/10 flex items-center gap-2 animate-fade-in pointer-events-none"
      >
        <svg
          className="w-3.5 h-3.5 text-swiss-red shrink-0"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
          />
        </svg>
        <span>{toastMessage}</span>
      </div>
    ) : null;

  return (
    <>
      <div role="status" aria-live="polite" aria-atomic="true" data-toast-region="status">
        {toastType === 'status' ? toast : null}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="true" data-toast-region="alert">
        {toastType === 'alert' ? toast : null}
      </div>
    </>
  );
};
