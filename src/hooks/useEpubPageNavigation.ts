import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

/**
 * B-14：EPUB 双栏分页的页宽/页数/当前页状态。
 *
 * 分页视口（containerRef）在 paginated 模式下是横向滚动容器：
 * - 一个「页」= 容器 clientWidth（两列 + 列间距）；
 * - 页数 = ceil(scrollWidth / clientWidth)；
 * - 翻页 = 把 scrollLeft 设为 page * clientWidth。
 *
 * 连续滚动模式（enabled=false）不注册监听，返回稳定的 1/1 占位状态。
 */
export interface EpubPageMetrics {
  currentPage: number;
  pageCount: number;
  pageWidth: number;
}

export interface UseEpubPageNavigationOptions {
  containerRef: RefObject<HTMLElement | null>;
  /** 仅分页模式为 true；连续滚动模式保持 1/1 且不绑定监听。 */
  enabled: boolean;
  /** 章节或注入内容变化时重新量页（列高/列数可能变化）。 */
  contentVersion?: string;
  chapterIndex?: number;
}

export interface UseEpubPageNavigationResult extends EpubPageMetrics {
  goToPage(page: number): void;
  goPrevPage(): void;
  goNextPage(): void;
}

const INITIAL_METRICS: EpubPageMetrics = { currentPage: 0, pageCount: 1, pageWidth: 0 };

function computeMetrics(container: HTMLElement): EpubPageMetrics {
  const pageWidth = Math.max(1, container.clientWidth);
  const totalWidth = Math.max(container.scrollWidth, pageWidth);
  const pageCount = Math.max(1, Math.ceil(totalWidth / pageWidth));
  const rawPage = Math.round(container.scrollLeft / pageWidth);
  const currentPage = Math.min(pageCount - 1, Math.max(0, rawPage));
  return { currentPage, pageCount, pageWidth };
}

/** 用 requestAnimationFrame 合并 scroll/resize 突发回调；jsdom 无 rAF 时同步执行。 */
function scheduleFrame(callback: () => void): number {
  if (typeof requestAnimationFrame === 'function') {
    return requestAnimationFrame(callback);
  }
  callback();
  return 0;
}

function cancelFrame(id: number | null): void {
  if (id !== null && id !== 0 && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(id);
  }
}

function metricsEqual(a: EpubPageMetrics, b: EpubPageMetrics): boolean {
  return (
    a.currentPage === b.currentPage && a.pageCount === b.pageCount && a.pageWidth === b.pageWidth
  );
}

export function useEpubPageNavigation({
  containerRef,
  enabled,
  contentVersion,
  chapterIndex,
}: UseEpubPageNavigationOptions): UseEpubPageNavigationResult {
  const [metrics, setMetrics] = useState<EpubPageMetrics>(INITIAL_METRICS);
  const rafRef = useRef<number | null>(null);

  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const next = computeMetrics(container);
    setMetrics(prev => (metricsEqual(prev, next) ? prev : next));
  }, [containerRef]);

  const scheduleMeasure = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = scheduleFrame(() => {
      rafRef.current = null;
      measure();
    });
  }, [measure]);

  // 章节切换 / 高亮注入 / 字号版宽变化后，列布局随之改变，需要重新量页。
  useLayoutEffect(() => {
    if (!enabled) return;
    measure();
  }, [enabled, measure, contentVersion, chapterIndex]);

  useEffect(() => {
    if (!enabled) return;
    const container = containerRef.current;
    if (!container) return;

    container.addEventListener('scroll', scheduleMeasure);
    window.addEventListener('resize', scheduleMeasure);
    const resizeObserver =
      typeof ResizeObserver === 'function' ? new ResizeObserver(scheduleMeasure) : null;
    resizeObserver?.observe(container);

    return () => {
      container.removeEventListener('scroll', scheduleMeasure);
      window.removeEventListener('resize', scheduleMeasure);
      resizeObserver?.disconnect();
      cancelFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [enabled, containerRef, scheduleMeasure, contentVersion, chapterIndex]);

  const goToPage = useCallback(
    (targetPage: number) => {
      const container = containerRef.current;
      if (!container) return;
      const { pageWidth, pageCount } = computeMetrics(container);
      const page = Math.min(pageCount - 1, Math.max(0, Math.round(targetPage)));
      container.scrollLeft = page * pageWidth;
      setMetrics({ currentPage: page, pageCount, pageWidth });
    },
    [containerRef],
  );

  const goPrevPage = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const { currentPage } = computeMetrics(container);
    if (currentPage > 0) goToPage(currentPage - 1);
  }, [containerRef, goToPage]);

  const goNextPage = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const { currentPage, pageCount } = computeMetrics(container);
    if (currentPage < pageCount - 1) goToPage(currentPage + 1);
  }, [containerRef, goToPage]);

  if (!enabled) {
    return {
      ...INITIAL_METRICS,
      goToPage,
      goPrevPage,
      goNextPage,
    };
  }

  return { ...metrics, goToPage, goPrevPage, goNextPage };
}
