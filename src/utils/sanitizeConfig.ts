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
export const SHARED_FORBID_TAGS = ['script', 'iframe', 'object', 'embed', 'form', 'annotation-xml'];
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
 * 或伪造应用 UI）。这里按「声明」粒度过滤，只保留排版/展示属性；KaTeX span
 * 另允许受限的相对定位与 em 偏移，覆盖式定位仍丢弃。声明值再校验 URL 与转义。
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

function isKatexLayoutDeclaration(property: string, value: string): boolean {
  // KaTeX 用 em 偏移排列上下标、分式和重音；只允许局部相对定位，
  // 不放行 fixed/absolute、任意单位、CSS 函数或 !important。
  return (
    (property === 'position' && value === 'relative') ||
    ((property === 'top' || property === 'left') && /^-?(?:\d+(?:\.\d+)?|\.\d+)em$/.test(value))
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
 * katexLayout 仅增加数值 em 偏移和 position:relative，不跳过声明值校验。
 *
 * Property names are normalized to lowercase, but the authored colon spacing is
 * preserved (e.g. `border-left:4px` stays `border-left:4px`): existing EPUB
 * inline-style regression assertions depend on the exact authored form, and
 * rewriting it would be an unnecessary rendered-HTML change.
 */
export function sanitizeCssDeclarations(
  style: string,
  options?: { katexLayout?: boolean },
): string {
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
      if (
        !isAllowedCssProperty(property) &&
        !(options?.katexLayout === true && isKatexLayoutDeclaration(property, value))
      )
        continue;
      if (!isSafeCssDeclarationValue(value)) continue;
      kept.push(`${property}${declaration.slice(colonIndex)}`);
    }
    return kept.join('; ');
  } catch {
    return '';
  }
}

interface EpubCssRule {
  selector: string;
  declarations: string;
}

/** Only flat rules are supported; discard entire at-rule/nested blocks. */
function* epubCssRules(rawCss: string): Generator<EpubCssRule> {
  const css = rawCss.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '');
  let start = 0;
  let bodyStart = 0;
  let depth = 0;
  let nested = false;
  let quote = '';
  let selector = '';
  for (let i = 0; i < css.length; i++) {
    const char = css[i];
    if (quote) {
      if (char === '\\') i++;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '{') {
      if (depth === 0) {
        selector = css.slice(start, i).trim();
        bodyStart = i + 1;
        nested = false;
      } else nested = true;
      depth++;
    } else if (char === '}') {
      if (depth > 0) {
        depth--;
        if (depth === 0 && !nested && !selector.startsWith('@')) {
          yield { selector, declarations: css.slice(bodyStart, i) };
        }
      }
      if (depth === 0) start = i + 1;
    } else if (char === ';' && depth === 0) start = i + 1;
  }
}

function isSimpleEpubSelector(selector: string): boolean {
  return selector.split(/\s*>\s*|\s+/).every(
    part =>
      // No IDs, attributes, escapes, sibling combinators or pseudo selectors:
      // these can target app UI or escape the chapter via :is() / :has() / nesting.
      /^(?:[a-z][\w-]*)?(?:\.[a-z_][\w-]*)*$/i.test(part) && part.length > 0,
  );
}

/** Commas in functional pseudo classes and quoted attributes are not list separators. */
function splitCssSelectorsOutsideParens(selectorList: string): string[] {
  const selectors: string[] = [];
  const brackets: string[] = [];
  let quote = '';
  let start = 0;
  for (let i = 0; i < selectorList.length; i++) {
    const char = selectorList[i];
    if (char === '\\') {
      i++;
      continue;
    }
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '(' || char === '[') brackets.push(char);
    else if (char === ')' || char === ']') {
      if (brackets.pop() !== (char === ')' ? '(' : '[')) return [];
    } else if (char === ',' && brackets.length === 0) {
      selectors.push(selectorList.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (quote || brackets.length) return [];
  selectors.push(selectorList.slice(start).trim());
  return selectors;
}

const SAFE_EPUB_PSEUDO_CLASSES = new Set([
  'first-child',
  'last-child',
  'only-child',
  'first-of-type',
  'last-of-type',
  'only-of-type',
  'empty',
]);

function findCssClosingParen(selector: string, open: number): number {
  let depth = 1;
  for (let i = open + 1; i < selector.length; i++) {
    if (selector[i] === '(') depth++;
    else if (selector[i] === ')' && --depth === 0) return i;
  }
  return -1;
}

function isSafeEpubSelector(selector: string, allowRootTags = true, depth = 0): boolean {
  // Keep the tag/class allowlist; add only bounded, recursively checked pseudo
  // classes. Attributes, escapes, sibling selectors and :has() remain forbidden.
  if (depth > 8 || /[\[\]\\'"]/.test(selector)) return false;
  let simple = '';
  let cursor = 0;
  while (cursor < selector.length) {
    const colon = selector.indexOf(':', cursor);
    if (colon < 0) {
      simple += selector.slice(cursor);
      break;
    }
    simple += selector.slice(cursor, colon);
    const pseudo = /^:([a-z-]+)(\()?/i.exec(selector.slice(colon));
    if (!pseudo) return false;
    cursor = colon + pseudo[0].length;
    if (pseudo[2]) {
      if (!/^(?:not|is|where)$/i.test(pseudo[1])) return false;
      const end = findCssClosingParen(selector, cursor - 1);
      if (end < 0) return false;
      const argumentsList = splitCssSelectorsOutsideParens(selector.slice(cursor, end));
      if (
        !argumentsList.length ||
        !argumentsList.every(part => isSafeEpubSelector(part, false, depth + 1))
      ) {
        return false;
      }
      cursor = end + 1;
    } else if (!SAFE_EPUB_PSEUDO_CLASSES.has(pseudo[1].toLowerCase())) return false;
    // Validation only: the original pseudo class is kept in the emitted CSS.
    simple += '.epub-pseudo';
  }
  return (
    isSimpleEpubSelector(simple) &&
    (allowRootTags || !/(?:^|[\s>])(?:html|body)(?=[.\s>]|$)/i.test(simple))
  );
}

function splitEpubSelectorCompounds(selector: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < selector.length; i++) {
    const char = selector[i];
    if (char === '(') depth++;
    else if (char === ')') depth--;
    else if (depth === 0 && (char === '>' || /\s/.test(char))) {
      if (i > start) parts.push(selector.slice(start, i));
      if (char === '>') parts.push(char);
      start = i + 1;
    }
  }
  if (start < selector.length) parts.push(selector.slice(start));
  return parts;
}

function scopeEpubSelector(selector: string, scopeSelector: string): string {
  const parts = splitEpubSelectorCompounds(selector);
  let rootClasses = '';
  // XHTML html/body disappear from the chapter fragment; their layout belongs
  // on the chapter wrapper, whose classes are preserved by epubParser.
  while (/^(?:html|body)(?=[.:]|$)/i.test(parts[0] ?? '')) {
    rootClasses += (parts.shift() ?? '').replace(/^(?:html|body)/i, '');
    if (parts[0] === '>' && /^(?:html|body)(?=[.:]|$)/i.test(parts[1] ?? '')) parts.shift();
  }
  return `${scopeSelector}${rootClasses}${parts.length ? ` ${parts.join(' ')}` : ''}`;
}

function sanitizeEpubCssDeclarations(declarations: string): string {
  // B-02 remains the only declaration allowlist. Stylesheets additionally defer
  // theme, font and line-height to ReaderSettings, and cannot use !important.
  const safe = sanitizeCssDeclarations(declarations);
  return splitCssDeclarations(safe)
    .map(declaration => declaration.trim().replace(/\s*!important\s*$/i, ''))
    .filter(declaration => {
      const colon = declaration.indexOf(':');
      const property = declaration.slice(0, colon).trim();
      const value = declaration.slice(colon + 1);
      if (property === 'color' || property === 'font' || property === 'line-height') return false;
      if (property.startsWith('font-') && !/^font-(?:style|weight)$/.test(property)) return false;
      if (property.startsWith('background') && property !== 'background-image') return false;
      // image-set("https:...") and var() can bypass a url()-only check. Keep
      // only an explicit local url() for decorative background images.
      if (
        property === 'background-image' &&
        !/^\s*url\(\s*(?:"[^"]*"|'[^']*'|[^"'()\s]+)\s*\)\s*$/i.test(value)
      )
        return false;
      return (
        !/[<>{}@!]/.test(value) &&
        Array.from(value.matchAll(/([\w-]+)\s*\(/g)).every(match =>
          /^(?:url|rgb|rgba|hsl|hsla|calc|min|max|clamp)$/i.test(match[1]),
        )
      );
    })
    .join('; ');
}

/**
 * B-02: pure, fail-closed stylesheet sanitizer for EPUB chapter layout.
 * Only tag/class rules with allowlisted pseudo classes survive; every declaration uses the shared
 * allowlist. At-rules (including imports/fonts/media/keyframes) never survive.
 */
export function sanitizeAndScopeEpubCss(rawCss: string, scopeSelector = '.epub-content'): string {
  const scope = scopeSelector.trim();
  if (!scope.startsWith('.') || !isSimpleEpubSelector(scope) || scope.includes('>')) return '';
  return compileEpubCss(rawCss, scope);
}

export const EPUB_CSS_SCOPE = '{{SCOPE}}';

export function createEpubCssTemplate(rawCss: string): string {
  return compileEpubCss(rawCss, EPUB_CSS_SCOPE);
}

function compileEpubCss(rawCss: string, scope: string): string {
  const rules: string[] = [];
  for (const { selector, declarations } of epubCssRules(rawCss)) {
    const selectors = splitCssSelectorsOutsideParens(selector)
      .filter(part => isSafeEpubSelector(part))
      .map(part => scopeEpubSelector(part, scope));
    const safeDeclarations = sanitizeEpubCssDeclarations(declarations);
    if (selectors.length && safeDeclarations) {
      rules.push(`${selectors.join(', ')} {${safeDeclarations}}`);
    }
  }
  return rules.join('\n');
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
  /^(?:lumiread-asset:\/\/md\/[a-f0-9]{64}\/|(?:https?|mailto|tel|blob):|data:image\/[a-z0-9.+-]+(?:;[\w.+-]+)*,|#|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

/**
 * Shared DOMPurify config for the markdown pipeline (parseMarkdown and the
 * documentStream re-sanitization). Single Source of Truth (M10): both call
 * sites must import this object instead of keeping their own copies.
 */
export function freezeSanitizeConfig<T extends Record<string, unknown>>(config: T): T {
  for (const value of Object.values(config)) {
    if (Array.isArray(value)) Object.freeze(value);
  }
  return Object.freeze(config);
}

export const MARKDOWN_DOMPURIFY_CONFIG = freezeSanitizeConfig({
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
    'scope',
    'title',
    'open',
    'type',
    'checked',
    'data-wikilink-doc',
    'data-wikilink-heading',
    'data-heading-level',
    'data-heading-id',
    'data-heading-slug',
    'data-footnote-ref',
    'data-footnote-backref',
    'data-lumi-decoration',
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
  // by sanitizeCssDeclarations (sanitizeFactory hook) — fixed/absolute positioning,
  // inset/z-index and other overlay properties are dropped. Mermaid config has no flag
  // and keeps its own SVG styling pipeline untouched.
  SANITIZE_STYLE_ATTRS: true,
});

export const MARKDOWN_NO_MATH_DOMPURIFY_CONFIG = freezeSanitizeConfig({
  ...MARKDOWN_DOMPURIFY_CONFIG,
  ALLOW_KATEX_LAYOUT: false,
});

export const TXT_DOMPURIFY_CONFIG = freezeSanitizeConfig({
  ALLOWED_TAGS: ['p', 'h1', 'h2'],
  ALLOWED_ATTR: ['id', 'class', 'data-heading-level', 'data-heading-id'],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
});

export const EPUB_NOTEREF_ATTR = 'data-epub-noteref';

export const EPUB_DOMPURIFY_CONFIG = freezeSanitizeConfig({
  // SVG filter primitives were enabled by DOMPurify's default allowlist.
  USE_PROFILES: Object.freeze({ html: true, svg: true, svgFilters: true, mathMl: true }),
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
    EPUB_NOTEREF_ATTR,
  ],
  FORBID_TAGS: SHARED_FORBID_TAGS,
  FORBID_ATTR: SHARED_FORBID_ATTR,
  ALLOWED_URI_REGEXP: EPUB_ALLOWED_URI_REGEXP,
  // M14: block auto-loading of remote http(s) resources; EPUB-internal resources
  // are rewritten to blob:/data: URIs before sanitization and stay untouched.
  BLOCK_REMOTE_RESOURCES: true,
  // B-02: declaration-level CSS allowlist keeps typical EPUB inline styles
  // (color/font/text-indent/border-left/background-color/padding/margin/...)
  // while stripping fixed/absolute positioning and inset/z-index overlay attempts.
  SANITIZE_STYLE_ATTRS: true,
});

export const EPUB_TEXT_ONLY_DOMPURIFY_CONFIG = freezeSanitizeConfig({
  ...EPUB_DOMPURIFY_CONFIG,
  FORBID_ATTR: [
    ...SHARED_FORBID_ATTR,
    'src',
    'srcset',
    'poster',
    'background',
    'href',
    'xlink:href',
  ],
});

/** Re-sanitize chapter markup whose styles have already passed the CSS allowlist. */
export const EPUB_SANITIZE_CONFIG = freezeSanitizeConfig({
  ...EPUB_DOMPURIFY_CONFIG,
  ADD_TAGS: [...EPUB_DOMPURIFY_CONFIG.ADD_TAGS, 'style', 'mark'],
  ADD_ATTR: [
    ...EPUB_DOMPURIFY_CONFIG.ADD_ATTR,
    'data-epub-chapter',
    'data-highlight-id',
    'data-search-index',
    'title',
  ],
  // Keep a leading scoped <style> in the fragment instead of parsing it into
  // an implicit <head> and discarding it. Raw EPUB styles are removed by parseEpub.
  FORCE_BODY: true,
});
