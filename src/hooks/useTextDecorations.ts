import { useContext, useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { UIStoreContext } from '@/contexts/UIContext';
import type { Highlight } from '@/types/reader';
import { installBionicHighlight } from '@/utils/bionicHighlight';
import { createTextDecorationLayer } from '@/utils/domHighlights';
import type { TextDecorationLayer } from '@/utils/domHighlights';
import type { CorpusMatch, SearchOptions } from '@/utils/textMatches';

export interface ReaderSearchDecoration {
  searchOptions?: SearchOptions;
  searchRanges?: readonly CorpusMatch[];
  textRange?: CorpusMatch;
  activeSearchIndex?: number;
}

interface UseTextDecorationsOptions extends ReaderSearchDecoration {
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
  searchOptions,
  searchRanges,
  textRange,
  activeSearchIndex,
  resetKey,
}: UseTextDecorationsOptions): RefObject<TextDecorationLayer | null> {
  const layer = useRef<TextDecorationLayer | null>(null);
  const uiStore = useContext(UIStoreContext)?.store;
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
    layer.current?.update(
      highlights,
      activeSearchQuery,
      expectedMatchCount,
      searchOptions,
      searchRanges,
      textRange,
      activeSearchIndex,
    );
  }, [
    contentRef,
    baseHtml,
    format,
    resetKey,
    highlights,
    activeSearchQuery,
    expectedMatchCount,
    searchOptions,
    searchRanges,
    textRange,
    activeSearchIndex,
  ]);

  useLayoutEffect(() => {
    const root = contentRef.current;
    if (!root || !uiStore) return;
    let dispose: (() => void) | undefined;
    const sync = () => {
      if (uiStore.getState().settings.bionicEmphasisEnabled) {
        dispose ??= installBionicHighlight(root, format);
      } else {
        dispose?.();
        dispose = undefined;
      }
    };
    sync();
    const unsubscribe = uiStore.subscribe(sync);
    return () => {
      unsubscribe();
      dispose?.();
    };
  }, [uiStore, contentRef, baseHtml, format, resetKey]);

  return layer;
}
