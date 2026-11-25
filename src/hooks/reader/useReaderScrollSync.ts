import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import {
  isReaderScrollPending,
  observeReaderScroll,
  restoreReaderScroll,
} from '@/utils/readerScroll';

export type ScrollAxis = 'vertical' | 'horizontal';

export interface ScrollFrameMetrics {
  container: HTMLElement;
  axis: ScrollAxis;
  offset: number;
  extent: number;
  ratio: number;
}

export interface UseReaderScrollSyncOptions {
  containerRef: RefObject<HTMLElement | null>;
  axis: ScrollAxis;
  /** 在 rAF 内执行的帧回调；调用方可在其中计算总进度或 ScrollSpy。 */
  onScrollFrame(metrics: ScrollFrameMetrics): void;
  /** 用户真实滚动输入或非零滚动位置取消未决恢复时触发。 */
  onUserInterrupt?: () => void;
}

export interface UseReaderScrollSyncResult {
  cancelFrame(): void;
  cancelRestore(): void;
  startRestore(ratio: number, axis: ScrollAxis, onComplete: () => void): () => void;
  reportIntegerProgress(progress: number, onScrollProgress: (progress: number) => void): void;
  resetProgressThrottle(): void;
}

export function readScrollAxisRatio(container: HTMLElement, axis: ScrollAxis): number | undefined {
  const horizontal = axis === 'horizontal';
  const extent = horizontal
    ? container.scrollWidth - container.clientWidth
    : container.scrollHeight - container.clientHeight;
  if (extent <= 0) return undefined;
  const offset = horizontal ? container.scrollLeft : container.scrollTop;
  return Math.max(0, Math.min(1, offset / extent));
}

/**
 * Markdown 与 EPUB 共用的滚动协调基元：
 * - 单一 rAF 节流框架与清理；
 * - 整数百分比节流（避免进度条逐帧重渲染）；
 * - 带字体就绪屏障与用户输入取消的滚动恢复管理。
 */
export function useReaderScrollSync({
  containerRef,
  axis,
  onScrollFrame,
  onUserInterrupt,
}: UseReaderScrollSyncOptions): UseReaderScrollSyncResult {
  const rafRef = useRef<number | null>(null);
  const cancelRestoreRef = useRef<(() => void) | null>(null);
  const lastProgressIntRef = useRef(-1);
  const callbacksRef = useRef({ onScrollFrame, onUserInterrupt });

  useLayoutEffect(() => {
    callbacksRef.current = { onScrollFrame, onUserInterrupt };
  }, [onScrollFrame, onUserInterrupt]);

  const cancelFrame = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const cancelRestore = useCallback(() => {
    cancelRestoreRef.current?.();
    cancelRestoreRef.current = null;
  }, []);

  const startRestore = useCallback(
    (ratio: number, targetAxis: ScrollAxis, onComplete: () => void): (() => void) => {
      cancelRestore();
      const container = containerRef.current;
      if (!container) return () => {};
      const cancel = restoreReaderScroll(container, ratio, targetAxis, () => {
        cancelRestoreRef.current = null;
        onComplete();
      });
      cancelRestoreRef.current = cancel;
      return () => {
        cancel();
        if (cancelRestoreRef.current === cancel) {
          cancelRestoreRef.current = null;
        }
      };
    },
    [containerRef, cancelRestore],
  );

  const reportIntegerProgress = useCallback(
    (progress: number, onScrollProgress: (progress: number) => void) => {
      const progressInt = Math.round(progress);
      if (progressInt !== lastProgressIntRef.current) {
        lastProgressIntRef.current = progressInt;
        onScrollProgress(progress);
      }
    },
    [],
  );

  const resetProgressThrottle = useCallback(() => {
    lastProgressIntRef.current = -1;
  }, []);

  const handleScroll = useCallback(() => {
    const current = containerRef.current;
    if (!current || isReaderScrollPending(current)) return;
    const horizontal = axis === 'horizontal';
    if (cancelRestoreRef.current && current[horizontal ? 'scrollLeft' : 'scrollTop'] > 0) {
      cancelRestore();
      callbacksRef.current.onUserInterrupt?.();
    }
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const container = containerRef.current;
      if (!container || isReaderScrollPending(container)) return;
      const isHoriz = axis === 'horizontal';
      const offset = isHoriz ? container.scrollLeft : container.scrollTop;
      const extent = Math.max(
        0,
        isHoriz
          ? container.scrollWidth - container.clientWidth
          : container.scrollHeight - container.clientHeight,
      );
      const ratio = extent > 0 ? Math.max(0, Math.min(1, offset / extent)) : 0;
      callbacksRef.current.onScrollFrame({ container, axis, offset, extent, ratio });
    });
  }, [containerRef, axis, cancelRestore]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    return observeReaderScroll(container, handleScroll, () => {
      cancelRestore();
      callbacksRef.current.onUserInterrupt?.();
    });
  }, [containerRef, handleScroll, cancelRestore]);

  useLayoutEffect(
    () => () => {
      cancelFrame();
      cancelRestore();
    },
    [cancelFrame, cancelRestore],
  );

  return {
    cancelFrame,
    cancelRestore,
    startRestore,
    reportIntegerProgress,
    resetProgressThrottle,
  };
}
