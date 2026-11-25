import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';

const OVERSCAN = 5;
const INITIAL_HEIGHT = 320;

interface VirtualWindow {
  viewportRef: RefObject<HTMLDivElement | null>;
  onScroll(): void;
  start: number;
  end: number;
  before: number;
  after: number;
  observeRow(element: HTMLElement, key: string): (() => void) | undefined;
}

export function useVirtualList(
  keys: readonly string[],
  rowHeight: number,
  variable = false,
): VirtualWindow {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [{ top, height }, setViewport] = useState({ top: 0, height: INITIAL_HEIGHT });
  const [sizes, setSizes] = useState<ReadonlyMap<string, number>>(() => new Map());

  const onScroll = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const top = viewport.scrollTop;
    const height = viewport.clientHeight || INITIAL_HEIGHT;
    setViewport(previous =>
      previous.top === top && previous.height === height ? previous : { top, height },
    );
  }, []);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    onScroll();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(onScroll);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [onScroll]);

  const offsets = useMemo(() => {
    if (!variable) return null;
    const offsets = [0];
    for (const key of keys)
      offsets.push(offsets[offsets.length - 1] + (sizes.get(key) ?? rowHeight));
    return offsets;
  }, [keys, rowHeight, sizes, variable]);

  const observeRow = useCallback(
    (element: HTMLElement, key: string) => {
      if (!variable || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => {
        const size = Math.ceil(element.getBoundingClientRect().height);
        if (size > 0)
          setSizes(previous => {
            if (previous.get(key) === size) return previous;
            return new Map(previous).set(key, size);
          });
      });
      observer.observe(element);
      return () => observer.disconnect();
    },
    [variable],
  );

  const offset = (index: number) => offsets?.[index] ?? index * rowHeight;
  const total = offset(keys.length);
  const effectiveTop = Math.min(top, Math.max(0, total - height));
  const start = Math.max(0, rowAt(effectiveTop) - OVERSCAN);
  const end = Math.min(keys.length, rowAt(effectiveTop + height) + OVERSCAN + 1);
  return {
    viewportRef,
    onScroll,
    start,
    end,
    before: offset(start),
    after: total - offset(end),
    observeRow,
  };

  function rowAt(position: number): number {
    if (!offsets) return Math.floor(position / rowHeight);
    let low = 0;
    let high = keys.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (offsets[middle + 1] <= position) low = middle + 1;
      else high = middle;
    }
    return low;
  }
}
