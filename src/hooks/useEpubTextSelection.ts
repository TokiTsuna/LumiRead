import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { EpubChapter, TextSelectionData } from '../types/reader';
import { buildMatchCorpus, countMatchesInCorpus } from '../utils/documentStream';

export interface UseEpubTextSelectionOptions {
  contentRef: RefObject<HTMLElement | null>;
  currentChapter: EpubChapter | undefined;
  onTextSelected(selection: TextSelectionData): void;
}

/**
 * useEpubTextSelection
 *
 * Owns the EPUB viewer's mouseup text-selection handling: container boundary
 * checks, protected-block exclusion, occurrence index calculation,
 * onTextSelected callback, and native selection re-assertion.
 */
export function useEpubTextSelection(options: UseEpubTextSelectionOptions): void {
  const { contentRef, currentChapter, onTextSelected } = options;

  // Listen to Text Selection for Highlights with strict container boundary check
  useEffect(() => {
    const handleMouseUp = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('.selection-toolbar') || target.closest('button')) {
        return;
      }

      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) return;

      // Container boundary check: must be entirely inside contentRef.current
      if (
        !contentRef.current ||
        !selection.anchorNode ||
        !selection.focusNode ||
        !contentRef.current.contains(selection.anchorNode) ||
        !contentRef.current.contains(selection.focusNode)
      ) {
        return;
      }

      // Protected verbatim blocks (code/pre/SVG/style) are excluded from highlight
      // injection, so do not offer a highlight toolbar for selections inside them.
      const anchorEl =
        selection.anchorNode instanceof Element
          ? selection.anchorNode
          : (selection.anchorNode.parentElement ?? null);
      const focusEl =
        selection.focusNode instanceof Element
          ? selection.focusNode
          : (selection.focusNode.parentElement ?? null);
      if (
        anchorEl?.closest('pre, code, svg, style, script') ||
        focusEl?.closest('pre, code, svg, style, script')
      ) {
        return;
      }

      const selectedText = selection.toString().trim();
      if (!selectedText || selectedText.length < 1) return;

      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      // Compute exact occurrence index and character range offsets within current chapter
      let occurrenceIndex = 0;
      let startOffset = 0;
      let endOffset = 0;
      try {
        const preRange = document.createRange();
        preRange.selectNodeContents(contentRef.current);
        preRange.setEnd(range.startContainer, range.startOffset);
        const fragment = preRange.cloneContents();
        const tempDiv = document.createElement('div');
        tempDiv.appendChild(fragment);
        const preHtml = tempDiv.innerHTML;
        const preCorpus = buildMatchCorpus(preHtml, 'epub');

        occurrenceIndex = countMatchesInCorpus(preCorpus, selectedText);
        startOffset = preCorpus.length;
        endOffset = startOffset + selectedText.length;
      } catch (err) {
        console.warn('Failed to calculate EPUB selection occurrence index:', err);
      }

      onTextSelected({
        text: selectedText,
        rect,
        chapterHref: currentChapter?.href,
        occurrenceIndex,
        range: {
          startOffset,
          endOffset,
          occurrenceIndex,
        },
      });

      // Re-assert the DOM selection on the next frame. The state update triggered
      // by onTextSelected can clear the native selection highlight; restoring the
      // Range keeps the blue selection visible after mouseup.
      requestAnimationFrame(() => {
        const current = window.getSelection();
        if (current && range) {
          try {
            current.removeAllRanges();
            current.addRange(range);
          } catch {
            // Range may have been invalidated by DOM updates; ignore.
          }
        }
      });
    };

    document.addEventListener('mouseup', handleMouseUp);
    return () => document.removeEventListener('mouseup', handleMouseUp);
  }, [currentChapter, onTextSelected, contentRef]);
}
