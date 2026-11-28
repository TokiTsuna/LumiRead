import { useContext, useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { UIStoreContext } from '@/contexts/UIContext';
import { originalText, type ScriptConverter } from '@/hooks/useScriptConverter';
import { buildTextNodeIndex } from '@/utils/documentStream';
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
  convert?: ScriptConverter;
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
  convert = originalText,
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
    const source = convert === originalText ? undefined : buildTextNodeIndex(root, format);
    if (source) {
      const display = convert(source.corpus);
      for (const { node, start, end } of source.segments) node.data = display.slice(start, end);
    }
    const current = createTextDecorationLayer(root, format, source?.corpus, convert);
    layer.current = current;
    return () => {
      current.clear();
      if (source)
        for (const { node, start, end } of source.segments)
          node.data = source.corpus.slice(start, end);
      layer.current = null;
    };
  }, [contentRef, baseHtml, format, resetKey, convert]);

  useLayoutEffect(() => {
    layer.current?.update(
      highlights,
      activeSearchQuery && convert(activeSearchQuery),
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
    convert,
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
  }, [uiStore, contentRef, baseHtml, format, resetKey, convert]);

  return layer;
}
