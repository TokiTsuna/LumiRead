/**
 * protectTokens.ts - Single Source of Truth for Protected Content Blocks
 *
 * 【双标记并存去留说明 / Belt-and-Braces Strategy】:
 * 当前系统中同时保留了两种保护标记机制：
 * 1. 旧注释标记: <!--LUMI_(MERMAID|CODE|KATEX)_START-->...<!--LUMI_(MERMAID|CODE|KATEX)_END-->
 * 2. 新结构化占位: <span class="lumi-protect-start" data-lumi-protect-start="kind" style="display:none"></span>...<span class="lumi-protect-end" data-lumi-protect-end="kind" style="display:none"></span>
 *
 * 保留原因：
 * - DOMPurify 在净化时会剥离所有 HTML 注释，因此 DOM 流（cleanHtml）必须依赖通过白名单的 <span> 结构化标记进行内容保护；
 * - 原生未净化的 rawHtml 中保留了旧注释标记，旧版缓存、持久化数据或历史导出文档仍可能依赖注释标记；
 *
 * 预期移除时机：
 * - 待全版本稳定迭代、确认无历史持久化缓存文档依赖旧 LUMI 注释后，可在主版本升级时统一移除注释标记分支。
 *
 * B-02：结构化占位 span 不再依赖 style="display:none"（style 属性已改为声明级
 * 白名单，display 属于被拒绝的布局属性）。改用 HTML hidden 属性——它由
 * DOMPurify 默认白名单放行，且不参与 CSS 白名单校验。
 */

export type ProtectKind = 'katex' | 'mermaid' | 'code';

/**
 * Constructs a pair of start and end span tokens wrapping the inner content.
 */
export function makeProtectSpan(kind: ProtectKind, innerContent: string = ''): string {
  const start = `<span class="lumi-protect-start" data-lumi-protect-start="${kind}" hidden></span>`;
  const end = `<span class="lumi-protect-end" data-lumi-protect-end="${kind}" hidden></span>`;
  return `${start}${innerContent}${end}`;
}

export function makeProtectStart(kind: ProtectKind): string {
  return `<span class="lumi-protect-start" data-lumi-protect-start="${kind}" hidden></span>`;
}

export function makeProtectEnd(kind: ProtectKind): string {
  return `<span class="lumi-protect-end" data-lumi-protect-end="${kind}" hidden></span>`;
}

/**
 * B-07：注入侧受保护块的 CSS 选择器集合（单一事实源）。
 *
 * replaceProtectedBlocks（语料/注入保护）与两个划词 hook（选区与保护块相交
 * 判定）必须共用同一份定义，避免两端保护集合漂移导致"高亮保存成功但永不
 * 渲染"。CSS 选择器形式同时可用于 `element.closest()` 与 `querySelectorAll`。
 */
export const MARKDOWN_PROTECTED_SELECTORS = [
  'pre',
  'svg',
  'style',
  'script',
  '.code-block-wrapper',
  '.lumi-mermaid-container',
] as const;

export const EPUB_PROTECTED_SELECTORS = ['pre', 'code', 'svg', 'style', 'script'] as const;

/** Returns the protected-block selector set for the given render format. */
export function getProtectedSelectors(format: 'markdown' | 'epub'): readonly string[] {
  return format === 'markdown' ? MARKDOWN_PROTECTED_SELECTORS : EPUB_PROTECTED_SELECTORS;
}

interface ProtectedSelectorParts {
  tags: Set<string>;
  classes: Set<string>;
}

function splitProtectedSelectors(selectors: readonly string[]): ProtectedSelectorParts {
  const tags = new Set<string>();
  const classes = new Set<string>();
  for (const selector of selectors) {
    if (selector.startsWith('.')) {
      classes.add(selector.slice(1));
    } else {
      tags.add(selector.toLowerCase());
    }
  }
  return { tags, classes };
}

const MARKDOWN_PROTECTED_PARTS = splitProtectedSelectors(MARKDOWN_PROTECTED_SELECTORS);
const EPUB_PROTECTED_PARTS = splitProtectedSelectors(EPUB_PROTECTED_SELECTORS);

function tokenHasProtectedClass(token: string, classes: Set<string>): boolean {
  if (classes.size === 0) return false;
  const classAttr = token.match(/\bclass\s*=\s*["']([^"']*)["']/i);
  if (!classAttr) return false;
  const tokenClasses = classAttr[1].split(/\s+/);
  return tokenClasses.some(name => classes.has(name));
}

/**
 * B-07：判断一个已解析的元素是否属于受保护块（与 replaceProtectedBlocks
 * 共用 MARKDOWN/EPUB_PROTECTED_SELECTORS 单一事实源）。
 */
export function isProtectedElement(element: Element, format: 'markdown' | 'epub'): boolean {
  const parts = format === 'markdown' ? MARKDOWN_PROTECTED_PARTS : EPUB_PROTECTED_PARTS;
  const tag = element.tagName.toLowerCase();
  if (parts.tags.has(tag)) return true;
  if (tag === 'div' && parts.classes.size > 0) {
    for (const className of parts.classes) {
      if (element.classList.contains(className)) return true;
    }
  }
  return false;
}

/**
 * B-07：判断 Range 是否与任一受保护块相交（划词 hook 用）。
 * fail-safe：任何 DOM 异常都按"未相交"处理，避免误伤正常划词。
 */
export function rangeIntersectsProtectedBlock(
  range: Range,
  root: Element,
  format: 'markdown' | 'epub',
): boolean {
  const selectors = getProtectedSelectors(format);
  if (selectors.length === 0) return false;
  let elements: Element[];
  try {
    elements = Array.from(root.querySelectorAll(selectors.join(', ')));
  } catch {
    return false;
  }
  for (const element of elements) {
    try {
      if (range.intersectsNode(element)) return true;
    } catch {
      // Cross-document or detached node: ignore this element.
    }
  }
  return false;
}

interface Protection {
  start: number;
  tag?: string;
  marker?: string;
  depth: number;
}

/** Scan tags once, respecting nested wrappers and quoted attributes. Unclosed
 * protected blocks consume the remainder instead of retrying at every opener.
 * This is text segmentation only; sanitizeFactory remains the security boundary.
 */
export function replaceProtectedBlocks(
  html: string,
  format: 'markdown' | 'epub',
  replacement: (block: string) => string,
): string {
  const parts: string[] = [];
  let active: Protection | null = null;
  let cursor = 0;
  let offset = 0;
  const finish = (end: number) => {
    if (!active) return;
    parts.push(html.slice(cursor, active.start), replacement(html.slice(active.start, end)));
    cursor = end;
    active = null;
  };
  while (offset < html.length) {
    let start = html.indexOf('<', offset);
    if (start < 0) break;
    let end = start + 1;
    if (html.startsWith('<!--', start)) {
      const close = html.indexOf('-->', end);
      end = close < 0 ? html.length : close + 3;
    } else {
      let quote = '';
      for (; end < html.length; end++) {
        const char = html[end];
        if (quote) {
          if (char === quote) quote = '';
        } else if (char === '"' || char === "'") {
          quote = char;
        } else if (char === '>') {
          end++;
          break;
        } else if (char === '<') {
          start = end;
        }
      }
    }
    const token = html.slice(start, end);
    offset = end;
    const legacy = token.match(/^<!--LUMI_(MERMAID|CODE|KATEX)_(START|END)-->$/i);
    if (format === 'markdown' && legacy) {
      const marker = legacy[1].toLowerCase();
      if (!active && legacy[2].toUpperCase() === 'START') {
        active = { start, marker: `comment-${marker}`, depth: 1 };
      } else if (active?.marker === `comment-${marker}` && legacy[2].toUpperCase() === 'END') {
        finish(end);
      }
      continue;
    }
    const tagMatch = token.match(/^<(\/?)\s*([a-z][\w:-]*)\b/i);
    if (!tagMatch) continue;
    const closing = tagMatch[1] === '/';
    const tag = tagMatch[2].toLowerCase();
    const selfClosing = /\/\s*>$/.test(token);
    const markerMatch =
      format === 'markdown' && tag === 'span' && !closing
        ? token.match(/\bdata-lumi-protect-(start|end)\s*=\s*["']([^"']+)["']/i)
        : null;
    if (active) {
      if (markerMatch?.[1].toLowerCase() === 'end' && active.marker === markerMatch[2]) {
        active.tag = 'span';
        active.marker = undefined;
        active.depth = 1;
        if (selfClosing) finish(end);
      } else if (!active.marker && tag === active.tag) {
        if (closing) active.depth--;
        else if (!selfClosing) active.depth++;
        if (active.depth === 0) finish(end);
      }
      continue;
    }
    if (closing) continue;
    if (markerMatch?.[1].toLowerCase() === 'start') {
      active = { start, marker: markerMatch[2], depth: 1 };
    } else {
      // B-07：保护块标签/类名集合与划词 hook 的 intersects 检查共用同一份
      // MARKDOWN/EPUB_PROTECTED_SELECTORS 定义（单一事实源）。
      const parts = format === 'markdown' ? MARKDOWN_PROTECTED_PARTS : EPUB_PROTECTED_PARTS;
      if (parts.tags.has(tag) || (tag === 'div' && tokenHasProtectedClass(token, parts.classes))) {
        active = { start, tag, depth: 1 };
        if (selfClosing) finish(end);
      }
    }
  }
  if (active) finish(html.length);
  parts.push(html.slice(cursor));
  return parts.join('');
}

/**
 * Extra tags and attributes to whitelist in DOMPurify for protected tokens.
 */
export const SANITIZE_EXTRAS = {
  ADD_TAGS: [
    'svg',
    'path',
    'span',
    'div',
    'button',
    'pre',
    'code',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
    'math',
    'annotation',
    'mark',
    'details',
    'summary',
    'sup',
    'input',
    'ol',
    'li',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
  ] as string[],
  ADD_ATTR: [
    'data-lumi-protect',
    'data-lumi-protect-start',
    'data-lumi-protect-end',
    'data-search-index',
    'data-highlight-id',
    // B-02: protected-token spans are hidden via the HTML hidden attribute
    // instead of style="display:none" (style is now CSS-declaration filtered).
    'hidden',
  ] as string[],
};

/**
 * Separator used in search corpora to mark protected-block boundaries.
 * It is not whitespace, so normal search queries cannot match across code,
 * math, Mermaid, or other verbatim blocks. It is stripped from rendered HTML.
 */
export const SEARCH_BLOCK_SEPARATOR = '\uE000';
