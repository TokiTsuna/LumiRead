import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { Highlight } from '@/types/reader';
import { createTextDecorationLayer } from '@/utils/domHighlights';
import type { TextDecorationLayer } from '@/utils/domHighlights';

interface UseTextDecorationsOptions {
  contentRef: RefObject<HTMLElement | null>;
  baseHtml: string;
  highlights: Highlight[];
  activeSearchQuery?: string;
  format: 'markdown' | 'epub';
  expectedMatchCount?: number;
  resetKey?: string | number;
}

/** Build the text index once per body; annotation commits only update its marks. */
export function useTextDecorations({
  contentRef,
  baseHtml,
  highlights,
  activeSearchQuery,
  format,
  expectedMatchCount,
  resetKey,
}: UseTextDecorationsOptions): RefObject<TextDecorationLayer | null> {
  const layer = useRef<TextDecorationLayer | null>(null);
  useLayoutEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const current = createTextDecorationLayer(root, format);
    layer.current = current;
    return () => {
      current.clear();
      layer.current = null;
    };
  }, [contentRef, baseHtml, format, resetKey]);

  useLayoutEffect(() => {
    layer.current?.update(highlights, activeSearchQuery, expectedMatchCount);
  }, [contentRef, baseHtml, format, resetKey, highlights, activeSearchQuery, expectedMatchCount]);

  return layer;
}
