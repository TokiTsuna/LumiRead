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
 */

export type ProtectKind = 'katex' | 'mermaid' | 'code';

/**
 * Constructs a pair of start and end span tokens wrapping the inner content.
 */
export function makeProtectSpan(kind: ProtectKind, innerContent: string = ''): string {
  const start = `<span class="lumi-protect-start" data-lumi-protect-start="${kind}" style="display:none"></span>`;
  const end = `<span class="lumi-protect-end" data-lumi-protect-end="${kind}" style="display:none"></span>`;
  return `${start}${innerContent}${end}`;
}

export function makeProtectStart(kind: ProtectKind): string {
  return `<span class="lumi-protect-start" data-lumi-protect-start="${kind}" style="display:none"></span>`;
}

export function makeProtectEnd(kind: ProtectKind): string {
  return `<span class="lumi-protect-end" data-lumi-protect-end="${kind}" style="display:none"></span>`;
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
    } else if (
      ['pre', 'svg', 'style', 'script'].includes(tag) ||
      (format === 'epub' && tag === 'code') ||
      (format === 'markdown' &&
        tag === 'div' &&
        /\bclass\s*=\s*["'][^"']*\b(?:code-block-wrapper|lumi-mermaid-container)\b/i.test(token))
    ) {
      active = { start, tag, depth: 1 };
      if (selfClosing) finish(end);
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
  ] as string[],
};

/**
 * Separator used in search corpora to mark protected-block boundaries.
 * It is not whitespace, so normal search queries cannot match across code,
 * math, Mermaid, or other verbatim blocks. It is stripped from rendered HTML.
 */
export const SEARCH_BLOCK_SEPARATOR = '\uE000';
