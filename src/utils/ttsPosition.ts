import { getProtectedSelectors } from '@/utils/protectTokens';

export interface TtsScreenPosition {
  anchorText: string;
  /** 去除空白后的正文偏移，用于区分重复段落。 */
  compactCharOffset: number;
  scrollRatio: number | null;
}

const BLOCK_SELECTOR = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, td, th, div, section, dt, dd';
const compact = (text: string): string => text.replace(/\s+/gu, '');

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

function visibleTextOffset(node: Text, viewport: DOMRect): number | null | undefined {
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

/** 在点击时读取正文和实际滚动位置，忽略导航、代码、隐藏内容与高亮包装。 */
export function getTtsScreenPosition(
  container: HTMLElement | null,
  format: 'markdown' | 'epub' = 'markdown',
): TtsScreenPosition | null {
  if (!container) return null;
  const horizontal = container.dataset.readingMode === 'paginated';
  const size = horizontal ? container.clientWidth : container.clientHeight;
  const extent = (horizontal ? container.scrollWidth : container.scrollHeight) - size;
  const scroll = horizontal ? container.scrollLeft : container.scrollTop;
  const scrollRatio = size > 0 ? Math.max(0, Math.min(1, extent > 0 ? scroll / extent : 0)) : null;
  const root = container.querySelector<HTMLElement>('.reader-content') ?? container;
  const excluded = [
    ...getProtectedSelectors(format),
    '.heading-anchor',
    '.footnote-backref',
    '[hidden]',
    '[aria-hidden="true"]',
  ].join(', ');
  const viewport = container.getBoundingClientRect();
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* SHOW_TEXT */);
  let length = 0;
  let anchorOffset = -1;
  let anchorText = '';
  let anchorBlock: Element | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || parent.closest(excluded)) continue;
    const raw = node.textContent ?? '';
    const text = compact(raw);
    if (!text) continue;
    const block = parent.closest(BLOCK_SELECTOR) ?? parent;
    if (anchorBlock && block !== anchorBlock) break;
    if (anchorOffset < 0 && viewport.width > 0 && viewport.height > 0) {
      const rects = Array.from(block.getClientRects());
      const visible = (rects.length ? rects : [block.getBoundingClientRect()]).some(rect =>
        intersects(rect, viewport),
      );
      const offset = horizontal && visible ? visibleTextOffset(node as Text, viewport) : undefined;
      // 有 Range 几何时必须命中文本片段，不能误选同段在上一页的文字节点。
      if (visible && offset !== null) {
        anchorOffset = length + compact(raw.slice(0, offset ?? 0)).length;
        anchorBlock = block;
      }
    }
    if (anchorOffset >= 0) {
      const start = Math.max(0, anchorOffset - length);
      anchorText += text.slice(start, start + 120 - anchorText.length);
      if (anchorText.length >= 120) break;
    }
    length += text.length;
  }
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
