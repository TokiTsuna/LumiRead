import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { waitForFontsReady } from '../utils/fonts';

/**
 * B-14：水平多列分页的页宽/页数/当前页状态。
 *
 * 分页视口（containerRef）在 paginated 模式下是横向滚动容器：
 * - 一页可视宽度 = 容器 clientWidth（两列 + 页内列间距）；
 * - 页步长 = clientWidth + column-gap（跨页边界还有一个列间距）；
 * - 页数 = ceil((scrollWidth - clientWidth) / 页步长) + 1；
 * - 翻页 = 把 scrollLeft 设为 page * 页步长。
 *
 * 连续滚动模式（enabled=false）不注册监听，返回稳定的 1/1 占位状态。
 */
export interface PageMetrics {
  currentPage: number;
  pageCount: number;
  pageWidth: number;
}

export interface UsePageNavigationOptions {
  containerRef: RefObject<HTMLElement | null>;
  /** 正文 article：多列布局的 column-gap 落在它身上（页步长需要算上跨列间隙）。 */
  contentRef?: RefObject<HTMLElement | null>;
  /** 仅分页模式为 true；连续滚动模式保持 1/1 且不绑定监听。 */
  enabled: boolean;
  /** 章节或注入内容变化时重新量页（列高/列数可能变化）。 */
  contentVersion?: string;
  chapterIndex?: number;
}

export interface UsePageNavigationResult extends PageMetrics {
  goToPage(page: number): void;
  goPrevPage(): void;
  goNextPage(): void;
}

const INITIAL_METRICS: PageMetrics = { currentPage: 0, pageCount: 1, pageWidth: 0 };

/** 页步长 = 一页可视宽度 + 跨页的 column-gap（列间间隙只在页内消费一半）。 */
function readColumnGap(content: HTMLElement | null): number {
  if (!content || typeof getComputedStyle !== 'function') return 0;
  try {
    const computed = getComputedStyle(content);
    const raw = computed.columnGap || computed.gap || '0';
    const gap = Number.parseFloat(raw);
    return Number.isFinite(gap) && gap > 0 ? gap : 0;
  } catch {
    return 0;
  }
}

function computeMetrics(
  container: HTMLElement,
  content: HTMLElement | null,
): PageMetrics & { pageStep: number } {
  const pageWidth = Math.max(1, container.clientWidth);
  const pageStep = pageWidth + readColumnGap(content);
  const totalWidth = Math.max(container.scrollWidth, pageWidth);
  // 最后一页从 (pageCount-1)*step 开始，其可视宽度仍是一个 pageWidth。
  const pageCount = Math.max(1, Math.ceil((totalWidth - pageWidth) / pageStep) + 1);
  const rawPage = Math.round(container.scrollLeft / pageStep);
  const currentPage = Math.min(pageCount - 1, Math.max(0, rawPage));
  return { currentPage, pageCount, pageWidth, pageStep };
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

function metricsEqual(a: PageMetrics, b: PageMetrics): boolean {
  return (
    a.currentPage === b.currentPage && a.pageCount === b.pageCount && a.pageWidth === b.pageWidth
  );
}

function isInputControl(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      Boolean(
        target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'),
      ))
  );
}

export function usePageNavigation({
  containerRef,
  contentRef,
  enabled,
  contentVersion,
  chapterIndex,
}: UsePageNavigationOptions): UsePageNavigationResult {
  const [metrics, setMetrics] = useState<PageMetrics>(INITIAL_METRICS);
  const rafRef = useRef<number | null>(null);

  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const next = computeMetrics(container, contentRef?.current ?? null);
    const visible: PageMetrics = {
      currentPage: next.currentPage,
      pageCount: next.pageCount,
      pageWidth: next.pageWidth,
    };
    setMetrics(prev => (metricsEqual(prev, visible) ? prev : visible));
  }, [containerRef, contentRef]);

  const scheduleMeasure = useCallback(() => {
    if (rafRef.current !== null) return;
    const frame = scheduleFrame(() => {
      rafRef.current = null;
      measure();
    });
    rafRef.current = frame || null;
  }, [measure]);

  // 章节切换 / 高亮注入 / 字号版宽变化后，列布局随之改变，需要重新量页。
  useLayoutEffect(() => {
    if (!enabled) return;
    measure();
  }, [enabled, measure, contentVersion, chapterIndex]);

  // B-31：拉丁字体 swap 完成后列宽/列数可能变化；字体就绪后再量一次页数。
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void waitForFontsReady().then(() => {
      if (!cancelled) measure();
    });
    return () => {
      cancelled = true;
    };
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
    const content = contentRef?.current;
    if (content) resizeObserver?.observe(content);
    const mutations =
      typeof MutationObserver === 'function' ? new MutationObserver(scheduleMeasure) : null;
    if (content) mutations?.observe(content, { childList: true, subtree: true, attributes: true });
    content?.addEventListener('load', scheduleMeasure, true);

    return () => {
      container.removeEventListener('scroll', scheduleMeasure);
      window.removeEventListener('resize', scheduleMeasure);
      resizeObserver?.disconnect();
      mutations?.disconnect();
      content?.removeEventListener('load', scheduleMeasure, true);
      cancelFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [enabled, containerRef, contentRef, scheduleMeasure, contentVersion, chapterIndex]);

  const goToPage = useCallback(
    (targetPage: number) => {
      const container = containerRef.current;
      if (!container) return;
      const { pageStep, pageWidth, pageCount } = computeMetrics(
        container,
        contentRef?.current ?? null,
      );
      const page = Math.min(pageCount - 1, Math.max(0, Math.round(targetPage)));
      container.scrollLeft = page * pageStep;
      setMetrics({ currentPage: page, pageCount, pageWidth });
    },
    [containerRef, contentRef],
  );

  const goPrevPage = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const { currentPage } = computeMetrics(container, contentRef?.current ?? null);
    if (currentPage > 0) goToPage(currentPage - 1);
  }, [containerRef, contentRef, goToPage]);

  const goNextPage = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const { currentPage, pageCount } = computeMetrics(container, contentRef?.current ?? null);
    if (currentPage < pageCount - 1) goToPage(currentPage + 1);
  }, [containerRef, contentRef, goToPage]);

  // 两个 Viewer 共用分页快捷键；对话框和输入控件优先处理自己的按键。
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        document.querySelector('[role="dialog"], [aria-modal="true"]')
      )
        return;
      if (isInputControl(event.target) || isInputControl(document.activeElement)) return;
      if (['ArrowLeft', 'k', 'K'].includes(event.key)) {
        event.preventDefault();
        goPrevPage();
      } else if (['ArrowRight', 'j', 'J'].includes(event.key)) {
        event.preventDefault();
        goNextPage();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [enabled, goPrevPage, goNextPage]);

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
