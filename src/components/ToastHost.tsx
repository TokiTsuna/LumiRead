import React, { useEffect } from 'react';
import { cn } from '@/components/ui/m3e';
import { useToast } from '../hooks/useToast';
import { subscribeToast } from '../utils/toastBus';

/**
 * 全局 Toast 出口：在 ReaderLayout 挂载一次，消费 toastBus 的全部消息。
 * 展示/淡出时序复用 useToast（2.5s 展示 + 120ms 淡出），样式升级为 M3E Snackbar。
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
        className={cn(
          'toast m3e-toast fixed bottom-16 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 rounded-full border px-5 py-2.5 text-xs font-medium shadow-m3e-3 backdrop-blur-md pointer-events-none',
          toastType === 'alert'
            ? 'border-m3e-outline-variant/70 bg-m3e-error-container/95 text-m3e-on-error-container'
            : 'border-m3e-outline-variant/70 bg-m3e-container-highest/95 text-m3e-on-surface',
        )}
      >
        <svg
          aria-hidden="true"
          className={cn(
            'size-4 shrink-0',
            toastType === 'alert' ? 'text-m3e-on-error-container' : 'text-m3e-primary',
          )}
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
