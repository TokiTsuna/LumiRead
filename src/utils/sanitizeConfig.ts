/**
 * sanitizeConfig.ts - Shared sanitization configurations and regexes in utils layer.
 */

import { SANITIZE_EXTRAS } from './protectTokens';

/**
 * M10：两份净化配置共享的 FORBID 集合。此前只有 MARKDOWN 配置显式声明
 * FORBID_TAGS / FORBID_ATTR，EPUB 配置依赖 DOMPurify 默认白名单——两侧
 * 防御深度不一致，一旦调整 ALLOWED_TAGS 或升级 DOMPurify 改变默认值，
 * EPUB 路径会先失守。统一为单一来源，任何一侧不得再省略。
 */
export const SHARED_FORBID_TAGS = ['script', 'iframe', 'object', 'embed', 'form'];
export const SHARED_FORBID_ATTR = [
  'onerror',
  'onload',
  'onclick',
  'onmouseover',
  'onfocus',
  'onblur',
  'formaction',
];

/**
 * B-02：内联 style 属性的 CSS 声明级白名单。
 *
 * DOMPurify 放行 style 属性时不校验属性里的 CSS 值，恶意文档可用
 * position:fixed / inset / z-index 等覆盖式声明做元素级 UI redressing（遮挡
 * 或伪造应用 UI）。这里按「声明」粒度过滤，只保留排版/展示属性；布局与覆盖
 * 属性不在白名单内，必然被丢弃。声明值再做 URL 与转义层面的校验。
 *
 * 该函数为纯函数，任何异常都 fail-closed 返回 ''。
 */
const ALLOWED_CSS_PROPERTIES = new Set<string>([
  // 文本与颜色
  'color',
  'line-height',
  'letter-spacing',
  'word-spacing',
  'text-align',
  'text-align-last',
  'text-indent',
  'text-transform',
  'text-decoration',
  'text-decoration-line',
  'text-decoration-color',
  'text-decoration-style',
  'text-decoration-thickness',
  'text-shadow',
  'text-overflow',
  'white-space',
  'word-break',
  'word-wrap',
  'overflow-wrap',
  'hyphens',
  'vertical-align',
  'direction',
  'unicode-bidi',
  // 背景
  'background',
  'background-color',
  'background-image',
  'background-repeat',
  'background-position',
  'background-size',
  'background-attachment',
  'background-clip',
  'background-origin',
  // 字体
  'font',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-variant',
  'font-variant-caps',
  'font-stretch',
  'font-feature-settings',
  'font-kerning',
  // 盒模型中的展示性尺寸（EPUB 图片/表格常用）
  'width',
  'height',
  'min-width',
  'min-height',
  'max-width',
  'max-height',
  'margin',
  'padding',
  // 边框（边框不算覆盖属性，EPUB 正文强调样式常用）
  'border',
  'border-top',
  'border-right',
  'border-bottom',
  'border-left',
  'border-width',
  'border-style',
  'border-color',
  'border-radius',
  'border-collapse',
  'border-spacing',
  // 列表 / 浮动 / 表格 / 分页
  'list-style',
  'float',
  'clear',
  'opacity',
  'table-layout',
  'caption-side',
  // SVG presentation 属性（EPUB 内联 SVG 常用）
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stop-color',
  'stop-opacity',
  'clip-rule',
  'color-interpolation',
  'color-interpolation-filters',
  'paint-order',
]);

/**
 * 允许的属性族（前缀匹配）。注意不要收录 position/inset/transform/filter/
 * clip/mask/animation/transition 等布局、覆盖或动效属性族。
 */
const ALLOWED_CSS_PROPERTY_PREFIXES = [
  'background-',
  'font-',
  'text-decoration-',
  'margin-',
  'padding-',
  'border-',
  'list-style-',
  'page-break-',
  'break-',
  'stroke-',
  'fill-',
] as const;

const CSS_PROPERTY_NAME_PATTERN = /^-?[a-z][a-z0-9-]*$/;
const CSS_CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

function isAllowedCssProperty(property: string): boolean {
  return (
    ALLOWED_CSS_PROPERTIES.has(property) ||
    ALLOWED_CSS_PROPERTY_PREFIXES.some(prefix => property.startsWith(prefix))
  );
}

/** Split a style attribute on ';' only at paren-depth 0 and outside quotes. */
function splitCssDeclarations(style: string): string[] {
  const declarations: string[] = [];
  let current = '';
  let depth = 0;
  let quote = '';
  for (const char of style) {
    if (quote) {
      current += char;
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '(') {
      depth++;
    } else if (char === ')') {
      depth = Math.max(0, depth - 1);
    } else if (char === ';' && depth === 0) {
      declarations.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  declarations.push(current);
  return declarations;
}

function isAllowedCssUrlPayload(payload: string): boolean {
  let candidate = payload.trim();
  if (candidate.length >= 2) {
    const first = candidate[0];
    if ((first === '"' || first === "'") && candidate[candidate.length - 1] === first) {
      candidate = candidate.slice(1, -1).trim();
    }
  }
  return /^(?:data:|blob:)/i.test(candidate);
}

/**
 * Every url(...) payload must be a local data:/blob: URI. Unclosed or malformed
 * url( is treated as hostile (fail-closed).
 */
function hasOnlyLocalCssUrls(value: string): boolean {
  const urlPattern = /url\s*\(/gi;
  while (urlPattern.exec(value) !== null) {
    let cursor = urlPattern.lastIndex;
    while (cursor < value.length && /\s/.test(value[cursor])) cursor++;
    const quote = value[cursor] === '"' || value[cursor] === "'" ? value[cursor] : '';
    if (quote) {
      const quoteEnd = value.indexOf(quote, cursor + 1);
      if (quoteEnd === -1) return false;
      let afterQuote = quoteEnd + 1;
      while (afterQuote < value.length && /\s/.test(value[afterQuote])) afterQuote++;
      if (value[afterQuote] !== ')') return false;
      if (!isAllowedCssUrlPayload(value.slice(cursor, quoteEnd + 1))) return false;
      urlPattern.lastIndex = afterQuote + 1;
    } else {
      const closeIndex = value.indexOf(')', cursor);
      if (closeIndex === -1) return false;
      if (!isAllowedCssUrlPayload(value.slice(cursor, closeIndex))) return false;
      urlPattern.lastIndex = closeIndex + 1;
    }
  }
  return true;
}

function isSafeCssDeclarationValue(value: string): boolean {
  // 控制字符（含 NUL）与反斜杠转义：不参与正常内联样式，直接拒绝。
  if (CSS_CONTROL_CHAR_PATTERN.test(value) || value.includes('\\')) return false;
  // 历史 CSS 注入/远程加载载体。
  if (/expression\s*\(/i.test(value)) return false;
  if (/javascript:/i.test(value)) return false;
  if (/@import/i.test(value)) return false;
  if (value.includes('/*')) return false;
  return hasOnlyLocalCssUrls(value);
}

/**
 * B-02: filter an inline style attribute down to allowlisted CSS declarations.
 * Used by the `afterSanitizeAttributes` hook in sanitizeFactory (only when the
 * config opts in via SANITIZE_STYLE_ATTRS). Returns '' when nothing survives.
 *
 * Property names are normalized to lowercase, but the authored colon spacing is
 * preserved (e.g. `border-left:4px` stays `border-left:4px`): existing EPUB
 * inline-style regression assertions depend on the exact authored form, and
 * rewriting it would be an unnecessary rendered-HTML change.
 */
export function sanitizeCssDeclarations(style: string): string {
  if (!style) return '';
  try {
    const kept: string[] = [];
    for (const rawDeclaration of splitCssDeclarations(style)) {
      const declaration = rawDeclaration.trim();
      if (!declaration) continue;
      const colonIndex = declaration.indexOf(':');
      if (colonIndex === -1) continue;
      const property = declaration.slice(0, colonIndex).trim().toLowerCase();
      const value = declaration.slice(colonIndex + 1).trim();
      if (!value || !CSS_PROPERTY_NAME_PATTERN.test(property)) continue;
      if (!isAllowedCssProperty(property)) continue;
      if (!isSafeCssDeclarationValue(value)) continue;
      kept.push(`${property}${declaration.slice(colonIndex)}`);
    }
    return kept.join('; ');
  } catch {
    return '';
  }
}

// URI whitelist: standard protocols + blob: + embedded image data: URIs without disabling URI validation
export const EPUB_ALLOWED_URI_REGEXP =
  /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|blob):|data:image\/[a-z0-9.+-]+(?:;[\w.+-]+)*,|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

/**
 * Markdown URI whitelist: standard protocols + anchors + image data:/blob: URIs.
 * Single Source of Truth shared by markdownParser and documentStream (M10) —
 * previously duplicated verbatim in both files, which caused config drift regressions.
 */
export const MARKDOWN_ALLOWED_URI_REGEXP =
  /^(?:(?:https?|mailto|tel|blob):|data:image\/[a-z0-9.+-]+(?:;[\w.+-]+)*,|#|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

/**
 * Shared DOMPurify config for the markdown pipeline (parseMarkdown and the
 * documentStream re-sanitization). Single Source of Truth (M10): both call
 * sites must import this object instead of keeping their own copies.
 */
export const MARKDOWN_DOMPURIFY_CONFIG = {
  ADD_TAGS: SANITIZE_EXTRAS.ADD_TAGS,
  ADD_ATTR: [
    'id',
    'class',
    'style',
    'data-code',
    'data-mermaid-code',
    'data-mermaid-rendered',
    'data-line',
    'fill',
    'viewBox',
    'stroke',
    'stroke-width',
    'stroke-linecap',
    'stroke-linejoin',
    'd',
    'align',
    'colspan',
    'rowspan',
    'title',
    'open',
    'type',
    'checked',
    'data-wikilink-doc',
    'data-wikilink-heading',
    'data-heading-level',
    'data-heading-id',
    'data-footnote-ref',
    'data-footnote-backref',
    ...SANITIZE_EXTRAS.ADD_ATTR,
  ],
  FORBID_TAGS: SHARED_FORBID_TAGS,
  FORBID_ATTR: SHARED_FORBID_ATTR,
  ALLOW_DATA_ATTR: true,
  ALLOWED_URI_REGEXP: MARKDOWN_ALLOWED_URI_REGEXP,
  // M14: block auto-loading of remote http(s) resources (img/media/svg image)
  // while keeping <a href> click-through links and local blob:/data: URIs.
  BLOCK_REMOTE_RESOURCES: true,
  // B-02: style attributes stay whitelisted, but their declarations are filtered
  // by sanitizeCssDeclarations (sanitizeFactory hook) — position/inset/z-index
  // and other layout-overlay properties are dropped. Mermaid config has no flag
  // and keeps its own SVG styling pipeline untouched.
  SANITIZE_STYLE_ATTRS: true,
};

export const EPUB_DOMPURIFY_CONFIG = {
  ADD_TAGS: [
    'svg',
    'image',
    'path',
    'g',
    'rect',
    'circle',
    'ellipse',
    'line',
    'polyline',
    'polygon',
    'text',
    'tspan',
    'defs',
    'use',
    'clipPath',
    'linearGradient',
    'radialGradient',
    'stop',
  ],
  ADD_ATTR: [
    'src',
    'href',
    'xlink:href',
    'class',
    'id',
    'style',
    'viewBox',
    'width',
    'height',
    'xmlns',
  ],
  FORBID_TAGS: SHARED_FORBID_TAGS,
  FORBID_ATTR: SHARED_FORBID_ATTR,
  ALLOWED_URI_REGEXP: EPUB_ALLOWED_URI_REGEXP,
  // M14: block auto-loading of remote http(s) resources; EPUB-internal resources
  // are rewritten to blob:/data: URIs before sanitization and stay untouched.
  BLOCK_REMOTE_RESOURCES: true,
  // B-02: declaration-level CSS allowlist keeps typical EPUB inline styles
  // (color/font/text-indent/border-left/background-color/padding/margin/...)
  // while stripping position/inset/z-index overlay attempts.
  SANITIZE_STYLE_ATTRS: true,
};
