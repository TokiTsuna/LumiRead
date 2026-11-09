import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { EpubChapter, TextSelectionData } from '../types/reader';
import { MAX_HIGHLIGHT_TEXT_LENGTH, buildCorpusFromRange } from '../utils/documentStream';
import { rangeIntersectsProtectedBlock } from '../utils/protectTokens';
import { forEachTextMatch } from '../utils/textMatches';
import { showToast } from '../utils/toastBus';

export interface UseEpubTextSelectionOptions {
  contentRef: RefObject<HTMLElement | null>;
  currentChapter: EpubChapter | undefined;
  onTextSelected(selection: TextSelectionData): void;
}

/** `\s+` normalization shared by the selection text and the DOM corpus (B-11). */
function normalizeSelectionWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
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

      // B-28: reject oversized selections before walking the DOM / building a trie.
      if (selectedText.length > MAX_HIGHLIGHT_TEXT_LENGTH) {
        showToast(`所选文字过长（超过 ${MAX_HIGHLIGHT_TEXT_LENGTH} 字符），暂不支持高亮`);
        return;
      }

      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      // B-07: a range can start/end outside protected blocks yet still cross one.
      if (rangeIntersectsProtectedBlock(range, contentRef.current, 'epub')) {
        return;
      }

      // Compute exact occurrence index and character range offsets within current
      // chapter in one DOM traversal (B-25/B-11/C-06).
      let occurrenceIndex = 0;
      let startOffset = 0;
      let endOffset = 0;
      try {
        const extendedRange = document.createRange();
        extendedRange.selectNodeContents(contentRef.current);
        extendedRange.setEnd(range.endContainer, range.endOffset);

        const { corpus: extendedCorpus, prefixLength } = buildCorpusFromRange(
          extendedRange,
          'epub',
          { node: range.startContainer, offset: range.startOffset },
        );

        // B-11: reject selections whose DOM corpus disagrees with the rendered
        // selection text (protected <code>/<pre>/<svg> content or decorations),
        // otherwise the saved highlight text can never be matched on injection.
        const selectedCorpus = extendedCorpus.slice(prefixLength);
        if (
          normalizeSelectionWhitespace(selectedCorpus) !==
          normalizeSelectionWhitespace(selectedText)
        ) {
          showToast('所选范围包含代码/公式等受保护内容，暂不支持跨块高亮');
          return;
        }

        // C-06: occurrenceIndex must match the injection side's global
        // non-overlapping scan — only a match starting exactly at the selection
        // start is representable.
        let occurrence = -1;
        let matchCount = 0;
        forEachTextMatch(extendedCorpus, [selectedText], (_pattern, start) => {
          if (start === prefixLength) occurrence = matchCount;
          matchCount++;
        });
        if (occurrence < 0) {
          showToast('所选位置无法精确定位，请重新选择后再试');
          return;
        }

        occurrenceIndex = occurrence;
        startOffset = prefixLength;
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
