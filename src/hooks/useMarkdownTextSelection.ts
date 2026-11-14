import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { TextSelectionData } from '../types/reader';
import { MAX_HIGHLIGHT_TEXT_LENGTH, buildCorpusFromRange } from '../utils/documentStream';
import { rangeIntersectsProtectedBlock } from '../utils/protectTokens';
import { forEachTextMatch } from '../utils/textMatches';
import { showToast } from '../utils/toastBus';

export interface UseMarkdownTextSelectionOptions {
  contentRef: RefObject<HTMLElement | null>;
  onTextSelected(selection: TextSelectionData): void;
}

/** `\s+` normalization shared by the selection text and the DOM corpus (B-11). */
function normalizeSelectionWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * useMarkdownTextSelection
 *
 * Owns the Markdown viewer's mouseup text-selection handling: container
 * boundary checks, protected-block exclusion, occurrence index calculation,
 * onTextSelected callback, and native selection re-assertion.
 */
export function useMarkdownTextSelection(options: UseMarkdownTextSelectionOptions): void {
  const { contentRef, onTextSelected } = options;

  // Listen to Text Selection for Highlights with strict container boundary checking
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

      // Protected verbatim blocks (code/pre/Mermaid) are excluded from highlight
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
        anchorEl?.closest('pre, code, .lumi-mermaid-container') ||
        focusEl?.closest('pre, code, .lumi-mermaid-container')
      ) {
        return;
      }

      const selectedText = selection.toString().trim();
      if (!selectedText || selectedText.length < 1) return;

      // B-28: reject oversized selections before cloning/walking any DOM or
      // building a match trie (Aho-Corasick allocates per character).
      if (selectedText.length > MAX_HIGHLIGHT_TEXT_LENGTH) {
        showToast(`所选文字过长（超过 ${MAX_HIGHLIGHT_TEXT_LENGTH} 字符），暂不支持高亮`);
        return;
      }

      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      // B-07: endpoints above can be outside protected blocks while the range
      // still crosses one; such highlights would save but never render.
      if (rangeIntersectsProtectedBlock(range, contentRef.current, 'markdown')) {
        return;
      }

      let targetId: string | undefined;
      let node: Node | null = range.startContainer;
      while (node && node !== contentRef.current) {
        if (node instanceof HTMLElement && node.matches('.reader-heading[id]')) {
          targetId = node.id;
          break;
        }
        node = node.parentNode;
      }
      // Paragraphs and headings are siblings. If the selection is not inside a
      // heading, use the last heading before its start (including nested blocks).
      if (!targetId) {
        for (const heading of contentRef.current.querySelectorAll<HTMLElement>(
          '.reader-heading[id]',
        )) {
          if (range.comparePoint(heading, 0) !== -1) break;
          targetId = heading.id;
        }
      }

      // Compute the exact occurrence index and character range offsets in one
      // DOM traversal (B-25/B-11/C-06), without cloning + serializing the prefix.
      let occurrenceIndex = 0;
      let startOffset = 0;
      let endOffset = 0;
      try {
        const extendedRange = document.createRange();
        extendedRange.selectNodeContents(contentRef.current);
        extendedRange.setEnd(range.endContainer, range.endOffset);

        const { corpus: extendedCorpus, prefixLength } = buildCorpusFromRange(
          extendedRange,
          'markdown',
          { node: range.startContainer, offset: range.startOffset },
        );

        // B-11: the selected fragment's corpus must agree with the rendered
        // selection text. A mismatch means protected content or rendered
        // decorations were stripped from the corpus (code, formulas, footnote
        // back-references, heading anchors) — the persisted highlight text could
        // never be rendered, producing a silent orphan highlight.
        const selectedCorpus = extendedCorpus.slice(prefixLength);
        if (
          normalizeSelectionWhitespace(selectedCorpus) !==
          normalizeSelectionWhitespace(selectedText)
        ) {
          showToast('所选范围包含代码/公式等受保护内容，暂不支持跨块高亮');
          return;
        }

        // C-06: the injection side performs one global non-overlapping scan, so
        // occurrenceIndex is only representable when a match starts exactly at
        // the selection start in the extended corpus. Counting matches fully
        // contained in the prefix would mis-map self-overlapping text (ababa).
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
        console.warn('Failed to calculate selection occurrence index:', err);
      }

      onTextSelected({
        text: selectedText,
        rect,
        targetId,
        occurrenceIndex,
        range: {
          startOffset,
          endOffset,
          occurrenceIndex,
          containerId: targetId,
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
  }, [onTextSelected, contentRef]);
}
