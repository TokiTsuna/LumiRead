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

/**
 * Raw regex source string matching all protected verbatim/code/math blocks.
 * Single Source of Truth for PROTECT_PATTERNS and PLAIN_TEXT_STRIP_REGEX.
 */
export const PROTECT_SOURCE =
  '<!--LUMI_(?:MERMAID|CODE|KATEX)_START-->[\\s\\S]*?<!--LUMI_(?:MERMAID|CODE|KATEX)_END-->|<span[^>]*data-lumi-protect-start="[^"]+"[^>]*>[\\s\\S]*?<span[^>]*data-lumi-protect-end="[^"]+"[^>]*><\\/span>|<div class="lumi-mermaid-container[\\s\\S]*?<\\/div>\\s*<\\/div>\\s*<\\/div>|<div class="code-block-wrapper[\\s\\S]*?<\\/div>|<pre[\\s\\S]*?<\\/pre>|<svg[\\s\\S]*?<\\/svg>|<style[\\s\\S]*?<\\/style>|<script[\\s\\S]*?<\\/script>';

/**
 * Universal regular expression matching all protected verbatim/code/math blocks.
 * Unified between markdownParser plainText extraction and documentStream protection.
 */
export const PROTECT_PATTERNS = new RegExp('(' + PROTECT_SOURCE + ')', 'gi');

/**
 * PlainText strip pattern (matches PROTECT_PATTERNS or any HTML tag with quoted attributes).
 */
export const PLAIN_TEXT_STRIP_REGEX = new RegExp(
  '(' + PROTECT_SOURCE + '|<(?:"[^"]*"|\'[^\']*\'|[^\'">])*>)',
  'gi',
);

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
