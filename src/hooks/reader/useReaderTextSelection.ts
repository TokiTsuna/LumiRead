import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { TextSelectionData } from '@/types/reader';
import { MAX_HIGHLIGHT_TEXT_LENGTH, buildCorpusFromRange } from '@/utils/documentStream';
import type { TextDecorationLayer } from '@/utils/domHighlights';
import { rangeIntersectsProtectedBlock } from '@/utils/protectTokens';
import { forEachCorpusMatch } from '@/utils/textMatches';
import { showToast } from '@/utils/toastBus';

export interface UseReaderTextSelectionOptions {
  contentRef: RefObject<HTMLElement | null>;
  format: 'markdown' | 'epub';
  /** 由 useTextDecorations 返回的实时叠层引用；优先走 O(1) WeakMap 反查，避免全 DOM 扫描。 */
  layerRef?: RefObject<TextDecorationLayer | null>;
  /** EPUB 章节 href；经 ref 读取，切章时不重绑 document 监听。 */
  chapterHref?: string;
  onTextSelected(selection: TextSelectionData): void;
  /** 键盘选区（selectionchange）防抖时间（毫秒），默认 150ms。 */
  keyboardDebounceMs?: number;
}

const MARKDOWN_EXCLUDED_ENDPOINT_SELECTOR =
  'pre, code, svg, style, script, .code-block-wrapper, .lumi-mermaid-container, [data-lumi-decoration="true"]';
const EPUB_EXCLUDED_ENDPOINT_SELECTOR =
  'pre, code, svg, style, script, [data-lumi-decoration="true"]';

/** `\s+` normalization shared by the selection text and the DOM corpus (B-11). */
function normalizeSelectionWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function resolveMarkdownHeadingTargetId(range: Range, content: HTMLElement): string | undefined {
  let node: Node | null = range.startContainer;
  while (node && node !== content) {
    if (node instanceof HTMLElement && node.matches('.reader-heading[id]')) {
      return node.id;
    }
    node = node.parentNode;
  }
  // Paragraphs and headings are siblings. If the selection is not inside a
  // heading, use the last heading before its start (including nested blocks).
  let targetId: string | undefined;
  for (const heading of content.querySelectorAll<HTMLElement>('.reader-heading[id]')) {
    if (range.comparePoint(heading, 0) !== -1) break;
    targetId = heading.id;
  }
  return targetId;
}

interface SelectionCorpusPosition {
  corpus: string;
  startOffset: number;
  selectedCorpus: string;
  readContext?: TextSelectionData['readContext'];
}

function resolveSelectionPosition(
  range: Range,
  content: HTMLElement,
  format: 'markdown' | 'epub',
  layer: TextDecorationLayer | null | undefined,
): SelectionCorpusPosition | null {
  if (layer) {
    const resolved = layer.resolveDomRange(range);
    if (!resolved) return null;
    const leadingWs = resolved.text.length - resolved.text.trimStart().length;
    return {
      corpus: layer.index.corpus.slice(0, resolved.endOffset),
      startOffset: resolved.startOffset + leadingWs,
      selectedCorpus: resolved.text,
      readContext: () => ({
        before: layer.index.corpus.slice(
          Math.max(0, resolved.startOffset - 500),
          resolved.startOffset,
        ),
        after: layer.index.corpus.slice(resolved.endOffset, resolved.endOffset + 500),
      }),
    };
  }

  // Fallback for standalone hook consumers without a TextDecorationLayer.
  const extendedRange = content.ownerDocument.createRange();
  extendedRange.selectNodeContents(content);
  extendedRange.setEnd(range.endContainer, range.endOffset);
  const { corpus, prefixLength } = buildCorpusFromRange(extendedRange, format, {
    node: range.startContainer,
    offset: range.startOffset,
  });
  const selectedCorpus = corpus.slice(prefixLength);
  const leadingWs = selectedCorpus.length - selectedCorpus.trimStart().length;
  return {
    corpus,
    startOffset: prefixLength + leadingWs,
    selectedCorpus,
  };
}

/**
 * 统一的 Markdown / EPUB 划词选区 Hook：
 * - 支持 pointerup / mouseup 及防抖后的键盘 selectionchange；
 * - 经 ref 读取 chapterHref 与回调，切章不重绑 document 监听；
 * - 经 TextDecorationLayer.resolveDomRange 查询实时 offsets WeakMap，
 *   消除 O(N) 前缀 DOM 扫描并在已有 `<mark>` 拆分文本节点内保持偏移 100% 准确；
 * - 保持 B-07 受保护块策略一致（含 Markdown 行内 `<code>` 端点拦截）。
 */
export function useReaderTextSelection({
  contentRef,
  format,
  layerRef,
  chapterHref,
  onTextSelected,
  keyboardDebounceMs = 150,
}: UseReaderTextSelectionOptions): void {
  const latestRef = useRef({ chapterHref, onTextSelected, layerRef, keyboardDebounceMs });
  useLayoutEffect(() => {
    latestRef.current = { chapterHref, onTextSelected, layerRef, keyboardDebounceMs };
  }, [chapterHref, onTextSelected, layerRef, keyboardDebounceMs]);

  useEffect(() => {
    let pointerDown = false;
    let keyboardTimer: ReturnType<typeof setTimeout> | null = null;
    let lastPointerEventStamp = -1;
    let lastEmittedKey: string | null = null;

    const clearKeyboardTimer = (): void => {
      if (keyboardTimer !== null) {
        clearTimeout(keyboardTimer);
        keyboardTimer = null;
      }
    };

    const excludedSelector =
      format === 'markdown' ? MARKDOWN_EXCLUDED_ENDPOINT_SELECTOR : EPUB_EXCLUDED_ENDPOINT_SELECTOR;

    const processSelection = (fromKeyboard: boolean): void => {
      const content = contentRef.current;
      if (!content) return;

      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        lastEmittedKey = null;
        return;
      }

      if (
        !selection.anchorNode ||
        !selection.focusNode ||
        !content.contains(selection.anchorNode) ||
        !content.contains(selection.focusNode)
      ) {
        return;
      }

      const anchorEl =
        selection.anchorNode instanceof Element
          ? selection.anchorNode
          : (selection.anchorNode.parentElement ?? null);
      const focusEl =
        selection.focusNode instanceof Element
          ? selection.focusNode
          : (selection.focusNode.parentElement ?? null);
      if (anchorEl?.closest(excludedSelector) || focusEl?.closest(excludedSelector)) {
        return;
      }

      const selectedText = selection.toString().trim();
      if (!selectedText) return;

      // B-28: reject oversized selections before running any matcher.
      if (selectedText.length > MAX_HIGHLIGHT_TEXT_LENGTH) {
        showToast(`所选文字过长（超过 ${MAX_HIGHLIGHT_TEXT_LENGTH} 字符），暂不支持高亮`);
        return;
      }

      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      const selectionKey = `${range.startOffset}:${range.endOffset}:${selectedText}`;
      if (fromKeyboard && selectionKey === lastEmittedKey) {
        return;
      }

      // B-07: endpoints above can be outside protected blocks while the range still crosses one.
      if (rangeIntersectsProtectedBlock(range, content, format)) {
        return;
      }

      const targetId =
        format === 'markdown' ? resolveMarkdownHeadingTargetId(range, content) : undefined;

      let sourceText: string | undefined;
      let occurrenceIndex = 0;
      let startOffset = 0;
      let endOffset = 0;
      let readContext: TextSelectionData['readContext'];
      try {
        const position = resolveSelectionPosition(
          range,
          content,
          format,
          latestRef.current.layerRef?.current,
        );
        if (
          !position ||
          normalizeSelectionWhitespace(position.selectedCorpus) !==
            normalizeSelectionWhitespace(selectedText)
        ) {
          showToast('所选范围包含代码/公式等受保护内容，暂不支持跨块高亮');
          return;
        }

        // C-06: occurrenceIndex must match the injection side's global non-overlapping scan.
        let occurrence = -1;
        let matchCount = 0;
        const source = latestRef.current.layerRef?.current?.sourceCorpus;
        sourceText = source?.slice(
          position.startOffset,
          position.startOffset + selectedText.length,
        );
        forEachCorpusMatch(
          source?.slice(0, position.corpus.length) ?? position.corpus,
          sourceText ?? selectedText,
          start => {
            if (start === position.startOffset) occurrence = matchCount;
            matchCount++;
          },
        );
        if (occurrence < 0) {
          showToast('所选位置无法精确定位，请重新选择后再试');
          return;
        }

        occurrenceIndex = occurrence;
        startOffset = position.startOffset;
        endOffset = startOffset + selectedText.length;
        readContext = position.readContext;
      } catch (err) {
        console.warn('Failed to calculate selection occurrence index:', err);
      }

      lastEmittedKey = selectionKey;
      const latest = latestRef.current;
      latest.onTextSelected({
        text: selectedText,
        ...(sourceText ? { sourceText } : {}),
        rect,
        ...(readContext ? { readContext } : {}),
        ...(format === 'markdown' ? { targetId } : { chapterHref: latest.chapterHref }),
        occurrenceIndex,
        range: {
          startOffset,
          endOffset,
          occurrenceIndex,
          ...(format === 'markdown' ? { containerId: targetId } : {}),
        },
      });

      // Re-assert native selection after React state commits triggered by onTextSelected.
      if (!fromKeyboard) {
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
      }
    };

    const handlePointerDown = (): void => {
      pointerDown = true;
      lastEmittedKey = null;
      clearKeyboardTimer();
    };

    const handlePointerRelease = (e: Event): void => {
      pointerDown = false;
      clearKeyboardTimer();
      // 同一帧内 pointerup 紧跟 mouseup 时去重，避免同一拖选触发两次回调。
      if (
        e.type === 'mouseup' &&
        lastPointerEventStamp >= 0 &&
        Date.now() - lastPointerEventStamp < 50
      ) {
        return;
      }
      if (e.type === 'pointerup') {
        lastPointerEventStamp = Date.now();
      }
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('.selection-toolbar') || target?.closest('button')) {
        return;
      }
      processSelection(false);
    };

    const handleSelectionChange = (): void => {
      if (pointerDown) return;
      clearKeyboardTimer();
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) {
        lastEmittedKey = null;
        return;
      }
      const content = contentRef.current;
      if (
        !content ||
        !selection.anchorNode ||
        !selection.focusNode ||
        !content.contains(selection.anchorNode) ||
        !content.contains(selection.focusNode)
      ) {
        return;
      }
      keyboardTimer = setTimeout(() => {
        keyboardTimer = null;
        if (!pointerDown) processSelection(true);
      }, latestRef.current.keyboardDebounceMs);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('pointerup', handlePointerRelease);
    document.addEventListener('mouseup', handlePointerRelease);
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => {
      clearKeyboardTimer();
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('pointerup', handlePointerRelease);
      document.removeEventListener('mouseup', handlePointerRelease);
      document.removeEventListener('selectionchange', handleSelectionChange);
    };
  }, [contentRef, format]);
}
