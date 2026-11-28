import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import {
  useReaderScrollSync,
  type ScrollAxis,
  type ScrollFrameMetrics,
} from '@/hooks/reader/useReaderScrollSync';
import { findActiveHeadingId } from '../utils/readerNavigation';
import { READER_LAYOUT_CHANGE_EVENT, scrollReaderToRatio } from '@/utils/readerScroll';

export interface UseMarkdownScrollProgressOptions {
  containerRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  onScrollProgress(progress: number): void;
  persistProgress(progress: number, currentLocation?: string): void;
  onActiveHeadingChange(headingId: string): void;
  initialScrollPosition?: string;
  /** Sanitized body version used to cancel obsolete layout work. */
  contentVersion?: string;
  scrollAxis?: ScrollAxis;
}

interface HeadingGroup {
  element: HTMLElement;
  headings: HTMLElement[];
  local: { id: string; top: number }[];
  contained: boolean;
  skipped?: boolean;
}

function headingGroups(content: HTMLElement, horizontal: boolean): Map<HTMLElement, HeadingGroup> {
  const groups = new Map<HTMLElement, HeadingGroup>();
  for (const heading of content.querySelectorAll<HTMLElement>('.reader-heading')) {
    const section = horizontal ? null : heading.closest<HTMLElement>('.reader-section');
    const contained = section !== null && section.parentElement === content;
    const element = contained ? section : content;
    let group = groups.get(element);
    if (!group) {
      group = { element, headings: [], local: [], contained };
      groups.set(element, group);
    }
    group.headings.push(heading);
  }
  return groups;
}

/**
 * Markdown 滚动进度与 ScrollSpy 薄封装：
 * 底层 rAF 节流、整数百分比上报与字体屏障恢复全部委托给 useReaderScrollSync，
 * 本 Hook 仅维护标题坐标缓存（ResizeObserver 合并刷新）与纯算术 ScrollSpy。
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
  const latestPercentRef = useRef<number | null>(null);
  const isInitialScrollApplied = useRef(false);
  const headingPositionsRef = useRef<{ id: string; top: number }[]>([]);
  const lastActiveIdRef = useRef<string | null>(null);
  const initialScrollPositionRef = useRef(initialScrollPosition);

  const callbacksRef = useRef({ onScrollProgress, persistProgress, onActiveHeadingChange });
  useLayoutEffect(() => {
    callbacksRef.current = { onScrollProgress, persistProgress, onActiveHeadingChange };
  }, [onScrollProgress, persistProgress, onActiveHeadingChange]);

  const { startRestore, reportIntegerProgress, resetProgressThrottle } = useReaderScrollSync({
    containerRef,
    axis: scrollAxis,
    onUserInterrupt: () => {
      isInitialScrollApplied.current = true;
    },
    onScrollFrame: ({ offset, ratio }: ScrollFrameMetrics) => {
      if (!contentRef.current) return;
      const progress = ratio * 100;
      latestPercentRef.current = progress;

      const {
        onScrollProgress: notifyScrollProgress,
        persistProgress: persist,
        onActiveHeadingChange: notifyActiveHeadingChange,
      } = callbacksRef.current;

      reportIntegerProgress(progress, notifyScrollProgress);
      persist(progress, progress.toFixed(2));

      const activeId = findActiveHeadingId(headingPositionsRef.current, offset, 120);
      if (activeId && activeId !== lastActiveIdRef.current) {
        lastActiveIdRef.current = activeId;
        notifyActiveHeadingChange(activeId);
      }
    },
  });

  useLayoutEffect(() => {
    const content = contentRef.current;
    const container = containerRef.current;
    if (!content || !container) {
      headingPositionsRef.current = [];
      return;
    }

    const groups = headingGroups(content, horizontal);
    const dirty = new Set(groups.values());
    const reversed = container.dataset?.writingMode === 'vertical-rl';
    const axis = reversed ? 'right' : horizontal ? 'left' : 'top';
    const sign = reversed ? -1 : 1;
    let frame: number | null = null;
    function refresh(): void {
      frame = null;
      if (!container) return;
      const origin =
        container.getBoundingClientRect()[axis] -
        (horizontal ? container.scrollLeft : container.scrollTop);
      const positions: { id: string; top: number }[] = [];
      for (const group of groups.values()) {
        const top = group.element.getBoundingClientRect()[axis];
        const first = group.headings[0];
        const skipped =
          group.contained &&
          (group.skipped ?? first.checkVisibility?.({ contentVisibilityAuto: true }) === false);
        if (!skipped && dirty.has(group)) {
          group.local = [];
          for (const heading of group.headings) {
            if (heading.offsetParent === null || (!heading.offsetWidth && !heading.offsetHeight))
              continue;
            group.local.push({ id: heading.id, top: heading.getBoundingClientRect()[axis] - top });
          }
          dirty.delete(group);
        }
        if (skipped && group.local.length === 0) {
          positions.push({ id: first.id, top: sign * (top - origin) });
        } else {
          for (const heading of group.local)
            positions.push({ id: heading.id, top: sign * (top - origin + heading.top) });
        }
      }
      positions.sort((a, b) => a.top - b.top);
      headingPositionsRef.current = positions;
    }
    const schedule = () => {
      frame ??= requestAnimationFrame(refresh);
    };
    const onAutoState = (event: Event) => {
      const group = event.target && groups.get(event.target as HTMLElement);
      if (!group?.contained || !('skipped' in event) || typeof event.skipped !== 'boolean') return;
      group.skipped = event.skipped;
      if (!group.skipped) dirty.add(group);
      schedule();
    };
    const onLayoutChange = (event: Event) => {
      const target = event.target as HTMLElement | null;
      const section = target?.closest<HTMLElement>('.reader-section');
      const group = groups.get(section ?? content);
      if (group) dirty.add(group);
      schedule();
    };
    const lastSize = new WeakMap<Element, { width: number; height: number }>();
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(entries => {
            let changed = false;
            for (const {
              target,
              contentRect: { width, height },
            } of entries) {
              const previous = lastSize.get(target);
              if (previous?.width === width && previous.height === height) continue;
              lastSize.set(target, { width, height });
              const group = groups.get(target as HTMLElement);
              if (group) dirty.add(group);
              changed = true;
            }
            if (changed) schedule();
          });
    observer?.observe(content);
    for (const { element, contained } of groups.values()) {
      if (contained) observer?.observe(element);
    }
    content.addEventListener('contentvisibilityautostatechange', onAutoState, true);
    content.addEventListener(READER_LAYOUT_CHANGE_EVENT, onLayoutChange);
    refresh();
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      observer?.disconnect();
      content.removeEventListener('contentvisibilityautostatechange', onAutoState, true);
      content.removeEventListener(READER_LAYOUT_CHANGE_EVENT, onLayoutChange);
    };
  }, [containerRef, contentRef, contentVersion, horizontal]);

  const previousAxis = useRef(horizontal);
  useLayoutEffect(() => {
    if (previousAxis.current === horizontal) return;
    previousAxis.current = horizontal;
    const container = containerRef.current;
    if (!container || !isInitialScrollApplied.current) return;
    const percent = latestPercentRef.current ?? parseFloat(initialScrollPositionRef.current || '0');
    scrollReaderToRatio(container, percent / 100, horizontal ? 'horizontal' : 'vertical');
    resetProgressThrottle();
  }, [horizontal, containerRef, resetProgressThrottle]);

  useLayoutEffect(() => {
    if (isInitialScrollApplied.current) return;
    const percent = Number.parseFloat(initialScrollPositionRef.current ?? '');
    if (!Number.isFinite(percent)) {
      isInitialScrollApplied.current = true;
      return;
    }
    return startRestore(percent / 100, scrollAxis, () => {
      isInitialScrollApplied.current = true;
    });
  }, [contentVersion, scrollAxis, startRestore]);
}

export { useMarkdownScrollProgress as useMarkdownScrollSpy };
