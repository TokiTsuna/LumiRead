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
};
