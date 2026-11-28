import { getProtectedSelectors } from '@/utils/protectTokens';

export interface TtsScreenPosition {
  anchorText: string;
  /** 去除空白后的正文偏移，用于区分重复段落。 */
  compactCharOffset: number;
  scrollRatio: number | null;
}

const BLOCK_SELECTOR = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, td, th, div, section, dt, dd';
const compact = (text: string): string => text.replace(/\s+/gu, '');

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;
const COMMENT_NODE = 8;

const NON_READING_SELECTOR_MARKDOWN = [
  ...getProtectedSelectors('markdown'),
  '.heading-anchor',
  '.footnote-backref',
  '.katex',
  '.katex-mathml',
  'math',
  '[data-lumi-decoration="true"]',
  '[hidden]',
  '[aria-hidden="true"]',
].join(', ');

const NON_READING_SELECTOR_EPUB = [
  ...getProtectedSelectors('epub'),
  '.heading-anchor',
  '.footnote-backref',
  '.katex',
  '.katex-mathml',
  'math',
  '[data-lumi-decoration="true"]',
  '[hidden]',
  '[aria-hidden="true"]',
].join(', ');

interface ProtectionMarker {
  kind: string;
  closing: boolean;
}

function getProtectionMarker(node: Node): ProtectionMarker | null {
  if (node.nodeType === COMMENT_NODE) {
    const legacy = node.nodeValue?.match(/^LUMI_(MERMAID|CODE|KATEX)_(START|END)$/i);
    return legacy
      ? { kind: `comment-${legacy[1].toLowerCase()}`, closing: legacy[2].toUpperCase() === 'END' }
      : null;
  }
  if (node.nodeType !== ELEMENT_NODE) return null;
  const element = node as Element;
  if (element.tagName.toLowerCase() !== 'span') return null;
  const start = element.getAttribute('data-lumi-protect-start');
  if (start !== null) return { kind: start, closing: false };
  const end = element.getAttribute('data-lumi-protect-end');
  return end !== null ? { kind: end, closing: true } : null;
}

/**
 * 共享的非朗读节点判定（供 ttsPosition 与 useTtsSentenceHighlighter 共用）：
 * 过滤受保护块、渲染装饰 `[data-lumi-decoration="true"]`、KaTeX MathML 及
 * `data-lumi-protect-start/end` 包裹区内的节点。
 */
export function isNonReadingNode(node: Node, format: 'markdown' | 'epub' = 'markdown'): boolean {
  const selector = format === 'epub' ? NON_READING_SELECTOR_EPUB : NON_READING_SELECTOR_MARKDOWN;
  const element = node.nodeType === ELEMENT_NODE ? (node as Element) : node.parentElement;
  if (!element || element.closest(selector)) return true;

  if (format === 'markdown') {
    // 沿祖先链检查当前节点是否位于未闭合的 data-lumi-protect-start/end 区间内。
    let current: Node | null = node;
    while (current) {
      let sibling = current.previousSibling;
      let closedKind: string | null = null;
      while (sibling) {
        const marker = getProtectionMarker(sibling);
        if (marker) {
          if (marker.closing) {
            closedKind = marker.kind;
          } else if (closedKind === marker.kind) {
            closedKind = null;
          } else {
            return true;
          }
        }
        sibling = sibling.previousSibling;
      }
      const parent: Element | null = current.parentElement;
      if (!parent || parent.classList.contains('reader-content')) break;
      current = parent;
    }
  }
  return false;
}

/**
 * 单遍 O(N) 遍历可朗读的 Text 节点：同步跟踪 `data-lumi-protect-start/end` 状态，
 * 跳过受保护块、KaTeX MathML、`[data-lumi-decoration="true"]` 与隐藏元素。
 */
export function walkReadingTextNodes(
  root: HTMLElement,
  format: 'markdown' | 'epub',
  visitor: (node: Text) => boolean | void,
): void {
  const selector = format === 'epub' ? NON_READING_SELECTOR_EPUB : NON_READING_SELECTOR_MARKDOWN;
  let activeProtection: string | null = null;
  let stopped = false;

  const walk = (parent: Node): void => {
    for (let child = parent.firstChild; child && !stopped; child = child.nextSibling) {
      const marker = format === 'markdown' ? getProtectionMarker(child) : null;
      if (activeProtection !== null) {
        if (marker?.closing && marker.kind === activeProtection) {
          activeProtection = null;
        } else if (child.nodeType === ELEMENT_NODE) {
          walk(child);
        }
        continue;
      }
      if (marker && !marker.closing) {
        activeProtection = marker.kind;
        continue;
      }
      if (child.nodeType === TEXT_NODE) {
        if (visitor(child as Text) === false) {
          stopped = true;
          return;
        }
        continue;
      }
      if (child.nodeType === ELEMENT_NODE) {
        const element = child as Element;
        if (element.matches(selector)) continue;
        walk(element);
      }
    }
  };

  if (root.matches(selector)) return;
  walk(root);
}

function intersects(rect: DOMRect, viewport: DOMRect): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.bottom > viewport.top &&
    rect.top < viewport.bottom &&
    rect.right > viewport.left &&
    rect.left < viewport.right
  );
}

/** First intersecting UTF-16 offset, or undefined when Range geometry is unavailable. */
export function getVisibleTextOffset(node: Text, viewport: DOMRect): number | null | undefined {
  const range = node.ownerDocument.createRange();
  if (!range.getClientRects) return undefined;
  range.selectNodeContents(node);
  const visible = () => Array.from(range.getClientRects()).some(rect => intersects(rect, viewport));
  if (!visible()) return null;
  // 一段长文本可跨多页列；找第一个进入当前页的字符，而非使用整段的包围矩形。
  let low = 1;
  let high = node.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    range.setEnd(node, middle);
    if (visible()) high = middle;
    else low = middle + 1;
  }
  return low - 1;
}

/** 在点击时读取正文和实际滚动位置，忽略导航、代码、公式、隐藏内容与高亮包装。 */
export function getTtsScreenPosition(
  container: HTMLElement | null,
  format: 'markdown' | 'epub' = 'markdown',
): TtsScreenPosition | null {
  if (!container) return null;
  const horizontal =
    container.dataset.readingMode === 'paginated' ||
    container.dataset.writingMode === 'vertical-rl';
  const size = horizontal ? container.clientWidth : container.clientHeight;
  const extent = (horizontal ? container.scrollWidth : container.scrollHeight) - size;
  const scroll = horizontal ? Math.abs(container.scrollLeft) : container.scrollTop;
  const scrollRatio = size > 0 ? Math.max(0, Math.min(1, extent > 0 ? scroll / extent : 0)) : null;
  const root = container.querySelector<HTMLElement>('.reader-content') ?? container;
  const viewport = container.getBoundingClientRect();

  let length = 0;
  let anchorOffset = -1;
  let anchorText = '';
  let anchorBlock: Element | null = null;

  walkReadingTextNodes(root, format, node => {
    const parent = node.parentElement;
    if (!parent) return;
    const raw = node.textContent ?? '';
    const text = compact(raw);
    if (!text) return;
    const block = parent.closest(BLOCK_SELECTOR) ?? parent;
    if (anchorBlock && block !== anchorBlock) return false;
    if (anchorOffset < 0 && viewport.width > 0 && viewport.height > 0) {
      const rects = Array.from(block.getClientRects());
      const visible = (rects.length ? rects : [block.getBoundingClientRect()]).some(rect =>
        intersects(rect, viewport),
      );
      const offset = horizontal && visible ? getVisibleTextOffset(node, viewport) : undefined;
      // 有 Range 几何时必须命中文本片段，不能误选同段在上一页的文字节点。
      if (visible && offset !== null) {
        anchorOffset = length + compact(raw.slice(0, offset ?? 0)).length;
        anchorBlock = block;
      }
    }
    if (anchorOffset >= 0) {
      const start = Math.max(0, anchorOffset - length);
      anchorText += text.slice(start, start + 120 - anchorText.length);
      if (anchorText.length >= 120) return false;
    }
    length += text.length;
  });

  return {
    anchorText,
    compactCharOffset: Math.max(0, anchorOffset),
    scrollRatio,
  };
}

/** 将可见 DOM 锚点映射回解析器纯文本；偏移相近的匹配优先，避免重复段落倒退。 */
export function findTtsAnchorOffset(
  plainText: string,
  screen: TtsScreenPosition | null,
): number | undefined {
  if (!screen?.anchorText) return undefined;
  const text = compact(plainText);
  const before = text.lastIndexOf(screen.anchorText, screen.compactCharOffset);
  const after = text.indexOf(screen.anchorText, screen.compactCharOffset);
  const offset =
    before < 0 ||
    (after >= 0 && after - screen.compactCharOffset < screen.compactCharOffset - before)
      ? after
      : before;
  if (offset < 0) return undefined;
  let removed = 0;
  for (const match of plainText.matchAll(/\s+/gu)) {
    if (match.index - removed > offset) break;
    removed += match[0].length;
  }
  return offset + removed;
}
