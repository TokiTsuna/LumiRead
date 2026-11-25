import DOMPurify, { Config } from 'dompurify';
import { sanitizeCssDeclarations } from './sanitizeConfig';

export type DOMPurifyInstance = typeof DOMPurify;

/**
 * LumiRead sanitization config: standard DOMPurify config plus two additive
 * switches:
 * - BLOCK_REMOTE_RESOURCES (M14): auto-loading remote resources
 *   (http/https img/video/audio/svg image/use) are stripped while <a href>
 *   click-through links and local blob:/data: URIs stay intact.
 * - SANITIZE_STYLE_ATTRS (B-02): inline style attributes are filtered through
 *   the CSS declaration allowlist (sanitizeCssDeclarations) instead of being
 *   passed through verbatim.
 */
export type LumiSanitizeConfig = Config & {
  BLOCK_REMOTE_RESOURCES?: boolean;
  SANITIZE_STYLE_ATTRS?: boolean;
  ALLOW_KATEX_LAYOUT?: boolean;
};

let cachedPurifier: DOMPurifyInstance | null = null;

/** Elements whose src/href triggers automatic remote loading */
const AUTO_LOAD_SRC_TAGS = new Set(['img', 'source', 'video', 'audio', 'track', 'embed']);
const AUTO_LOAD_HREF_TAGS = new Set(['image', 'use', 'feimage']);
/** Elements whose srcset auto-loads every candidate URL */
const SRCSET_TAGS = new Set(['img', 'source']);
/** Elements whose poster auto-loads on media element setup */
const POSTER_TAGS = new Set(['video', 'audio']);

/**
 * C-03: resolve an attribute value with the WHATWG URL parser instead of a
 * scheme regex. Browsers resolve protocol-relative //host, backslash UNC paths
 * (\\host), internal tabs/newlines and `https:host` (no //) to remote
 * http(s) resources; URL parsing mirrors that behavior. Unparseable values are
 * treated as non-remote (fail-open only for values a browser cannot resolve).
 */
function isRemoteResourceUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  // The HTML parser replaces a leading NUL in attribute values with U+FFFD;
  // drop that substitute so the NUL-prefix bypass is still detected.
  const normalized = trimmed.replace(/^\uFFFD+/, '');
  if (/^[\\/]{2}/.test(normalized)) return true;
  let resolved: URL;
  try {
    // A non-http(s) base is required: `https:host` without // must parse as an
    // absolute special URL with a host, not a same-scheme relative path.
    resolved = new URL(normalized, 'file:///');
  } catch {
    return false;
  }
  return (resolved.protocol === 'http:' || resolved.protocol === 'https:') && resolved.host !== '';
}

function stripRemoteAttrIfPresent(node: Element, attrName: string): void {
  const value = node.getAttribute(attrName);
  if (value && isRemoteResourceUrl(value)) {
    node.removeAttribute(attrName);
    // Marker for UI hinting; data-* attrs survive DOMPurify (ALLOW_DATA_ATTR)
    node.setAttribute('data-lumi-blocked-remote', 'true');
  }
}

/**
 * srcset is a comma-separated candidate list (url [descriptor]); if ANY
 * candidate is remote the whole attribute is removed rather than partially
 * rewritten — partial srcsets would still auto-load remote URLs and the
 * remaining candidates are meaningless without their descriptors context.
 */
function stripRemoteSrcsetIfPresent(node: Element): void {
  const value = node.getAttribute('srcset');
  if (!value) return;
  const hasRemoteCandidate = value.split(',').some(candidate => {
    const url = candidate.trim().split(/\s+/)[0];
    return url.length > 0 && isRemoteResourceUrl(url);
  });
  if (hasRemoteCandidate) {
    node.removeAttribute('srcset');
    node.setAttribute('data-lumi-blocked-remote', 'true');
  }
}

/**
 * afterSanitizeAttributes hook (M14): blocks auto-loading of remote
 * http(s) resources (tracking beacons, external images/media). Anchors are
 * intentionally untouched — links only load on explicit user click via the
 * openExternal whitelist. Local blob:/data: URIs are never affected.
 */
function blockRemoteAutoLoadHook(node: Element): void {
  const tag = node.tagName.toLowerCase();
  if (AUTO_LOAD_SRC_TAGS.has(tag)) {
    stripRemoteAttrIfPresent(node, 'src');
  }
  // C-03: <input type="image" src> also auto-loads; other input types do not.
  if (tag === 'input' && node.getAttribute('type')?.trim().toLowerCase() === 'image') {
    stripRemoteAttrIfPresent(node, 'src');
  }
  if (AUTO_LOAD_HREF_TAGS.has(tag)) {
    stripRemoteAttrIfPresent(node, 'href');
    stripRemoteAttrIfPresent(node, 'xlink:href');
  }
  if (SRCSET_TAGS.has(tag)) {
    stripRemoteSrcsetIfPresent(node);
  }
  if (POSTER_TAGS.has(tag)) {
    stripRemoteAttrIfPresent(node, 'poster');
  }
}

/**
 * afterSanitizeAttributes hook (B-02): replace the raw style attribute with the
 * allowlisted CSS declarations; remove it entirely when nothing survives.
 * Registered only when the config sets SANITIZE_STYLE_ATTRS, so the Mermaid SVG
 * config (no flag) keeps its own styling pipeline untouched.
 */
function sanitizeStyleAttributes(node: Element, allowKatex: boolean): void {
  const styleValue = node.getAttribute('style');
  if (styleValue === null) return;
  // katex 类名只限定兼容范围，不构成可信标记：每条布局声明仍需受限值校验。
  const katexLayout =
    allowKatex &&
    node.namespaceURI === 'http://www.w3.org/1999/xhtml' &&
    node.tagName.toLowerCase() === 'span' &&
    node.closest('span.katex') !== null;
  const sanitizedStyle = sanitizeCssDeclarations(styleValue, { katexLayout });
  if (sanitizedStyle) {
    node.setAttribute('style', sanitizedStyle);
  } else {
    node.removeAttribute('style');
  }
}

const sanitizeStyleAttributesHook = (node: Element): void => sanitizeStyleAttributes(node, true);
const sanitizeBasicStyleAttributesHook = (node: Element): void =>
  sanitizeStyleAttributes(node, false);

/**
 * Creates or retrieves a typed DOMPurify instance.
 *
 * Environment resolution order (verified by probes):
 * 1. Browser build: the `dompurify` package import is already bound to the
 *    global window, so the default export exposes .sanitize directly.
 * 2. Test environment with a global window (jsdom globals injected): bind the
 *    factory form DOMPurify(window) to that window.
 * 3. Node test runner (vite-node runs single-file tests WITHOUT a global
 *    window): bind the factory to an explicit JSDOM window. This branch is the
 *    active path for the test environment only — the browser build always
 *    resolves through branch 1 and never reaches it.
 */
export function createPurifier(): DOMPurifyInstance {
  if (cachedPurifier) {
    return cachedPurifier;
  }

  // 1. Browser build / pre-bound import (has .sanitize directly)
  if (typeof DOMPurify?.sanitize === 'function') {
    cachedPurifier = DOMPurify;
    return cachedPurifier;
  }

  // 2./3. The import is the factory form DOMPurify(window).
  const factory = DOMPurify as unknown as (w: unknown) => DOMPurifyInstance;
  if (typeof factory !== 'function') {
    throw new Error('DOMPurify initialization failed: unexpected module shape');
  }

  // 2. Prefer a global window when one exists (browser-like / jsdom-globals tests)
  const win = typeof window !== 'undefined' ? window : (globalThis as { window?: unknown }).window;
  if (win) {
    const bound = factory(win);
    if (bound && typeof bound.sanitize === 'function') {
      cachedPurifier = bound;
      return cachedPurifier;
    }
  }

  // This constant production guard also lets Rollup remove the test-only
  // require below. A missing DOM in production must fail closed.
  if (import.meta.env.PROD) {
    throw new Error('DOMPurify initialization failed: no DOM environment available');
  }

  // 3. Node test runner without a global window: explicit JSDOM window.
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { JSDOM } = require('jsdom');
    const dom = new JSDOM('');
    cachedPurifier = factory(dom.window);
    return cachedPurifier;
  } catch (err) {
    console.error('Failed to initialize DOMPurify instance with JSDOM:', err);
    throw new Error('DOMPurify initialization failed: no DOM environment available');
  }
}

/**
 * Safely sanitizes HTML/SVG using DOMPurify with fail-closed guarantee.
 * If sanitization throws or fails, returns an empty string and logs an error.
 */
export function sanitizeSafe(dirty: string, config?: LumiSanitizeConfig): string {
  if (!dirty) return '';
  try {
    const purifier = createPurifier();
    const blockRemote = config?.BLOCK_REMOTE_RESOURCES === true;
    const sanitizeStyleAttrs = config?.SANITIZE_STYLE_ATTRS === true;
    if (blockRemote) {
      purifier.addHook('afterSanitizeAttributes', blockRemoteAutoLoadHook);
    }
    const styleHook =
      config?.ALLOW_KATEX_LAYOUT === false
        ? sanitizeBasicStyleAttributesHook
        : sanitizeStyleAttributesHook;
    if (sanitizeStyleAttrs) {
      purifier.addHook('afterSanitizeAttributes', styleHook);
    }
    try {
      // DOMPurify may normalize names in provided arrays in place.
      let safeConfig = config;
      if (config && !Object.isFrozen(config)) {
        safeConfig = { ...config };
        for (const [key, value] of Object.entries(config)) {
          if (Array.isArray(value)) Reflect.set(safeConfig, key, [...value]);
        }
      }
      return purifier.sanitize(dirty, safeConfig) as string;
    } finally {
      if (blockRemote) {
        purifier.removeHook('afterSanitizeAttributes', blockRemoteAutoLoadHook);
      }
      if (sanitizeStyleAttrs) {
        purifier.removeHook('afterSanitizeAttributes', styleHook);
      }
    }
  } catch (err) {
    console.error('DOMPurify sanitization error (fail-closed):', err);
    return '';
  }
}
