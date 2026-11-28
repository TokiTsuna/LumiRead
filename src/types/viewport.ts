import type { RefObject } from 'react';
import {
  getReaderScrollMetrics,
  normalizeScrollRatio,
  scrollReaderElement,
  scrollReaderToRatio,
} from '@/utils/readerScroll';

import type { ReaderSettings } from '@/types/reader';

export type ViewportReadingMode = 'scroll' | 'paginated';

/**
 * 活跃 Viewer 向跨组件消费者（BottomBar、useHotkeys、TTS、Bookmarks、NavigationExecutor）
 * 暴露的受控视口句柄，取代全仓 `#reader-scroll-container` 全局 DOM ID 查找。
 */
export interface ReaderViewportHandle {
  readonly format: 'markdown' | 'epub';
  readonly writingMode?: ReaderSettings['writingMode'];
  readonly readingMode: ViewportReadingMode;
  getScrollContainer(): HTMLElement | null;
  getContentElement(): HTMLElement | null;
  getScrollRatio(): number;
  scrollToTop(smooth?: boolean): void;
  scrollToRatio(ratio: number): void;
  scrollBy(delta: number, smooth?: boolean): void;
  scrollByViewport(direction: 'prev' | 'next', smooth?: boolean): void;
  scrollElementIntoView(element: Element, options?: ScrollIntoViewOptions): void;
  goPrevPage(): void;
  goNextPage(): void;
  goToPage(page: number): void;
  getPageCount(): number;
  getCurrentPage(): number;
}

export interface CreateReaderViewportHandleOptions {
  format: 'markdown' | 'epub';
  writingMode?: ReaderSettings['writingMode'];
  readingMode: ViewportReadingMode;
  containerRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  goPrevPage?: () => void;
  goNextPage?: () => void;
  goToPage?: (page: number) => void;
  getPageMetrics?: () => { pageCount: number; currentPage: number };
}

export function createReaderViewportHandle({
  format,
  readingMode,
  writingMode,
  containerRef,
  contentRef,
  goPrevPage,
  goNextPage,
  goToPage,
  getPageMetrics,
}: CreateReaderViewportHandleOptions): ReaderViewportHandle {
  const axis =
    writingMode === 'vertical-rl'
      ? writingMode
      : readingMode === 'paginated'
        ? 'horizontal'
        : 'vertical';
  return {
    writingMode,
    format,
    readingMode,
    getScrollContainer: () => containerRef.current,
    getContentElement: () => contentRef.current,
    getScrollRatio() {
      const container = containerRef.current;
      if (!container) return 0;
      const { extent, offset } = getReaderScrollMetrics(container, axis);
      return extent > 0 ? normalizeScrollRatio(offset / extent) : 0;
    },
    scrollToTop(smooth = true) {
      const container = containerRef.current;
      if (!container) return;
      if (typeof container.scrollTo === 'function') {
        container.scrollTo({
          top: 0,
          left: 0,
          behavior: smooth ? 'smooth' : 'auto',
        });
      } else {
        container.scrollTop = 0;
        container.scrollLeft = 0;
      }
    },
    scrollToRatio(ratio: number) {
      const container = containerRef.current;
      if (!container) return;
      scrollReaderToRatio(container, ratio, axis);
    },
    scrollBy(delta: number, smooth = true) {
      const container = containerRef.current;
      if (!container) return;
      const { horizontal, reversed } = getReaderScrollMetrics(container, axis);
      const distance = reversed ? -delta : delta;
      if (typeof container.scrollBy === 'function') {
        container.scrollBy({
          [horizontal ? 'left' : 'top']: distance,
          behavior: smooth ? 'smooth' : 'auto',
        });
      } else {
        container[horizontal ? 'scrollLeft' : 'scrollTop'] += distance;
      }
    },
    scrollByViewport(direction, smooth = true) {
      const container = containerRef.current;
      if (!container) return;
      const { size } = getReaderScrollMetrics(container, axis);
      this.scrollBy(direction === 'next' ? size : -size, smooth);
    },
    scrollElementIntoView(element: Element, options?: ScrollIntoViewOptions) {
      scrollReaderElement(element, options, containerRef.current);
    },
    goPrevPage: () => {
      goPrevPage?.();
    },
    goNextPage: () => {
      goNextPage?.();
    },
    goToPage: (page: number) => {
      goToPage?.(page);
    },
    getPageCount: () => getPageMetrics?.().pageCount ?? 1,
    getCurrentPage: () => getPageMetrics?.().currentPage ?? 0,
  };
}
