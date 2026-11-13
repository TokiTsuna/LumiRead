import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { useSafeTimeout } from './useSafeTimeout';
import { findActiveHeadingId } from '../utils/readerNavigation';
import { waitForFontsReady } from '../utils/fonts';

export interface UseMarkdownScrollProgressOptions {
  containerRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  onScrollProgress(progress: number): void;
  persistProgress(progress: number, currentLocation?: string): void;
  onActiveHeadingChange(headingId: string): void;
  initialScrollPosition?: string;
  /**
   * Content version used to retry the initial scroll restore if the rendered
   * content changes (e.g. highlight/search injection) before the restore timer
   * fires, and to rebuild the ScrollSpy heading-position cache.
   */
  contentVersion?: string;
  scrollAxis?: 'vertical' | 'horizontal';
}

/** B-24：ResizeObserver 突发回调的合并窗口（历史 M13）。 */
const HEADING_CACHE_RESIZE_DEBOUNCE_MS = 120;
/** B-06：初始滚动恢复延迟，与 useEpubScrollProgress 的 120ms 恢复窗口对齐。 */
const INITIAL_SCROLL_RESTORE_DELAY_MS = 100;

/**
 * useMarkdownScrollProgress
 *
 * Owns the Markdown viewer's scroll progress tracking and ScrollSpy heading
 * detection, throttled through requestAnimationFrame. It also restores the
 * initial scroll position once per mounted viewer instance.
 *
 * Performance: heading positions are cached (and refreshed on content/resize
 * changes) so the per-frame scroll handler does pure arithmetic instead of
 * calling getBoundingClientRect() on every heading — the latter forces a
 * synchronous reflow on every scroll frame and janks on large documents.
 *
 * B-30: the scroll listener is bound once. Callbacks (persistProgress /
 * onScrollProgress / onActiveHeadingChange) are read through a ref, so a new
 * callback identity from a context value rebuild no longer rebinds the
 * listener on every progress save (≤1.5s).
 */
export function useMarkdownScrollProgress(options: UseMarkdownScrollProgressOptions): void {
  const {
    containerRef,
    contentRef,
    onScrollProgress,
    persistProgress,
    onActiveHeadingChange,
    initialScrollPosition,
    contentVersion,
    scrollAxis = 'vertical',
  } = options;

  const horizontal = scrollAxis === 'horizontal';
  const latestPercent = useRef<number | null>(null);
  const rafPendingRef = useRef<number | null>(null);
  const isInitialScrollApplied = useRef(false);
  const { safeSetTimeout } = useSafeTimeout();
  const headingPositionsRef = useRef<{ id: string; top: number }[]>([]);
  const lastActiveIdRef = useRef<string | null>(null);
  const lastProgressIntRef = useRef<number>(-1);

  // B-21③：初始位置在挂载时冻结一次（Viewer 以 `${bookId}-${openSequence}`
  // 重挂载）。进度落库会更新 currentBook.currentLocation 并作为 prop 传入，
  // 冻结后这些高频 prop 变化不再参与恢复目标计算。
  const initialScrollPositionRef = useRef(initialScrollPosition);
  // B-06：待执行的初始恢复定时器。重调度前必须清掉旧定时器，否则旧定时器
  // 会用过期尺寸把视图拉回旧百分比（useSafeTimeout 已覆盖卸载清理）。
  const restoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // B-30：滚动回调走 ref，监听只绑定一次。
  const scrollCallbacksRef = useRef({ onScrollProgress, persistProgress, onActiveHeadingChange });
  useEffect(() => {
    scrollCallbacksRef.current = { onScrollProgress, persistProgress, onActiveHeadingChange };
  }, [onScrollProgress, persistProgress, onActiveHeadingChange]);

  // Cache heading positions in scroll coordinates once, then only rebuild when
  // the content or its layout changes. `top` = heading's distance from the
  // scroll container's content top (getBoundingClientRect is fine here — this
  // runs on rebuild, not on every scroll frame).
  const rebuildHeadingCache = useCallback(() => {
    const container = containerRef.current;
    const content = contentRef.current;
    if (!container || !content) {
      headingPositionsRef.current = [];
      return;
    }
    const containerTop = container.getBoundingClientRect()[horizontal ? 'left' : 'top'];
    const headings = content.querySelectorAll<HTMLElement>('.reader-heading');
    const positions: { id: string; top: number }[] = [];
    headings.forEach(heading => {
      if (
        heading.offsetParent === null ||
        (heading.offsetWidth === 0 && heading.offsetHeight === 0)
      ) {
        return;
      }
      positions.push({
        id: heading.id,
        top:
          heading.getBoundingClientRect()[horizontal ? 'left' : 'top'] -
          containerTop +
          (horizontal ? container.scrollLeft : container.scrollTop),
      });
    });
    headingPositionsRef.current = positions;
    lastActiveIdRef.current = null;
  }, [containerRef, contentRef, horizontal]);

  const handleScroll = useCallback(() => {
    if (rafPendingRef.current !== null) return;

    rafPendingRef.current = requestAnimationFrame(() => {
      rafPendingRef.current = null;
      const container = containerRef.current;
      const content = contentRef.current;
      if (!container || !content) return;

      const scrollTop = horizontal ? container.scrollLeft : container.scrollTop;
      const scrollHeight = horizontal ? container.scrollWidth : container.scrollHeight;
      const clientHeight = horizontal ? container.clientWidth : container.clientHeight;

      // 1. Calculate reading progress percentage
      const maxScroll = scrollHeight - clientHeight;
      const progress = maxScroll > 0 ? (scrollTop / maxScroll) * 100 : 0;
      latestPercent.current = progress;

      const {
        onScrollProgress: notifyScrollProgress,
        persistProgress: persist,
        onActiveHeadingChange: notifyActiveHeadingChange,
      } = scrollCallbacksRef.current;

      // Throttle the progress state update to whole-percent changes so the
      // progress bar (and its consumers) don't re-render every frame.
      const progressInt = Math.round(progress);
      if (progressInt !== lastProgressIntRef.current) {
        lastProgressIntRef.current = progressInt;
        notifyScrollProgress(progress);
      }
      // Persist still keeps the precise 2-decimal location for scroll restore;
      // the write itself is already throttled by ReaderContext (200ms quiet /
      // 1500ms continuous).
      persist(progress, progress.toFixed(2));

      // 2. ScrollSpy: locate the active heading from cached positions — pure
      // arithmetic, no forced layout.
      const activeId = findActiveHeadingId(headingPositionsRef.current, scrollTop, 120);
      if (activeId && activeId !== lastActiveIdRef.current) {
        lastActiveIdRef.current = activeId;
        notifyActiveHeadingChange(activeId);
      }
    });
  }, [containerRef, contentRef, horizontal]);

  // Bind scroll handling directly to the container during the layout phase,
  // matching React's onScroll attachment timing. The hook owns the event
  // binding so callers only need to pass the ref and callbacks.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    container.addEventListener('scroll', handleScroll);
    return () => container.removeEventListener('scroll', handleScroll);
  }, [containerRef, handleScroll]);

  // Clean up pending animation frame on unmount.
  useEffect(() => {
    return () => {
      if (rafPendingRef.current !== null) {
        cancelAnimationFrame(rafPendingRef.current);
      }
    };
  }, []);

  // Rebuild the heading-position cache when the content changes.
  useLayoutEffect(() => {
    rebuildHeadingCache();
  }, [rebuildHeadingCache, contentVersion]);

  // Rebuild the cache when the content's size changes — font size, max width,
  // sidebar toggle (narrower reading pane), or window resize all shift heading
  // positions without changing the content itself.
  //
  // B-24 (历史 M13)：Mermaid 水合、图片/字体加载、折叠与侧栏切换都会让
  // ResizeObserver 连续触发；每次触发都 O(H) 重建标题缓存会卡顿。这里合并
  // 120ms 内的突发回调，并跳过 contentRect 宽高与上次相同的重复通知。
  useEffect(() => {
    const content = contentRef.current;
    if (!content || typeof ResizeObserver === 'undefined') return;

    let resizeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    let lastObservedSize: { width: number; height: number } | null = null;

    const observer = new ResizeObserver(entries => {
      const rect = entries[entries.length - 1]?.contentRect;
      if (rect) {
        if (
          lastObservedSize &&
          rect.width === lastObservedSize.width &&
          rect.height === lastObservedSize.height
        ) {
          return;
        }
        lastObservedSize = { width: rect.width, height: rect.height };
      }
      if (resizeDebounceTimer !== null) clearTimeout(resizeDebounceTimer);
      resizeDebounceTimer = setTimeout(() => {
        resizeDebounceTimer = null;
        rebuildHeadingCache();
      }, HEADING_CACHE_RESIZE_DEBOUNCE_MS);
    });
    observer.observe(content);
    return () => {
      if (resizeDebounceTimer !== null) clearTimeout(resizeDebounceTimer);
      observer.disconnect();
    };
  }, [contentRef, rebuildHeadingCache]);

  const previousAxis = useRef(horizontal);
  useLayoutEffect(() => {
    if (previousAxis.current === horizontal) return;
    previousAxis.current = horizontal;
    const container = containerRef.current;
    if (!container || !isInitialScrollApplied.current) return;
    const percent = latestPercent.current ?? parseFloat(initialScrollPositionRef.current || '0');
    const extent = horizontal
      ? container.scrollWidth - container.clientWidth
      : container.scrollHeight - container.clientHeight;
    container[horizontal ? 'scrollLeft' : 'scrollTop'] = (Math.max(0, extent) * percent) / 100;
    lastProgressIntRef.current = -1;
  }, [horizontal, containerRef]);

  // Restore initial scroll position once per mounted viewer instance.
  //
  // B-06 / F-D05-01：没有初始位置时必须立即标记「已恢复」，否则首次进度落库
  // 回写 currentLocation（作为新 prop 传入）后会被当成初始位置再恢复一次，把
  // 用户刚滚到的位置拉回旧百分比；对齐 useEpubScrollProgress 的
  // `!frozenLocation` 分支。contentVersion 变化可重试恢复的既有语义保留。
  useEffect(() => {
    if (isInitialScrollApplied.current) return;

    const frozenInitialScrollPosition = initialScrollPositionRef.current;
    if (!frozenInitialScrollPosition) {
      isInitialScrollApplied.current = true;
      return;
    }

    const percent = parseFloat(frozenInitialScrollPosition);
    if (isNaN(percent)) {
      // 无效位置视为无位置，避免每次 contentVersion 变化都无意义重试。
      isInitialScrollApplied.current = true;
      return;
    }
    if (!containerRef.current) return;

    if (restoreTimerRef.current !== null) {
      clearTimeout(restoreTimerRef.current);
    }
    let cancelled = false;
    restoreTimerRef.current = safeSetTimeout(() => {
      restoreTimerRef.current = null;
      // B-31：等字体就绪再恢复，避免 font-display:swap 改变行高后把保存的
      // 百分比恢复到错误位置；无 document.fonts 的环境立即 resolve。
      void waitForFontsReady().then(() => {
        if (cancelled || isInitialScrollApplied.current) return;
        const container = containerRef.current;
        if (!container) return;
        const extent = horizontal
          ? container.scrollWidth - container.clientWidth
          : container.scrollHeight - container.clientHeight;
        container[horizontal ? 'scrollLeft' : 'scrollTop'] = (Math.max(0, extent) * percent) / 100;
        container.dispatchEvent(new window.Event('scroll'));
        isInitialScrollApplied.current = true;
      });
    }, INITIAL_SCROLL_RESTORE_DELAY_MS);
    return () => {
      cancelled = true;
      if (restoreTimerRef.current !== null) clearTimeout(restoreTimerRef.current);
    };
  }, [containerRef, contentVersion, safeSetTimeout, horizontal]);
}
