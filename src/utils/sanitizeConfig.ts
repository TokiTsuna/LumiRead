/**
 * sanitizeConfig.ts - Shared sanitization configurations and regexes in utils layer.
 */

// URI whitelist: standard protocols + blob: + embedded image data: URIs without disabling URI validation
export const EPUB_ALLOWED_URI_REGEXP =
  /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|blob):|data:image\/[a-z0-9.+-]+(?:;[\w.+-]+)*,|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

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
  ALLOWED_URI_REGEXP: EPUB_ALLOWED_URI_REGEXP,
};
