import DOMPurify, { Config } from 'dompurify';

export type DOMPurifyInstance = typeof DOMPurify;

/**
 * LumiRead sanitization config: standard DOMPurify config plus the
 * BLOCK_REMOTE_RESOURCES switch (M14). When enabled, auto-loading remote
 * resources (http/https img/video/audio/svg image/use) are stripped while
 * <a href> click-through links and local blob:/data: URIs stay intact.
 */
export type LumiSanitizeConfig = Config & { BLOCK_REMOTE_RESOURCES?: boolean };

let cachedPurifier: DOMPurifyInstance | null = null;

// Matches http://host, https://host AND protocol-relative //host (browsers
// resolve the latter against the current page scheme — a beacon equivalent).
// Single-slash relative paths (/img.png), data: and blob: URIs never match.
const REMOTE_SCHEME_REGEX = /^(?:https?:)?\/\//i;

/** Elements whose src/href triggers automatic remote loading */
const AUTO_LOAD_SRC_TAGS = new Set(['img', 'source', 'video', 'audio', 'track', 'embed']);
const AUTO_LOAD_HREF_TAGS = new Set(['image', 'use']);
/** Elements whose srcset auto-loads every candidate URL */
const SRCSET_TAGS = new Set(['img', 'source']);
/** Elements whose poster auto-loads on media element setup */
const POSTER_TAGS = new Set(['video', 'audio']);

function stripRemoteAttrIfPresent(node: Element, attrName: string): void {
  const value = node.getAttribute(attrName);
  if (value && REMOTE_SCHEME_REGEX.test(value.trim())) {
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
    return url.length > 0 && REMOTE_SCHEME_REGEX.test(url);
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
    if (blockRemote) {
      purifier.addHook('afterSanitizeAttributes', blockRemoteAutoLoadHook);
    }
    try {
      let safeConfig: Config | undefined;
      if (config) {
        safeConfig = { ...config };
        for (const key of Object.keys(config) as (keyof Config)[]) {
          const val = config[key];
          if (Array.isArray(val)) {
            Reflect.set(safeConfig, key, [...val]);
          }
        }
      }
      return purifier.sanitize(dirty, safeConfig) as string;
    } finally {
      if (blockRemote) {
        purifier.removeHook('afterSanitizeAttributes', blockRemoteAutoLoadHook);
      }
    }
  } catch (err) {
    console.error('DOMPurify sanitization error (fail-closed):', err);
    return '';
  }
}
